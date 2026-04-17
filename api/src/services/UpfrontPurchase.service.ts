/* eslint-disable @typescript-eslint/no-explicit-any -- Anchor IDL */
import * as anchor from "@coral-xyz/anchor";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
} from "@solana/spl-token";
import {
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  loadUpfrontProgramsFromDeployment,
  type UpfrontDeploymentAddresses,
} from "../config/upfront-programs";
import { getCommitment, withRpcFallback } from "../config/solana";
import {
  authorizationUsedDigestPda,
  masterStatePda,
  poolStatePda,
  rolesStatePda,
  upfrontCustomerPda,
  upfrontStatePda,
} from "../utils/bnpl-pdas";
import {
  authorizationMessageDigestRwa,
  signAuthorizationDigestRwa,
} from "../utils/rwa-authorization-message";
import { loadExecutorKeypair, loadRelayerKeypair } from "../utils/keypair-loader";
import {
  assertSplTokenAccountsForBuy,
  fetchTokenProgramForMint,
  upfrontBuyAtas,
} from "../utils/upfront-helpers";
import { getPool } from "../config/database";
import { replaceAccountsForUpfrontPurchase } from "../models/accounts.model";
import { insertItemSaleUpfrontPending } from "../models/item-sale.model";
import { insertUpfrontPurchase } from "../models/upfront-purchase.model";
import {
  PurchaseFlow,
  purchaseFlowDebug,
  purchaseFlowInfo,
} from "../utils/purchase-flow-log";
import { buildUpfrontPurchaseAccountRows } from "../utils/purchase-flow-accounts";
import {
  buildWrapNativeSolInstructions,
  readTokenAccountAmountOrZero,
} from "../utils/native-sol-wrap";
import {
  dedupePubkeys,
  fetchAltUntilKeysPresent,
  fetchLookupTable,
  keysMissingFromAlt,
} from "../utils/purchase-address-lookup-table";
import { HttpError } from "../middleware/errorHandler";
import {
  BnplAltAutoExtendService,
  isBnplAltAutoExtendEnabled,
} from "./BnplAltAutoExtend.service";

export type BuildUpfrontPurchaseParams = {
  companyId: string;
  userId: string;
  deploymentId: string;
  networkId: number;
  deployment: UpfrontDeploymentAddresses;
  buyerWallet: PublicKey;
  customerWallet: PublicKey;
  itemId: bigint;
  itemMint: PublicKey;
  itemPrice: bigint;
  nonce: bigint;
};

export type BuildUpfrontPurchaseResult = {
  itemSaleId: string;
  upfrontPurchaseId: string;
  usedDigestPda: string;
  transactionBase64: string;
  blockhash: string;
  lastValidBlockHeight: number;
  digestHex: string;
  /** Igual que BNPL: true si en este request se extendió la ALT (cliente debe skipPreflight al enviar). */
  didAutoExtendAlt: boolean;
};

export class UpfrontPurchaseService {
  /**
   * `verify_authorization` + `buy_item_from` (+ creación ATA / wrap WSOL si aplica).
   * Si hay `UPFRONT_PURCHASE_ALT_ADDRESS` o `BNPL_PURCHASE_ALT_ADDRESS`: VersionedTransaction v0+ALT
   * (evita "Transaction too large" con wrap nativo). Si no: transacción legacy (puede fallar con WSOL si supera 1232 bytes).
   */
  static async buildUpfrontPurchaseTransaction(
    params: BuildUpfrontPurchaseParams
  ): Promise<BuildUpfrontPurchaseResult> {
    purchaseFlowInfo(
      process.env.UPFRONT_PURCHASE_ALT_ADDRESS?.trim() ||
        process.env.BNPL_PURCHASE_ALT_ADDRESS?.trim()
        ? "Inicio construcción tx upfront (v0 + ALT si hay env; si no, legacy)"
        : "Inicio construcción tx upfront (legacy sin ALT; WSOL puede requerir BNPL_PURCHASE_ALT_ADDRESS)",
      PurchaseFlow.UPFRONT,
      "build_start",
      {
        company_id: params.companyId,
        network_id: params.networkId,
        item_id: params.itemId.toString(),
        item_price_u64: params.itemPrice.toString(),
        buyer_wallet: params.buyerWallet.toBase58(),
        customer_wallet: params.customerWallet.toBase58(),
        item_mint: params.itemMint.toBase58(),
        nonce: params.nonce.toString(),
      }
    );

    const relayer = loadRelayerKeypair();
    const executor = loadExecutorKeypair();
    const connection = await withRpcFallback(async (c) => {
      await c.getVersion();
      return c;
    });

    const progs = loadUpfrontProgramsFromDeployment(params.deployment, connection);
    const { authorization: auth, upfront } = progs;
    const { ids } = progs;

    const masterState = masterStatePda(ids.master);
    const rolesState = rolesStatePda(ids.master);
    const upfrontState = upfrontStatePda(ids.upfront);
    const customerPda = upfrontCustomerPda(ids.upfront, params.customerWallet);

    const digest = authorizationMessageDigestRwa(
      params.customerWallet,
      params.itemId,
      params.itemMint,
      params.itemPrice,
      params.buyerWallet,
      params.nonce
    );
    const sigBytes = signAuthorizationDigestRwa(executor, digest);
    const usedDigest = authorizationUsedDigestPda(ids.authorization, digest);

    const usedDigestInfo = await connection.getAccountInfo(
      usedDigest,
      getCommitment() as "confirmed"
    );
    if (usedDigestInfo !== null && usedDigestInfo.data.length > 0) {
      throw new Error(
        "Digest de autorización ya consumido (used_digest existe). Cambia nonce o parámetros."
      );
    }

    const cust = await (upfront.account as any).upfrontCustomer.fetch(customerPda);
    const payoutWallet = cust.payoutWallet as PublicKey;

    const poolProgramIdStr = process.env.MERSO_POOL_RWA_PROGRAM_ID?.trim();
    if (!poolProgramIdStr) {
      throw new Error(
        "MERSO_POOL_RWA_PROGRAM_ID requerido para compra upfront (fee → pool)."
      );
    }
    const poolProgramId = new PublicKey(poolProgramIdStr);
    const poolState = poolStatePda(poolProgramId);

    const tokenProgram = await fetchTokenProgramForMint(connection, params.itemMint);
    const atas = upfrontBuyAtas({
      mint: params.itemMint,
      user: params.buyerWallet,
      payoutWallet,
      poolState,
      tokenProgram,
    });

    const ataTargets: { owner: PublicKey; ata: PublicKey; label: string }[] = [
      { owner: params.buyerWallet, ata: atas.userTokenAccount, label: "ATA comprador" },
      {
        owner: payoutWallet,
        ata: atas.customerTokenAccount,
        label: "ATA payout cliente",
      },
      {
        owner: poolState,
        ata: atas.poolTokenAccount,
        label: "ATA vault pool (fee upfront)",
      },
    ];
    const ataInfos = await connection.getMultipleAccountsInfo(
      ataTargets.map((t) => t.ata),
      getCommitment() as "confirmed"
    );
    const ataCreateIxs: TransactionInstruction[] = [];
    for (let i = 0; i < ataTargets.length; i++) {
      const info = ataInfos[i];
      const ok =
        info !== null && info.owner.equals(tokenProgram) && info.data.length >= 165;
      const missing = !ok;
      if (missing) {
        ataCreateIxs.push(
          createAssociatedTokenAccountIdempotentInstruction(
            relayer.publicKey,
            ataTargets[i].ata,
            ataTargets[i].owner,
            params.itemMint,
            tokenProgram,
            ASSOCIATED_TOKEN_PROGRAM_ID
          )
        );
      }
    }

    /** WSOL: el programa exige saldo en la ATA SPL, no basta SOL nativo en la wallet. */
    const skipNativeWrap =
      String(process.env.UPFRONT_SKIP_NATIVE_WRAP || "").toLowerCase() === "true";
    const wrapRes = buildWrapNativeSolInstructions({
      buyerWallet: params.buyerWallet,
      userTokenAccount: atas.userTokenAccount,
      itemMint: params.itemMint,
      tokenProgram,
      requiredWrappedLamports: params.itemPrice,
      currentWrappedLamports: readTokenAccountAmountOrZero(
        atas.userTokenAccount,
        ataInfos[0],
        tokenProgram
      ),
      skipWrap: skipNativeWrap,
    });
    const wrapNativeSolIxs = wrapRes.instructions;
    if (wrapRes.wrapLamports > 0n) {
      if (wrapRes.wrapLamports > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error(
          "itemPrice demasiado grande para comprobar saldo nativo upfront"
        );
      }
      const needWrap = Number(wrapRes.wrapLamports);
      const nativeLamports = await connection.getBalance(
        params.buyerWallet,
        getCommitment() as "confirmed"
      );
      const minWalletRent = await connection.getMinimumBalanceForRentExemption(0);
      if (nativeLamports < needWrap + minWalletRent) {
        throw new HttpError(
          422,
          `UPFRONT (mint WSOL): la wallet del comprador no tiene suficientes lamports **nativos** para el wrap antes de verify/buy ` +
            `(balance ${nativeLamports}, necesarios al menos ${needWrap} + ${minWalletRent} rent mínima cuenta). ` +
            "`buy_item_from` exige saldo wrapped ≥ item_price en la ATA; sin este wrap la simulación suele fallar con UpfrontError::TransferFailed (6016). " +
            `Recarga SOL nativo en ${params.buyerWallet.toBase58()}.`,
          "UPFRONT_NATIVE_INSUFFICIENT_FOR_WRAP"
        );
      }
      purchaseFlowInfo(
        "Upfront WSOL: transfer nativo → ATA + syncNative antes de verify/buy",
        PurchaseFlow.UPFRONT,
        "wrap_native_sol",
        {
          buyer_ata: atas.userTokenAccount.toBase58(),
          need_lamports: wrapRes.wrapLamports.toString(),
          current_wrapped: wrapRes.currentWrappedLamports.toString(),
        }
      );
    }

    const skipAtaCheck = process.env.UPFRONT_SKIP_ATA_PRECHECK === "true";
    if (!skipAtaCheck && ataCreateIxs.length === 0) {
      await assertSplTokenAccountsForBuy(connection, tokenProgram, [
        { label: ataTargets[0].label, pubkey: atas.userTokenAccount },
        { label: ataTargets[1].label, pubkey: atas.customerTokenAccount },
        { label: ataTargets[2].label, pubkey: atas.poolTokenAccount },
      ]);
    }

    purchaseFlowDebug("Cuentas upfront + ATAs", PurchaseFlow.UPFRONT, "atas_ok", {
      upfront_state: upfrontState.toBase58(),
      customer_pda: customerPda.toBase58(),
      used_digest_pda: usedDigest.toBase58(),
      token_program: tokenProgram.toBase58(),
    });

    const itemPriceBn = new anchor.BN(params.itemPrice.toString());

    const ixVerify = await (auth.methods as any)
      .verifyAuthorization(
        params.customerWallet,
        new anchor.BN(params.itemId.toString()),
        params.itemMint,
        itemPriceBn,
        params.buyerWallet,
        new anchor.BN(params.nonce.toString()),
        Array.from(sigBytes)
      )
      .accounts({
        payer: relayer.publicKey,
        mersoMasterProgram: ids.master,
        masterState,
        authoritySigner: executor.publicKey,
        rolesState,
        usedDigest,
        systemProgram: SystemProgram.programId,
      })
      .instruction();

    const ixBuy = await (upfront.methods as any)
      .buyItemFrom(
        params.customerWallet,
        new anchor.BN(params.itemId.toString()),
        itemPriceBn,
        params.buyerWallet,
        params.itemMint,
        new anchor.BN(params.nonce.toString())
      )
      // `accountsStrict`: sin resolver PDAs/cuentas encima de las ya fijadas; evita que el
      // AccountsResolver de Anchor 0.32 altere `tokenProgram` (p. ej. mint Token-2022 → error 3008).
      .accountsStrict({
        user: params.buyerWallet,
        mersoMasterProgram: ids.master,
        masterState,
        rolesState,
        upfrontState,
        customer: customerPda,
        itemMint: params.itemMint,
        usedDigest,
        userTokenAccount: atas.userTokenAccount,
        customerTokenAccount: atas.customerTokenAccount,
        poolProgram: poolProgramId,
        poolState,
        poolTokenAccount: atas.poolTokenAccount,
        systemProgram: SystemProgram.programId,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: atas.tokenProgram,
      })
      .instruction();

    if (
      process.env.RWA_DEBUG_UPFRONT_IX === "1" ||
      process.env.RWA_DEBUG_UPFRONT_IX === "true"
    ) {
      const def = upfront.idl.instructions.find((i) => i.name === "buyItemFrom");
      const names = def?.accounts?.map((a: { name: string }) => a.name) ?? [];
      purchaseFlowDebug(
        "buyItemFrom: cuentas en orden (IDL)",
        PurchaseFlow.UPFRONT,
        "ix_buy_accounts",
        Object.fromEntries(
          ixBuy.keys.map((k: { pubkey: PublicKey }, i: number) => [
            `${i}_${names[i] ?? "?"}`,
            k.pubkey.toBase58(),
          ])
        )
      );
    }

    const purchaseInstructions: TransactionInstruction[] = [
      ...ataCreateIxs,
      ...wrapNativeSolIxs,
      ixVerify,
      ixBuy,
    ];

    let altAcc: Awaited<ReturnType<typeof fetchLookupTable>> | undefined;
    let didAutoExtendAlt = false;
    const altEnv =
      process.env.UPFRONT_PURCHASE_ALT_ADDRESS?.trim() ||
      process.env.BNPL_PURCHASE_ALT_ADDRESS?.trim();

    if (altEnv) {
      const altAddress = new PublicKey(altEnv);
      const upfrontPurchaseAltKeys = dedupePubkeys([
        SystemProgram.programId,
        ids.master,
        ids.authorization,
        ids.upfront,
        poolProgramId,
        atas.tokenProgram,
        ASSOCIATED_TOKEN_PROGRAM_ID,
        masterState,
        rolesState,
        upfrontState,
        customerPda,
        poolState,
        params.itemMint,
        executor.publicKey,
        atas.userTokenAccount,
        atas.customerTokenAccount,
        atas.poolTokenAccount,
        payoutWallet,
        params.customerWallet,
        params.buyerWallet,
      ]);
      const keysRequiredInAlt = upfrontPurchaseAltKeys.filter(
        (k) => !k.equals(usedDigest)
      );

      let altAccLocal = await fetchLookupTable(altAddress, connection);
      let missing = keysMissingFromAlt(keysRequiredInAlt, altAccLocal.state.addresses);

      purchaseFlowInfo("ALT upfront comprobada", PurchaseFlow.UPFRONT, "alt_checked", {
        alt: altAddress.toBase58(),
        keys_required_in_alt: keysRequiredInAlt.length,
        missing_count: missing.length,
      });

      if (missing.length > 0 && isBnplAltAutoExtendEnabled()) {
        didAutoExtendAlt = true;
        purchaseFlowInfo(
          "Faltan direcciones en ALT para upfront; auto-extend (misma tabla y autoridad que BNPL)",
          PurchaseFlow.UPFRONT,
          "alt_auto_extend_invoke",
          {
            alt_address: altAddress.toBase58(),
            missing_preview: missing.slice(0, 5).map((p) => p.toBase58()),
            missing_total: missing.length,
          }
        );
        await BnplAltAutoExtendService.ensureAddressesOnAlt({
          altAddress,
          missing,
        });
        altAccLocal = await fetchAltUntilKeysPresent(
          altAddress,
          keysRequiredInAlt,
          connection
        );
        missing = keysMissingFromAlt(keysRequiredInAlt, altAccLocal.state.addresses);
      }

      if (missing.length > 0) {
        const list = missing.map((m) => m.toBase58()).join("\n");
        throw new HttpError(
          422,
          `La ALT no incluye cuentas necesarias para UPFRONT v0 (p. ej. wrap WSOL hace la tx >1232 bytes en legacy). ` +
            `Faltan ${missing.length} dirección(es). ` +
            (isBnplAltAutoExtendEnabled()
              ? "Tras el auto-extend siguen faltando entradas. "
              : "Amplía la ALT manualmente o activa BNPL_ALT_AUTO_EXTEND + BNPL_ALT_AUTHORITY_KEYPAIR_*. ") +
            `Variables: UPFRONT_PURCHASE_ALT_ADDRESS o BNPL_PURCHASE_ALT_ADDRESS. Cuentas faltantes:\n${list}`,
          "UPFRONT_PURCHASE_ALT_INCOMPLETE"
        );
      }
      altAcc = altAccLocal;
    }

    const totalPriceToken = Number(params.itemPrice);
    const itemSaleId = await insertItemSaleUpfrontPending({
      user_id: params.userId,
      company_id: params.companyId,
      deployment_id: params.deploymentId,
      item_id: params.itemId.toString(),
      total_price_token: totalPriceToken,
      status: "tx_built",
    });

    let upfrontPurchaseId: string;
    try {
      const usedDigestStr = usedDigest.toBase58();
      upfrontPurchaseId = await insertUpfrontPurchase({
        item_sale_id: itemSaleId,
        used_digest_pda: usedDigestStr,
        digest_hex: digest.toString("hex"),
        nonce: params.nonce.toString(),
        customer_wallet: params.customerWallet.toBase58(),
        buyer_wallet: params.buyerWallet.toBase58(),
        item_id: params.itemId.toString(),
        item_mint: params.itemMint.toBase58(),
        item_price_u64: params.itemPrice.toString(),
      });
      await replaceAccountsForUpfrontPurchase(
        upfrontPurchaseId,
        params.networkId,
        buildUpfrontPurchaseAccountRows({
          ids: { ...ids, pool: poolProgramId },
          tokenProgram: atas.tokenProgram,
          masterState,
          rolesState,
          upfrontState,
          upfrontCustomer: customerPda,
          usedDigest,
          itemMint: params.itemMint,
          executor: executor.publicKey,
          relayer: relayer.publicKey,
          buyerWallet: params.buyerWallet,
          customerWallet: params.customerWallet,
          payoutWallet,
          poolState,
          userTokenAccount: atas.userTokenAccount,
          customerTokenAccount: atas.customerTokenAccount,
          poolTokenAccount: atas.poolTokenAccount,
        })
      );
    } catch (e) {
      const pool = getPool();
      await pool.query("DELETE FROM item_sales WHERE id = $1", [itemSaleId]);
      throw e;
    }

    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash(
      getCommitment()
    );

    let serialized: Uint8Array;
    if (altAcc) {
      const msg = new TransactionMessage({
        payerKey: relayer.publicKey,
        recentBlockhash: blockhash,
        instructions: purchaseInstructions,
      }).compileToV0Message([altAcc]);
      const vtx = new VersionedTransaction(msg);
      vtx.sign([relayer]);
      serialized = (
        vtx as {
          serialize: (opts?: {
            requireAllSignatures?: boolean;
            verifySignatures?: boolean;
          }) => Uint8Array;
        }
      ).serialize({
        requireAllSignatures: false,
        verifySignatures: false,
      });
    } else {
      const tx = new Transaction();
      tx.feePayer = relayer.publicKey;
      tx.recentBlockhash = blockhash;
      tx.add(...purchaseInstructions);
      tx.partialSign(relayer);
      serialized = tx.serialize({
        requireAllSignatures: false,
        verifySignatures: false,
      });
    }
    if (serialized.length > 1232) {
      throw new HttpError(
        422,
        `Transacción upfront ${serialized.length} bytes > 1232. Define UPFRONT_PURCHASE_ALT_ADDRESS o BNPL_PURCHASE_ALT_ADDRESS y extiende la ALT con las cuentas del flujo (paridad BNPL v0).`,
        "UPFRONT_TX_TOO_LARGE"
      );
    }

    const transactionBase64 = Buffer.from(serialized).toString("base64");

    purchaseFlowInfo(
      altAcc
        ? "Tx upfront v0+ALT lista (verify + buy_item_from)"
        : "Tx upfront legacy lista (verify + buy_item_from)",
      PurchaseFlow.UPFRONT,
      "tx_built_response",
      {
        event_type: "upfront_tx_built",
        item_sale_id: itemSaleId,
        upfront_purchase_id: upfrontPurchaseId,
        used_digest_pda: usedDigest.toBase58(),
        blockhash: blockhash.slice(0, 16) + "…",
        versioned: Boolean(altAcc),
        did_auto_extend_alt: didAutoExtendAlt,
      }
    );

    return {
      itemSaleId,
      upfrontPurchaseId,
      usedDigestPda: usedDigest.toBase58(),
      transactionBase64,
      blockhash,
      lastValidBlockHeight,
      digestHex: digest.toString("hex"),
      didAutoExtendAlt,
    };
  }
}

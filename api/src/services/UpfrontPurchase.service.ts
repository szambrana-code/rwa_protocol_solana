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
  buildWrapNativeSolInstructions,
  isWrappedNativeSolMint,
  readSplTokenBalanceU64FromRpc,
  wsolPaymentMetaForResponse,
} from "../utils/native-sol-wrap";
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
import {
  BnplAltRotationService,
  isBnplAltAutoRotateEnabled,
} from "./BnplAltRotation.service";
import { resolveUpfrontAltPubkey } from "../utils/bnpl-purchase-alt-address";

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
  /**
   * Solo mint WSOL: fuerza compra **sin** wrap nativo en esta tx (p. ej. fase `buy` de
   * `POST /merso-prepare-wsol-purchase`). Ignora `UPFRONT_INLINE_WSOL_WRAP`; exige ATA
   * prefunded como en modo prefund.
   */
  wsolPhasedBuyWithoutNativeWrap?: boolean;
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

function upfrontSkipNativeSolWrap(): boolean {
  const v = process.env.UPFRONT_SKIP_NATIVE_WRAP;
  return String(v || "").toLowerCase() === "true" || String(v || "").trim() === "1";
}

/**
 * Incluir wrap nativo→WSOL en la misma tx UPFRONT (opt-in: `UPFRONT_INLINE_WSOL_WRAP=true`).
 * Por defecto (variable sin definir / false): solo débito SPL en la firma; el ATA debe tener ya el precio en WSOL o 422 prefund.
 */
function upfrontInlineWsolWrapInPurchaseTx(itemMint: PublicKey): boolean {
  if (!isWrappedNativeSolMint(itemMint)) return false;
  const v = process.env.UPFRONT_INLINE_WSOL_WRAP?.trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes";
}

export class UpfrontPurchaseService {
  /**
   * `verify_authorization` + `buy_item_from` (+ creación ATA si falta).
   * Mint WSOL: por **defecto** no hay wrap nativo en esta tx (solo SPL). Exige prefund en ATA o 422 `UPFRONT_WSOL_PREFUND_REQUIRED`.
   * Wrap en la misma firma: `UPFRONT_INLINE_WSOL_WRAP=true` (la wallet puede mostrar SOL nativo + WSOL).
   * Tests sin wrap: `UPFRONT_SKIP_NATIVE_WRAP=true`.
   * Dos pasos WSOL desde API: `POST /merso-prepare-wsol-purchase` con `phase=buy` pasa `wsolPhasedBuyWithoutNativeWrap` (sin wrap aunque INLINE=true).
   * ALT v0: `UPFRONT_PURCHASE_ALT_ADDRESS` (prioridad), si no puntero PostgreSQL `bnpl_alt_pointers`, si no `BNPL_PURCHASE_ALT_ADDRESS`.
   * Auto-extend / rotación si tabla llena: mismas variables `BNPL_ALT_AUTO_EXTEND`, `BNPL_ALT_AUTO_ROTATE`, `BNPL_ALT_AUTHORITY_*` que BNPL (paridad).
   */
  static async buildUpfrontPurchaseTransaction(
    params: BuildUpfrontPurchaseParams
  ): Promise<BuildUpfrontPurchaseResult> {
    const upfrontAltResolved = await resolveUpfrontAltPubkey(params.networkId);
    purchaseFlowInfo(
      upfrontAltResolved
        ? "Inicio construcción tx upfront (v0 + ALT si hay env; si no, legacy)"
        : "Inicio construcción tx upfront (legacy sin ALT; muchas cuentas pueden requerir ALT)",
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
      getCommitment()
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

    const skipAtaCheck = process.env.UPFRONT_SKIP_ATA_PRECHECK === "true";
    if (!skipAtaCheck && ataCreateIxs.length === 0) {
      await assertSplTokenAccountsForBuy(connection, tokenProgram, [
        { label: ataTargets[0].label, pubkey: atas.userTokenAccount },
        { label: ataTargets[1].label, pubkey: atas.customerTokenAccount },
        { label: ataTargets[2].label, pubkey: atas.poolTokenAccount },
      ]);
    }

    const wrappedBeforePurchase = await readSplTokenBalanceU64FromRpc(
      connection,
      atas.userTokenAccount,
      getCommitment()
    );
    const phasedWsolBuy =
      params.wsolPhasedBuyWithoutNativeWrap === true &&
      isWrappedNativeSolMint(params.itemMint);
    const wsolPrefundMode =
      isWrappedNativeSolMint(params.itemMint) &&
      !upfrontInlineWsolWrapInPurchaseTx(params.itemMint);
    const skipUpfrontNativeWrap =
      upfrontSkipNativeSolWrap() || wsolPrefundMode || phasedWsolBuy;
    if (
      (wsolPrefundMode || phasedWsolBuy) &&
      wrappedBeforePurchase < params.itemPrice
    ) {
      const phasedHint = phasedWsolBuy
        ? `Primero llama a POST /merso-prepare-wsol-purchase con phase=wrap (mismo cuerpo que esta compra) o usa POST /merso-prepare-wsol-wrap con needAtLeastWsolLamports=itemPrice. `
        : `Prepara saldo: otra tx con transfer a tu ATA + syncNative, o define UPFRONT_INLINE_WSOL_WRAP=true en el servidor para incluir el wrap en esta misma firma. `;
      throw new HttpError(
        422,
        `UPFRONT con WSOL (sin wrap en esta transacción): el ATA del comprador debe tener al menos itemPrice ` +
          `(${params.itemPrice.toString()} lamports) en WSOL antes de esta firma. ` +
          `Así la firma refleja principalmente el pago SPL del ítem (100 % del precio en WSOL), sin línea extra de SOL nativo por wrap. ` +
          phasedHint,
        "UPFRONT_WSOL_PREFUND_REQUIRED"
      );
    }
    const wrapRes = buildWrapNativeSolInstructions({
      buyerWallet: params.buyerWallet,
      userTokenAccount: atas.userTokenAccount,
      itemMint: params.itemMint,
      tokenProgram,
      requiredWrappedLamports: params.itemPrice,
      currentWrappedLamports: wrappedBeforePurchase,
      skipWrap: skipUpfrontNativeWrap,
    });
    if (ataCreateIxs.length > 0 || wrapRes.wrapLamports > 0n) {
      purchaseFlowInfo(
        "Upfront: ATA(s) creadas y/o ajuste SOL en ATA antes de buy_item_from",
        PurchaseFlow.UPFRONT,
        "upfront_user_ata_wrap",
        {
          user_ata: atas.userTokenAccount.toBase58(),
          ata_create_ixs: ataCreateIxs.length,
          wrap_lamports: wrapRes.wrapLamports.toString(),
          skip_native_wrap: skipUpfrontNativeWrap,
          wsol_prefund_mode: wsolPrefundMode,
        }
      );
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

    /**
     * Orden: crear ATAs → wrap nativo→ATA (un solo SystemProgram.transfer por el déficit) → verify → buy.
     * El wrap pegado a `buy_item_from` y el saldo leído por RPC ayudan a que la wallet muestre el débito
     * nativo del 100 % del precio cuando la ATA empieza vacía (p. ej. Token-2022).
     */
    const purchaseInstructions: TransactionInstruction[] = [
      ...ataCreateIxs,
      ...wrapRes.instructions,
      ixVerify,
      ixBuy,
    ];

    let altAcc: Awaited<ReturnType<typeof fetchLookupTable>> | undefined;
    let didAutoExtendAlt = false;
    const altEnv = upfrontAltResolved;

    if (altEnv) {
      let altAddress = new PublicKey(altEnv);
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
        try {
          await BnplAltAutoExtendService.ensureAddressesOnAlt({
            altAddress,
            missing,
          });
        } catch (e) {
          if (
            e instanceof HttpError &&
            e.code === "BNPL_ALT_FULL" &&
            isBnplAltAutoRotateEnabled()
          ) {
            purchaseFlowInfo(
              "ALT llena; rotación automática (nueva cuenta + puntero en BD; mismo criterio que BNPL)",
              PurchaseFlow.UPFRONT,
              "alt_auto_rotate",
              {
                previous_alt: altAddress.toBase58(),
                network_id: params.networkId,
              }
            );
            altAddress = await BnplAltRotationService.rotateBnplAlt({
              networkId: params.networkId,
              keysRequiredInAlt,
            });
          } else {
            throw e;
          }
        }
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
          `La ALT no incluye cuentas necesarias para UPFRONT v0 (p. ej. tx >1232 bytes en legacy). ` +
            `Faltan ${missing.length} dirección(es). ` +
            (isBnplAltAutoExtendEnabled()
              ? "Tras el auto-extend siguen faltando entradas. "
              : "Amplía la ALT manualmente o activa BNPL_ALT_AUTO_EXTEND + BNPL_ALT_AUTHORITY_KEYPAIR_*. ") +
            `Variables: UPFRONT_PURCHASE_ALT_ADDRESS, BNPL_PURCHASE_ALT_ADDRESS o puntero BD (bnpl_alt_pointers). Cuentas faltantes:\n${list}`,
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
        `Transacción upfront ${serialized.length} bytes > 1232. Define ALT (UPFRONT o BNPL env / puntero bnpl_alt_pointers) y extiende con las cuentas del flujo (paridad BNPL v0 + BNPL_ALT_* para auto-extend).`,
        "UPFRONT_TX_TOO_LARGE"
      );
    }

    const transactionBase64 = Buffer.from(serialized).toString("base64");

    purchaseFlowInfo(
      altAcc
        ? `Tx upfront v0+ALT lista (verify + ${
            wrapRes.wrapLamports > 0n ? "ajuste SOL→ATA + " : ""
          }buy_item_from)`
        : `Tx upfront legacy lista (verify + ${
            wrapRes.wrapLamports > 0n ? "ajuste SOL→ATA + " : ""
          }buy_item_from)`,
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

    const wsolMeta = wsolPaymentMetaForResponse({
      itemMint: params.itemMint,
      itemPriceLamports: params.itemPrice,
      wrapLamports: wrapRes.wrapLamports,
      existingWrappedLamports: wrapRes.currentWrappedLamports,
      nativeWrapSkipped: skipUpfrontNativeWrap,
      flow: "UPFRONT",
    });
    if (wsolMeta) {
      purchaseFlowDebug(
        "WSOL meta (solo logs servidor; no se expone en JSON /merso-buy-item)",
        PurchaseFlow.UPFRONT,
        "wsol_meta_internal",
        wsolMeta as unknown as Record<string, string>
      );
    }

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

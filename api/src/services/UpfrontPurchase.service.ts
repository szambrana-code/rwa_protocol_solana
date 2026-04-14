/* eslint-disable @typescript-eslint/no-explicit-any -- Anchor IDL */
import * as anchor from "@coral-xyz/anchor";
import { PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  loadUpfrontProgramsFromDeployment,
  type UpfrontDeploymentAddresses,
} from "../config/upfront-programs";
import { getCommitment, withRpcFallback } from "../config/solana";
import {
  authorizationUsedDigestPda,
  masterStatePda,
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
};

export class UpfrontPurchaseService {
  /**
   * Una sola transacción legacy: `verify_authorization` + `buy_item_from`.
   * Firma parcial del relayer (fee payer); el comprador debe firmar también.
   */
  static async buildUpfrontPurchaseTransaction(
    params: BuildUpfrontPurchaseParams
  ): Promise<BuildUpfrontPurchaseResult> {
    purchaseFlowInfo(
      "Inicio construcción tx upfront (legacy)",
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
    const st = await (upfront.account as any).upfrontState.fetch(upfrontState);
    const payoutWallet = cust.payoutWallet as PublicKey;
    const mersoTreasury = st.mersoTreasury as PublicKey;

    const tokenProgram = await fetchTokenProgramForMint(connection, params.itemMint);
    const atas = upfrontBuyAtas({
      mint: params.itemMint,
      user: params.buyerWallet,
      payoutWallet,
      mersoTreasury,
      tokenProgram,
    });

    const skipAtaCheck = process.env.UPFRONT_SKIP_ATA_PRECHECK === "true";
    if (!skipAtaCheck) {
      await assertSplTokenAccountsForBuy(connection, tokenProgram, [
        { label: "ATA comprador", pubkey: atas.userTokenAccount },
        { label: "ATA payout cliente", pubkey: atas.customerTokenAccount },
        { label: "ATA tesorería Merso", pubkey: atas.mersoTreasuryTokenAccount },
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
      .accounts({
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
        mersoTreasuryTokenAccount: atas.mersoTreasuryTokenAccount,
        tokenProgram: atas.tokenProgram,
      })
      .instruction();

    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash(
      getCommitment()
    );

    const tx = new Transaction();
    tx.feePayer = relayer.publicKey;
    tx.recentBlockhash = blockhash;
    tx.add(ixVerify, ixBuy);
    tx.partialSign(relayer);

    const serialized = tx.serialize({
      requireAllSignatures: false,
      verifySignatures: false,
    });
    if (serialized.length > 1232) {
      throw new Error(
        `Transacción upfront ${serialized.length} bytes > 1232; revisa cuentas o usa compresión.`
      );
    }

    const transactionBase64 = Buffer.from(serialized).toString("base64");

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
          ids,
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
          mersoTreasury,
          userTokenAccount: atas.userTokenAccount,
          customerTokenAccount: atas.customerTokenAccount,
          mersoTreasuryTokenAccount: atas.mersoTreasuryTokenAccount,
        })
      );
    } catch (e) {
      const pool = getPool();
      await pool.query("DELETE FROM item_sales WHERE id = $1", [itemSaleId]);
      throw e;
    }

    purchaseFlowInfo(
      "Tx upfront lista (verify + buy_item_from)",
      PurchaseFlow.UPFRONT,
      "tx_built_response",
      {
        event_type: "upfront_tx_built",
        item_sale_id: itemSaleId,
        upfront_purchase_id: upfrontPurchaseId,
        used_digest_pda: usedDigest.toBase58(),
        blockhash: blockhash.slice(0, 16) + "…",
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
    };
  }
}

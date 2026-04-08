/* eslint-disable @typescript-eslint/no-explicit-any -- métodos generados por Anchor IDL */
import * as anchor from "@coral-xyz/anchor";
import {
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  loadBnplProgramsFromDeployment,
  type DeploymentAddresses,
} from "../config/bnpl-programs";
import { getConnection, getCommitment } from "../config/solana";
import {
  allowedBuyerPda,
  authorizationUsedDigestPda,
  bnplCustomerRelationPda,
  bnplStatePda,
  customerAllowedMintPda,
  customerConfigPda,
  loanPda,
  masterStatePda,
  poolStatePda,
  rolesStatePda,
  userCustomerConfigPda,
} from "../utils/bnpl-pdas";
import {
  authorizationMessageDigestRwa,
  signAuthorizationDigestRwa,
} from "../utils/rwa-authorization-message";
import { loadExecutorKeypair, loadRelayerKeypair } from "../utils/keypair-loader";
import { logger } from "../utils/logger";
import { insertLoan } from "../models/loan.model";

function dedupePubkeys(keys: PublicKey[]): PublicKey[] {
  const seen = new Set<string>();
  const out: PublicKey[] = [];
  for (const k of keys) {
    const s = k.toBase58();
    if (!seen.has(s)) {
      seen.add(s);
      out.push(k);
    }
  }
  return out;
}

async function fetchLookupTable(
  altAddress: PublicKey,
  commitment: "processed" | "confirmed" | "finalized" = "finalized"
) {
  const connection = getConnection();
  const maybeAlt = await connection.getAddressLookupTable(altAddress, { commitment });
  if (!maybeAlt.value) {
    throw new Error(`ALT no encontrada: ${altAddress.toBase58()}`);
  }
  return maybeAlt.value;
}

function validateItemPriceBnpl(itemPrice: bigint): void {
  if (itemPrice <= 0n) {
    throw new Error("itemPrice debe ser > 0");
  }
  if (itemPrice % 8n !== 0n || itemPrice % 2n !== 0n || itemPrice % 100n !== 0n) {
    throw new Error(
      "itemPrice debe ser múltiplo de 8, 2 y 100 (requisito on-chain BNPL)"
    );
  }
}

export type BuildBnplPurchaseParams = {
  companyId: string;
  userId: string;
  deploymentId: string;
  networkId: number;
  deployment: DeploymentAddresses;
  buyerWallet: PublicKey;
  customerWallet: PublicKey;
  itemId: bigint;
  itemMint: PublicKey;
  itemPrice: bigint;
  nonce: bigint;
  tokenProgram: PublicKey;
};

export type BuildBnplPurchaseResult = {
  loanId: string;
  loanPda: string;
  usedDigestPda: string;
  transactionBase64: string;
  blockhash: string;
  lastValidBlockHeight: number;
  digestHex: string;
};

export class BnplPurchaseService {
  /**
   * Construye la VersionedTransaction v0+ALT (verify_authorization → ensure user config → open_bnpl → pool leg).
   * Solo firma el **relayer** (fee payer); el comprador debe firmar en cliente y enviar.
   */
  static async buildPurchaseTransactionV0(
    params: BuildBnplPurchaseParams
  ): Promise<BuildBnplPurchaseResult> {
    validateItemPriceBnpl(params.itemPrice);

    const altStr = process.env.BNPL_PURCHASE_ALT_ADDRESS?.trim();
    if (!altStr) {
      throw new Error(
        "Define BNPL_PURCHASE_ALT_ADDRESS (ALT extendida con las cuentas del flujo; ver scripts create-extend-alt-purchase-flow)."
      );
    }
    const altAddress = new PublicKey(altStr);

    const relayer = loadRelayerKeypair();
    const executor = loadExecutorKeypair();
    const connection = getConnection();
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash(
      getCommitment()
    );

    const progs = loadBnplProgramsFromDeployment(params.deployment);
    const { authorization: auth, bnpl, limits } = progs;
    const { ids } = progs;

    const bnplState = bnplStatePda(ids.bnpl);
    const poolState = poolStatePda(ids.pool);
    const masterState = masterStatePda(ids.master);
    const rolesState = rolesStatePda(ids.master);
    const customerAllowedMint = customerAllowedMintPda(
      ids.bnpl,
      params.customerWallet,
      params.itemMint
    );
    const loan = loanPda(
      ids.bnpl,
      params.customerWallet,
      params.buyerWallet,
      params.itemId
    );
    const bnplCustomerRelation = bnplCustomerRelationPda(
      ids.limits,
      bnplState,
      params.customerWallet
    );
    const customerConfigLimits = customerConfigPda(ids.limits, params.customerWallet);
    const userCustomerConfig = userCustomerConfigPda(
      ids.limits,
      params.customerWallet,
      params.buyerWallet
    );
    const customerConfigBnpl = customerConfigPda(ids.bnpl, params.customerWallet);
    const allowedBuyer = allowedBuyerPda(ids.pool, poolState, bnplState);

    const relationInfo = await connection.getAccountInfo(
      bnplCustomerRelation,
      getCommitment()
    );
    if (!relationInfo) {
      throw new Error(
        `No existe bnpl_customer_relation (${bnplCustomerRelation.toBase58()}). Registra el cliente en límites/BNPL antes de comprar.`
      );
    }
    if (!relationInfo.owner.equals(ids.limits)) {
      throw new Error(
        "bnpl_customer_relation no pertenece al programa limits esperado; revisa deployments."
      );
    }

    const userTokenAccount = getAssociatedTokenAddressSync(
      params.itemMint,
      params.buyerWallet,
      false,
      params.tokenProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    const poolTokenAccount = getAssociatedTokenAddressSync(
      params.itemMint,
      poolState,
      true,
      params.tokenProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    const bnplTokenAccount = getAssociatedTokenAddressSync(
      params.itemMint,
      bnplState,
      true,
      params.tokenProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    const customerTokenAccount = getAssociatedTokenAddressSync(
      params.itemMint,
      params.customerWallet,
      true,
      params.tokenProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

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

    const usedDigestInfo = await connection.getAccountInfo(usedDigest, getCommitment());
    if (usedDigestInfo !== null && usedDigestInfo.data.length > 0) {
      throw new Error(
        "Este digest de autorización ya fue consumido (used_digest existe). Usa otro nonce o parámetros."
      );
    }

    const ixVerify = await (auth.methods as any)
      .verifyAuthorization(
        params.customerWallet,
        new anchor.BN(params.itemId.toString()),
        params.itemMint,
        new anchor.BN(params.itemPrice.toString()),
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

    const ixEnsureUserCustomerConfig = await (limits.methods as any)
      .ensureUserCustomerConfig(params.customerWallet, params.buyerWallet)
      .accounts({
        feePayer: relayer.publicKey,
        userSigner: params.buyerWallet,
        userCustomerConfig,
        systemProgram: SystemProgram.programId,
      })
      .instruction();

    const ixOpen = await (bnpl.methods as any)
      .openBnplPurchase(
        params.customerWallet,
        new anchor.BN(params.itemId.toString()),
        params.itemMint,
        new anchor.BN(params.itemPrice.toString()),
        params.buyerWallet,
        new anchor.BN(params.nonce.toString())
      )
      .accounts({
        user: params.buyerWallet,
        feePayer: relayer.publicKey,
        mersoMasterProgram: ids.master,
        masterState,
        rolesState,
        bnplState,
        customerAllowedMint,
        bnplCustomerConfig: customerConfigBnpl,
        itemMint: params.itemMint,
        loan,
        usedDigest,
        limitsProgram: ids.limits,
        bnplCustomerRelation,
        customerConfig: customerConfigLimits,
        userCustomerConfig,
        systemProgram: SystemProgram.programId,
      })
      .instruction();

    const ixDepositWithdraw = await (bnpl.methods as any)
      .depositAndWithdrawPoolForBnpl(
        params.customerWallet,
        new anchor.BN(params.itemId.toString())
      )
      .accounts({
        bnpl: {
          user: params.buyerWallet,
          feePayer: relayer.publicKey,
          loan,
          mersoMasterProgram: ids.master,
          masterState,
          rolesState,
          bnplState,
          customerConfig: customerConfigBnpl,
        },
        pool: {
          feePayer: relayer.publicKey,
          bnplState,
          poolProgram: ids.pool,
          poolState,
          allowedBuyer,
          tokenMint: params.itemMint,
          tokenProgram: params.tokenProgram,
          userTokenAccount,
          poolTokenAccount,
          bnplTokenAccount,
          systemProgram: SystemProgram.programId,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        },
      })
      .instruction();

    const ixForward = await (bnpl.methods as any)
      .forwardBnplPoolPayoutToMerchant(
        params.customerWallet,
        new anchor.BN(params.itemId.toString())
      )
      .accounts({
        user: params.buyerWallet,
        feePayer: relayer.publicKey,
        loan,
        customer: params.customerWallet,
        bnplState,
        customerConfig: customerConfigBnpl,
        delegate: bnplState,
        tokenMint: params.itemMint,
        tokenProgram: params.tokenProgram,
        bnplTokenAccount,
        userTokenAccount,
        customerTokenAccount,
        systemProgram: SystemProgram.programId,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .instruction();

    const instructions = [
      ixVerify,
      ixEnsureUserCustomerConfig,
      ixOpen,
      ixDepositWithdraw,
      ixForward,
    ];

    const purchaseAltKeys = dedupePubkeys([
      SystemProgram.programId,
      ids.master,
      ids.authorization,
      ids.limits,
      ids.pool,
      ids.bnpl,
      params.tokenProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID,
      masterState,
      rolesState,
      poolState,
      bnplState,
      customerAllowedMint,
      loan,
      usedDigest,
      customerConfigBnpl,
      customerConfigLimits,
      userCustomerConfig,
      bnplCustomerRelation,
      allowedBuyer,
      params.itemMint,
      executor.publicKey,
      userTokenAccount,
      poolTokenAccount,
      bnplTokenAccount,
      customerTokenAccount,
      params.customerWallet,
    ]);

    const altAcc = await fetchLookupTable(altAddress, "finalized");
    const missing = purchaseAltKeys.filter(
      (k) => !altAcc.state.addresses.some((a) => a.equals(k))
    );
    if (missing.length > 0) {
      logger.warn(
        `ALT ${altAddress.toBase58()} sin algunas direcciones del flujo; puede fallar la compilación v0. Faltan: ${missing
          .slice(0, 5)
          .map((m) => m.toBase58())
          .join(", ")}${missing.length > 5 ? "…" : ""}`
      );
    }

    const msg = new TransactionMessage({
      payerKey: relayer.publicKey,
      recentBlockhash: blockhash,
      instructions,
    }).compileToV0Message([altAcc]);

    const tx = new VersionedTransaction(msg);
    tx.sign([relayer]);

    const transactionBase64 = Buffer.from(
      (
        tx as {
          serialize: (opts?: {
            requireAllSignatures?: boolean;
            verifySignatures?: boolean;
          }) => Uint8Array;
        }
      ).serialize({
        requireAllSignatures: false,
        verifySignatures: false,
      })
    ).toString("base64");

    const loanId = await insertLoan({
      company_id: params.companyId,
      user_id: params.userId,
      deployment_id: params.deploymentId,
      network_id: params.networkId,
      loan_pda: loan.toBase58(),
      customer_wallet: params.customerWallet.toBase58(),
      buyer_wallet: params.buyerWallet.toBase58(),
      item_id: params.itemId.toString(),
      item_mint: params.itemMint.toBase58(),
      item_price_u64: params.itemPrice.toString(),
      nonce: params.nonce.toString(),
    });

    return {
      loanId,
      loanPda: loan.toBase58(),
      usedDigestPda: usedDigest.toBase58(),
      transactionBase64,
      blockhash,
      lastValidBlockHeight,
      digestHex: digest.toString("hex"),
    };
  }

  static defaultTokenProgram(): PublicKey {
    return TOKEN_PROGRAM_ID;
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any -- métodos generados por Anchor IDL */
import * as anchor from "@coral-xyz/anchor";
import {
  Connection,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  loadBnplProgramsFromDeployment,
  type DeploymentAddresses,
} from "../config/bnpl-programs";
import { getCommitment, withRpcFallback } from "../config/solana";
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
import { replaceAccountsForLoan } from "../models/accounts.model";
import {
  assertLoanRowCompatibleForPendingBuild,
  findLoanByPdaAndNetwork,
  insertOrRefreshPendingLoanForBuild,
} from "../models/loan.model";
import {
  deleteItemSaleById,
  insertItemSalePnplPending,
  updateBnplItemSaleDraft,
} from "../models/item-sale.model";
import { HttpError } from "../middleware/errorHandler";
import {
  BnplAltAutoExtendService,
  isBnplAltAutoExtendEnabled,
} from "./BnplAltAutoExtend.service";
import {
  PurchaseFlow,
  purchaseFlowDebug,
  purchaseFlowInfo,
} from "../utils/purchase-flow-log";
import { buildBnplPurchaseAccountRows } from "../utils/purchase-flow-accounts";
import {
  buildWrapNativeSolInstructions,
  isWrappedNativeSolMint,
  readSplTokenBalanceU64FromRpc,
  wsolPaymentMetaForResponse,
} from "../utils/native-sol-wrap";
import {
  dedupePubkeys,
  fetchAltUntilKeysPresent,
  fetchLookupTable,
  keysMissingFromAlt,
} from "../utils/purchase-address-lookup-table";
import { requireBnplPurchaseAltPubkey } from "../utils/bnpl-purchase-alt-address";
import {
  BnplAltRotationService,
  isBnplAltAutoRotateEnabled,
} from "./BnplAltRotation.service";

function validateItemPriceBnpl(itemPrice: bigint): void {
  if (itemPrice <= 0n) {
    throw new HttpError(422, "itemPrice debe ser > 0", "ITEM_PRICE_BNPL_INVALID");
  }
  if (itemPrice % 8n !== 0n || itemPrice % 2n !== 0n || itemPrice % 100n !== 0n) {
    throw new HttpError(
      422,
      "itemPrice debe ser múltiplo de 8, 2 y 100 (requisito on-chain BNPL / split en pool y cuotas). " +
        "Ej. USDC con 6 decimales: 1_000_000 (=1 USDC), 2_000_000, 10_000_000…; no uses cantidades que acaben en resto respecto a 100.",
      "ITEM_PRICE_BNPL_INVALID"
    );
  }
}

/**
 * BNPL+WSOL: incluir wrap nativo en esta tx (por defecto sí).
 * `BNPL_INLINE_WSOL_WRAP=false` → prefund en ATA (422 si falta saldo; usar `POST /merso-prepare-wsol-wrap`).
 */
function bnplInlineWsolWrapInPurchaseTx(itemMint: PublicKey): boolean {
  if (!isWrappedNativeSolMint(itemMint)) return true;
  const v = process.env.BNPL_INLINE_WSOL_WRAP?.trim().toLowerCase();
  if (v === "false" || v === "0" || v === "no") return false;
  return true;
}

/**
 * Opt-in: `POST /merso-prepare-wsol-purchase` en PNPL+WSOL usa `phase=wrap` con **mitad** del itemPrice
 * y `phase=buy` incluye wrap del resto + misma tx BNPL. `merso-buy-item` sin cambios.
 */
export function bnplWsolTwoStepUxEnabled(): boolean {
  const v = process.env.BNPL_WSOL_TWO_STEP_UX?.trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes";
}

/**
 * Modo dos pasos PNPL+WSOL: activo si `BNPL_WSOL_TWO_STEP_UX` en servidor **o** si el cliente envía
 * `bnplWsolTwoStepUx: true` (o `"true"`/`"1"`/`"yes"`) en el JSON de `POST /merso-prepare-wsol-purchase`
 * (útil sin tocar Config Vars en Heroku).
 */
export function bnplWsolTwoStepUxFromRequest(
  body?: Record<string, unknown> | null
): boolean {
  if (bnplWsolTwoStepUxEnabled()) return true;
  if (!body || typeof body !== "object") return false;
  const v = body.bnplWsolTwoStepUx;
  if (v === true) return true;
  if (v === 1) return true;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    return s === "true" || s === "1" || s === "yes";
  }
  return false;
}

/** Igual que `SECONDS_PER_DAY` en `merso_limits_rwa` (ventana diaria de préstamos por comercio). */
const SECONDS_PER_DAY_MERSO_LIMITS = 86400n;

function bnToBigIntLimits(v: { toString(): string }): bigint {
  return BigInt(v.toString());
}

/**
 * Replica las comprobaciones de `add_new_loan` (merso_limits_rwa) antes de armar la tx,
 * para devolver 422 claro en lugar de fallar en simulación con `UserLoansLimitReached` / diario.
 */
async function precheckMersoLimitsForBnplPurchase(params: {
  connection: Connection;
  limits: anchor.Program;
  limitsProgramId: PublicKey;
  customerConfigPda: PublicKey;
  userCustomerConfigPda: PublicKey;
  customerWallet: PublicKey;
  buyerWallet: PublicKey;
}): Promise<void> {
  const {
    connection,
    limits,
    limitsProgramId,
    customerConfigPda,
    userCustomerConfigPda,
    customerWallet,
    buyerWallet,
  } = params;
  const commitment = getCommitment();

  const ccInfo = await connection.getAccountInfo(customerConfigPda, commitment);
  if (!ccInfo || !ccInfo.owner.equals(limitsProgramId)) {
    throw new HttpError(
      422,
      `No existe customer_config de límites para el comercio ${customerWallet.toBase58()} ` +
        `(PDA ${customerConfigPda.toBase58()}). Configura límites con set-customer-and-user-loans-limit o el preconfig.`,
      "LIMITS_CUSTOMER_CONFIG_MISSING"
    );
  }

  const customerCfg = await (limits.account as any).customerConfig.fetch(
    customerConfigPda
  );

  const now = BigInt(Math.floor(Date.now() / 1000));
  let currentDaily = bnToBigIntLimits(customerCfg.currentCustomerLoans);
  const lastRenewal = bnToBigIntLimits(customerCfg.lastTimeRenewalCustomerLoans);
  if (now - lastRenewal > SECONDS_PER_DAY_MERSO_LIMITS) {
    currentDaily = 0n;
  }
  const maxDaily = bnToBigIntLimits(customerCfg.customerMaxDailyLoans);
  if (currentDaily >= maxDaily) {
    throw new HttpError(
      422,
      "Límite superado — tipo: diario del comercio (merso_limits_rwa). " +
        `En la ventana de 24 h ya no se pueden abrir más préstamos BNPL para este comercio: uso ${currentDaily}/${maxDaily} ` +
        `(customer_max_daily_loans). Espera a que venza la ventana o sube el tope con los scripts de merso_limits_rwa.`,
      "BNPL_CUSTOMER_DAILY_LOANS_REACHED"
    );
  }

  const customerUserLoansCap = bnToBigIntLimits(customerCfg.customerUserLoans);

  const ucInfo = await connection.getAccountInfo(userCustomerConfigPda, commitment);
  if (!ucInfo) {
    if (customerUserLoansCap === 0n) {
      throw new HttpError(
        422,
        "Configuración de límite por préstamos de usuario inválida (merso_limits_rwa): customer_user_loans es 0; " +
          "no puede haber préstamos BNPL por comprador. Define un tope > 0 con set-customer-and-user-loans-limit o modify.",
        "BNPL_USER_LOANS_CAP_ZERO"
      );
    }
    return;
  }
  if (!ucInfo.owner.equals(limitsProgramId)) {
    throw new HttpError(
      422,
      `La cuenta user_customer_config (${userCustomerConfigPda.toBase58()}) no pertenece al programa limits esperado.`,
      "LIMITS_USER_CUSTOMER_CONFIG_INVALID_OWNER"
    );
  }

  const userCfg = await (limits.account as any).userCustomerConfig.fetch(
    userCustomerConfigPda
  );
  const specific = bnToBigIntLimits(userCfg.specificUserLoans);
  const currentUser = bnToBigIntLimits(userCfg.currentUserLoans);
  const effectiveCap = specific === 0n ? customerUserLoansCap : specific;
  if (effectiveCap === 0n) {
    const campo = specific === 0n ? "customer_user_loans" : "specific_user_loans";
    throw new HttpError(
      422,
      `Límite por préstamos simultáneos del comprador (merso_limits_rwa): el tope efectivo es 0 (${campo}). ` +
        "Ajusta customer_user_loans o specific_user_loans a un valor > 0.",
      "BNPL_USER_LOANS_CAP_ZERO"
    );
  }
  if (currentUser >= effectiveCap) {
    const origenTope =
      specific === 0n
        ? "customer_user_loans (límite genérico por comprador)"
        : "specific_user_loans (límite particular de este comprador)";
    throw new HttpError(
      422,
      "Límite superado — tipo: préstamos simultáneos por comprador (merso_limits_rwa). " +
        `Este comprador ya tiene el máximo de préstamos BNPL activos permitidos para el comercio: uso ${currentUser}/${effectiveCap} ` +
        `(${origenTope}; wallet ${buyerWallet.toBase58()}). Paga o liquida préstamos, o sube el tope en merso_limits_rwa.`,
      "BNPL_USER_LOANS_LIMIT_REACHED"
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
  /**
   * Solo mint WSOL: fuerza BNPL **sin** wrap nativo en esta tx (fase `buy` de
   * `POST /merso-prepare-wsol-purchase`). Ignora `BNPL_INLINE_WSOL_WRAP`; exige ATA prefunded.
   */
  wsolPhasedBuyWithoutNativeWrap?: boolean;
};

export type BuildBnplPurchaseResult = {
  loanId: string;
  itemSaleId: string;
  loanPda: string;
  usedDigestPda: string;
  transactionBase64: string;
  blockhash: string;
  lastValidBlockHeight: number;
  digestHex: string;
  /**
   * Si true, en este mismo request la API extendió la ALT on-chain: el cliente debe
   * enviar con `skipPreflight` (evita simulación con vista desfasada de la ALT). Compra sigue siendo 1 tx v0.
   */
  didAutoExtendAlt: boolean;
};

export class BnplPurchaseService {
  /**
   * Construye la VersionedTransaction v0+ALT (verify_authorization → ensure user config → open_bnpl → pool leg).
   * Solo firma el **relayer** (fee payer); el comprador debe firmar en cliente y enviar.
   *
   * Mint WSOL: por defecto se incluye wrap nativo en esta tx. Modo prefund (wrap 0 aquí):
   * `BNPL_INLINE_WSOL_WRAP=false` — exige WSOL en el ATA (`POST /merso-prepare-wsol-wrap`) o 422 `BNPL_WSOL_PREFUND_REQUIRED`.
   * `wsolPhasedBuyWithoutNativeWrap` (p. ej. `POST /merso-prepare-wsol-purchase` phase=buy) fuerza sin wrap aunque INLINE=true.
   */
  static async buildPurchaseTransactionV0(
    params: BuildBnplPurchaseParams
  ): Promise<BuildBnplPurchaseResult> {
    validateItemPriceBnpl(params.itemPrice);

    purchaseFlowInfo(
      "Inicio construcción tx v0 BNPL",
      PurchaseFlow.BNPL,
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

    const altStr = await requireBnplPurchaseAltPubkey(params.networkId);
    let altAddress = new PublicKey(altStr);

    const relayer = loadRelayerKeypair();
    const executor = loadExecutorKeypair();
    const connection = await withRpcFallback(async (c) => {
      await c.getVersion();
      return c;
    });

    const progs = loadBnplProgramsFromDeployment(params.deployment, connection);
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
    /** Leg pool BNPL: `AllowedBuyer.buyer` on-chain es `bnpl_state`, no la wallet del usuario (ver deposit_and_withdraw_pool_for_bnpl). */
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

    const customerAllowedMintInfo = await connection.getAccountInfo(
      customerAllowedMint,
      getCommitment()
    );
    if (!customerAllowedMintInfo || !customerAllowedMintInfo.owner.equals(ids.bnpl)) {
      throw new HttpError(
        422,
        `Falta registrar el mint para BNPL: no existe customer_allowed_mint para comercio ${params.customerWallet.toBase58()} ` +
          `y mint ${params.itemMint.toBase58()} (PDA ${customerAllowedMint.toBase58()}). ` +
          `En devnet: npx ts-node scripts/test/merso_bnpl_rwa/add-customer-allowed-mint.ts, o npm run rwa:preconfig-purchase-e2e.`,
        "BNPL_CUSTOMER_ALLOWED_MINT_MISSING"
      );
    }

    await precheckMersoLimitsForBnplPurchase({
      connection,
      limits,
      limitsProgramId: ids.limits,
      customerConfigPda: customerConfigLimits,
      userCustomerConfigPda: userCustomerConfig,
      customerWallet: params.customerWallet,
      buyerWallet: params.buyerWallet,
    });

    purchaseFlowInfo(
      "Prechecks on-chain OK (relación limits + customer_allowed_mint + cupos préstamo)",
      PurchaseFlow.BNPL,
      "prechecks_ok",
      {
        bnpl_customer_relation: bnplCustomerRelation.toBase58(),
        customer_allowed_mint: customerAllowedMint.toBase58(),
        customer_config_limits: customerConfigLimits.toBase58(),
        user_customer_config: userCustomerConfig.toBase58(),
      }
    );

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

    const userAtaInfo = await connection.getAccountInfo(
      userTokenAccount,
      getCommitment()
    );
    const userAtaOk =
      userAtaInfo !== null &&
      userAtaInfo.owner.equals(params.tokenProgram) &&
      userAtaInfo.data.length >= 165;
    const userAtaCreateIxs: TransactionInstruction[] = [];
    if (!userAtaOk) {
      userAtaCreateIxs.push(
        createAssociatedTokenAccountIdempotentInstruction(
          relayer.publicKey,
          userTokenAccount,
          params.buyerWallet,
          params.itemMint,
          params.tokenProgram,
          ASSOCIATED_TOKEN_PROGRAM_ID
        )
      );
    }
    const wrappedBeforePurchase = await readSplTokenBalanceU64FromRpc(
      connection,
      userTokenAccount,
      getCommitment()
    );
    const phasedWsolBuy =
      params.wsolPhasedBuyWithoutNativeWrap === true &&
      isWrappedNativeSolMint(params.itemMint);
    const bnplPrefundMode =
      isWrappedNativeSolMint(params.itemMint) &&
      !bnplInlineWsolWrapInPurchaseTx(params.itemMint);
    const bnplSkipNativeWrapEnv =
      String(process.env.BNPL_SKIP_NATIVE_WRAP || "").toLowerCase() === "true";
    const skipBnplNativeWrap =
      bnplSkipNativeWrapEnv || phasedWsolBuy || bnplPrefundMode;
    if (
      (bnplPrefundMode || phasedWsolBuy) &&
      wrappedBeforePurchase < params.itemPrice
    ) {
      const phasedHint = phasedWsolBuy
        ? `Primero POST /merso-prepare-wsol-purchase: phase=wrap (mitad con modo dos pasos), phase=wrap_topup hasta itemPrice, luego phase=buy. O POST /merso-prepare-wsol-wrap con needAtLeastWsolLamports=itemPrice. `
        : `Usa POST /merso-prepare-wsol-wrap con needAtLeastWsolLamports igual al itemPrice, o activa BNPL_INLINE_WSOL_WRAP=true en el servidor para incluir el wrap en esta misma firma. `;
      throw new HttpError(
        422,
        `BNPL con WSOL (sin wrap en esta transacción): el ATA del comprador debe tener al menos itemPrice ` +
          `(${params.itemPrice.toString()} lamports) en WSOL antes de esta firma. ` +
          phasedHint,
        "BNPL_WSOL_PREFUND_REQUIRED"
      );
    }
    const wrapRes = buildWrapNativeSolInstructions({
      buyerWallet: params.buyerWallet,
      userTokenAccount,
      itemMint: params.itemMint,
      tokenProgram: params.tokenProgram,
      /**
       * BNPL+WSOL en **una sola transacción** (orden API: wrap → deposit → forward):
       * `deposit_and_withdraw_pool_for_bnpl` solo exige `ATA >= item_price/2` antes del CPI,
       * pero en la **misma tx** `forward_bnpl_pool_payout_to_merchant` hace `approve` por
       * `4 × split_payment` (= `item_price/2` con `split_payment = item_price/8`).
       * Tras enviar la mitad al pool el ATA queda con `item_price/2`; el `approve` necesita
       * ese saldo restante, así que el ATA debe llevar **al menos `item_price` completo**
       * **antes** del depósito → el wrap (o prefund) debe cubrir el **100 %** del ítem aquí.
       * El otro 50 % «económico» no se cobra dos veces: queda delegado para `pay_rwa_portion` en cuotas.
       * Bajar esto a `item_price/2` rompe la firma salvo rediseño on-chain (p. ej. varias tx o approve distinto).
       */
      requiredWrappedLamports: params.itemPrice,
      currentWrappedLamports: wrappedBeforePurchase,
      skipWrap: skipBnplNativeWrap,
    });
    const wrapNativeSolIxs = wrapRes.instructions;
    if (userAtaCreateIxs.length > 0 || wrapRes.wrapLamports > 0n) {
      purchaseFlowInfo(
        "BNPL: ATA usuario y/o ajuste SOL en ATA antes de deposit_and_withdraw_pool",
        PurchaseFlow.BNPL,
        "bnpl_user_ata_wrap",
        {
          user_ata: userTokenAccount.toBase58(),
          ata_create_ixs: userAtaCreateIxs.length,
          wrap_lamports: wrapRes.wrapLamports.toString(),
        }
      );
    }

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
      ...userAtaCreateIxs,
      ...wrapNativeSolIxs,
      ixDepositWithdraw,
      ixForward,
    ];

    purchaseFlowDebug(
      "Instrucciones compiladas (orden: verify → ensure_user_config → open_bnpl → [ata user] → [ajuste SOL→ATA si aplica] → deposit_withdraw_pool → forward_payout)",
      PurchaseFlow.BNPL,
      "instructions_ready",
      {
        instruction_count: instructions.length,
        loan_pda: loan.toBase58(),
        allowed_buyer_pda: allowedBuyer.toBase58(),
        pool_state: poolState.toBase58(),
        bnpl_state: bnplState.toBase58(),
        token_program: params.tokenProgram.toBase58(),
      }
    );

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

    /** `used_digest` es distinto en cada compra (nonce/precio); no puede estar precargado en la ALT. */
    const keysRequiredInAlt = purchaseAltKeys.filter((k) => !k.equals(usedDigest));

    let didAutoExtendAlt = false;
    let altAcc = await fetchLookupTable(altAddress, connection);
    let missing = keysMissingFromAlt(keysRequiredInAlt, altAcc.state.addresses);

    purchaseFlowInfo("ALT BNPL comprobada", PurchaseFlow.BNPL, "alt_checked", {
      alt: altAddress.toBase58(),
      keys_required_in_alt: keysRequiredInAlt.length,
      missing_count: missing.length,
    });

    if (missing.length > 0 && isBnplAltAutoExtendEnabled()) {
      didAutoExtendAlt = true;
      purchaseFlowInfo(
        "Faltan direcciones en ALT; auto-extend (misma cuenta ALT, no se crea otra)",
        PurchaseFlow.BNPL,
        "alt_auto_extend_invoke",
        {
          alt_address: altAddress.toBase58(),
          note:
            "AddressLookupTableProgram.extendLookupTable añade filas a BNPL_PURCHASE_ALT_ADDRESS; " +
            "la API devolverá recommendedSkipPreflight=true para que el cliente envíe sin simular (1 tx v0 automática). " +
            "Opcional: pre-ampliar la ALT para menor latencia.",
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
            "ALT BNPL llena; rotación automática (nueva cuenta ALT + puntero en BD)",
            PurchaseFlow.BNPL,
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
      altAcc = await fetchAltUntilKeysPresent(
        altAddress,
        keysRequiredInAlt,
        connection
      );
      missing = keysMissingFromAlt(keysRequiredInAlt, altAcc.state.addresses);
    }

    if (missing.length > 0) {
      const list = missing.map((m) => m.toBase58()).join("\n");
      throw new HttpError(
        422,
        `BNPL_PURCHASE_ALT_ADDRESS no incluye cuentas del flujo (sin ellas la tx v0 supera el límite de tamaño). ` +
          `Faltan ${missing.length} dirección(es). ` +
          (isBnplAltAutoExtendEnabled()
            ? "Tras el auto-extend siguen faltando entradas (revisa RPC o autoridad). "
            : "Amplía la ALT manualmente o activa BNPL_ALT_AUTO_EXTEND=true + BNPL_ALT_AUTHORITY_KEYPAIR_PATH. ") +
          `Manual: npx ts-node scripts/test/merso_bnpl_rwa/create-extend-alt-purchase-flow.ts alt-authority ${altAddress.toBase58()} … extend flow …\n` +
          `Cuentas faltantes:\n${list}`,
        "BNPL_ALT_INCOMPLETE"
      );
    }

    purchaseFlowInfo("ALT lista para compilar v0", PurchaseFlow.BNPL, "alt_ready", {
      alt: altAddress.toBase58(),
    });

    /**
     * Escribir en BD **antes** de fijar blockhash: en Heroku/RDS esas queries pueden tardar
     * varios segundos; si compilamos la v0 antes, el cliente recibe una tx ya cercana a
     * expirar (block height exceeded).
     */
    const loanPdaStr = loan.toBase58();
    const totalPriceToken = Number(params.itemPrice);
    const existingLoan = await findLoanByPdaAndNetwork(loanPdaStr, params.networkId);
    if (existingLoan) {
      assertLoanRowCompatibleForPendingBuild(existingLoan, {
        company_id: params.companyId,
        user_id: params.userId,
        deployment_id: params.deploymentId,
        network_id: params.networkId,
        loan_pda: loanPdaStr,
        customer_wallet: params.customerWallet.toBase58(),
        buyer_wallet: params.buyerWallet.toBase58(),
        item_id: params.itemId.toString(),
        item_mint: params.itemMint.toBase58(),
        item_price_u64: params.itemPrice.toString(),
        nonce: params.nonce.toString(),
      });
    }

    let itemSaleId: string;
    if (existingLoan?.item_sale_id) {
      await updateBnplItemSaleDraft(existingLoan.item_sale_id, {
        user_id: params.userId,
        deployment_id: params.deploymentId,
        total_price_token: totalPriceToken,
        status: "tx_built",
      });
      itemSaleId = existingLoan.item_sale_id;
    } else {
      itemSaleId = await insertItemSalePnplPending({
        user_id: params.userId,
        company_id: params.companyId,
        deployment_id: params.deploymentId,
        item_id: params.itemId.toString(),
        total_price_token: totalPriceToken,
        status: "tx_built",
      });
    }

    let loanId: string;
    try {
      loanId = await insertOrRefreshPendingLoanForBuild({
        company_id: params.companyId,
        user_id: params.userId,
        deployment_id: params.deploymentId,
        network_id: params.networkId,
        loan_pda: loanPdaStr,
        customer_wallet: params.customerWallet.toBase58(),
        buyer_wallet: params.buyerWallet.toBase58(),
        item_id: params.itemId.toString(),
        item_mint: params.itemMint.toBase58(),
        item_price_u64: params.itemPrice.toString(),
        nonce: params.nonce.toString(),
        item_sale_id: itemSaleId,
      });
    } catch (e) {
      if (!existingLoan) {
        await deleteItemSaleById(itemSaleId);
      }
      throw e;
    }

    await replaceAccountsForLoan(
      loanId,
      params.networkId,
      buildBnplPurchaseAccountRows({
        ids,
        tokenProgram: params.tokenProgram,
        masterState,
        rolesState,
        poolState,
        bnplState,
        loan,
        usedDigest,
        customerAllowedMint,
        customerConfigBnpl,
        customerConfigLimits,
        userCustomerConfig,
        bnplCustomerRelation,
        allowedBuyer,
        itemMint: params.itemMint,
        executor: executor.publicKey,
        relayer: relayer.publicKey,
        buyerWallet: params.buyerWallet,
        customerWallet: params.customerWallet,
        userTokenAccount,
        poolTokenAccount,
        bnplTokenAccount,
        customerTokenAccount,
        altAddress,
      })
    );

    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash(
      getCommitment()
    );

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

    purchaseFlowInfo(
      "Tx v0 firmada por relayer; fila loans lista para firma del comprador",
      PurchaseFlow.BNPL,
      "tx_built_response",
      {
        loan_id: loanId,
        item_sale_id: itemSaleId,
        loan_pda: loan.toBase58(),
        used_digest_pda: usedDigest.toBase58(),
        blockhash: blockhash.slice(0, 16) + "…",
        did_auto_extend_alt: didAutoExtendAlt,
        recommended_skip_preflight: didAutoExtendAlt,
      }
    );

    const wsolMeta = wsolPaymentMetaForResponse({
      itemMint: params.itemMint,
      itemPriceLamports: params.itemPrice,
      wrapLamports: wrapRes.wrapLamports,
      existingWrappedLamports: wrapRes.currentWrappedLamports,
      nativeWrapSkipped: skipBnplNativeWrap,
      flow: "PNPL",
      bnplNativeWrapSkipReason: skipBnplNativeWrap
        ? bnplSkipNativeWrapEnv
          ? "skip_env"
          : phasedWsolBuy
          ? "phased"
          : "prefund"
        : undefined,
    });
    if (wsolMeta) {
      purchaseFlowDebug(
        "WSOL meta (solo logs servidor; no se expone en JSON /merso-buy-item)",
        PurchaseFlow.BNPL,
        "wsol_meta_internal",
        wsolMeta as unknown as Record<string, string>
      );
    }

    return {
      loanId,
      itemSaleId,
      loanPda: loan.toBase58(),
      usedDigestPda: usedDigest.toBase58(),
      transactionBase64,
      blockhash,
      lastValidBlockHeight,
      digestHex: digest.toString("hex"),
      didAutoExtendAlt,
    };
  }

  static defaultTokenProgram(): PublicKey {
    return TOKEN_PROGRAM_ID;
  }
}

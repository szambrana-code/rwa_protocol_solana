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
  readTokenAccountAmountOrZero,
} from "../utils/native-sol-wrap";
import {
  dedupePubkeys,
  fetchAltUntilKeysPresent,
  fetchLookupTable,
  keysMissingFromAlt,
} from "../utils/purchase-address-lookup-table";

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

/** Si true: en compra BNPL con WSOL no se incluye wrap en la tx de compra; el comprador debe tener ya ≥ itemPrice wrapped (p. ej. vía `POST /merso-bnpl-prefund-wsol-wrap`). Así la wallet solo mueve ~50% al pool en la firma de compra. */
function bnplRequirePrefundedWsolEnabled(): boolean {
  const v = process.env.BNPL_REQUIRE_PREFUNDED_WSOL?.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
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

    const altStr = process.env.BNPL_PURCHASE_ALT_ADDRESS?.trim();
    if (!altStr) {
      throw new Error(
        "Define BNPL_PURCHASE_ALT_ADDRESS (ALT extendida con las cuentas del flujo; ver scripts create-extend-alt-purchase-flow)."
      );
    }
    const altAddress = new PublicKey(altStr);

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

    try {
      const st = await (bnpl.account as any).bnplState.fetch(bnplState);
      if (Boolean(st.isStopped)) {
        throw new HttpError(
          422,
          "BNPL en pausa on-chain (`bnpl_state.is_stopped = true`). En cadena la compra suele fallar en `deposit_and_withdraw_pool` con **Custom 6003** (código `Stopped` de merso_bnpl_rwa). " +
            "Despausa con `npx ts-node scripts/test/merso_bnpl_rwa/set-pause.ts false` (ANCHOR_WALLET o SIGNER_WALLET = owner o admin del master). " +
            "Si `is_stopped` es false y sigues viendo 6003 en esa instrucción, suele ser **merso_pool_rwa::TransferFailed** (mismo número 6003 en otro programa): saldo/ATA WSOL, vault pool o mint.",
          "BNPL_STOPPED_ON_CHAIN"
        );
      }
    } catch (e) {
      if (e instanceof HttpError) {
        throw e;
      }
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(
        `No se pudo leer bnpl_state (${bnplState.toBase58()}, programa BNPL ${ids.bnpl.toBase58()}): ${msg}. ` +
          "Comprueba que la RPC y `deployments.bnpl_address` coinciden con la red donde compras."
      );
    }
    purchaseFlowInfo(
      "BNPL activo (bnpl_state.is_stopped=false)",
      PurchaseFlow.BNPL,
      "bnpl_not_stopped",
      {
        bnpl_state: bnplState.toBase58(),
        bnpl_program: ids.bnpl.toBase58(),
      }
    );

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
    const skipBnplNativeWrap =
      String(process.env.BNPL_SKIP_NATIVE_WRAP || "").toLowerCase() === "true";
    const wrappedBeforePurchase = readTokenAccountAmountOrZero(
      userTokenAccount,
      userAtaOk ? userAtaInfo : null,
      params.tokenProgram
    );
    const requirePrefundedWsol =
      bnplRequirePrefundedWsolEnabled() && isWrappedNativeSolMint(params.itemMint);
    if (requirePrefundedWsol && wrappedBeforePurchase < params.itemPrice) {
      throw new HttpError(
        422,
        `BNPL con WSOL (modo BNPL_REQUIRE_PREFUNDED_WSOL): el comprador debe tener al menos itemPrice ` +
          `(${params.itemPrice.toString()} lamports) en su ATA WSOL antes de pedir la transacción de compra. ` +
          `Así la firma de compra solo mueve el ~50% al pool (el wrap completo va en otra tx). ` +
          `Paso previo: POST /merso-bnpl-prefund-wsol-wrap con el mismo itemPrice y userAddress, firma y confirma; ` +
          `luego vuelve a llamar a POST /merso-buy-item en modo PNPL.`,
        "BNPL_WSOL_PREFUND_REQUIRED"
      );
    }
    const wrapRes = buildWrapNativeSolInstructions({
      buyerWallet: params.buyerWallet,
      userTokenAccount,
      itemMint: params.itemMint,
      tokenProgram: params.tokenProgram,
      /** Tras deposit (50%) el forward hace approve del otro 50%: hace falta item_price entero en la ATA. */
      requiredWrappedLamports: params.itemPrice,
      currentWrappedLamports: wrappedBeforePurchase,
      skipWrap: skipBnplNativeWrap || requirePrefundedWsol,
    });
    const wrapNativeSolIxs = wrapRes.instructions;

    if (wrapRes.wrapLamports > 0n) {
      if (wrapRes.wrapLamports > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error("itemPrice demasiado grande para comprobar saldo nativo BNPL");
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
          `BNPL (mint WSOL): la wallet del comprador no tiene suficientes lamports **nativos** para el wrap (y dejar rent-exempt la cuenta del sistema): ` +
            `balance ${nativeLamports}, necesarios al menos ${needWrap} (wrap) + ${minWalletRent} (mínimo cuenta). ` +
            "El relayer paga la comisión de la transacción, pero el `SystemProgram.transfer` del wrap sale del comprador. " +
            `Recarga SOL nativo en ${params.buyerWallet.toBase58()}. Si esta comprobación pasa y la tx sigue fallando con Custom 6003, suele ser **pool** TransferFailed (mismo código numérico que BNPL Stopped en otro programa), no pausa BNPL.`,
          "BNPL_NATIVE_INSUFFICIENT_FOR_WRAP"
        );
      }
    }

    if (userAtaCreateIxs.length > 0 || wrapRes.wrapLamports > 0n) {
      purchaseFlowInfo(
        "BNPL WSOL: ATA usuario y/o wrap nativo antes de deposit_and_withdraw_pool",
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
      "Instrucciones compiladas (orden: verify → ensure_user_config → open_bnpl → [ata user] → [wrap WSOL] → deposit_withdraw_pool → forward_payout)",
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
      await BnplAltAutoExtendService.ensureAddressesOnAlt({
        altAddress,
        missing,
      });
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

  /**
   * Tx v0 (fee payer = relayer) solo: ATA WSOL idempotente + wrap nativo hasta `itemPrice`.
   * Firma el comprador. Usar antes de `buildPurchaseTransactionV0` cuando `BNPL_REQUIRE_PREFUNDED_WSOL`
   * está activo para que la tx de compra no incluya el wrap (la wallet solo muestra ~50% al pool).
   */
  static async buildBnplWsolPrefundWrapTransactionV0(params: {
    buyerWallet: PublicKey;
    itemMint: PublicKey;
    itemPrice: bigint;
    tokenProgram: PublicKey;
  }): Promise<{
    transactionBase64: string;
    blockhash: string;
    lastValidBlockHeight: number;
  }> {
    if (!isWrappedNativeSolMint(params.itemMint)) {
      throw new HttpError(
        400,
        "prefund-wsol-wrap solo aplica a mint SOL envuelto (NATIVE_MINT / NATIVE_MINT_2022).",
        "BNPL_PREFUND_NOT_WSOL"
      );
    }
    validateItemPriceBnpl(params.itemPrice);
    const connection = await withRpcFallback(async (c) => {
      await c.getVersion();
      return c;
    });
    const relayer = loadRelayerKeypair();
    const userTokenAccount = getAssociatedTokenAddressSync(
      params.itemMint,
      params.buyerWallet,
      false,
      params.tokenProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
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
    const wrapped = readTokenAccountAmountOrZero(
      userTokenAccount,
      userAtaOk ? userAtaInfo : null,
      params.tokenProgram
    );
    const wrapRes = buildWrapNativeSolInstructions({
      buyerWallet: params.buyerWallet,
      userTokenAccount,
      itemMint: params.itemMint,
      tokenProgram: params.tokenProgram,
      requiredWrappedLamports: params.itemPrice,
      currentWrappedLamports: wrapped,
      skipWrap: false,
    });
    if (wrapRes.wrapLamports <= 0n) {
      throw new HttpError(
        422,
        "El ATA ya tiene al menos itemPrice en WSOL; no hace falta prefund.",
        "BNPL_WSOL_PREFUND_UNNECESSARY"
      );
    }
    if (wrapRes.wrapLamports > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("itemPrice demasiado grande para wrap en prefund");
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
        `WSOL prefund: saldo nativo insuficiente para wrap (${nativeLamports} lamports). Necesarios al menos ${needWrap} + ${minWalletRent} (rent mínima).`,
        "BNPL_NATIVE_INSUFFICIENT_FOR_WRAP"
      );
    }
    const instructions = [...userAtaCreateIxs, ...wrapRes.instructions];
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash(
      getCommitment()
    );
    const msg = new TransactionMessage({
      payerKey: relayer.publicKey,
      recentBlockhash: blockhash,
      instructions,
    }).compileToV0Message([]);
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
      "Prefund WSOL: tx v0 (ATA + wrap), firma comprador",
      PurchaseFlow.BNPL,
      "wsol_prefund_built",
      {
        buyer: params.buyerWallet.toBase58(),
        wrap_lamports: wrapRes.wrapLamports.toString(),
      }
    );
    return { transactionBase64, blockhash, lastValidBlockHeight };
  }

  static defaultTokenProgram(): PublicKey {
    return TOKEN_PROGRAM_ID;
  }
}

#!/usr/bin/env ts-node
/**
 * Adaptación del flujo Ethereum `scripts/payPortionRWA.ts` al protocolo RWA Solana.
 *
 * Recorre deployments → compañías por `default_network_id` → préstamos `status = 'in_progress'`
 * y ejecuta `pay_rwa_portion_automatic` (executor = wallet Anchor, paridad relayer/cron).
 *
 * On-chain el programa ya registra impagos y liquida tras MAX_UNPAYMENTS (no hace falta
 * llamar `add_unpayment_rwa` aparte como en Solidity tras fallo de transfer).
 *
 * Requisitos: DATABASE_URL (api/.env o raíz), ANCHOR_PROVIDER_URL, ANCHOR_WALLET (o env de scripts),
 * MERSO_*_PROGRAM_ID alineados al despliegue. Opcional: PAY_PORTION_SEND_EMAILS=1 (SMTP en api/.env).
 *
 * **Rol Executor (obligatorio):** `pay_rwa_portion_automatic` exige que `fee_payer` (= pubkey de
 * `ANCHOR_WALLET` / `getScriptProvider`) esté en la lista **executors** de `roles_state` del
 * programa master (`assert_role_only` → `MersoError::Unauthorized` en common/src/helpers.rs:82).
 * No basta con que la compra BNPL delegue el SPL al PDA `bnpl_state`: eso ya lo hace
 * `forward_bnpl_pool_payout_to_merchant` en la tx de compra. Si ves `Unauthorized` / 6000 aquí,
 * registra esta wallet como executor (governance master) o ejecuta el batch con
 * `ANCHOR_WALLET=wallets/devnet/roles/executor.json` (o la keypair que sí esté en `roles_state`).
 * Soporta mints SPL legacy y Token-2022 (ATA derivada según el owner on-chain del mint).
 * Tras cada cuota OK: `loan_transactions` (tx_kind `bnpl_portion_pay`), fila en `transactions`
 * y avance de `current_payments` en `item_sales` si hay `item_sale_id`.
 *
 * Uso: npx ts-node scripts/payments/pay-portion-rwa-batch.ts
 */

import * as dotenv from "dotenv";
import * as path from "path";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { fetchTokenProgramForMint } from "../../api/src/utils/upfront-helpers";
import {
  connectDatabase,
  closeDatabasePool,
} from "../../api/src/config/database";
import { listAllDeployments } from "../../api/src/models/deployment.model";
import {
  listCompaniesByNetworkId,
  getCompanyById,
} from "../../api/src/models/company.model";
import {
  insertLoanTransactionIfNew,
  listConfirmedLoansByCompany,
  type LoanRow,
} from "../../api/src/models/loan.model";
import { recordBnplPortionTxOnItemSale } from "../../api/src/models/item-sale.model";
import { getUserEmailForNotification } from "../../api/src/models/user.model";
import type * as anchor from "@coral-xyz/anchor";
import { getScriptProvider } from "../test/utils/provider";
import {
  getMersoBnplRwaProgram,
  getMersoMasterRwaProgram,
  getMersoPoolRwaProgram,
} from "../test/utils/program";
import {
  bn,
  deriveBnplContext,
  deriveTokenAccounts,
  parseU64,
} from "../test/merso_bnpl_rwa/common";

const ROOT = path.join(__dirname, "../..");

function loadEnv(): void {
  dotenv.config({ path: path.join(ROOT, "api", ".env") });
  dotenv.config({ path: path.join(ROOT, ".env") });
  dotenv.config({ path: path.join(ROOT, ".env.local") });
}

function errText(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

/** Logs Anchor / RPC con fragmento útil */
function errLogs(e: unknown): string {
  const o = e as { logs?: string[] };
  if (o?.logs?.length) {
    return o.logs.slice(-8).join("\n");
  }
  return "";
}

async function maybeSendInstallmentEmail(params: {
  companyId: string;
  loan: LoanRow;
  installmentsRemaining: number;
  completed: boolean;
}): Promise<void> {
  if (process.env.PAY_PORTION_SEND_EMAILS !== "1") return;
  const company = await getCompanyById(params.companyId);
  if (!company) return;
  const to = await getUserEmailForNotification(
    params.companyId,
    params.loan.user_id
  );
  if (!to) return;
  const { EmailService } = await import("../../api/src/services/Email.service");
  const remainingNote = params.completed
    ? "Préstamo completado (última cuota u obligación cerrada on-chain)."
    : `Quedan ${params.installmentsRemaining} cuota(s) programada(s).`;
  await EmailService.sendInstallmentPaymentReceived({
    toEmail: to,
    companyName: company.name,
    itemId: params.loan.item_id,
    paymentLabel: params.completed ? "Cuota final / cierre" : "Cuota BNPL",
    remainingNote,
  });
}

async function payPortionForLoan(
  provider: anchor.AnchorProvider,
  loan: LoanRow,
  companyName: string
): Promise<void> {
  if (
    !process.env.MERSO_LIMITS_RWA_PROGRAM_ID ||
    !process.env.MERSO_POOL_RWA_PROGRAM_ID
  ) {
    throw new Error(
      "MERSO_LIMITS_RWA_PROGRAM_ID y MERSO_POOL_RWA_PROGRAM_ID requeridos"
    );
  }

  const customer = new PublicKey(loan.customer_wallet);
  const borrower = new PublicKey(loan.buyer_wallet);
  const itemId = parseU64("item_id", loan.item_id);
  const itemMint = new PublicKey(loan.item_mint);

  const bnpl = getMersoBnplRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const pool = getMersoPoolRwaProgram(provider);
  const limitsProgramId = new PublicKey(
    process.env.MERSO_LIMITS_RWA_PROGRAM_ID
  );

  const c = deriveBnplContext({
    bnplProgramId: bnpl.programId,
    masterProgramId: master.programId,
    limitsProgramId,
    poolProgramId: pool.programId,
    customerWallet: customer,
    userWallet: borrower,
    itemMint,
    itemId,
  });

  const accInfo = await provider.connection.getAccountInfo(c.loan);
  if (!accInfo) {
    console.log(
      `   [skip] Sin cuenta préstamo on-chain loan=${c.loan
        .toBase58()
        .slice(0, 8)}…`
    );
    return;
  }

  let onChain: {
    completed: boolean;
    installmentsRemaining: number;
    unpaymentNumber: number;
  };
  try {
    const raw = await (bnpl.account as any).bnplLoan.fetch(c.loan);
    onChain = {
      completed: raw.completed,
      installmentsRemaining: Number(raw.installmentsRemaining),
      unpaymentNumber: Number(raw.unpaymentNumber),
    };
  } catch {
    console.log(`   [skip] No se pudo leer BnplLoan ${c.loan.toBase58()}`);
    return;
  }

  if (onChain.completed) {
    console.log(
      `   [skip] Préstamo ya completado item_id=${
        loan.item_id
      } buyer=${loan.buyer_wallet.slice(0, 8)}…`
    );
    return;
  }

  if (!onChain.installmentsRemaining) {
    console.log(`   [skip] Sin cuotas restantes item_id=${loan.item_id}`);
    return;
  }

  let tokenProgram: PublicKey;
  try {
    tokenProgram = await fetchTokenProgramForMint(
      provider.connection,
      itemMint
    );
  } catch (e) {
    console.log(
      `   [skip] item_id=${
        loan.item_id
      }: no se pudo resolver programa del mint: ${errText(e)}`
    );
    return;
  }

  const t = deriveTokenAccounts({
    tokenMint: itemMint,
    user: borrower,
    customer,
    bnplState: c.bnplState,
    poolState: c.poolState,
    tokenProgram,
  });

  const tokenKind = tokenProgram.equals(TOKEN_2022_PROGRAM_ID)
    ? "token-2022"
    : "legacy";

  console.log(
    `   → pay_rwa_portion_automatic company=${companyName} item=${
      loan.item_id
    } buyer=${borrower.toBase58().slice(0, 8)}… mint=${tokenKind}`
  );

  try {
    const tx = await (bnpl.methods as any)
      .payRwaPortionAutomatic(customer, borrower, bn(itemId), itemMint)
      .accounts({
        feePayer: provider.wallet.publicKey,
        mersoMasterProgram: master.programId,
        masterState: c.masterState,
        rolesState: c.rolesState,
        bnplState: c.bnplState,
        loan: c.loan,
        customerAllowedMint: c.customerAllowedMint,
        limitsProgram: limitsProgramId,
        poolProgram: pool.programId,
        poolState: c.poolState,
        bnplCustomerRelation: c.bnplCustomerRelation,
        userCustomerConfig: c.userCustomerConfig,
        tokenMint: itemMint,
        tokenProgram: t.tokenProgram,
        userTokenAccount: t.userTokenAccount,
        poolTokenAccount: t.poolTokenAccount,
        delegate: c.bnplState,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const after = await (bnpl.account as any).bnplLoan.fetch(c.loan);
    const completed = Boolean(after.completed);
    const instRem = Number(after.installmentsRemaining);
    const unpay = Number(after.unpaymentNumber);

    console.log(
      `   ✅ Tx ${tx.slice(
        0,
        16
      )}… installments_remaining=${instRem} unpayment_number=${unpay} completed=${completed}`
    );

    await insertLoanTransactionIfNew(
      loan.id,
      loan.network_id,
      tx,
      "bnpl_portion_pay"
    );
    await recordBnplPortionTxOnItemSale(loan.item_sale_id, loan.network_id, tx);

    await maybeSendInstallmentEmail({
      companyId: loan.company_id,
      loan,
      installmentsRemaining: instRem,
      completed,
    });
  } catch (e: unknown) {
    const msg = errText(e);
    const logs = errLogs(e);
    if (
      msg.includes("InstallmentTooSoon") ||
      msg.includes("UnpaymentTooSoon")
    ) {
      console.log(
        `   ⏳ Cuota/impago demasiado pronto (esperar ventana): ${msg}`
      );
      return;
    }
    if (msg.includes("PoolLegIncomplete")) {
      console.log(
        `   [skip] Pool leg incompleto (compra aún no finalizada on-chain): ${msg}`
      );
      return;
    }
    if (msg.includes("InsufficientTokenDelegate") || msg.includes("delegate")) {
      console.warn(
        `   ⚠️ Delegación SPL insuficiente o ausente para cobro automático: ${msg}`
      );
      if (logs) console.warn(logs);
      return;
    }
    if (
      msg.includes("Unauthorized") &&
      (msg.includes("helpers.rs") ||
        msg.includes("6000") ||
        msg.includes("0x1770"))
    ) {
      console.error(
        `   ❌ Error item_id=${loan.item_id}: ${msg}\n` +
          `   → Suele ser fee_payer sin rol **Executor** en roles_state del master. ` +
          `Wallet del script: ${provider.wallet.publicKey.toBase58()}. ` +
          `Prueba ANCHOR_WALLET apuntando a la keypair executor registrada on-chain, o añade esta pubkey a executors.`
      );
      if (logs) console.error(logs);
      return;
    }
    console.error(`   ❌ Error item_id=${loan.item_id}: ${msg}`);
    if (logs) console.error(logs);
  }
}

async function main(): Promise<void> {
  loadEnv();

  if (!process.env.DATABASE_URL?.trim()) {
    console.error("DATABASE_URL no definida (configura en api/.env o raíz).");
    process.exit(1);
  }

  await connectDatabase();

  const provider = await getScriptProvider();
  console.log(
    "\nNota: pay_rwa_portion_automatic exige que esta misma pubkey sea **Executor** en roles_state:",
    provider.wallet.publicKey.toBase58()
  );

  try {
    const deployments = await listAllDeployments();
    if (deployments.length === 0) {
      console.log("No hay filas en deployments.");
      return;
    }

    for (const d of deployments) {
      console.log(
        `\n=== Deployment network_id=${
          d.network_id
        } bnpl=${d.bnpl_address.slice(0, 8)}… ===`
      );
      const companies = await listCompaniesByNetworkId(d.network_id);
      for (const company of companies) {
        console.log(
          `\n--- Company ${company.name} (${company.wallet_address.slice(
            0,
            8
          )}…) ---`
        );
        const loans = await listConfirmedLoansByCompany(company.id);
        for (const loan of loans) {
          if (loan.network_id !== d.network_id) {
            continue;
          }
          await payPortionForLoan(provider, loan, company.name);
        }
      }
    }

    console.log("\n✅ Batch de cuotas finalizado.");
  } finally {
    await closeDatabasePool();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

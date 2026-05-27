import { PublicKey } from "@solana/web3.js";
import { getBnplProgramForDeploymentRow } from "../config/bnpl-programs";
import { getDeploymentById } from "../models/deployment.model";
import {
  listConfirmedLoansForSync,
  updateLoanOnChainSnapshot,
  type LoanOnChainSnapshot,
  type LoanRow,
} from "../models/loan.model";
import { logger } from "../utils/logger";
import { PurchaseFlow } from "../utils/purchase-flow-log";

const LOG = "[RWA API][PaymentMonitor]";

export type PaymentMonitorMode = "active" | "passive";

/**
 * Sincroniza préstamos `in_progress` con la cuenta on-chain `BnplLoan` (cuotas, impagos, completado).
 * Complementa el webhook Helius y `BlockchainEventService` cuando el RPC es la fuente de verdad.
 */
export class PaymentMonitorService {
  static async runOnce(opts?: { mode?: PaymentMonitorMode }): Promise<void> {
    const mode = opts?.mode ?? "active";
    const loans = await listConfirmedLoansForSync(40);
    if (loans.length === 0) {
      /* En pasivo no spamear cada intervalo; en activo un debug ayuda a ver que el worker vive. */
      if (mode === "active") {
        logger.debug(`${LOG} Sin préstamos in_progress para sincronizar (${mode})`);
      }
      return;
    }

    if (mode === "passive") {
      logger.debug(
        `${LOG} Pasada pasiva (${loans.length} préstamo(s)) — mismo RPC, intervalo largo`
      );
    }

    let updated = 0;
    let errors = 0;

    for (const loan of loans) {
      try {
        const changed = await this.syncOneLoan(loan);
        if (changed) {
          updated += 1;
        }
      } catch (e: unknown) {
        errors += 1;
        logger.warn(
          `${LOG} Fallo sync loan ${loan.id}: ${
            e instanceof Error ? e.message : String(e)
          }`,
          { loan_id: loan.id, loan_pda: loan.loan_pda }
        );
      }
    }

    if (updated > 0 || (mode === "active" && errors > 0)) {
      logger.info(`${LOG} Ciclo completado`, {
        event_type: "payment_monitor_tick",
        mode,
        scanned: loans.length,
        updated,
        errors,
      });
    }
  }

  private static async syncOneLoan(loan: LoanRow): Promise<boolean> {
    const dep = await getDeploymentById(loan.deployment_id);
    if (!dep) {
      logger.warn(`${LOG} deployment_id no encontrado`, { loan_id: loan.id });
      return false;
    }

    const program = getBnplProgramForDeploymentRow(dep);
    const pda = new PublicKey(loan.loan_pda);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- cuenta generada por IDL
    const acc: any = await (program.account as any).bnplLoan.fetch(pda);

    const installmentsRemaining = Number(
      acc.installmentsRemaining ?? acc.installments_remaining
    );
    const unpaymentNumber = Number(acc.unpaymentNumber ?? acc.unpayment_number);
    const completed = Boolean(acc.completed);

    const snap: LoanOnChainSnapshot = {
      installments_remaining: installmentsRemaining,
      unpayment_number: unpaymentNumber,
      loan_completed_on_chain: completed,
    };

    const prevIr = loan.installments_remaining;
    const prevUn = loan.unpayment_number;
    const prevC = loan.loan_completed_on_chain;

    const same =
      prevIr === installmentsRemaining &&
      prevUn === unpaymentNumber &&
      prevC === completed;

    if (same) {
      return false;
    }

    logger.info(
      `${LOG} Actualizando snapshot desde cadena (cuotas / impagos / completado)`,
      {
        event_type: "loan_onchain_sync",
        purchase_flow: PurchaseFlow.BNPL_PORTION,
        flow_step: "worker_installments_polled",
        loan_id: loan.id,
        loan_pda: loan.loan_pda,
        prev_installments_remaining: prevIr,
        installments_remaining: installmentsRemaining,
        prev_unpayment_number: prevUn,
        unpayment_number: unpaymentNumber,
        prev_completed: prevC,
        completed,
      }
    );

    await updateLoanOnChainSnapshot(loan.id, snap);
    return true;
  }
}

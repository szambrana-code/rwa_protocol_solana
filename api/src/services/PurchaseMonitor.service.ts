import { getConnection } from "../config/solana";
import {
  insertLoanTransactionIfNew,
  listLoansPendingOnChain,
  markLoanConfirmed,
} from "../models/loan.model";
import { logger } from "../utils/logger";

/**
 * Fallback cuando no hay webhook: reintenta reconciliar pendientes y estados de firma conocida.
 */
export class PurchaseMonitorService {
  static async runOnce(): Promise<{ scanned: number; updated: number }> {
    const eventsEnabled = process.env.ENABLE_BLOCKCHAIN_EVENTS !== "false";
    if (eventsEnabled) {
      return { scanned: 0, updated: 0 };
    }

    const pending = await listLoansPendingOnChain(40);
    let updated = 0;
    const conn = getConnection();

    for (const loan of pending) {
      if (loan.status === "submitted" && loan.purchase_tx_signature) {
        const st = await conn.getSignatureStatus(loan.purchase_tx_signature, {
          searchTransactionHistory: true,
        });
        const conf = st.value?.confirmationStatus;
        if (conf === "confirmed" || conf === "finalized") {
          await insertLoanTransactionIfNew(
            loan.id,
            loan.network_id,
            loan.purchase_tx_signature
          );
          await markLoanConfirmed(loan.id, loan.purchase_tx_signature);
          updated += 1;
        }
      }
    }

    if (updated > 0) {
      logger.info("[PurchaseMonitor] Actualizaciones", {
        updated,
        scanned: pending.length,
      });
    }

    return { scanned: pending.length, updated };
  }
}

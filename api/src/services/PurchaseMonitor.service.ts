import { getConnection } from "../config/solana";
import { linkBnplPurchaseTxToItemSale } from "../models/item-sale.model";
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
      /* Sin log por tick: el worker ya indica el modo al arrancar; evita ruido cada intervalo. */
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
          await linkBnplPurchaseTxToItemSale(
            loan.item_sale_id,
            loan.network_id,
            loan.purchase_tx_signature
          );
          updated += 1;
        }
      }
    }

    if (updated > 0) {
      logger.info(
        `[RWA API][PurchaseMonitor] Préstamos reconciliados on-chain: ${updated} de ${pending.length} pendientes revisados`,
        {
          event_type: "purchase_monitor_reconcile",
          updated,
          scanned: pending.length,
        }
      );
    } else if (pending.length > 0) {
      logger.debug(
        `[RWA API][PurchaseMonitor] ${pending.length} préstamo(s) pendiente(s); ninguno confirmado aún en esta pasada`,
        { event_type: "purchase_monitor_scan", scanned: pending.length }
      );
    }

    return { scanned: pending.length, updated };
  }
}

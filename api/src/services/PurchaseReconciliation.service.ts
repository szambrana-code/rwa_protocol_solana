import type { Finality } from "@solana/web3.js";
import { getConnection, getCommitment } from "../config/solana";
import { linkBnplPurchaseTxToItemSale } from "../models/item-sale.model";
import {
  getParsedTransactionWithRetry,
  parsedTransactionAllAccountKeysBase58,
} from "../utils/parsed-transaction-confirm";
import {
  getLoanByIdForCompany,
  insertLoanTransactionIfNew,
  listLoansPendingOnChain,
  markLoanConfirmed,
} from "../models/loan.model";
import { HttpError } from "../middleware/errorHandler";
import { logger } from "../utils/logger";
import { PurchaseFlow, purchaseFlowInfo } from "../utils/purchase-flow-log";

export class PurchaseReconciliationService {
  /**
   * Intenta enlazar una firma on-chain con un préstamo pendiente (por presencia del `loan_pda` en la tx).
   */
  static async reconcileTransactionSignature(signature: string): Promise<boolean> {
    try {
      const conn = getConnection();
      const commitment = getCommitment() as Finality;
      const parsed = await getParsedTransactionWithRetry(conn, signature, {
        commitment,
      });
      if (!parsed || parsed.meta?.err) {
        return false;
      }
      const keys = new Set(parsedTransactionAllAccountKeysBase58(parsed));
      const pending = await listLoansPendingOnChain(150);
      for (const loan of pending) {
        if (keys.has(loan.loan_pda)) {
          await insertLoanTransactionIfNew(loan.id, loan.network_id, signature);
          await markLoanConfirmed(loan.id, signature);
          await linkBnplPurchaseTxToItemSale(
            loan.item_sale_id,
            loan.network_id,
            signature
          );
          purchaseFlowInfo(
            "Préstamo confirmado vía reconciliación automática",
            PurchaseFlow.BNPL,
            "reconcile_confirmed",
            {
              event_type: "bnpl_loan_confirmed",
              loan_id: loan.id,
              signature: signature.slice(0, 16),
            }
          );
          return true;
        }
      }
      return false;
    } catch (e) {
      logger.error(
        "reconcileTransactionSignature",
        e instanceof Error ? e : new Error(String(e)),
        { signature: signature.slice(0, 16) }
      );
      return false;
    }
  }

  /** Confirmación explícita del cliente (misma verificación on-chain). */
  static async confirmPurchase(
    loanId: string,
    companyId: string,
    signature: string
  ): Promise<void> {
    const loan = await getLoanByIdForCompany(loanId, companyId);
    if (!loan) {
      throw new HttpError(404, "Préstamo no encontrado", "LOAN_NOT_FOUND");
    }
    purchaseFlowInfo(
      "HTTP confirm: verificando tx on-chain",
      PurchaseFlow.BNPL,
      "http_confirm_start",
      {
        loan_id: loanId,
        company_id: companyId,
        loan_pda: loan.loan_pda,
        signature: signature.slice(0, 20) + "…",
      }
    );
    const conn = getConnection();
    const commitment = getCommitment() as Finality;
    const parsed = await getParsedTransactionWithRetry(conn, signature, {
      commitment,
    });
    if (!parsed || parsed.meta?.err) {
      throw new HttpError(
        400,
        "Transacción inválida o ejecutada con error",
        "TX_INVALID"
      );
    }
    const keys = parsedTransactionAllAccountKeysBase58(parsed);
    if (!keys.includes(loan.loan_pda)) {
      throw new HttpError(
        400,
        "La transacción no incluye la cuenta del préstamo esperada",
        "LOAN_PDA_MISMATCH"
      );
    }
    await insertLoanTransactionIfNew(loan.id, loan.network_id, signature);
    await markLoanConfirmed(loan.id, signature);
    await linkBnplPurchaseTxToItemSale(loan.item_sale_id, loan.network_id, signature);
    purchaseFlowInfo(
      "HTTP confirm: préstamo marcado confirmed en BD",
      PurchaseFlow.BNPL,
      "http_confirm_ok",
      {
        loan_id: loan.id,
        loan_pda: loan.loan_pda,
        signature: signature.slice(0, 20) + "…",
      }
    );
  }
}

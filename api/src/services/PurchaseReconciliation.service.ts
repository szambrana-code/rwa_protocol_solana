import type { Finality } from "@solana/web3.js";
import { getConnection, getCommitment } from "../config/solana";
import {
  getLoanByIdForCompany,
  insertLoanTransactionIfNew,
  listLoansPendingOnChain,
  markLoanConfirmed,
} from "../models/loan.model";
import { HttpError } from "../middleware/errorHandler";
import { logger } from "../utils/logger";

export class PurchaseReconciliationService {
  /**
   * Intenta enlazar una firma on-chain con un préstamo pendiente (por presencia del `loan_pda` en la tx).
   */
  static async reconcileTransactionSignature(signature: string): Promise<boolean> {
    try {
      const conn = getConnection();
      const parsed = await conn.getParsedTransaction(signature, {
        maxSupportedTransactionVersion: 0,
        commitment: getCommitment() as Finality,
      });
      if (!parsed || parsed.meta?.err) {
        return false;
      }
      const keys = new Set(
        parsed.transaction.message.accountKeys.map((a) => a.pubkey.toBase58())
      );
      const pending = await listLoansPendingOnChain(150);
      for (const loan of pending) {
        if (keys.has(loan.loan_pda)) {
          await insertLoanTransactionIfNew(loan.id, loan.network_id, signature);
          await markLoanConfirmed(loan.id, signature);
          logger.info("Préstamo confirmado vía reconciliación", {
            event_type: "bnpl_loan_confirmed",
            loan_id: loan.id,
            signature: signature.slice(0, 16),
          });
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
    const conn = getConnection();
    const parsed = await conn.getParsedTransaction(signature, {
      maxSupportedTransactionVersion: 0,
      commitment: getCommitment() as Finality,
    });
    if (!parsed || parsed.meta?.err) {
      throw new HttpError(
        400,
        "Transacción inválida o ejecutada con error",
        "TX_INVALID"
      );
    }
    const keys = parsed.transaction.message.accountKeys.map((a) => a.pubkey.toBase58());
    if (!keys.includes(loan.loan_pda)) {
      throw new HttpError(
        400,
        "La transacción no incluye la cuenta del préstamo esperada",
        "LOAN_PDA_MISMATCH"
      );
    }
    await insertLoanTransactionIfNew(loan.id, loan.network_id, signature);
    await markLoanConfirmed(loan.id, signature);
  }
}

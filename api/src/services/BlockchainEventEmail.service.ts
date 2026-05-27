import {
  getItemSaleByIdForCompany,
  getLatestTransactionHashForItemSale,
} from "../models/item-sale.model";
import {
  findLoanByItemSaleForCompany,
  getLoanByIdForCompany,
  type LoanOnChainSnapshot,
  type LoanRow,
} from "../models/loan.model";
import { getUserEmailForNotification } from "../models/user.model";
import {
  sendFinalPaymentEmail,
  sendItemRemovedEmail,
  sendPaymentFailedEmail,
  sendTokenPurchaseEmail,
  sendUpfrontTokenPurchaseEmail,
  sendWeeklyPaymentEmail,
} from "../utils/emails";
import { logger } from "../utils/logger";
import { getCompanyById } from "../models/company.model";

const LOG = "[RWA API][BlockchainEventEmail]";

/** Cuotas semanales del 50 % restante tras la apertura BNPL (paridad on-chain / item_sales PNPL). */
const BNPL_WEEKLY_INSTALLMENTS = 4;

const PURCHASE_CONFIRM_DEDUPE_MAX = 8_000;
const sentPurchaseConfirmations = new Set<string>();

function fireAndForget(
  work: Promise<void>,
  context: Record<string, string | number | boolean | null | undefined>
): void {
  void work.catch((err: unknown) => {
    logger.warn(`${LOG} No se pudo enviar el correo`, {
      ...context,
      error: err instanceof Error ? err.message : String(err),
    });
  });
}

/** Un solo correo de confirmación de compra por checkout (modal → POST /merso-*-confirm). */
function claimPurchaseConfirmation(...dedupeKeys: string[]): boolean {
  const keys = dedupeKeys.map((k) => k.trim()).filter(Boolean);
  if (keys.length === 0) {
    return false;
  }
  if (keys.some((k) => sentPurchaseConfirmations.has(k))) {
    logger.debug(`${LOG} Confirmación de compra ya enviada; omitiendo duplicado`, {
      event_type: "email_purchase_confirm_deduped",
      dedupe_keys: keys.join(","),
    });
    return false;
  }
  for (const k of keys) {
    sentPurchaseConfirmations.add(k);
  }
  if (sentPurchaseConfirmations.size > PURCHASE_CONFIRM_DEDUPE_MAX) {
    sentPurchaseConfirmations.clear();
    logger.warn(`${LOG} Cola dedupe confirmación compra reiniciada (límite)`);
  }
  return true;
}

function purchaseDedupeKeysForSale(
  paymentMode: "UPFRONT" | "PNPL",
  itemSaleId: string,
  loanId?: string | null
): string[] {
  const keys = [`purchase:${paymentMode}:${itemSaleId}`];
  if (paymentMode === "PNPL" && loanId) {
    keys.push(`purchase:PNPL:loan:${loanId}`);
  }
  return keys;
}

async function resolveCompanyName(companyId: string): Promise<string> {
  const company = await getCompanyById(companyId);
  return company?.name?.trim() || "MERSO";
}

/**
 * Correos de producto (`utils/emails.ts`, inglés).
 * Confirmación de compra: **solo** tras `POST /merso-bnpl-confirm` / `merso-upfront-confirm` (modal iframe).
 * Cuotas / impagos / liquidación: eventos on-chain.
 */
export class BlockchainEventEmailService {
  /**
   * Correo único de confirmación (inglés) tras confirmación HTTP del modal.
   */
  static notifyPurchaseConfirmed(params: {
    companyId: string;
    itemSaleId: string;
    paymentMode: "UPFRONT" | "PNPL";
    loanId?: string | null;
    signature?: string;
  }): void {
    fireAndForget(this.sendPurchaseConfirmed(params), {
      event: "purchase_confirmed",
      item_sale_id: params.itemSaleId,
      payment_mode: params.paymentMode,
    });
  }

  /** Fallback modal/API sin item_sale_id: dedupe por loan.id */
  static notifyPurchaseConfirmedFromLoan(loan: LoanRow, signature?: string): void {
    fireAndForget(this.sendPurchaseConfirmedFromLoan(loan, signature), {
      event: "purchase_confirmed_loan",
      loan_id: loan.id,
    });
  }

  static notifyBnplPortionPaid(loan: LoanRow, snap: LoanOnChainSnapshot): void {
    fireAndForget(this.sendBnplPortionPaid(loan, snap), {
      event: "rwaPortionPaid",
      loan_id: loan.id,
    });
  }

  static notifyBnplUnpaymentRecorded(loan: LoanRow): void {
    fireAndForget(this.sendBnplUnpaymentRecorded(loan), {
      event: "rwaUnpaymentRecorded",
      loan_id: loan.id,
    });
  }

  static notifyBnplLoanLiquidated(loan: LoanRow): void {
    fireAndForget(this.sendBnplLoanLiquidated(loan), {
      event: "rwaLoanLiquidatedByUnpayment",
      loan_id: loan.id,
    });
  }

  private static async sendPurchaseConfirmed(params: {
    companyId: string;
    itemSaleId: string;
    paymentMode: "UPFRONT" | "PNPL";
    loanId?: string | null;
    signature?: string;
  }): Promise<void> {
    if (
      !claimPurchaseConfirmation(
        ...purchaseDedupeKeysForSale(
          params.paymentMode,
          params.itemSaleId,
          params.loanId
        )
      )
    ) {
      return;
    }

    const sale = await getItemSaleByIdForCompany(params.itemSaleId, params.companyId);
    if (!sale) {
      logger.debug(`${LOG} Confirmación omitida: item_sales no encontrado`, {
        item_sale_id: params.itemSaleId,
      });
      return;
    }

    const to = await getUserEmailForNotification(params.companyId, sale.user_id);
    if (!to) {
      logger.debug(`${LOG} Confirmación omitida: sin email notificable`, {
        event_type: "email_purchase_skipped_no_address",
        item_sale_id: params.itemSaleId,
      });
      return;
    }

    if (params.paymentMode === "UPFRONT") {
      const txHash =
        params.signature?.trim() ||
        (await getLatestTransactionHashForItemSale(sale.id, sale.network_id)) ||
        "pending";
      logger.info(`${LOG} Enviando confirmación compra upfront (emails.ts)`, {
        event_type: "email_purchase_confirm_upfront",
        item_sale_id: sale.id,
        to,
      });
      await sendUpfrontTokenPurchaseEmail(
        to,
        sale.item_id,
        String(sale.total_price_token),
        txHash
      );
      return;
    }

    let loan: LoanRow | null = null;
    if (params.loanId) {
      loan = await getLoanByIdForCompany(params.loanId, params.companyId);
    }
    if (!loan) {
      loan = await findLoanByItemSaleForCompany(params.companyId, params.itemSaleId);
    }
    if (!loan) {
      logger.debug(`${LOG} BNPL confirmación omitida: préstamo no encontrado`, {
        item_sale_id: params.itemSaleId,
      });
      return;
    }

    logger.info(`${LOG} Enviando confirmación compra BNPL (emails.ts)`, {
      event_type: "email_purchase_confirm_bnpl",
      loan_id: loan.id,
      to,
    });
    await sendTokenPurchaseEmail(to, loan.buyer_wallet);
  }

  private static async sendPurchaseConfirmedFromLoan(
    loan: LoanRow,
    signature?: string
  ): Promise<void> {
    if (loan.item_sale_id) {
      await this.sendPurchaseConfirmed({
        companyId: loan.company_id,
        itemSaleId: loan.item_sale_id,
        paymentMode: "PNPL",
        loanId: loan.id,
        signature,
      });
      return;
    }

    const loanOnlyKeys = [`purchase:PNPL:loan:${loan.id}`];
    if (!claimPurchaseConfirmation(...loanOnlyKeys)) {
      return;
    }

    const to = await getUserEmailForNotification(loan.company_id, loan.user_id);
    if (!to) {
      logger.debug(`${LOG} BNPL confirmación omitida: sin email notificable`, {
        event_type: "email_purchase_skipped_no_address",
        loan_id: loan.id,
      });
      return;
    }

    logger.info(`${LOG} Enviando confirmación compra BNPL (emails.ts, por loan)`, {
      event_type: "email_purchase_confirm_bnpl",
      loan_id: loan.id,
      to,
    });
    await sendTokenPurchaseEmail(to, loan.buyer_wallet);
  }

  private static async sendBnplPortionPaid(
    loan: LoanRow,
    snap: LoanOnChainSnapshot
  ): Promise<void> {
    const to = await getUserEmailForNotification(loan.company_id, loan.user_id);
    if (!to) {
      return;
    }
    const companyName = await resolveCompanyName(loan.company_id);
    const itemId = loan.item_id;

    if (snap.loan_completed_on_chain || snap.installments_remaining <= 0) {
      await sendFinalPaymentEmail(to, companyName, itemId);
      return;
    }

    const weeksLeft = String(snap.installments_remaining);
    const paymentNumber = String(
      BNPL_WEEKLY_INSTALLMENTS - snap.installments_remaining
    );
    await sendWeeklyPaymentEmail(to, companyName, itemId, paymentNumber, weeksLeft);
  }

  private static async sendBnplUnpaymentRecorded(loan: LoanRow): Promise<void> {
    const to = await getUserEmailForNotification(loan.company_id, loan.user_id);
    if (!to) {
      return;
    }
    const companyName = await resolveCompanyName(loan.company_id);
    await sendPaymentFailedEmail(to, companyName, loan.item_id);
  }

  private static async sendBnplLoanLiquidated(loan: LoanRow): Promise<void> {
    const to = await getUserEmailForNotification(loan.company_id, loan.user_id);
    if (!to) {
      return;
    }
    const companyName = await resolveCompanyName(loan.company_id);
    await sendItemRemovedEmail(to, companyName, loan.item_id);
  }
}

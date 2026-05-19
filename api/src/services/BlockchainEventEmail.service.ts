import { getCompanyById } from "../models/company.model";
import {
  findUpfrontItemSaleByBuyerItemDeployment,
  getLatestTransactionHashForItemSale,
} from "../models/item-sale.model";
import type { LoanOnChainSnapshot, LoanRow } from "../models/loan.model";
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

/** Un solo correo de confirmación de compra por préstamo / venta (evita duplicados HTTP + evento). */
function claimPurchaseConfirmation(dedupeKey: string): boolean {
  if (sentPurchaseConfirmations.has(dedupeKey)) {
    logger.debug(`${LOG} Confirmación de compra ya enviada; omitiendo duplicado`, {
      event_type: "email_purchase_confirm_deduped",
      dedupe_key: dedupeKey,
    });
    return false;
  }
  sentPurchaseConfirmations.add(dedupeKey);
  if (sentPurchaseConfirmations.size > PURCHASE_CONFIRM_DEDUPE_MAX) {
    sentPurchaseConfirmations.clear();
    logger.warn(`${LOG} Cola dedupe confirmación compra reiniciada (límite)`);
  }
  return true;
}

async function resolveCompanyName(companyId: string): Promise<string> {
  const company = await getCompanyById(companyId);
  return company?.name?.trim() || "MERSO";
}

/**
 * Correos de producto (`utils/emails.ts`, inglés) disparados por eventos on-chain.
 * Confirmación de compra: solo aquí (BNPL `sendTokenPurchaseEmail`, upfront `sendUpfrontTokenPurchaseEmail`).
 */
export class BlockchainEventEmailService {
  static notifyBnplPurchaseOpened(loan: LoanRow): void {
    fireAndForget(this.sendBnplPurchaseOpened(loan), {
      event: "bnplPurchaseOpened",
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

  static notifyUpfrontItemSold(params: {
    item_id: string;
    buyer_wallet: string;
    deployment_id: string;
    network_id: number;
    item_price: string;
  }): void {
    fireAndForget(this.sendUpfrontItemSold(params), {
      event: "itemSold",
      item_id: params.item_id,
    });
  }

  private static async sendBnplPurchaseOpened(loan: LoanRow): Promise<void> {
    const dedupeKey = `purchase:bnpl:${loan.id}`;
    if (!claimPurchaseConfirmation(dedupeKey)) {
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

    logger.info(`${LOG} Enviando confirmación compra BNPL (emails.ts)`, {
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

  private static async sendUpfrontItemSold(params: {
    item_id: string;
    buyer_wallet: string;
    deployment_id: string;
    network_id: number;
    item_price: string;
  }): Promise<void> {
    const sale = await findUpfrontItemSaleByBuyerItemDeployment({
      item_id: params.item_id,
      buyer_wallet: params.buyer_wallet,
      deployment_id: params.deployment_id,
    });
    if (!sale) {
      logger.debug(`${LOG} itemSold sin item_sales; correo upfront omitido`, {
        item_id: params.item_id,
        buyer_wallet: params.buyer_wallet,
      });
      return;
    }

    const dedupeKey = `purchase:upfront:${sale.id}`;
    if (!claimPurchaseConfirmation(dedupeKey)) {
      return;
    }

    const to = await getUserEmailForNotification(sale.company_id, sale.user_id);
    if (!to) {
      logger.debug(`${LOG} Upfront confirmación omitida: sin email notificable`, {
        event_type: "email_purchase_skipped_no_address",
        item_sale_id: sale.id,
      });
      return;
    }

    const txHash =
      (await getLatestTransactionHashForItemSale(sale.id, params.network_id)) ??
      "pending";

    logger.info(`${LOG} Enviando confirmación compra upfront (emails.ts)`, {
      event_type: "email_purchase_confirm_upfront",
      item_sale_id: sale.id,
      to,
    });
    await sendUpfrontTokenPurchaseEmail(to, params.item_id, params.item_price, txHash);
  }
}

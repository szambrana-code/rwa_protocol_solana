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

async function resolveCompanyName(companyId: string): Promise<string> {
  const company = await getCompanyById(companyId);
  return company?.name?.trim() || "MERSO";
}

/**
 * Envía los correos de producto definidos en `utils/emails.ts` a partir de eventos on-chain.
 * No bloquea el handler de WebSocket; errores SMTP se registran sin tumbar el listener.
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
    const to = await getUserEmailForNotification(loan.company_id, loan.user_id);
    if (!to) {
      return;
    }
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

    const to = await getUserEmailForNotification(sale.company_id, sale.user_id);
    if (!to) {
      return;
    }

    const txHash =
      (await getLatestTransactionHashForItemSale(sale.id, params.network_id)) ??
      "pending";

    await sendUpfrontTokenPurchaseEmail(to, params.item_id, params.item_price, txHash);
  }
}

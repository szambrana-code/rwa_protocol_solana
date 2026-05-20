import { HttpError } from "../middleware/errorHandler";
import {
  isMerchantWebhookW2Enabled,
  merchantReservationTtlMs,
  shouldDeliverItemReservedWebhook,
  shouldDeliverMerchantWebhook,
} from "../config/merchant-webhook-w2";
import { BlockchainEventEmailService } from "./BlockchainEventEmail.service";
import type { MersoPurchaseBuildContext } from "../controllers/merso-purchase-load-context";
import { getPool } from "../config/database";
import { getCompanyById } from "../models/company.model";
import {
  releaseExpiredReservationsBatch,
  releaseExpiredReservationsForCompanyItem,
  releaseReservationByItemSaleReturning,
  releaseReservationByLoanReturning,
  findActiveReservationByItemSale,
  findActiveReservationByLoan,
  hasActiveItemReservation,
  insertItemIdReservation,
  type ItemIdReservationRow,
} from "../models/item-id-reservation.model";
import { getLoanByIdForCompany } from "../models/loan.model";
import { getItemSaleByIdForCompany } from "../models/item-sale.model";
import { getUserWalletForCompany } from "../models/user.model";
import { fireAndForgetMerchantW2 } from "./MerchantWebhookW2.service";
import { logger } from "../utils/logger";

function isPgUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code: string }).code === "23505"
  );
}

async function findLoanIdByItemSale(
  companyId: string,
  itemSaleId: string
): Promise<string | null> {
  const pool = getPool();
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM loans
     WHERE company_id = $1 AND item_sale_id = $2
     ORDER BY created_at DESC
     LIMIT 1`,
    [companyId, itemSaleId]
  );
  return rows[0]?.id ?? null;
}

export class MerchantReservationW2Service {
  static isEnabled(): boolean {
    return isMerchantWebhookW2Enabled();
  }

  /**
   * Segunda validación (confirm upfront): debe existir reserva vigente para este `item_sale_id`,
   * coherente con venta (item_id, user_id, modo UPFRONT, wallet).
   */
  static async assertActiveReservationForUpfrontConfirmOrThrow(
    companyId: string,
    itemSaleId: string
  ): Promise<void> {
    if (!this.isEnabled()) return;
    const sale = await getItemSaleByIdForCompany(itemSaleId, companyId);
    if (!sale) {
      throw new HttpError(404, "Venta no encontrada para esta compañía");
    }
    const row = await findActiveReservationByItemSale(companyId, itemSaleId);
    if (!row) {
      throw new HttpError(
        422,
        "No hay reserva activa para esta compra o ha expirado. Vuelve a llamar a POST /merso-buy-item.",
        "ITEM_ID_RESERVATION_INVALID"
      );
    }
    if (row.item_id !== sale.item_id || row.user_id !== sale.user_id) {
      throw new HttpError(
        422,
        "La reserva no coincide con esta venta.",
        "ITEM_ID_RESERVATION_INVALID"
      );
    }
    if (row.payment_mode !== "UPFRONT" || sale.type !== "UPFRONT") {
      throw new HttpError(
        422,
        "La reserva no corresponde a un checkout UPFRONT.",
        "ITEM_ID_RESERVATION_INVALID"
      );
    }
    const wallet = await getUserWalletForCompany(companyId, sale.user_id);
    if (!wallet || wallet !== row.buyer_wallet) {
      throw new HttpError(
        422,
        "La reserva no coincide con la wallet del comprador de esta venta.",
        "ITEM_ID_RESERVATION_INVALID"
      );
    }
  }

  /**
   * Segunda validación (confirm BNPL): reserva vigente para este `loan_id`, coherente con préstamo.
   */
  static async assertActiveReservationForBnplConfirmOrThrow(
    companyId: string,
    loanId: string
  ): Promise<void> {
    if (!this.isEnabled()) return;
    const loan = await getLoanByIdForCompany(loanId, companyId);
    if (!loan) {
      throw new HttpError(404, "Préstamo no encontrado para esta compañía");
    }
    const row = await findActiveReservationByLoan(companyId, loanId);
    if (!row) {
      throw new HttpError(
        422,
        "No hay reserva activa para este préstamo o ha expirado. Vuelve a llamar a POST /merso-buy-item.",
        "ITEM_ID_RESERVATION_INVALID"
      );
    }
    if (row.item_id !== loan.item_id || row.user_id !== loan.user_id) {
      throw new HttpError(
        422,
        "La reserva no coincide con este préstamo.",
        "ITEM_ID_RESERVATION_INVALID"
      );
    }
    if (loan.item_sale_id && row.item_sale_id !== loan.item_sale_id) {
      throw new HttpError(
        422,
        "La reserva no está ligada al item_sale de este préstamo.",
        "ITEM_ID_RESERVATION_INVALID"
      );
    }
    if (row.payment_mode !== "PNPL") {
      throw new HttpError(
        422,
        "La reserva no corresponde a un checkout PNPL.",
        "ITEM_ID_RESERVATION_INVALID"
      );
    }
    if (row.buyer_wallet !== loan.buyer_wallet) {
      throw new HttpError(
        422,
        "La reserva no coincide con la wallet compradora del préstamo.",
        "ITEM_ID_RESERVATION_INVALID"
      );
    }
  }

  static async assertNoActiveReservationOrThrow(
    companyId: string,
    itemId: string
  ): Promise<void> {
    if (!this.isEnabled()) return;
    await releaseExpiredReservationsForCompanyItem(companyId, itemId);
    const blocked = await hasActiveItemReservation(companyId, itemId);
    if (blocked) {
      throw new HttpError(
        422,
        "Este ítem ya está reservado para otra compra en curso. Espera a que expire (2 min) o finalice el checkout.",
        "ITEM_ID_RESERVED"
      );
    }
  }

  static async insertReservationAfterBuyItemSuccess(params: {
    companyId: string;
    ctx: MersoPurchaseBuildContext;
    itemSaleId: string;
    loanId: string | null;
    paymentMode: "PNPL" | "UPFRONT";
  }): Promise<void> {
    if (!this.isEnabled()) {
      logger.debug(
        "[MerchantReservationW2] Reserva omitida: MERCHANT_WEBHOOK_W2_ENABLED no es true",
        {
          event_type: "merchant_w2_reservation_skipped",
          company_id: params.companyId,
          item_sale_id: params.itemSaleId,
        }
      );
      return;
    }
    const { companyId, ctx, itemSaleId, loanId, paymentMode } = params;
    const itemId = String(ctx.itemIdBn);
    const expiresAt = new Date(Date.now() + merchantReservationTtlMs());
    try {
      await insertItemIdReservation({
        company_id: companyId,
        item_id: itemId,
        user_id: ctx.userId,
        payment_mode: paymentMode,
        item_sale_id: itemSaleId,
        loan_id: loanId,
        buyer_wallet: ctx.buyerPk.toBase58(),
        expires_at: expiresAt,
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        logger.warn("[MerchantReservationW2] conflicto al reservar item_id (carrera)", {
          company_id: companyId,
          item_id: itemId,
          item_sale_id: itemSaleId,
        });
        throw new HttpError(
          422,
          "Este ítem ya está reservado para otra compra en curso. Reintenta en unos segundos.",
          "ITEM_ID_RESERVED"
        );
      }
      if (
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        (err as { code: string }).code === "42P01"
      ) {
        logger.error(
          "[MerchantReservationW2] Tabla item_id_reservations inexistente; ejecuta npm run migrate (015)",
          err instanceof Error ? err : new Error(String(err)),
          { company_id: companyId, item_sale_id: itemSaleId }
        );
        throw new HttpError(
          503,
          "Esquema Web2 no migrado: falta tabla item_id_reservations. Ejecuta npm run migrate en api/.",
          "MERCHANT_W2_SCHEMA_MISSING"
        );
      }
      throw err;
    }

    logger.info("[MerchantReservationW2] Reserva persistida en item_id_reservations", {
      event_type: "merchant_w2_reservation_inserted",
      company_id: companyId,
      item_id: itemId,
      item_sale_id: itemSaleId,
      loan_id: loanId,
      payment_mode: paymentMode,
      expires_at: expiresAt.toISOString(),
    });

    const company = await getCompanyById(companyId);
    const webhookUrl = company?.webhook_url?.trim();
    if (webhookUrl && shouldDeliverItemReservedWebhook(webhookUrl)) {
      fireAndForgetMerchantW2(
        companyId,
        {
          event: "item.reserved",
          companyId,
          itemId,
          itemSaleId,
          ...(loanId ? { loanId } : {}),
          paymentMode,
          userId: ctx.userId,
          userAddress: ctx.buyerPk.toBase58(),
          expiresAt: expiresAt.toISOString(),
        },
        { webhook_event: "item.reserved", item_sale_id: itemSaleId }
      );
    }
  }

  static async onPurchaseConfirmed(params: {
    companyId: string;
    itemSaleId?: string | null;
    loanId?: string | null;
    signature?: string;
  }): Promise<void> {
    const { companyId, loanId: loanIdParam, signature } = params;
    let itemSaleId =
      params.itemSaleId && params.itemSaleId.length > 0 ? params.itemSaleId : null;

    const loan =
      loanIdParam && loanIdParam.length > 0
        ? await getLoanByIdForCompany(loanIdParam, companyId)
        : null;
    if (!itemSaleId && loan?.item_sale_id) {
      itemSaleId = loan.item_sale_id;
    }

    let sale = itemSaleId
      ? await getItemSaleByIdForCompany(itemSaleId, companyId)
      : null;

    if (sale) {
      const paymentMode = sale.type === "UPFRONT" ? "UPFRONT" : "PNPL";
      let loanIdOut: string | undefined = loan?.id;
      if (!loanIdOut && paymentMode === "PNPL") {
        loanIdOut = (await findLoanIdByItemSale(companyId, sale.id)) ?? undefined;
      }
      BlockchainEventEmailService.notifyPurchaseConfirmed({
        companyId,
        itemSaleId: sale.id,
        paymentMode,
        loanId: loanIdOut ?? null,
        signature,
      });
    } else if (loan?.item_sale_id) {
      BlockchainEventEmailService.notifyPurchaseConfirmed({
        companyId,
        itemSaleId: loan.item_sale_id,
        paymentMode: "PNPL",
        loanId: loan.id,
        signature,
      });
    } else if (loan) {
      BlockchainEventEmailService.notifyPurchaseConfirmedFromLoan(loan, signature);
    }

    if (!this.isEnabled() || !itemSaleId) {
      return;
    }

    await releaseReservationByItemSaleReturning(companyId, itemSaleId);

    if (!sale) {
      sale = await getItemSaleByIdForCompany(itemSaleId, companyId);
    }
    const company = await getCompanyById(companyId);
    const webhookUrl = company?.webhook_url?.trim();
    if (!sale || !webhookUrl || !shouldDeliverMerchantWebhook(webhookUrl)) {
      return;
    }

    const userAddress =
      (await getUserWalletForCompany(companyId, sale.user_id)) ?? undefined;
    const paymentMode = sale.type === "UPFRONT" ? "UPFRONT" : "PNPL";
    let loanIdOut: string | undefined =
      loanIdParam && loanIdParam.length > 0 ? loanIdParam : undefined;
    if (!loanIdOut && paymentMode === "PNPL") {
      const lid = await findLoanIdByItemSale(companyId, itemSaleId);
      loanIdOut = lid ?? undefined;
    }

    fireAndForgetMerchantW2(
      companyId,
      {
        event: "item.purchased",
        companyId,
        itemId: sale.item_id,
        itemSaleId,
        ...(loanIdOut ? { loanId: loanIdOut } : {}),
        paymentMode,
        userId: sale.user_id,
        ...(userAddress ? { userAddress } : {}),
        customerPurchaseEmail: "rwa_api",
      },
      { webhook_event: "item.purchased", item_sale_id: itemSaleId }
    );
  }

  static async onConfirmHttpError(params: {
    companyId: string;
    mode: "UPFRONT" | "PNPL";
    itemSaleId?: string;
    loanId?: string;
    /** Por defecto `validation_error`; p. ej. `tx_not_confirmed` si la tx no es válida on-chain. */
    reason?:
      | "timeout"
      | "tx_not_confirmed"
      | "insufficient_funds"
      | "validation_error"
      | "other";
  }): Promise<void> {
    if (!this.isEnabled()) return;
    const { companyId, mode, itemSaleId, loanId, reason = "validation_error" } = params;
    let row: ItemIdReservationRow | null = null;
    if (mode === "UPFRONT" && itemSaleId) {
      row = await releaseReservationByItemSaleReturning(companyId, itemSaleId);
    } else if (mode === "PNPL" && loanId) {
      row = await releaseReservationByLoanReturning(companyId, loanId);
    }
    if (!row) return;
    const company = await getCompanyById(companyId);
    if (!company?.webhook_url?.trim()) return;
    fireAndForgetMerchantW2(
      companyId,
      {
        event: "item.released",
        companyId,
        itemId: row.item_id,
        itemSaleId: row.item_sale_id,
        ...(row.loan_id ? { loanId: row.loan_id } : {}),
        paymentMode: row.payment_mode === "UPFRONT" ? "UPFRONT" : "PNPL",
        userId: row.user_id,
        userAddress: row.buyer_wallet,
        reason,
      },
      { webhook_event: "item.released", reason }
    );
  }

  static async sweepExpiredOnce(): Promise<number> {
    if (!this.isEnabled()) return 0;
    const rows = await releaseExpiredReservationsBatch(50);
    for (const row of rows) {
      const company = await getCompanyById(row.company_id);
      if (!company?.webhook_url?.trim()) continue;
      fireAndForgetMerchantW2(
        row.company_id,
        {
          event: "item.released",
          companyId: row.company_id,
          itemId: row.item_id,
          itemSaleId: row.item_sale_id,
          ...(row.loan_id ? { loanId: row.loan_id } : {}),
          paymentMode: row.payment_mode === "UPFRONT" ? "UPFRONT" : "PNPL",
          userId: row.user_id,
          userAddress: row.buyer_wallet,
          reason: "timeout",
        },
        { webhook_event: "item.released", reason: "timeout" }
      );
    }
    return rows.length;
  }
}

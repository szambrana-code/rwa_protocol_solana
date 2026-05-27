import type { Finality } from "@solana/web3.js";
import { getConnection, getCommitment } from "../config/solana";
import {
  getItemSaleByIdForCompany,
  insertItemSaleTransaction,
  markItemSalePaidUpfront,
} from "../models/item-sale.model";
import {
  getUpfrontPurchaseBySaleId,
  markUpfrontPurchaseConfirmed,
} from "../models/upfront-purchase.model";
import { HttpError } from "../middleware/errorHandler";
import { PurchaseFlow, purchaseFlowInfo } from "../utils/purchase-flow-log";

export class UpfrontConfirmationService {
  static async confirmPurchase(
    itemSaleId: string,
    companyId: string,
    signature: string
  ): Promise<void> {
    const sale = await getItemSaleByIdForCompany(itemSaleId, companyId);
    if (!sale || sale.type !== "UPFRONT") {
      throw new HttpError(404, "Venta upfront no encontrada", "ITEM_SALE_NOT_FOUND");
    }
    const up = await getUpfrontPurchaseBySaleId(itemSaleId);
    if (!up) {
      throw new HttpError(
        404,
        "Registro upfront no encontrado",
        "UPFRONT_ROW_NOT_FOUND"
      );
    }

    purchaseFlowInfo(
      "HTTP upfront confirm: verificando tx",
      PurchaseFlow.UPFRONT,
      "http_confirm_start",
      {
        item_sale_id: itemSaleId,
        company_id: companyId,
        used_digest_pda: up.used_digest_pda,
        signature: signature.slice(0, 20) + "…",
      }
    );

    const conn = getConnection();
    const parsed = await conn.getParsedTransaction(signature, {
      maxSupportedTransactionVersion: 0,
      commitment: getCommitment() as Finality,
    });
    if (!parsed || parsed.meta?.err) {
      throw new HttpError(400, "Transacción inválida o con error", "TX_INVALID");
    }
    const keys = new Set(
      parsed.transaction.message.accountKeys.map((a) => a.pubkey.toBase58())
    );
    if (!keys.has(up.used_digest_pda)) {
      throw new HttpError(
        400,
        "La transacción no incluye la cuenta used_digest esperada",
        "DIGEST_MISMATCH"
      );
    }

    await insertItemSaleTransaction(sale.id, sale.network_id, signature);
    await markItemSalePaidUpfront(sale.id);
    await markUpfrontPurchaseConfirmed(itemSaleId, signature);
    purchaseFlowInfo(
      "HTTP upfront confirm: venta marcada pagada en BD",
      PurchaseFlow.UPFRONT,
      "http_confirm_ok",
      {
        item_sale_id: itemSaleId,
        signature: signature.slice(0, 20) + "…",
      }
    );
  }
}

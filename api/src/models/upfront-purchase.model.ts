import { getPool } from "../config/database";

/** Compra al contado: `tx_built` hasta confirmar; si `POST /merso-upfront-confirm` OK → `done` (antes completed/in_progress); si falla la confirmación, la fila sigue `tx_built`. No usa tabla `loans`. */

export type UpfrontPurchaseInsertRow = {
  item_sale_id: string;
  used_digest_pda: string;
  digest_hex: string;
  nonce: string;
  customer_wallet: string;
  buyer_wallet: string;
  item_id: string;
  item_mint: string;
  item_price_u64: string;
};

export async function insertUpfrontPurchase(
  row: UpfrontPurchaseInsertRow
): Promise<string> {
  const pool = getPool();
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO upfront_purchases (
      item_sale_id, used_digest_pda, digest_hex, nonce,
      status,
      customer_wallet, buyer_wallet, item_id, item_mint, item_price_u64
    ) VALUES ($1, $2, $3, $4, 'tx_built', $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      row.item_sale_id,
      row.used_digest_pda,
      row.digest_hex,
      row.nonce,
      row.customer_wallet,
      row.buyer_wallet,
      row.item_id,
      row.item_mint,
      row.item_price_u64,
    ]
  );
  return rows[0]!.id;
}

export async function getUpfrontPurchaseBySaleId(itemSaleId: string): Promise<{
  id: string;
  used_digest_pda: string;
  status: string;
} | null> {
  const pool = getPool();
  const { rows } = await pool.query<{
    id: string;
    used_digest_pda: string;
    status: string;
  }>(
    "SELECT id, used_digest_pda, status FROM upfront_purchases WHERE item_sale_id = $1",
    [itemSaleId]
  );
  return rows[0] ?? null;
}

export async function markUpfrontPurchaseConfirmed(
  itemSaleId: string,
  signature: string
): Promise<void> {
  const pool = getPool();
  await pool.query(
    `UPDATE upfront_purchases SET
      status = 'done',
      purchase_tx_signature = $2,
      updated_at = (now() AT TIME ZONE 'UTC')
     WHERE item_sale_id = $1`,
    [itemSaleId, signature]
  );
}

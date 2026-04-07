import { getPool } from '../config/database';

export async function insertUpfrontPurchase(row: {
  item_sale_id: string;
  used_digest_pda: string;
  digest_hex: string;
  nonce: string;
}): Promise<string> {
  const pool = getPool();
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO upfront_purchases (item_sale_id, used_digest_pda, digest_hex, nonce, status)
     VALUES ($1, $2, $3, $4, 'tx_built')
     RETURNING id`,
    [row.item_sale_id, row.used_digest_pda, row.digest_hex, row.nonce]
  );
  return rows[0]!.id;
}

export async function getUpfrontPurchaseBySaleId(
  itemSaleId: string
): Promise<{
  id: string;
  used_digest_pda: string;
  status: string;
} | null> {
  const pool = getPool();
  const { rows } = await pool.query<{
    id: string;
    used_digest_pda: string;
    status: string;
  }>('SELECT id, used_digest_pda, status FROM upfront_purchases WHERE item_sale_id = $1', [
    itemSaleId,
  ]);
  return rows[0] ?? null;
}

export async function markUpfrontPurchaseConfirmed(
  itemSaleId: string,
  signature: string
): Promise<void> {
  const pool = getPool();
  await pool.query(
    `UPDATE upfront_purchases SET
      status = 'confirmed',
      purchase_tx_signature = $2,
      updated_at = (now() AT TIME ZONE 'UTC')
     WHERE item_sale_id = $1`,
    [itemSaleId, signature]
  );
}

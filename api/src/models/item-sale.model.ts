import { getPool } from "../config/database";

export async function insertItemSaleUpfrontPending(row: {
  user_id: string;
  company_id: string;
  deployment_id: string;
  item_id: string;
  total_price_token: number;
  status: string;
}): Promise<string> {
  const pool = getPool();
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO item_sales (
      user_id, company_id, type, paid_amount_token, initial_payment_token,
      total_price_token, status, item_id, deployment_id, current_payments, expected_payments
    ) VALUES ($1, $2, 'UPFRONT', 0, 0, $3, $4, $5, $6, 0, 1)
    RETURNING id`,
    [
      row.user_id,
      row.company_id,
      row.total_price_token,
      row.status,
      row.item_id,
      row.deployment_id,
    ]
  );
  return rows[0]!.id;
}

export async function getItemSaleByIdForCompany(
  saleId: string,
  companyId: string
): Promise<{
  id: string;
  user_id: string;
  type: string;
  item_id: string;
  deployment_id: string;
  network_id: number;
  status: string;
} | null> {
  const pool = getPool();
  const { rows } = await pool.query<{
    id: string;
    user_id: string;
    type: string;
    item_id: string;
    deployment_id: string;
    network_id: number;
    status: string;
  }>(
    `SELECT s.id, s.user_id, s.type, s.item_id, s.deployment_id, s.status, d.network_id
     FROM item_sales s
     JOIN deployments d ON d.id = s.deployment_id
     WHERE s.id = $1 AND s.company_id = $2`,
    [saleId, companyId]
  );
  return rows[0] ?? null;
}

export async function markItemSalePaidUpfront(saleId: string): Promise<void> {
  const pool = getPool();
  await pool.query(
    `UPDATE item_sales SET
      status = 'paid_in_full',
      paid_amount_token = total_price_token,
      current_payments = 1,
      paid_date = (now() AT TIME ZONE 'UTC')
     WHERE id = $1`,
    [saleId]
  );
}

export async function insertItemSaleTransaction(
  saleId: string,
  networkId: number,
  hash: string
): Promise<void> {
  const pool = getPool();
  await pool.query(
    `INSERT INTO transactions (sale_id, network_id, hash)
     VALUES ($1, $2, $3)
     ON CONFLICT (hash) DO NOTHING`,
    [saleId, networkId, hash]
  );
}

/** Correlación evento on-chain `ItemSold` ↔ `item_sales` (mismo deployment, comprador, ítem). */
export async function findUpfrontItemSaleByBuyerItemDeployment(opts: {
  item_id: string;
  buyer_wallet: string;
  deployment_id: string;
}): Promise<{ id: string; status: string } | null> {
  const pool = getPool();
  const { rows } = await pool.query<{ id: string; status: string }>(
    `SELECT s.id, s.status
     FROM item_sales s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.item_id = $1
       AND s.deployment_id = $2
       AND u.wallet_address = $3
       AND s.type = 'UPFRONT'
     ORDER BY s.created_at DESC
     LIMIT 1`,
    [opts.item_id, opts.deployment_id, opts.buyer_wallet]
  );
  return rows[0] ?? null;
}

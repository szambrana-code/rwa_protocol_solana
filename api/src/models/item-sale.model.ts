import { getPool } from "../config/database";

/** Compra BNPL: apertura + 4 cuotas (alineado al flujo RWA). */
const BNPL_ITEM_SALE_EXPECTED_PAYMENTS = 5;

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

export async function insertItemSalePnplPending(row: {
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
    ) VALUES ($1, $2, 'PNPL', 0, 0, $3, $4, $5, $6, 0, $7)
    RETURNING id`,
    [
      row.user_id,
      row.company_id,
      row.total_price_token,
      row.status,
      row.item_id,
      row.deployment_id,
      BNPL_ITEM_SALE_EXPECTED_PAYMENTS,
    ]
  );
  return rows[0]!.id;
}

export async function updateBnplItemSaleDraft(
  saleId: string,
  row: {
    user_id: string;
    deployment_id: string;
    total_price_token: number;
    status: string;
  }
): Promise<void> {
  const pool = getPool();
  await pool.query(
    `UPDATE item_sales SET
      user_id = $2,
      deployment_id = $3,
      total_price_token = $4,
      status = $5
     WHERE id = $1 AND type = 'PNPL'`,
    [saleId, row.user_id, row.deployment_id, row.total_price_token, row.status]
  );
}

export async function deleteItemSaleById(saleId: string): Promise<void> {
  const pool = getPool();
  await pool.query(`DELETE FROM item_sales WHERE id = $1`, [saleId]);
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
  total_price_token: number;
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
    total_price_token: number;
  }>(
    `SELECT s.id, s.user_id, s.type, s.item_id, s.deployment_id, s.status,
            s.total_price_token, d.network_id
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
      status = 'done',
      paid_amount_token = total_price_token,
      current_payments = 1,
      paid_date = (now() AT TIME ZONE 'UTC')
     WHERE id = $1`,
    [saleId]
  );
}

/** Tras confirmar la tx de compra BNPL on-chain (préstamo abierto). */
export async function markItemSaleBnplPurchaseConfirmed(saleId: string): Promise<void> {
  const pool = getPool();
  await pool.query(
    `UPDATE item_sales SET
      status = 'in_progress',
      current_payments = 1,
      paid_date = (now() AT TIME ZONE 'UTC')
     WHERE id = $1 AND type = 'PNPL'`,
    [saleId]
  );
}

/**
 * Tras confirmar la compra BNPL on-chain: fila en `transactions` (hash ligado al `item_sale`)
 * y actualización de `item_sales` (PNPL confirmado). Las compras BNPL también quedan en
 * `loan_transactions` vía `markLoanConfirmed` en el flujo de confirmación.
 */
export async function linkBnplPurchaseTxToItemSale(
  itemSaleId: string | null | undefined,
  networkId: number,
  signature: string
): Promise<void> {
  if (!itemSaleId) return;
  await insertItemSaleTransaction(itemSaleId, networkId, signature);
  await markItemSaleBnplPurchaseConfirmed(itemSaleId);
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

/**
 * Tras `pay_rwa_portion_automatic`: inserta en `transactions` y, solo si el hash es nuevo,
 * incrementa `current_payments` en PNPL (evita doble conteo en reintentos).
 */
export async function recordBnplPortionTxOnItemSale(
  itemSaleId: string | null | undefined,
  networkId: number,
  signature: string
): Promise<void> {
  if (!itemSaleId) return;
  const pool = getPool();
  await pool.query(
    `WITH ins AS (
       INSERT INTO transactions (sale_id, network_id, hash)
       VALUES ($1::uuid, $2::integer, $3)
       ON CONFLICT (hash) DO NOTHING
       RETURNING id
     )
     UPDATE item_sales s SET
       current_payments = LEAST(s.expected_payments, s.current_payments + 1),
       paid_date = (now() AT TIME ZONE 'UTC')
     FROM ins
     WHERE s.id = $1::uuid AND s.type = 'PNPL'`,
    [itemSaleId, networkId, signature]
  );
}

export type UpfrontItemSaleMatchRow = {
  id: string;
  status: string;
  user_id: string;
  company_id: string;
};

/** Correlación evento on-chain `ItemSold` ↔ `item_sales` (mismo deployment, comprador, ítem). */
export async function findUpfrontItemSaleByBuyerItemDeployment(opts: {
  item_id: string;
  buyer_wallet: string;
  deployment_id: string;
}): Promise<UpfrontItemSaleMatchRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<UpfrontItemSaleMatchRow>(
    `SELECT s.id, s.status, s.user_id, s.company_id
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

/** Última firma registrada para la venta (tabla `transactions`). */
export async function getLatestTransactionHashForItemSale(
  saleId: string,
  networkId: number
): Promise<string | null> {
  const pool = getPool();
  const { rows } = await pool.query<{ hash: string }>(
    `SELECT hash FROM transactions
     WHERE sale_id = $1 AND network_id = $2
     ORDER BY created_at DESC NULLS LAST, id DESC
     LIMIT 1`,
    [saleId, networkId]
  );
  return rows[0]?.hash ?? null;
}

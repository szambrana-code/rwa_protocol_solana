import { getPool } from "../config/database";

export type ItemIdReservationRow = {
  id: string;
  company_id: string;
  item_id: string;
  user_id: string;
  payment_mode: string;
  item_sale_id: string;
  loan_id: string | null;
  buyer_wallet: string;
  expires_at: Date;
  created_at: Date;
};

/** Elimina reservas caducadas para ese par (desbloquea catálogo). */
export async function deleteExpiredReservationsForCompanyItem(
  companyId: string,
  itemId: string
): Promise<void> {
  const pool = getPool();
  await pool.query(
    `DELETE FROM item_id_reservations
     WHERE company_id = $1 AND item_id = $2
       AND expires_at <= (now() AT TIME ZONE 'UTC')`,
    [companyId, itemId]
  );
}

/** Reserva vigente ligada a esta venta (segunda validación en confirm upfront). */
export async function findActiveReservationByItemSale(
  companyId: string,
  itemSaleId: string
): Promise<ItemIdReservationRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<ItemIdReservationRow>(
    `SELECT * FROM item_id_reservations
     WHERE company_id = $1 AND item_sale_id = $2
       AND expires_at > (now() AT TIME ZONE 'UTC')
     LIMIT 1`,
    [companyId, itemSaleId]
  );
  return rows[0] ?? null;
}

/** Reserva vigente ligada a este préstamo (segunda validación en confirm BNPL). */
export async function findActiveReservationByLoan(
  companyId: string,
  loanId: string
): Promise<ItemIdReservationRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<ItemIdReservationRow>(
    `SELECT * FROM item_id_reservations
     WHERE company_id = $1 AND loan_id = $2
       AND expires_at > (now() AT TIME ZONE 'UTC')
     LIMIT 1`,
    [companyId, loanId]
  );
  return rows[0] ?? null;
}

export async function hasActiveItemReservation(
  companyId: string,
  itemId: string
): Promise<boolean> {
  const pool = getPool();
  const { rows } = await pool.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM item_id_reservations r
       WHERE r.company_id = $1 AND r.item_id = $2
         AND r.expires_at > (now() AT TIME ZONE 'UTC')
     ) AS ok`,
    [companyId, itemId]
  );
  return Boolean(rows[0]?.ok);
}

export async function insertItemIdReservation(row: {
  company_id: string;
  item_id: string;
  user_id: string;
  payment_mode: string;
  item_sale_id: string;
  loan_id: string | null;
  buyer_wallet: string;
  expires_at: Date;
}): Promise<void> {
  const pool = getPool();
  await pool.query(
    `INSERT INTO item_id_reservations (
      company_id, item_id, user_id, payment_mode, item_sale_id, loan_id, buyer_wallet, expires_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      row.company_id,
      row.item_id,
      row.user_id,
      row.payment_mode,
      row.item_sale_id,
      row.loan_id,
      row.buyer_wallet,
      row.expires_at,
    ]
  );
}

export async function deleteReservationByItemSaleReturning(
  companyId: string,
  itemSaleId: string
): Promise<ItemIdReservationRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<ItemIdReservationRow>(
    `DELETE FROM item_id_reservations
     WHERE company_id = $1 AND item_sale_id = $2
     RETURNING *`,
    [companyId, itemSaleId]
  );
  return rows[0] ?? null;
}

export async function deleteReservationByLoanReturning(
  companyId: string,
  loanId: string
): Promise<ItemIdReservationRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<ItemIdReservationRow>(
    `DELETE FROM item_id_reservations
     WHERE company_id = $1 AND loan_id = $2
     RETURNING *`,
    [companyId, loanId]
  );
  return rows[0] ?? null;
}

/**
 * Caduca reservas vencidas y devuelve las filas borradas (para webhooks `item.released`).
 */
export async function deleteExpiredReservationsBatch(
  limit: number
): Promise<ItemIdReservationRow[]> {
  const pool = getPool();
  const lim = Math.min(Math.max(1, limit), 200);
  const { rows } = await pool.query<ItemIdReservationRow>(
    `WITH to_del AS (
       SELECT id FROM item_id_reservations
       WHERE expires_at <= (now() AT TIME ZONE 'UTC')
       ORDER BY expires_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     DELETE FROM item_id_reservations r
     USING to_del
     WHERE r.id = to_del.id
     RETURNING r.*`,
    [lim]
  );
  return rows;
}

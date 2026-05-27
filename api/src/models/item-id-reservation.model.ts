import { getPool } from "../config/database";

const nowUtc = "(now() AT TIME ZONE 'UTC')";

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
  released_at: Date | null;
  created_at: Date;
};

const activeReservationSql = `released_at IS NULL AND expires_at > ${nowUtc}`;

/** Marca como liberadas las reservas caducadas (desbloquea catálogo sin borrar filas). */
export async function releaseExpiredReservationsForCompanyItem(
  companyId: string,
  itemId: string
): Promise<void> {
  const pool = getPool();
  await pool.query(
    `UPDATE item_id_reservations
     SET released_at = ${nowUtc}
     WHERE company_id = $1 AND item_id = $2
       AND released_at IS NULL
       AND expires_at <= ${nowUtc}`,
    [companyId, itemId]
  );
}

/** @deprecated Usa releaseExpiredReservationsForCompanyItem */
export const deleteExpiredReservationsForCompanyItem =
  releaseExpiredReservationsForCompanyItem;

/** Reserva vigente ligada a esta venta (segunda validación en confirm upfront). */
export async function findActiveReservationByItemSale(
  companyId: string,
  itemSaleId: string
): Promise<ItemIdReservationRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<ItemIdReservationRow>(
    `SELECT * FROM item_id_reservations
     WHERE company_id = $1 AND item_sale_id = $2
       AND ${activeReservationSql}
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
       AND ${activeReservationSql}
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
         AND r.released_at IS NULL
         AND r.expires_at > ${nowUtc}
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

/** Libera la reserva (conserva fila) y devuelve la fila actualizada. */
export async function releaseReservationByItemSaleReturning(
  companyId: string,
  itemSaleId: string
): Promise<ItemIdReservationRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<ItemIdReservationRow>(
    `UPDATE item_id_reservations
     SET released_at = ${nowUtc}
     WHERE company_id = $1 AND item_sale_id = $2 AND released_at IS NULL
     RETURNING *`,
    [companyId, itemSaleId]
  );
  return rows[0] ?? null;
}

/** @deprecated Usa releaseReservationByItemSaleReturning */
export const deleteReservationByItemSaleReturning =
  releaseReservationByItemSaleReturning;

/** Libera la reserva (conserva fila) y devuelve la fila actualizada. */
export async function releaseReservationByLoanReturning(
  companyId: string,
  loanId: string
): Promise<ItemIdReservationRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<ItemIdReservationRow>(
    `UPDATE item_id_reservations
     SET released_at = ${nowUtc}
     WHERE company_id = $1 AND loan_id = $2 AND released_at IS NULL
     RETURNING *`,
    [companyId, loanId]
  );
  return rows[0] ?? null;
}

/** @deprecated Usa releaseReservationByLoanReturning */
export const deleteReservationByLoanReturning = releaseReservationByLoanReturning;

/**
 * Libera reservas vencidas (sin borrar) y devuelve las filas liberadas (webhooks `item.released`).
 */
export async function releaseExpiredReservationsBatch(
  limit: number
): Promise<ItemIdReservationRow[]> {
  const pool = getPool();
  const lim = Math.min(Math.max(1, limit), 200);
  const { rows } = await pool.query<ItemIdReservationRow>(
    `WITH to_release AS (
       SELECT id FROM item_id_reservations
       WHERE released_at IS NULL AND expires_at <= ${nowUtc}
       ORDER BY expires_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE item_id_reservations r
     SET released_at = ${nowUtc}
     FROM to_release
     WHERE r.id = to_release.id
     RETURNING r.*`,
    [lim]
  );
  return rows;
}

/** @deprecated Usa releaseExpiredReservationsBatch */
export const deleteExpiredReservationsBatch = releaseExpiredReservationsBatch;

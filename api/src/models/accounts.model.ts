import { getPool } from "../config/database";
import type { PurchaseAccountRow } from "../utils/purchase-flow-accounts";

/** INSERT multi-fila estable con node-pg (evita UNNEST + serialización de text[]). */
function bnplInsertChunks(
  networkId: number,
  loanId: string,
  rows: PurchaseAccountRow[]
): { sql: string; params: unknown[] } {
  const params: unknown[] = [networkId, loanId];
  const chunks: string[] = [];
  let p = 3;
  for (const r of rows) {
    chunks.push(
      `('bnpl', $1::integer, $2::uuid, NULL, $${p}::varchar(80), $${
        p + 1
      }::varchar(64))`
    );
    params.push(r.account_kind, r.pubkey);
    p += 2;
  }
  return { sql: chunks.join(",\n"), params };
}

function upfrontInsertChunks(
  networkId: number,
  upfrontPurchaseId: string,
  rows: PurchaseAccountRow[]
): { sql: string; params: unknown[] } {
  const params: unknown[] = [networkId, upfrontPurchaseId];
  const chunks: string[] = [];
  let p = 3;
  for (const r of rows) {
    chunks.push(
      `('upfront', $1::integer, NULL, $2::uuid, $${p}::varchar(80), $${
        p + 1
      }::varchar(64))`
    );
    params.push(r.account_kind, r.pubkey);
    p += 2;
  }
  return { sql: chunks.join(",\n"), params };
}

/**
 * Sustituye las filas `accounts` del préstamo (p. ej. tras insert o refresh de tx v0).
 */
export async function replaceAccountsForLoan(
  loanId: string,
  networkId: number,
  rows: PurchaseAccountRow[]
): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM accounts WHERE loan_id = $1", [loanId]);
    if (rows.length > 0) {
      const { sql, params } = bnplInsertChunks(networkId, loanId, rows);
      await client.query(
        `INSERT INTO accounts (flow, network_id, loan_id, upfront_purchase_id, account_kind, pubkey)
         VALUES ${sql}`,
        params
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* sin transacción activa */
    }
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Sustituye las filas `accounts` de la compra upfront.
 */
export async function replaceAccountsForUpfrontPurchase(
  upfrontPurchaseId: string,
  networkId: number,
  rows: PurchaseAccountRow[]
): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM accounts WHERE upfront_purchase_id = $1", [
      upfrontPurchaseId,
    ]);
    if (rows.length > 0) {
      const { sql, params } = upfrontInsertChunks(networkId, upfrontPurchaseId, rows);
      await client.query(
        `INSERT INTO accounts (flow, network_id, loan_id, upfront_purchase_id, account_kind, pubkey)
         VALUES ${sql}`,
        params
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* sin transacción activa */
    }
    throw e;
  } finally {
    client.release();
  }
}

import { getPool } from "../config/database";

export async function getBnplAltPointer(networkId: number): Promise<string | null> {
  try {
    const pool = getPool();
    const { rows } = await pool.query<{ alt_pubkey: string }>(
      `SELECT alt_pubkey FROM bnpl_alt_pointers WHERE network_id = $1`,
      [networkId]
    );
    return rows[0]?.alt_pubkey ?? null;
  } catch {
    return null;
  }
}

export async function upsertBnplAltPointer(
  networkId: number,
  altPubkey: string
): Promise<void> {
  const pool = getPool();
  await pool.query(
    `INSERT INTO bnpl_alt_pointers (network_id, alt_pubkey)
     VALUES ($1, $2)
     ON CONFLICT (network_id) DO UPDATE SET
       alt_pubkey = EXCLUDED.alt_pubkey,
       updated_at = (now() AT TIME ZONE 'UTC')`,
    [networkId, altPubkey]
  );
}

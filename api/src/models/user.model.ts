import { getPool } from '../config/database';

export async function getOrCreateUserByWallet(
  companyId: string,
  walletAddress: string,
  emailHint?: string
): Promise<{ id: string }> {
  const pool = getPool();
  const { rows: existing } = await pool.query<{ id: string }>(
    'SELECT id FROM users WHERE company_id = $1 AND wallet_address = $2 LIMIT 1',
    [companyId, walletAddress]
  );
  if (existing[0]) {
    return existing[0];
  }
  const email =
    emailHint?.trim() ||
    `wallet-${walletAddress.slice(0, 12)}@rwa-api.placeholder`;
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO users (email, wallet_address, company_id)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [email, walletAddress, companyId]
  );
  return rows[0]!;
}

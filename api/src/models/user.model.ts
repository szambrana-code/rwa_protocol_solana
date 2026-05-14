import { getPool } from "../config/database";

export async function getOrCreateUserByWallet(
  companyId: string,
  walletAddress: string,
  emailHint?: string
): Promise<{ id: string }> {
  const pool = getPool();
  const { rows: existing } = await pool.query<{ id: string }>(
    "SELECT id FROM users WHERE company_id = $1 AND wallet_address = $2 LIMIT 1",
    [companyId, walletAddress]
  );
  if (existing[0]) {
    return existing[0];
  }
  const email =
    emailHint?.trim() || `wallet-${walletAddress.slice(0, 12)}@rwa-api.placeholder`;
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO users (email, wallet_address, company_id)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [email, walletAddress, companyId]
  );
  return rows[0]!;
}

/** Wallet del usuario en el tenant de la compañía. */
export async function getUserWalletForCompany(
  companyId: string,
  userId: string
): Promise<string | null> {
  const pool = getPool();
  const { rows } = await pool.query<{ wallet_address: string }>(
    "SELECT wallet_address FROM users WHERE id = $1 AND company_id = $2 LIMIT 1",
    [userId, companyId]
  );
  const w = rows[0]?.wallet_address?.trim();
  return w && w.length > 0 ? w : null;
}

/** Email real del usuario (excluye placeholder generado solo por wallet). */
export async function getUserEmailForNotification(
  companyId: string,
  userId: string
): Promise<string | null> {
  const pool = getPool();
  const { rows } = await pool.query<{ email: string }>(
    "SELECT email FROM users WHERE id = $1 AND company_id = $2 LIMIT 1",
    [userId, companyId]
  );
  const email = rows[0]?.email?.trim();
  if (!email || !email.includes("@")) {
    return null;
  }
  if (email.includes("@rwa-api.placeholder")) {
    return null;
  }
  return email;
}

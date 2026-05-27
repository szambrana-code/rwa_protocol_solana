import { getPool } from "../config/database";

const PLACEHOLDER_EMAIL_DOMAIN = "@rwa-api.placeholder";

function normalizeBuyerEmailHint(emailHint?: string): string | undefined {
  const email = emailHint?.trim();
  if (!email || !email.includes("@")) {
    return undefined;
  }
  if (email.includes(PLACEHOLDER_EMAIL_DOMAIN)) {
    return undefined;
  }
  return email;
}

export async function getOrCreateUserByWallet(
  companyId: string,
  walletAddress: string,
  emailHint?: string
): Promise<{ id: string }> {
  const pool = getPool();
  const hint = normalizeBuyerEmailHint(emailHint);
  const { rows: existing } = await pool.query<{ id: string; email: string }>(
    "SELECT id, email FROM users WHERE company_id = $1 AND wallet_address = $2 LIMIT 1",
    [companyId, walletAddress]
  );
  if (existing[0]) {
    if (hint && existing[0].email.includes(PLACEHOLDER_EMAIL_DOMAIN)) {
      await pool.query(
        `UPDATE users SET email = $1
         WHERE id = $2 AND company_id = $3 AND email LIKE '%' || $4`,
        [hint, existing[0].id, companyId, PLACEHOLDER_EMAIL_DOMAIN]
      );
    }
    return { id: existing[0].id };
  }
  const email =
    hint || `wallet-${walletAddress.slice(0, 12)}${PLACEHOLDER_EMAIL_DOMAIN}`;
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

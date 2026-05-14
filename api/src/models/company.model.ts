import { getPool } from "../config/database";

export type CompanyRow = {
  id: string;
  name: string;
  wallet_address: string;
  jwt_secret: string;
  email: string;
  password: string;
  api_key: string;
  spread: number;
  default_token: string;
  default_network_id: number;
  default_payment_mode: string;
  status: "develop" | "production" | "testing";
  created_at: Date;
  /** URL del comercio para POST salientes (webhooks Web2); ver MERCHANT_WEBHOOK_W2_ENABLED. */
  webhook_url?: string | null;
  /** Secreto para firmar/validar payloads (HMAC + cabeceras); opcional. */
  webhook_secret?: string | null;
};

export async function getCompanyById(companyId: string): Promise<CompanyRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<CompanyRow>(
    "SELECT * FROM companies WHERE id = $1",
    [companyId]
  );
  return rows[0] ?? null;
}

export async function getCompanySecretByCompanyId(
  companyId: string
): Promise<string | null> {
  const pool = getPool();
  const { rows } = await pool.query<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM companies WHERE id = $1",
    [companyId]
  );
  return rows[0]?.jwt_secret ?? null;
}

export async function listCompaniesByNetworkId(
  networkId: number
): Promise<CompanyRow[]> {
  const pool = getPool();
  const { rows } = await pool.query<CompanyRow>(
    "SELECT * FROM companies WHERE default_network_id = $1 ORDER BY created_at ASC",
    [networkId]
  );
  return rows;
}

/** Webhooks salientes Web2 (MERCHANT_WEBHOOK_W2_ENABLED). */
export async function updateCompanyMerchantWebhookSettings(
  companyId: string,
  params: { webhookUrl: string | null; webhookSecret: string | null }
): Promise<void> {
  const pool = getPool();
  await pool.query(
    `UPDATE companies SET webhook_url = $1, webhook_secret = $2 WHERE id = $3`,
    [params.webhookUrl, params.webhookSecret, companyId]
  );
}

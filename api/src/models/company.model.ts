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

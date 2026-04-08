import { getPool } from "../config/database";

export type DeploymentRow = {
  id: string;
  network_id: number;
  master_address: string;
  bnpl_address: string;
  upfront_address: string;
  authorization_address: string;
  token_pool_address: string;
  limits_address: string;
  created_at: Date;
};

export async function getDeploymentByNetworkId(
  networkId: number
): Promise<DeploymentRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<DeploymentRow>(
    "SELECT * FROM deployments WHERE network_id = $1 LIMIT 1",
    [networkId]
  );
  return rows[0] ?? null;
}

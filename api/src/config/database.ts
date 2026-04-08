import { Pool } from "pg";
import { logger } from "../utils/logger";

let pool: Pool | null = null;

function sslFromEnv(): boolean | { rejectUnauthorized: boolean } | undefined {
  if (process.env.DATABASE_SSL === "true") {
    return { rejectUnauthorized: false };
  }
  return undefined;
}

export function getPool(): Pool {
  if (!pool) {
    throw new Error(
      "Base de datos no configurada: defina DATABASE_URL y llame a connectDatabase()"
    );
  }
  return pool;
}

export async function connectDatabase(): Promise<void> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    logger.warn("DATABASE_URL no definida; la API arranca sin pool PostgreSQL");
    return;
  }

  pool = new Pool({
    connectionString: url,
    ssl: sslFromEnv(),
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  const client = await pool.connect();
  try {
    await client.query("SELECT 1");
    logger.info("PostgreSQL: conexión verificada");
  } finally {
    client.release();
  }
}

export async function closeDatabasePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
    logger.info("PostgreSQL: pool cerrado");
  }
}

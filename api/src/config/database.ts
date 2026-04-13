import { Pool } from "pg";
import { logger } from "../utils/logger";
import { parsePgConnectionString } from "./pg-ssl";

let pool: Pool | null = null;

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

  const { connectionString, ssl } = parsePgConnectionString(url);

  pool = new Pool({
    connectionString,
    ssl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  const client = await pool.connect();
  try {
    await client.query("SELECT 1");
    logger.info("PostgreSQL: conexión verificada");

    const acc = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'accounts'
      ) AS exists`
    );
    if (!acc.rows[0]?.exists) {
      logger.warn(
        "PostgreSQL: falta la tabla `accounts`. Ejecuta en api/: npm run migrate " +
          "(archivo 006_accounts.sql). Hasta entonces las compras BNPL/upfront fallarán al persistir cuentas on-chain."
      );
    }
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

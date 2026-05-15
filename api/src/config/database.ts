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

    const w2Enabled = process.env.MERCHANT_WEBHOOK_W2_ENABLED === "true";
    const { rows: w2Schema } = await client.query<{
      has_reservations: boolean;
      has_webhook_url_col: boolean;
    }>(
      `SELECT
         EXISTS (
           SELECT 1 FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name = 'item_id_reservations'
         ) AS has_reservations,
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'companies' AND column_name = 'webhook_url'
         ) AS has_webhook_url_col`
    );
    const hasReservations = Boolean(w2Schema[0]?.has_reservations);
    const hasWebhookCol = Boolean(w2Schema[0]?.has_webhook_url_col);
    if (!hasReservations || !hasWebhookCol) {
      logger.warn(
        "PostgreSQL: faltan objetos Web2 (migración 015_merchant_webhook_w2_reservations.sql). " +
          `item_id_reservations=${
            hasReservations ? "ok" : "NO"
          }, companies.webhook_url=${hasWebhookCol ? "ok" : "NO"}. ` +
          "Ejecuta en api/: npm run migrate"
      );
    } else if (w2Enabled) {
      logger.info(
        "PostgreSQL: esquema Web2 comercio OK (item_id_reservations + companies.webhook_url)"
      );
    }

    if (w2Enabled && (!hasReservations || !hasWebhookCol)) {
      logger.error(
        "MERCHANT_WEBHOOK_W2_ENABLED=true pero la migración 015 no está aplicada; " +
          "no se persistirán reservas ni webhook_url en companies hasta npm run migrate"
      );
    }
    if (!w2Enabled) {
      logger.info(
        "Webhooks comercio W2: desactivados (MERCHANT_WEBHOOK_W2_ENABLED distinto de true). " +
          "No se insertan filas en item_id_reservations tras /merso-buy-item."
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

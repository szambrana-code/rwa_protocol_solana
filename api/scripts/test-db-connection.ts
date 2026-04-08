/**
 * Prueba DATABASE_URL (misma lógica SSL que run-migrations).
 * Uso (desde api/): npx ts-node scripts/test-db-connection.ts
 */

import "dotenv/config";
import { Client } from "pg";

function sslFromEnv(): boolean | { rejectUnauthorized: boolean } | undefined {
  if (process.env.DATABASE_SSL === "true") {
    return { rejectUnauthorized: false };
  }
  return undefined;
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error("DATABASE_URL no definida");
    process.exit(1);
  }
  const client = new Client({ connectionString: url, ssl: sslFromEnv() });
  await client.connect();
  const r = await client.query("SELECT current_database() AS db, now() AS now");
  console.log("PostgreSQL OK:", r.rows[0]);
  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

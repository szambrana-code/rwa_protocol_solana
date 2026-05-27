/**
 * Prueba DATABASE_URL (misma lógica SSL que run-migrations).
 * Uso (desde api/): npx ts-node scripts/test-db-connection.ts
 */

import "dotenv/config";
import { Client } from "pg";
import { parsePgConnectionString } from "../src/config/pg-ssl";

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error("DATABASE_URL no definida");
    process.exit(1);
  }
  const { connectionString, ssl } = parsePgConnectionString(url);
  const client = new Client({ connectionString, ssl });
  await client.connect();
  const r = await client.query("SELECT current_database() AS db, now() AS now");
  console.log("PostgreSQL OK:", r.rows[0]);
  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

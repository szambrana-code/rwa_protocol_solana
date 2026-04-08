/**
 * Lista migraciones aplicadas (tabla api_schema_migrations).
 * Uso: npx ts-node scripts/migrate-status.ts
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
  try {
    const exists = await client.query(`
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'api_schema_migrations'
    `);
    if (exists.rowCount === 0) {
      console.log("No existe api_schema_migrations (ejecuta npm run migrate primero).");
      return;
    }
    const { rows } = await client.query<{
      filename: string;
      applied_at: Date;
    }>("SELECT filename, applied_at FROM api_schema_migrations ORDER BY filename ASC");
    if (rows.length === 0) {
      console.log("Ninguna migración registrada aún.");
      return;
    }
    for (const r of rows) {
      console.log(`${r.filename}\t${r.applied_at.toISOString()}`);
    }
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

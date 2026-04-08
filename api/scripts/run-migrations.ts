/**
 * Aplica migraciones SQL ordenadas en database/migrations/*.sql
 * y registra cada archivo en api_schema_migrations (idempotente por nombre de archivo).
 *
 * Uso (desde api/): npm run migrate
 * Variables: DATABASE_URL, DATABASE_SSL=true opcional
 */

import "dotenv/config";
import fs from "fs";
import path from "path";
import { Client } from "pg";

function sslFromEnv(): boolean | { rejectUnauthorized: boolean } | undefined {
  if (process.env.DATABASE_SSL === "true") {
    return { rejectUnauthorized: false };
  }
  return undefined;
}

const MIGRATIONS_TABLE = `
CREATE TABLE IF NOT EXISTS api_schema_migrations (
  filename VARCHAR(255) PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);
`;

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error(
      "DATABASE_URL no está definida. Copia api/.env.example a api/.env y configúrala."
    );
    process.exit(1);
  }

  const migrationsDir = path.join(__dirname, "../database/migrations");
  if (!fs.existsSync(migrationsDir)) {
    console.error("No existe el directorio database/migrations");
    process.exit(1);
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  if (files.length === 0) {
    console.error("No hay archivos .sql en database/migrations");
    process.exit(1);
  }

  const client = new Client({
    connectionString: url,
    ssl: sslFromEnv(),
  });

  await client.connect();
  try {
    await client.query(MIGRATIONS_TABLE);

    for (const filename of files) {
      const done = await client.query(
        "SELECT 1 FROM api_schema_migrations WHERE filename = $1",
        [filename]
      );
      if (done.rowCount && done.rowCount > 0) {
        console.log("[skip]", filename);
        continue;
      }

      const fullPath = path.join(migrationsDir, filename);
      const sql = fs.readFileSync(fullPath, "utf8");

      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO api_schema_migrations (filename) VALUES ($1)", [
          filename,
        ]);
        await client.query("COMMIT");
        console.log("[ok]  ", filename);
      } catch (e) {
        await client.query("ROLLBACK");
        console.error("[fail]", filename, e);
        process.exit(1);
      }
    }

    console.log("Migraciones completadas.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

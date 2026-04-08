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

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error(
      "DATABASE_URL no está definida. Copia api/.env.example a api/.env y configúrala."
    );
    process.exit(1);
  }

  const schemaPath = path.join(__dirname, "../database/schema.sql");
  const sql = fs.readFileSync(schemaPath, "utf8");

  const client = new Client({
    connectionString: url,
    ssl: sslFromEnv(),
  });

  await client.connect();
  try {
    await client.query(sql);
    console.log("Migración aplicada: database/schema.sql");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

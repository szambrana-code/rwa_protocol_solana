/**
 * Lista columnas e índices de tablas clave del esquema RWA API.
 * Uso (desde api/): npx ts-node scripts/check-table-structure.ts
 */

import "dotenv/config";
import { connectDatabase, getPool, closeDatabase } from "../src/config/database";

const TABLES = [
  "companies",
  "users",
  "deployments",
  "item_sales",
  "transactions",
  "loans",
  "loan_transactions",
  "upfront_purchases",
  "accounts",
];

async function describeTable(tableName: string): Promise<void> {
  const pool = getPool();
  const exists = await pool.query(
    `SELECT EXISTS (
      SELECT FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = $1
    )`,
    [tableName]
  );
  if (!exists.rows[0]?.exists) {
    console.log(`\n[${tableName}] no existe`);
    return;
  }

  const cols = await pool.query(
    `SELECT column_name, data_type, is_nullable
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [tableName]
  );
  console.log(`\n[${tableName}] columnas: ${cols.rows.length}`);
  for (const r of cols.rows as {
    column_name: string;
    data_type: string;
    is_nullable: string;
  }[]) {
    console.log(
      `  - ${r.column_name}: ${r.data_type} ${
        r.is_nullable === "YES" ? "NULL" : "NOT NULL"
      }`
    );
  }

  const idx = await pool.query(
    `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = $1`,
    [tableName]
  );
  if (idx.rows.length) {
    console.log(
      `  índices: ${idx.rows.map((x: { indexname: string }) => x.indexname).join(", ")}`
    );
  }
}

async function main(): Promise<void> {
  await connectDatabase();
  try {
    for (const t of TABLES) {
      await describeTable(t);
    }
    console.log("\nListo.");
  } finally {
    await closeDatabase();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

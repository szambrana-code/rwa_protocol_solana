/**
 * Lee el último préstamo / venta upfront y sugiere variables para scripts y .env de prueba.
 * Uso (desde api/): npx ts-node scripts/get-test-values.ts
 */

import "dotenv/config";
import { connectDatabase, getPool, closeDatabase } from "../src/config/database";

async function main(): Promise<void> {
  await connectDatabase();
  const pool = getPool();

  try {
    const base = process.env.API_URL?.trim() || "http://127.0.0.1:3000";

    const loanR = await pool.query(
      `SELECT l.id AS loan_id, l.buyer_wallet, l.item_id, l.item_price_u64, l.status, l.loan_pda,
              c.id AS company_id, c.name AS company_name
       FROM loans l
       INNER JOIN companies c ON c.id = l.company_id
       ORDER BY l.created_at DESC
       LIMIT 1`
    );

    const saleR = await pool.query(
      `SELECT s.id AS item_sale_id, s.item_id, s.status, s.type, c.id AS company_id, c.name AS company_name
       FROM item_sales s
       INNER JOIN companies c ON c.id = s.company_id
       WHERE s.type = 'UPFRONT'
       ORDER BY s.paid_date DESC NULLS LAST, s.id DESC
       LIMIT 1`
    );

    console.log("--- RWA API: valores sugeridos para pruebas ---\n");
    console.log(`API_URL=${base}`);

    if (loanR.rows[0]) {
      const r = loanR.rows[0] as Record<string, string>;
      console.log("\n# Último préstamo BNPL");
      console.log(`TEST_COMPANY_ID=${r.company_id}`);
      console.log(`TEST_USER_ADDRESS=${r.buyer_wallet}`);
      console.log(`TEST_ITEM_ID=${r.item_id}`);
      console.log(`TEST_ITEM_PRICE=${r.item_price_u64}`);
      console.log(`TEST_LOAN_ID=${r.loan_id}`);
      console.log(`# loan_pda=${r.loan_pda} status=${r.status}`);
    } else {
      console.log("\n(sin filas en loans)");
    }

    if (saleR.rows[0]) {
      const s = saleR.rows[0] as Record<string, string>;
      console.log("\n# Última venta UPFRONT");
      console.log(`TEST_COMPANY_ID=${s.company_id}`);
      console.log(`TEST_ITEM_SALE_ID=${s.item_sale_id}`);
      console.log(`TEST_ITEM_ID=${s.item_id}`);
    }

    console.log(
      "\n# La api_key no se puede leer desde BD (bcrypt). Usa TEST_API_KEY en .env o .api-keys.json"
    );
    console.log("\nEjemplo test-api:complete:");
    console.log(
      `API_URL=${base} TEST_COMPANY_ID=... TEST_API_KEY=... TEST_USER_ADDRESS=... npx ts-node scripts/test-api-complete.ts`
    );
  } finally {
    await closeDatabase();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

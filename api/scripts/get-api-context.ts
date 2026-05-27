/**
 * Lista compañías en BD y ayuda con TEST_API_KEY (.env o .api-keys.json).
 * La api_key en BD está hasheada; no se puede recuperar.
 * Uso (desde api/): npx ts-node scripts/get-api-context.ts
 */

import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { connectDatabase, getPool, closeDatabasePool } from "../src/config/database";

async function main(): Promise<void> {
  await connectDatabase();
  const pool = getPool();
  try {
    const { rows } = await pool.query(
      `SELECT id, name, default_network_id, default_payment_mode, created_at
       FROM companies
       ORDER BY created_at DESC
       LIMIT 20`
    );
    console.log("Compañías (usa TEST_COMPANY_ID=id):\n");
    for (const r of rows as Record<string, unknown>[]) {
      console.log(
        `  ${r.id}  ${r.name}  network=${r.default_network_id} mode=${r.default_payment_mode}`
      );
    }
    if (rows.length === 0) {
      console.log("  (ninguna — ejecuta migración y datos de prueba manualmente)");
    }

    const fromEnv = process.env.TEST_API_KEY?.trim();
    if (fromEnv) {
      console.log("\nTEST_API_KEY: definida en entorno (longitud", fromEnv.length, ")");
    }

    const keysPath = path.join(__dirname, "..", ".api-keys.json");
    if (fs.existsSync(keysPath)) {
      console.log("\n.api-keys.json encontrado (mapa company_id -> api_key en claro).");
      try {
        const j = JSON.parse(fs.readFileSync(keysPath, "utf8")) as Record<
          string,
          string
        >;
        console.log("  claves:", Object.keys(j).length);
      } catch {
        console.log("  (JSON inválido)");
      }
    } else {
      console.log(
        '\nSin .api-keys.json. Crea uno: { "<company-uuid>": "tu_api_key_plana" }'
      );
    }
  } finally {
    await closeDatabasePool();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

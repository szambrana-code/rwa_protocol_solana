/**
 * Alinea `companies.default_token` con el mint que usa el preconfig / stress.
 * Necesario si ya existía la fila en BD y se recrearon mints on-chain (segunda pasada del preconfig).
 *
 * Desde `api/`:
 *   npx ts-node scripts/update-company-default-token.ts --company-id <uuid> --default-token <mint>
 */

import "dotenv/config";
import { connectDatabase, getPool, closeDatabasePool } from "../src/config/database";

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    let key: string;
    let val: string;
    if (a.includes("=")) {
      const eq = a.indexOf("=");
      key = a.slice(2, eq).replace(/-/g, "_");
      val = a.slice(eq + 1);
    } else {
      key = a.slice(2).replace(/-/g, "_");
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error(`Falta valor para ${a}`);
      }
      val = next;
      i++;
    }
    out[key] = val;
  }
  return out;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv);
  const companyId = args.company_id?.trim();
  const defaultToken = args.default_token?.trim();
  if (!companyId || !defaultToken) {
    console.error(
      "Uso: npx ts-node scripts/update-company-default-token.ts --company-id <uuid> --default-token <mint>"
    );
    process.exit(1);
  }
  if (defaultToken.length > 64) {
    throw new Error("default_token demasiado largo (máx. 64)");
  }

  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("Define DATABASE_URL (p. ej. en api/.env)");
  }

  await connectDatabase();
  const pool = getPool();
  try {
    const r = await pool.query(
      `UPDATE companies SET default_token = $1 WHERE id = $2`,
      [defaultToken, companyId]
    );
    if (r.rowCount === 0) {
      throw new Error(
        `No existe companies.id=${companyId}; no se actualizó default_token`
      );
    }
    console.log(
      `✅ default_token actualizado para company ${companyId} → ${defaultToken}`
    );
  } finally {
    await closeDatabasePool();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

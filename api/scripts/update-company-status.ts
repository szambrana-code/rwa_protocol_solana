/**
 * Actualiza companies.status con validación estricta.
 *
 * Uso (desde api/):
 *   npx ts-node scripts/update-company-status.ts --company-id <UUID> --status develop
 *   npx ts-node scripts/update-company-status.ts --all --status production
 */

import "dotenv/config";
import { connectDatabase, getPool, closeDatabasePool } from "../src/config/database";

type AllowedStatus = "develop" | "production" | "testing";

const ALLOWED_STATUSES: ReadonlySet<string> = new Set([
  "develop",
  "production",
  "testing",
]);

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      continue;
    }
    if (arg === "--all") {
      out.all = true;
      continue;
    }
    const key = arg.slice(2).replace(/-/g, "_");
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Falta valor para ${arg}`);
    }
    out[key] = value;
    i++;
  }
  return out;
}

function normalizeStatus(value: string): AllowedStatus {
  const normalized = value.trim().toLowerCase();
  if (!ALLOWED_STATUSES.has(normalized)) {
    throw new Error("status inválido. Usa: develop | production | testing");
  }
  return normalized as AllowedStatus;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv);
  const statusRaw = args.status;
  if (typeof statusRaw !== "string" || !statusRaw.trim()) {
    throw new Error("Obligatorio: --status <develop|production|testing>");
  }

  const status = normalizeStatus(statusRaw);
  const updateAll = args.all === true;
  const companyId = typeof args.company_id === "string" ? args.company_id.trim() : "";

  if (!updateAll && !companyId) {
    throw new Error("Indica --company-id <UUID> o usa --all");
  }
  if (updateAll && companyId) {
    throw new Error("Usa solo uno: --all o --company-id");
  }

  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("Define DATABASE_URL (p. ej. en api/.env)");
  }

  await connectDatabase();
  const pool = getPool();
  try {
    if (updateAll) {
      const res = await pool.query(
        `UPDATE companies
         SET status = $1
         WHERE status IS DISTINCT FROM $1`,
        [status]
      );
      console.log(`OK. companies actualizadas: ${res.rowCount ?? 0}. status=${status}`);
      return;
    }

    const res = await pool.query<{ id: string; status: AllowedStatus }>(
      `UPDATE companies
       SET status = $1
       WHERE id = $2
       RETURNING id, status`,
      [status, companyId]
    );
    if (!res.rowCount) {
      throw new Error(`No existe company_id=${companyId}`);
    }
    console.log(`OK. company_id=${res.rows[0]!.id} status=${res.rows[0]!.status}`);
  } finally {
    await closeDatabasePool();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

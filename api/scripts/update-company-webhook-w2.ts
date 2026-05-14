/**
 * Actualiza `companies.webhook_url` y/o `companies.webhook_secret` (webhooks Web2 / reserva item_id).
 * Ver docs/webhook-comercio-reserva-item.md
 *
 * Uso (desde api/):
 *
 *   npx ts-node scripts/update-company-webhook-w2.ts \
 *     --company-id <UUID> \
 *     --webhook-url https://tu-tienda.example.com/api/merso-webhook
 *
 *   (Si la compañía aún no tenía secreto y pones URL, se genera `webhook_secret` y se imprime una vez.)
 *
 *   npx ts-node scripts/update-company-webhook-w2.ts \
 *     --company-id <UUID> \
 *     --webhook-secret <plano>
 *
 *   npx ts-node scripts/update-company-webhook-w2.ts \
 *     --company-id <UUID> \
 *     --generate-webhook-secret
 *
 *   npx ts-node scripts/update-company-webhook-w2.ts \
 *     --company-id <UUID> \
 *     --clear-webhook
 *
 * Opcional: --dry-run
 */

import "dotenv/config";
import * as crypto from "crypto";
import { connectDatabase, getPool, closeDatabasePool } from "../src/config/database";

const MAX_WEBHOOK_URL_LEN = 2048;

function randomHex(bytes: number): string {
  return crypto.randomBytes(bytes).toString("hex");
}

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      continue;
    }
    if (a === "--dry-run") {
      out.dry_run = true;
      continue;
    }
    if (a === "--clear-webhook") {
      out.clear_webhook = true;
      continue;
    }
    if (a === "--generate-webhook-secret") {
      out.generate_webhook_secret = true;
      continue;
    }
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

function requireStr(args: Record<string, string | boolean>, k: string): string {
  const v = args[k];
  if (typeof v !== "string" || !v.trim()) {
    throw new Error(`Obligatorio: --${k.replace(/_/g, "-")} <valor>`);
  }
  return v.trim();
}

function isUuidLike(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    id
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv);
  const companyId = requireStr(args, "company_id");
  if (!isUuidLike(companyId)) {
    throw new Error("--company-id no parece un UUID válido");
  }

  const dryRun = args.dry_run === true;
  const clearWebhook = args.clear_webhook === true;
  const genFlag = args.generate_webhook_secret === true;
  const hasUrlArg = typeof args.webhook_url === "string";
  const hasSecretArg = typeof args.webhook_secret === "string";

  if (clearWebhook && (hasUrlArg || hasSecretArg || genFlag)) {
    throw new Error(
      "No combines --clear-webhook con --webhook-url / --webhook-secret / --generate-webhook-secret"
    );
  }
  if (genFlag && hasSecretArg) {
    throw new Error("Usa solo uno: --generate-webhook-secret o --webhook-secret");
  }

  if (!clearWebhook && !hasUrlArg && !hasSecretArg && !genFlag) {
    throw new Error(
      "Indica --clear-webhook, o --webhook-url, o --webhook-secret, o --generate-webhook-secret"
    );
  }

  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("Define DATABASE_URL (p. ej. en api/.env)");
  }

  await connectDatabase();
  const pool = getPool();

  try {
    const cur = await pool.query<{
      webhook_url: string | null;
      webhook_secret: string | null;
    }>(`SELECT webhook_url, webhook_secret FROM companies WHERE id = $1`, [companyId]);
    if (cur.rowCount === 0) {
      throw new Error(`No existe companies.id = ${companyId}`);
    }
    const row = cur.rows[0]!;

    if (clearWebhook) {
      if (dryRun) {
        console.log("[dry-run] Se pondrían webhook_url y webhook_secret a NULL.");
        return;
      }
      await pool.query(
        `UPDATE companies SET webhook_url = NULL, webhook_secret = NULL WHERE id = $1`,
        [companyId]
      );
      console.log("Webhook Web2 limpiado (URL y secreto en NULL).");
      return;
    }

    let newUrl: string | null | undefined;
    if (hasUrlArg) {
      const u = (args.webhook_url as string).trim();
      newUrl = u === "" ? null : u;
      if (newUrl && newUrl.length > MAX_WEBHOOK_URL_LEN) {
        throw new Error(`webhook_url demasiado largo (máx. ${MAX_WEBHOOK_URL_LEN})`);
      }
    }

    let newSecret: string | null | undefined;
    let printedSecret: string | undefined;

    if (genFlag) {
      newSecret = randomHex(32);
      printedSecret = newSecret;
    } else if (hasSecretArg) {
      const s = (args.webhook_secret as string).trim();
      newSecret = s === "" ? null : s;
    } else if (hasUrlArg && newUrl !== undefined && newUrl !== null) {
      if (!row.webhook_secret) {
        newSecret = randomHex(32);
        printedSecret = newSecret;
      }
    }

    const sets: string[] = [];
    const vals: unknown[] = [];
    let p = 1;
    if (newUrl !== undefined) {
      sets.push(`webhook_url = $${p}`);
      vals.push(newUrl);
      p++;
    }
    if (newSecret !== undefined) {
      sets.push(`webhook_secret = $${p}`);
      vals.push(newSecret);
      p++;
    }

    if (sets.length === 0) {
      throw new Error("Nada que actualizar (¿URL vacía sin otros cambios?)");
    }

    if (dryRun) {
      console.log(
        "[dry-run] UPDATE companies SET",
        sets.join(", "),
        "WHERE id =",
        companyId
      );
      if (printedSecret) {
        console.log("[dry-run] Se generaría webhook_secret nuevo (no mostrado).");
      }
      return;
    }

    vals.push(companyId);
    await pool.query(`UPDATE companies SET ${sets.join(", ")} WHERE id = $${p}`, vals);

    console.log("Compañía actualizada (webhook Web2).");
    if (newUrl !== undefined) {
      console.log(`  webhook_url: ${newUrl === null ? "(NULL)" : newUrl}`);
    }
    if (printedSecret) {
      console.log(
        `  webhook_secret (plana, guárdala en tu receptor): ${printedSecret}`
      );
    } else if (newSecret !== undefined && hasSecretArg) {
      console.log(
        "  webhook_secret: actualizado (valor proporcionado por CLI, no se repite)."
      );
    } else if (newSecret !== undefined) {
      console.log("  webhook_secret: actualizado.");
    }
  } finally {
    await closeDatabasePool();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

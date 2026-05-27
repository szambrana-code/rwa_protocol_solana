/**
 * Inserta una fila en `companies` con `api_key` hasheada (bcrypt), lista para POST /auth.
 *
 * Requiere `DATABASE_URL` (p. ej. `api/.env`). Ejecutar desde el directorio `api/`:
 *
 *   npx ts-node scripts/create-company.ts \
 *     --name "Comercio prueba" \
 *     --wallet-address <PUBKEY_COMERCIO> \
 *     --email comercio@example.com \
 *     --default-token <MINT_ADDRESS> \
 *     --default-network-id 1
 *
 * Opcionales:
 *   --api-key <plana>     (si no: se genera y se muestra una sola vez)
 *   --jwt-secret <texto>  (si no: aleatorio)
 *   --password <plana>    (columna companies.password, bcrypt en BD; si no: aleatorio mostrado)
 *   --payment-mode PNPL|UPFRONT  (por defecto PNPL)
 *   --spread <int>        (por defecto 0)
 *   --webhook-url <https://…>  Webhooks Web2 (MERCHANT_WEBHOOK_W2_ENABLED); opcional
 *   --webhook-secret <plano>   Si omites y pusiste --webhook-url, se genera y se muestra una vez
 *   --append-keys         añade { "<uuid>": "<api_key_plana>" } a `api/.api-keys.json`
 *   --dry-run             solo valida y muestra lo que insertaría
 */

import "dotenv/config";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import bcrypt from "bcrypt";
import { connectDatabase, getPool, closeDatabasePool } from "../src/config/database";

const BCRYPT_ROUNDS = 10;

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      continue;
    }
    if (a === "--append-keys") {
      out.append_keys = true;
      continue;
    }
    if (a === "--dry-run") {
      out.dry_run = true;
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

function randomHex(bytes: number): string {
  return crypto.randomBytes(bytes).toString("hex");
}

function randomJwtSecret(): string {
  return crypto.randomBytes(32).toString("base64url");
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv);

  const name = requireStr(args, "name");
  const walletAddress = requireStr(args, "wallet_address");
  const email = requireStr(args, "email");
  const defaultToken = requireStr(args, "default_token");
  const defaultNetworkIdStr = requireStr(args, "default_network_id");
  const defaultNetworkId = Number(defaultNetworkIdStr);
  if (!Number.isInteger(defaultNetworkId)) {
    throw new Error("--default-network-id debe ser un entero");
  }

  if (walletAddress.length > 64) {
    throw new Error("wallet_address demasiado largo (máx. 64)");
  }
  if (defaultToken.length > 64) {
    throw new Error("default_token demasiado largo (máx. 64)");
  }

  const paymentRaw = (
    (args.payment_mode as string | undefined)?.trim() || "PNPL"
  ).toUpperCase();
  if (paymentRaw !== "PNPL" && paymentRaw !== "UPFRONT") {
    throw new Error("--payment-mode debe ser PNPL o UPFRONT");
  }

  const spreadStr = (args.spread as string | undefined)?.trim() || "0";
  const spread = Number(spreadStr);
  if (!Number.isInteger(spread)) {
    throw new Error("--spread debe ser un entero");
  }

  let apiKeyPlain =
    typeof args.api_key === "string" && args.api_key.trim()
      ? args.api_key.trim()
      : randomHex(12);
  const jwtSecret =
    typeof args.jwt_secret === "string" && args.jwt_secret.trim()
      ? args.jwt_secret.trim()
      : randomJwtSecret();
  let passwordPlain =
    typeof args.password === "string" && args.password.trim()
      ? args.password.trim()
      : randomHex(8);

  const apiKeyHash = bcrypt.hashSync(apiKeyPlain, BCRYPT_ROUNDS);
  const passwordHash = bcrypt.hashSync(passwordPlain, BCRYPT_ROUNDS);

  const MAX_WEBHOOK_URL_LEN = 2048;
  const hasWebhookUrlArg = typeof args.webhook_url === "string";
  const webhookUrlTrim = hasWebhookUrlArg ? (args.webhook_url as string).trim() : "";
  const webhookUrl: string | null =
    hasWebhookUrlArg && webhookUrlTrim.length > 0 ? webhookUrlTrim : null;
  if (webhookUrl && webhookUrl.length > MAX_WEBHOOK_URL_LEN) {
    throw new Error(`webhook_url demasiado largo (máx. ${MAX_WEBHOOK_URL_LEN})`);
  }

  const hasWebhookSecretArg = typeof args.webhook_secret === "string";
  let webhookSecretPlain: string | null = null;
  let webhookSecretGenerated = false;
  if (hasWebhookSecretArg) {
    const s = (args.webhook_secret as string).trim();
    webhookSecretPlain = s === "" ? null : s;
  } else if (webhookUrl) {
    webhookSecretPlain = randomHex(32);
    webhookSecretGenerated = true;
  }

  const dryRun = args.dry_run === true;

  if (dryRun) {
    console.log("[dry-run] Se insertaría compañía:", {
      name,
      wallet_address: walletAddress,
      email,
      default_token: defaultToken,
      default_network_id: defaultNetworkId,
      default_payment_mode: paymentRaw,
      spread,
      api_key_plain: "(generada o --api-key)",
      jwt_secret: "(generado o --jwt-secret)",
      password: "(bcrypt en BD)",
      webhook_url: webhookUrl,
      webhook_secret: webhookSecretPlain
        ? webhookSecretGenerated
          ? "(se generará al insertar)"
          : "(proporcionado por --webhook-secret)"
        : null,
    });
    return;
  }

  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("Define DATABASE_URL (p. ej. en api/.env)");
  }

  await connectDatabase();
  const pool = getPool();

  try {
    const dep = await pool.query(
      "SELECT id FROM deployments WHERE network_id = $1 LIMIT 1",
      [defaultNetworkId]
    );
    if (dep.rowCount === 0) {
      console.warn(
        `Aviso: no hay fila en deployments con network_id=${defaultNetworkId}. ` +
          "La API puede fallar al resolver programas; crea el despliegue (§9.2 de la guía)."
      );
    }

    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO companies (
        name, wallet_address, jwt_secret, email, password, api_key,
        spread, default_token, default_network_id, default_payment_mode,
        webhook_url, webhook_secret
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING id`,
      [
        name,
        walletAddress,
        jwtSecret,
        email,
        passwordHash,
        apiKeyHash,
        spread,
        defaultToken,
        defaultNetworkId,
        paymentRaw,
        webhookUrl,
        webhookSecretPlain,
      ]
    );

    const id = rows[0]!.id;
    console.log("Compañía creada.");
    console.log(`  id (company_id / POST /auth): ${id}`);
    console.log(`  api_key (plana, guárdala):     ${apiKeyPlain}`);
    console.log(
      "  jwt_secret (solo si necesitas firmar JWT a mano): oculto en BD; si la generó el script, no se puede recuperar."
    );
    if (!args.password || typeof args.password !== "string") {
      console.log(`  password (plana generada, columna companies): ${passwordPlain}`);
    }
    if (webhookUrl) {
      console.log(`  webhook_url: ${webhookUrl}`);
    }
    if (webhookSecretPlain && webhookSecretGenerated) {
      console.log(
        `  webhook_secret (plana, guárdala en tu receptor HMAC): ${webhookSecretPlain}`
      );
    } else if (webhookSecretPlain && hasWebhookSecretArg) {
      console.log(
        "  webhook_secret: guardado (valor pasado por --webhook-secret, no se repite)."
      );
    }

    if (args.append_keys === true) {
      const keysPath = path.join(__dirname, "..", ".api-keys.json");
      let map: Record<string, string> = {};
      if (fs.existsSync(keysPath)) {
        try {
          map = JSON.parse(fs.readFileSync(keysPath, "utf8")) as Record<string, string>;
        } catch {
          throw new Error(`${keysPath} existe pero no es JSON válido`);
        }
      }
      map[id] = apiKeyPlain;
      fs.writeFileSync(keysPath, JSON.stringify(map, null, 2) + "\n", "utf8");
      console.log(`  .api-keys.json actualizado: ${keysPath}`);
    }
  } finally {
    await closeDatabasePool();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

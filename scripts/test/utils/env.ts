/**
 * Carga opcional de `.env` y defaults de Anchor (RWA / localnet).
 * Sin dependencia de `dotenv` para mantener el package.json mínimo.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

function applyEnvFile(envPath: string): void {
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, "utf8");
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

/**
 * Carga `.env`: primero la raíz del monorepo (scripts/test/utils → ../../../.env),
 * luego `process.cwd()/.env` (p. ej. `api/.env` si ejecutas desde `api/`).
 * Así `PURCHASE_ALT_*` en la raíz aplica a `create-extend-alt-purchase-flow.ts`.
 */
export function loadEnvFileOptional(): void {
  const monorepoRootEnv = path.join(__dirname, "..", "..", "..", ".env");
  const cwdEnv = path.join(process.cwd(), ".env");
  applyEnvFile(monorepoRootEnv);
  if (path.resolve(cwdEnv) !== path.resolve(monorepoRootEnv)) {
    applyEnvFile(cwdEnv);
  }
}

/**
 * URL JSON-RPC para Anchor/scripts. Cadena vacía en el shell cuenta como “no definida”
 * (p. ej. `export ANCHOR_PROVIDER_URL="${ANCHOR_PROVIDER_URL:-$SOLANA_RPC_URL}"` con SOLANA_RPC_URL unset).
 * Orden: ANCHOR_PROVIDER_URL → SOLANA_RPC_URL → HELIUS_RPC_URL → validador local.
 */
export function resolveAnchorProviderUrl(): string {
  const a = process.env.ANCHOR_PROVIDER_URL?.trim();
  if (a) return a;
  const s = process.env.SOLANA_RPC_URL?.trim();
  if (s) return s;
  const h = process.env.HELIUS_RPC_URL?.trim();
  if (h) return h;
  return "http://localhost:8899";
}

export function ensureAnchorEnvDefaults(): void {
  process.env.ANCHOR_PROVIDER_URL = resolveAnchorProviderUrl();
  if (!process.env.ANCHOR_WALLET) {
    process.env.ANCHOR_WALLET = path.join(
      "wallets",
      "localnet",
      "roles",
      "owner.json"
    );
  }
  if (process.env.ANCHOR_WALLET.startsWith("~")) {
    process.env.ANCHOR_WALLET = path.join(
      os.homedir(),
      process.env.ANCHOR_WALLET.slice(1)
    );
  }
}

export function expandHome(inputPath: string): string {
  if (inputPath.startsWith("~")) {
    return path.join(os.homedir(), inputPath.slice(1));
  }
  return inputPath;
}

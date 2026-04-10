import { Connection, type Commitment, PublicKey } from "@solana/web3.js";
import path from "path";

/** Mismo default que `declare_id!` en `programs/merso_master_rwa`. */
const DEFAULT_MERSO_MASTER_RWA_PROGRAM_ID =
  "Hy8twh1kPC1VG8zZpEh3qA8hSnAR2hajGkeWXRuF4xdH";

let connectionSingleton: Connection | null = null;

/** Devnet público si todas las env RPC están vacías o son inválidas (p. ej. Heroku sin esquema). */
const DEFAULT_PUBLIC_RPC = "https://api.devnet.solana.com";

let rpcMetaCache: { url: string; source: string } | null = null;

/** UUID típico de API key Helius (valor solo, sin URL). */
const HELIUS_API_KEY_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Convierte valores habituales en Heroku mal pegados en URL usable por Connection.
 * - URL http(s) completa → sin cambios
 * - Solo API key Helius (UUID) → https://devnet.helius-rpc.com/?api-key=...
 * - Host/ruta sin esquema (p. ej. devnet.helius-rpc.com/?api-key=…) → https://…
 */
export function normalizeRpcUrlCandidate(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t)) return t;
  if (HELIUS_API_KEY_UUID.test(t)) {
    return `https://devnet.helius-rpc.com/?api-key=${encodeURIComponent(t)}`;
  }
  if (/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}[/:?&#=0-9a-z._~-]*$/i.test(t)) {
    return `https://${t}`;
  }
  return null;
}

/**
 * Primera variable no vacía que produzca URL http(s) válida (directa o normalizada).
 */
export function resolveRpcEndpointWithSource(): { url: string; source: string } {
  if (rpcMetaCache) {
    return rpcMetaCache;
  }
  const candidates: { value: string; name: string }[] = [
    { value: process.env.HELIUS_RPC_URL?.trim() ?? "", name: "HELIUS_RPC_URL" },
    {
      value: process.env.ANCHOR_PROVIDER_URL?.trim() ?? "",
      name: "ANCHOR_PROVIDER_URL",
    },
    { value: process.env.SOLANA_RPC_URL?.trim() ?? "", name: "SOLANA_RPC_URL" },
  ];
  for (const { value, name } of candidates) {
    if (!value) continue;
    const normalized = normalizeRpcUrlCandidate(value);
    if (normalized) {
      if (normalized !== value) {
        console.warn(
          `[RWA API][solana] ${name}: valor no era URL completa; se normalizó para la conexión RPC (revisa Config Vars: usa https://… para evitar ambigüedad).`
        );
      }
      rpcMetaCache = { url: normalized, source: name };
      return rpcMetaCache;
    }
    console.warn(
      `[RWA API][solana] ${name} omitida: no es una URL RPC válida (ej. https://devnet.helius-rpc.com/?api-key=TU_KEY o solo la UUID de la key).`
    );
  }
  rpcMetaCache = { url: DEFAULT_PUBLIC_RPC, source: "(default interno devnet)" };
  return rpcMetaCache;
}

export function getMasterProgramId(): PublicKey {
  const raw = process.env.MERSO_MASTER_RWA_PROGRAM_ID?.trim();
  return new PublicKey(raw || DEFAULT_MERSO_MASTER_RWA_PROGRAM_ID);
}

export function getCommitment(): Commitment {
  const c = process.env.SOLANA_COMMITMENT?.trim();
  if (c === "processed" || c === "confirmed" || c === "finalized") {
    return c;
  }
  return "confirmed";
}

/**
 * RPC (orden): `HELIUS_RPC_URL` → `ANCHOR_PROVIDER_URL` → `SOLANA_RPC_URL` → devnet público.
 */
export function getConnection(): Connection {
  if (!connectionSingleton) {
    const { url } = resolveRpcEndpointWithSource();
    connectionSingleton = new Connection(url, getCommitment());
  }
  return connectionSingleton;
}

/** IDL `merso_master_rwa.json` respecto a la raíz del monorepo (`target/idl/`). */
export function resolveMasterIdlPath(): string {
  const envPath = process.env.MERSO_MASTER_RWA_IDL_PATH?.trim();
  if (envPath) {
    return envPath;
  }
  return path.join(__dirname, "../../..", "target", "idl", "merso_master_rwa.json");
}

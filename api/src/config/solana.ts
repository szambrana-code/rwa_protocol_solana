import { Connection, type Commitment, PublicKey } from "@solana/web3.js";
import path from "path";

/** Mismo default que `declare_id!` en `programs/merso_master_rwa`. */
const DEFAULT_MERSO_MASTER_RWA_PROGRAM_ID =
  "Hy8twh1kPC1VG8zZpEh3qA8hSnAR2hajGkeWXRuF4xdH";

let connectionSingleton: Connection | null = null;

/** Devnet público si todas las env RPC están vacías o son inválidas (p. ej. Heroku sin esquema). */
const DEFAULT_PUBLIC_RPC = "https://api.devnet.solana.com";

let rpcMetaCache: { url: string; source: string } | null = null;

/**
 * Primera variable no vacía cuya URL empiece por `http://` o `https://`.
 * Valores mal formados (solo API key, host sin esquema, etc.) se ignoran con aviso en consola.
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
    if (/^https?:\/\//i.test(value)) {
      rpcMetaCache = { url: value, source: name };
      return rpcMetaCache;
    }
    console.warn(
      `[RWA API][solana] ${name} omitida: debe ser una URL completa que empiece por http:// o https:// (Helius: https://devnet.helius-rpc.com/?api-key=...)`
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

import { Connection, type Commitment, PublicKey } from "@solana/web3.js";
import { logger } from "../utils/logger";
import { resolveMersoIdlPath } from "../utils/resolve-merso-idl-path";

/** Mismo default que `declare_id!` en `programs/merso_master_rwa`. */
const DEFAULT_MERSO_MASTER_RWA_PROGRAM_ID =
  "Hy8twh1kPC1VG8zZpEh3qA8hSnAR2hajGkeWXRuF4xdH";

let connectionSingleton: Connection | null = null;

/** Devnet público si todas las env RPC están vacías o son inválidas (p. ej. Heroku sin esquema). */
const DEFAULT_PUBLIC_RPC = "https://api.devnet.solana.com";

/**
 * Tras api.devnet.solana.com (dedup automático).
 * No incluir `https://devnet.helius-rpc.com` sin `?api-key=` — Helius devuelve -32401 "missing api key".
 */
const EXTRA_DEVNET_FALLBACK_RPCS: string[] = ["https://rpc.ankr.com/solana_devnet"];

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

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

/** WebSocket estable para devnet cuando el HTTP es Helius (el WSS de Helius suele devolver 520 vía CDN). */
const DEFAULT_PUBLIC_DEVNET_WS = "wss://api.devnet.solana.com/";

/**
 * Opciones `Connection`: JSON-RPC por `httpUrl`; si es Helius **devnet**, WebSocket a rpc público Solana (misma red).
 * `RWA_API_WS_FALLBACK_TO_PUBLIC_DEVNET=0` desactiva. `RWA_DEVNET_WS_URL` sobrescribe el WSS (p. ej. otro proveedor).
 */
export function connectionConfigForHttpRpc(httpUrl: string): {
  commitment: Commitment;
  httpAgent: false;
  wsEndpoint?: string;
} {
  const cm = getCommitment();
  const base = { commitment: cm, httpAgent: false as const };
  if (process.env.RWA_API_WS_FALLBACK_TO_PUBLIC_DEVNET === "0") {
    return base;
  }
  if (!/devnet\.helius-rpc\.com/i.test(httpUrl)) {
    return base;
  }
  let ws = process.env.RWA_DEVNET_WS_URL?.trim() || DEFAULT_PUBLIC_DEVNET_WS;
  if (!/^wss?:\/\//i.test(ws)) {
    ws = `wss://${ws.replace(/^\/+/, "")}`;
  }
  if (!ws.endsWith("/")) {
    ws = `${ws}/`;
  }
  return { ...base, wsEndpoint: ws };
}

/**
 * RPC (orden): `HELIUS_RPC_URL` → `ANCHOR_PROVIDER_URL` → `SOLANA_RPC_URL` → devnet público.
 */
export function getConnection(): Connection {
  if (!connectionSingleton) {
    const { url } = resolveRpcEndpointWithSource();
    connectionSingleton = new Connection(url, connectionConfigForHttpRpc(url));
  }
  return connectionSingleton;
}

/**
 * URLs para comprobar RPC en arranque (y otros usos puntuales) cuando Helius devuelve 503/-32603.
 * `RWA_API_DEVNET_RPC_FALLBACK=0` — solo la URL principal.
 */
export function resolveRpcEndpointChain(): string[] {
  const primary = resolveRpcEndpointWithSource();
  const chain: string[] = [primary.url];
  if (process.env.RWA_API_DEVNET_RPC_FALLBACK === "0") {
    return chain;
  }
  const url = primary.url;
  const devnetLike =
    /devnet|api\.devnet\.solana\.com|localhost|127\.0\.0\.1|:8899\b/i.test(url) ||
    process.env.CLUSTER === "devnet" ||
    process.env.SOLANA_NETWORK === "devnet";
  if (!devnetLike) {
    return chain;
  }
  const add = (raw: string) => {
    const n = normalizeRpcUrlCandidate(raw.trim());
    if (n && !chain.includes(n)) chain.push(n);
  };
  const extraEnv = process.env.RWA_API_DEVNET_FALLBACK_RPC?.trim();
  if (extraEnv) {
    for (const p of extraEnv.split(/[\s,]+/).filter(Boolean)) add(p);
  }
  const solRaw = process.env.SOLANA_RPC_URL?.trim();
  if (solRaw) add(solRaw);
  add(DEFAULT_PUBLIC_RPC);
  for (const u of EXTRA_DEVNET_FALLBACK_RPCS) add(u);
  return chain;
}

export function isTransientSolanaRpcError(e: unknown): boolean {
  const msg = (e instanceof Error ? e.message : String(e)).toLowerCase();
  return (
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("service unavailable") ||
    msg.includes("-32603") ||
    msg.includes("429") ||
    msg.includes("too many requests") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("socket hang up") ||
    msg.includes("fetch failed") ||
    msg.includes("network error") ||
    msg.includes("timeout")
  );
}

/**
 * Reintenta con el siguiente nodo de `resolveRpcEndpointChain()` si el error es transitorio.
 * `httpAgent: false` evita sockets keep-alive pegados a un 503 de CDN/proxy.
 * Por URL: 2 intentos con breve pausa (`RWA_API_RPC_FALLBACK_BACKOFF_MS`, default 350).
 */
export async function withRpcFallback<T>(
  operation: (connection: Connection) => Promise<T>
): Promise<T> {
  const urls = resolveRpcEndpointChain();
  const backoffMs = Math.max(
    0,
    parseInt(process.env.RWA_API_RPC_FALLBACK_BACKOFF_MS || "350", 10)
  );
  const perUrl = Math.max(
    1,
    parseInt(process.env.RWA_API_RPC_FALLBACK_RETRIES_PER_URL || "2", 10)
  );

  let last: unknown;
  urlLoop: for (let i = 0; i < urls.length; i++) {
    const conn = new Connection(urls[i], connectionConfigForHttpRpc(urls[i]));
    const hint = urls[i].includes("?")
      ? `${urls[i].split("?")[0]}?…`
      : urls[i].slice(0, 64);

    for (let a = 0; a < perUrl; a++) {
      try {
        return await operation(conn);
      } catch (e) {
        last = e;
        if (!isTransientSolanaRpcError(e)) {
          throw e;
        }
        if (a + 1 < perUrl && backoffMs > 0) {
          await sleep(backoffMs);
          continue;
        }
        if (i + 1 < urls.length) {
          console.warn(
            `[RWA API][solana] RPC transitorio (${hint}); siguiente nodo ${i + 2}/${
              urls.length
            }`
          );
          continue urlLoop;
        }
        throw e;
      }
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/**
 * Tras `HELIUS_RPC_URL` u otros 503/-32603, elige el primer nodo de `resolveRpcEndpointChain()` que responda
 * a `getVersion` y fija `getConnection()` a esa URL hasta el próximo arranque.
 * Llamar al arranque de la API antes de workers/listeners que usen RPC.
 */
export async function primeRpcConnectionFromChain(): Promise<void> {
  const conn = await withRpcFallback(async (c) => {
    await c.getVersion();
    return c;
  });
  connectionSingleton = conn;
  const ep = conn.rpcEndpoint;
  const hint = ep.includes("?") ? `${ep.split("?")[0]}?…` : ep.slice(0, 80);
  const wsSplit =
    /devnet\.helius-rpc\.com/i.test(ep) &&
    process.env.RWA_API_WS_FALLBACK_TO_PUBLIC_DEVNET !== "0"
      ? " | WebSocket Anchor → wss://api.devnet.solana.com (evita 520 en WSS Helius)"
      : "";
  logger.info(
    `[RWA API][solana] RPC global (Helius → devnet público → …): ${hint}${wsSplit}`
  );
}

/** IDL `merso_master_rwa.json` (`MERSO_MASTER_RWA_IDL_PATH`, `api/idls` o `target/idl`). */
export function resolveMasterIdlPath(): string {
  const envPath = process.env.MERSO_MASTER_RWA_IDL_PATH?.trim();
  if (envPath) {
    return envPath;
  }
  return resolveMersoIdlPath(__dirname, "merso_master_rwa");
}

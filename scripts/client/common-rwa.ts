/**
 * Utilidades compartidas para scripts cliente RWA (API + wallet + RPC).
 */

import * as fs from "fs";
import * as path from "path";
import {
  Connection,
  Keypair,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import * as dotenv from "dotenv";

const ROOT = path.join(__dirname, "../..");

export function loadRootEnv(): void {
  dotenv.config({ path: path.join(ROOT, ".env") });
  dotenv.config({ path: path.join(ROOT, ".env.local") });
}

export function getApiUrl(): string {
  return (process.env.API_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
}

export function getRpcUrl(): string {
  return (
    process.env.HELIUS_RPC_URL ||
    process.env.HELIUS_DEVNET_RPC_URL ||
    process.env.SOLANA_RPC_URL ||
    process.env.ANCHOR_PROVIDER_URL ||
    "https://api.devnet.solana.com"
  );
}

export function getKeypairFromFile(filePath: string): Keypair {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Wallet file not found: ${filePath}`);
  }
  const keypairData = JSON.parse(fs.readFileSync(filePath, "utf-8"));
  return Keypair.fromSecretKey(new Uint8Array(keypairData));
}

/**
 * Resuelve keypair del comprador (misma prioridad que scripts BNPL de referencia).
 */
export function getUserWallet(): { keypair: Keypair; address: string } {
  const isDevnet =
    process.env.CLUSTER === "devnet" ||
    (process.env.ANCHOR_PROVIDER_URL || "").includes("devnet");

  const userAddressEnv =
    process.env.USER_ADDRESS ||
    process.env.TEST_USER_ADDRESS ||
    process.env.MERSO_RWA_USER_ADDRESS ||
    "";

  if (userAddressEnv && process.env.USER_KEYPAIR_PATH) {
    const p = path.resolve(process.cwd(), process.env.USER_KEYPAIR_PATH);
    if (fs.existsSync(p)) {
      const kp = getKeypairFromFile(p);
      if (kp.publicKey.toBase58() !== userAddressEnv) {
        throw new Error(
          `USER_KEYPAIR_PATH no coincide con USER_ADDRESS (${kp.publicKey.toBase58()} vs ${userAddressEnv})`
        );
      }
      return { keypair: kp, address: userAddressEnv };
    }
  }

  if (process.env.USER_PRIVATE_KEY) {
    try {
      let secretKey: Uint8Array;
      try {
        const jsonArray = JSON.parse(process.env.USER_PRIVATE_KEY);
        if (Array.isArray(jsonArray)) {
          secretKey = new Uint8Array(jsonArray);
        } else {
          throw new Error("Not a JSON array");
        }
      } catch {
        if (fs.existsSync(process.env.USER_PRIVATE_KEY)) {
          secretKey = new Uint8Array(
            JSON.parse(fs.readFileSync(process.env.USER_PRIVATE_KEY, "utf-8"))
          );
        } else {
          throw new Error(
            "USER_PRIVATE_KEY debe ser array JSON o ruta a keypair"
          );
        }
      }
      const keypair = Keypair.fromSecretKey(secretKey);
      const address = userAddressEnv || keypair.publicKey.toBase58();
      return { keypair, address };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`USER_PRIVATE_KEY inválido: ${msg}`);
    }
  }

  if (userAddressEnv && isDevnet) {
    const candidates = [
      path.join(process.cwd(), "wallets", "devnet", "test-user-keypair.json"),
      path.join(process.cwd(), "wallets", "devnet", "test-user-1.json"),
      path.join(process.cwd(), "wallets", "devnet", "test-user-2.json"),
      path.join(process.cwd(), ".wallets", "devnet", "test-user-keypair.json"),
      path.join(process.cwd(), ".wallets", "devnet", "test-user-1.json"),
      path.join(process.cwd(), ".wallets", "devnet", "test-user-2.json"),
    ];
    for (const walletPath of candidates) {
      if (fs.existsSync(walletPath)) {
        const kp = getKeypairFromFile(walletPath);
        if (kp.publicKey.toBase58() === userAddressEnv) {
          return { keypair: kp, address: userAddressEnv };
        }
      }
    }
  }

  if (isDevnet) {
    const devnetCandidates = [
      path.join(process.cwd(), "wallets", "devnet", "test-user-keypair.json"),
      path.join(process.cwd(), ".wallets", "devnet", "test-user-keypair.json"),
    ];
    for (const devnetUserPath of devnetCandidates) {
      if (fs.existsSync(devnetUserPath)) {
        const keypair = getKeypairFromFile(devnetUserPath);
        return { keypair, address: keypair.publicKey.toBase58() };
      }
    }
  }

  throw new Error(
    "No se encontró wallet de usuario. Configura USER_KEYPAIR_PATH + USER_ADDRESS, USER_PRIVATE_KEY, o genera wallets/devnet con npm run wallet:init-devnet"
  );
}

/**
 * Wallet de comerciante / customer (on-chain `customer_wallet`), devnet por defecto.
 */
export function getTestCustomerWallet(): { keypair: Keypair; address: string } {
  loadRootEnv();
  const isDevnet =
    process.env.CLUSTER === "devnet" ||
    (process.env.ANCHOR_PROVIDER_URL || "").includes("devnet");

  const customerAddressEnv =
    process.env.CUSTOMER_ADDRESS?.trim() ||
    process.env.TEST_CUSTOMER_ADDRESS?.trim() ||
    process.env.RWA_TEST_LIMITS_CUSTOMER_PUBKEY?.trim() ||
    "";

  if (customerAddressEnv && process.env.CUSTOMER_KEYPAIR_PATH) {
    const p = path.resolve(process.cwd(), process.env.CUSTOMER_KEYPAIR_PATH);
    if (fs.existsSync(p)) {
      const kp = getKeypairFromFile(p);
      if (kp.publicKey.toBase58() !== customerAddressEnv) {
        throw new Error(
          `CUSTOMER_KEYPAIR_PATH no coincide con CUSTOMER/TEST_CUSTOMER_ADDRESS`
        );
      }
      return { keypair: kp, address: customerAddressEnv };
    }
  }

  if (isDevnet) {
    const candidates = [
      path.join(
        process.cwd(),
        "wallets",
        "devnet",
        "test-customer-keypair.json"
      ),
      path.join(
        process.cwd(),
        ".wallets",
        "devnet",
        "test-customer-keypair.json"
      ),
    ];
    for (const walletPath of candidates) {
      if (!fs.existsSync(walletPath)) continue;
      const kp = getKeypairFromFile(walletPath);
      if (
        !customerAddressEnv ||
        kp.publicKey.toBase58() === customerAddressEnv
      ) {
        return { keypair: kp, address: kp.publicKey.toBase58() };
      }
    }
  }

  throw new Error(
    "No se encontró wallet customer. Configura CUSTOMER_KEYPAIR_PATH + TEST_CUSTOMER_ADDRESS, o npm run wallet:init-devnet (wallets/devnet/test-customer-keypair.json)"
  );
}

const DEFAULT_PUBLIC_DEVNET_WS = "wss://api.devnet.solana.com/";

/**
 * Misma idea que `connectionConfigForHttpRpc` en la API: WSS de Helius devnet suele dar 520;
 * `confirmTransaction` abre WebSocket → usar WSS público Solana devnet (misma red).
 * Desactivar: `RWA_API_WS_FALLBACK_TO_PUBLIC_DEVNET=0` o `RWA_CLIENT_WS_FALLBACK_TO_PUBLIC_DEVNET=0`.
 */
function clientConnectionConfig(
  httpUrl: string,
  confirmMs: number
): {
  commitment: "confirmed";
  httpAgent: false;
  confirmTransactionInitialTimeout: number;
  wsEndpoint?: string;
} {
  const base = {
    commitment: "confirmed" as const,
    httpAgent: false as const,
    confirmTransactionInitialTimeout: confirmMs,
  };
  if (
    process.env.RWA_API_WS_FALLBACK_TO_PUBLIC_DEVNET === "0" ||
    process.env.RWA_CLIENT_WS_FALLBACK_TO_PUBLIC_DEVNET === "0"
  ) {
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

export function makeConnection(): Connection {
  loadRootEnv();
  const raw = process.env.RWA_CLIENT_CONFIRM_TX_TIMEOUT_MS?.trim();
  const parsed = raw ? parseInt(raw, 10) : NaN;
  const confirmMs =
    Number.isFinite(parsed) && parsed >= 5000 ? parsed : 120_000;
  const url = getRpcUrl();
  return new Connection(url, clientConnectionConfig(url, confirmMs));
}

function sleepRpc(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function isClientTransientRpc(e: unknown): boolean {
  const msg = (e instanceof Error ? e.message : String(e)).toLowerCase();
  return (
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("service unavailable") ||
    msg.includes("-32603") ||
    msg.includes("429") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("socket hang up") ||
    msg.includes("fetch failed") ||
    msg.includes("timeout")
  );
}

function isV0AltInvalidIndexError(msg: string): boolean {
  return (
    /invalid index/i.test(msg) ||
    /address table lookup/i.test(msg) ||
    /uses an invalid index/i.test(msg)
  );
}

/**
 * Envío v0+ALT: la simulación del cliente usa su RPC; si la API acaba de extender la ALT
 * en otro nodo, Helius puede ver índices viejos → "invalid index". Reintentos + último
 * intento sin simulación (`skipPreflight`), o forzar siempre con `RWA_CLIENT_V0_SEND_SKIP_PREFLIGHT=1`.
 */
async function sendVersionedTransactionResilient(
  connection: Connection,
  tx: VersionedTransaction,
  opts?: { preferSkipPreflight?: boolean }
): Promise<string> {
  const forceSkip =
    process.env.RWA_CLIENT_V0_SEND_SKIP_PREFLIGHT === "1" ||
    process.env.RWA_CLIENT_V0_SEND_SKIP_PREFLIGHT === "true";

  const sendOnce = (skipPreflight: boolean) =>
    sendWithTransientRpcRetries(() =>
      connection.sendTransaction(tx, { skipPreflight, maxRetries: 3 })
    );

  /** API extendió la ALT en el mismo build: envío automático sin simular (1 tx v0). */
  if (forceSkip || opts?.preferSkipPreflight) {
    return sendOnce(true);
  }

  let lastAltError: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await sendOnce(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (isV0AltInvalidIndexError(msg)) {
        lastAltError = e;
        await sleepRpc(Math.min(2200, 450 + attempt * 350));
        continue;
      }
      throw e;
    }
  }
  try {
    return await sendOnce(true);
  } catch (e2) {
    const hint =
      "Tras reintentos, la simulación sigue viendo la ALT desactualizada (típico API Heroku + cliente Helius). " +
      "Opciones: misma URL RPC que la API, esperar unos segundos entre compras, o exportar RWA_CLIENT_V0_SEND_SKIP_PREFLIGHT=1 (omite simulación en envío).";
    const base =
      lastAltError instanceof Error
        ? lastAltError.message
        : String(lastAltError);
    const tail = e2 instanceof Error ? e2.message : String(e2);
    throw new Error(
      `${base}\nÚltimo intento (skipPreflight): ${tail}\n${hint}`
    );
  }
}

async function sendWithTransientRpcRetries(
  sendOnce: () => Promise<string>
): Promise<string> {
  let last: unknown;
  for (let t = 0; t < 3; t++) {
    try {
      return await sendOnce();
    } catch (e) {
      last = e;
      if (!isClientTransientRpc(e) || t === 2) {
        throw e;
      }
      await sleepRpc(500 * (t + 1));
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/**
 * Igual que la API: si Helius (o el RPC de `getRpcUrl()`) devuelve 503/-32603, prueba
 * `https://api.devnet.solana.com` y reintentos breves antes de fallar.
 */
export async function makeResilientConnection(): Promise<Connection> {
  loadRootEnv();
  const raw = process.env.RWA_CLIENT_CONFIRM_TX_TIMEOUT_MS?.trim();
  const parsed = raw ? parseInt(raw, 10) : NaN;
  const confirmMs =
    Number.isFinite(parsed) && parsed >= 5000 ? parsed : 120_000;

  const primary = getRpcUrl().trim();
  const chain: string[] = [];
  const add = (u: string) => {
    const t = u.trim();
    if (t && !chain.includes(t)) chain.push(t);
  };
  add(primary);
  const devnetLike =
    /devnet|api\.devnet\.solana\.com/i.test(primary) ||
    process.env.CLUSTER === "devnet" ||
    (process.env.ANCHOR_PROVIDER_URL || "").includes("devnet");
  if (devnetLike) {
    add("https://api.devnet.solana.com");
  }

  const backoffMs = Math.max(
    0,
    parseInt(process.env.RWA_CLIENT_RPC_FALLBACK_BACKOFF_MS || "400", 10)
  );
  const perUrl = Math.max(
    1,
    parseInt(process.env.RWA_CLIENT_RPC_FALLBACK_RETRIES_PER_URL || "2", 10)
  );

  let last: unknown;
  urlLoop: for (let i = 0; i < chain.length; i++) {
    const conn = new Connection(
      chain[i],
      clientConnectionConfig(chain[i], confirmMs)
    );
    for (let a = 0; a < perUrl; a++) {
      try {
        await conn.getVersion();
        return conn;
      } catch (e) {
        last = e;
        if (!isClientTransientRpc(e)) {
          throw e;
        }
        if (a + 1 < perUrl && backoffMs > 0) {
          await sleepRpc(backoffMs);
          continue;
        }
        if (i + 1 < chain.length) {
          console.warn(
            `[client-rwa] RPC transitorio; siguiente nodo ${i + 2}/${
              chain.length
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

export type SendTransactionBase64Opts = {
  /** Respuesta API `recommendedSkipPreflight` tras auto-extend de ALT en el mismo request. */
  preferSkipPreflight?: boolean;
};

/**
 * Envía una tx devuelta por la API (BNPL y UPFRONT con ALT en env: VersionedTransaction v0+ALT; UPFRONT sin ALT: legacy).
 */
export async function sendTransactionBase64(
  connection: Connection,
  signer: Keypair,
  transactionBase64: string,
  sendOpts?: SendTransactionBase64Opts
): Promise<string> {
  const buf = Buffer.from(transactionBase64, "base64");

  /** Solo intentar legacy si el buffer no es un mensaje versionado v0/v1. */
  let versioned: VersionedTransaction | undefined;
  try {
    versioned = VersionedTransaction.deserialize(buf);
  } catch {
    versioned = undefined;
  }

  if (versioned !== undefined) {
    versioned.sign([signer]);
    try {
      return await sendVersionedTransactionResilient(connection, versioned, {
        preferSkipPreflight: sendOpts?.preferSkipPreflight,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/TransferFailed|6014|0x177e|Token transfer failed/i.test(msg)) {
        throw new Error(
          "UPFRONT: el ATA del comprador no tiene saldo suficiente del mint del ítem " +
            "(o no es el mint que espera la tx). La API usa `companies.default_token` salvo que envíes `tokenAddress` en el body; " +
            "fondea ese mint o exporta TOKEN_ADDRESS=<mint> en el stress. Detalle: " +
            msg.slice(0, 900)
        );
      }
      if (/too large|1232|1644/i.test(msg)) {
        throw new Error(
          `Tx v0 demasiado grande (${msg.slice(0, 200)}…). ` +
            "La ALT de compra BNPL (`BNPL_PURCHASE_ALT_ADDRESS`) debe incluir las cuentas del flujo; la API devuelve 422 con la lista si falta alguna. " +
            "Amplía con: npx ts-node scripts/test/merso_bnpl_rwa/create-extend-alt-purchase-flow.ts extend flow <ALT> (PURCHASE_ALT_* en .env)."
        );
      }
      if (/customer_allowed_mint|AccountNotInitialized|0xbc4|3012/i.test(msg)) {
        throw new Error(
          "BNPL: falta `customer_allowed_mint` on-chain para este comercio y mint (mint no permitido para ese cliente BNPL). " +
            "Ejecuta add-customer-allowed-mint o npm run rwa:preconfig-purchase-e2e; con la API actualizada también recibirás 422 al pedir la tx. " +
            `Detalle: ${msg.slice(0, 500)}`
        );
      }
      if (
        /UserLoansLimitReached|MaximumDailyLoansReached|0x1778|0x1779|6008|6009/i.test(
          msg
        )
      ) {
        throw new Error(
          "BNPL: cupo de préstamos en merso_limits_rwa (por usuario o diario del comercio). " +
            "Paga o liquida préstamos activos, o sube límites con scripts merso_limits_rwa; la API puede devolver 422 BNPL_USER_LOANS_LIMIT_REACHED / BNPL_CUSTOMER_DAILY_LOANS_REACHED al construir la tx. " +
            `Detalle: ${msg.slice(0, 600)}`
        );
      }
      throw e;
    }
  }

  try {
    const tx = Transaction.from(buf);
    tx.sign(signer);
    return await sendWithTransientRpcRetries(() =>
      connection.sendRawTransaction(tx.serialize(), {
        skipPreflight: false,
        maxRetries: 3,
      })
    );
  } catch (legacyErr) {
    const lmsg =
      legacyErr instanceof Error ? legacyErr.message : String(legacyErr);
    if (/TransferFailed|6014|0x177e|Token transfer failed/i.test(lmsg)) {
      throw new Error(
        "UPFRONT (legacy): el ATA del comprador no tiene saldo suficiente del mint del ítem " +
          "(o no es el mint que espera la tx). Alinea `companies.default_token` en BD o exporta TOKEN_ADDRESS=<mint>. Detalle: " +
          lmsg.slice(0, 900)
      );
    }
    throw new Error(`No se pudo enviar la transacción (legacy): ${lmsg}`);
  }
}

const PUBLIC_DEVNET_HTTP = "https://api.devnet.solana.com";

function clientConfirmTimeoutMs(): number {
  const raw = process.env.RWA_CLIENT_CONFIRM_TX_TIMEOUT_MS?.trim();
  const parsed = raw ? parseInt(raw, 10) : NaN;
  return Number.isFinite(parsed) && parsed >= 5000 ? parsed : 120_000;
}

function usePublicDevnetConfirmFallback(): boolean {
  if (process.env.RWA_CLIENT_CONFIRM_USE_PUBLIC_DEVNET === "0") {
    return false;
  }
  if (process.env.RWA_CLIENT_CONFIRM_USE_PUBLIC_DEVNET === "1") {
    return true;
  }
  const u =
    process.env.HELIUS_RPC_URL ||
    process.env.HELIUS_DEVNET_RPC_URL ||
    process.env.SOLANA_RPC_URL ||
    process.env.ANCHOR_PROVIDER_URL ||
    "";
  return (
    process.env.CLUSTER === "devnet" ||
    /devnet/i.test(u) ||
    /devnet\.helius-rpc\.com/i.test(u)
  );
}

/**
 * Confirma por HTTP (`getSignatureStatuses`) en lugar de `confirmTransaction` con blockhash.
 * Evita "block height exceeded" cuando el WSS de Helius no entrega la suscripción a tiempo
 * pero la tx sí está en devnet (común en stress contra API remota).
 *
 * Si `RWA_CLIENT_CONFIRM_USE_PUBLIC_DEVNET` no es `0` y parece devnet, también pregunta a
 * `api.devnet.solana.com` (desactivar: `RWA_CLIENT_CONFIRM_USE_PUBLIC_DEVNET=0`).
 */
export async function confirmSignatureRobust(
  connection: Connection,
  signature: string
): Promise<void> {
  loadRootEnv();
  const timeoutMs = clientConfirmTimeoutMs();
  const deadline = Date.now() + timeoutMs;
  const fallback = usePublicDevnetConfirmFallback()
    ? new Connection(PUBLIC_DEVNET_HTTP, {
        commitment: "confirmed",
        httpAgent: false,
      })
    : null;
  const conns = fallback ? [connection, fallback] : [connection];
  let iter = 0;
  while (Date.now() < deadline) {
    for (const conn of conns) {
      try {
        const st = await conn.getSignatureStatuses([signature], {
          searchTransactionHistory: true,
        });
        const v = st.value[0];
        if (v?.err) {
          throw new Error(
            `La transacción se ejecutó con error on-chain: ${JSON.stringify(
              v.err
            )}`
          );
        }
        const c = v?.confirmationStatus;
        if (c === "confirmed" || c === "finalized") {
          return;
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes("La transacción se ejecutó con error")) {
          throw e;
        }
      }
    }
    const delay = Math.min(400 + (iter % 10) * 120, 2500);
    iter += 1;
    await sleepRpc(delay);
  }
  throw new Error(
    `Signature ${signature} no confirmada en ${timeoutMs}ms (HTTP polling). ` +
      `Prueba ${PUBLIC_DEVNET_HTTP} como HELIUS_RPC_URL o define RWA_CLIENT_CONFIRM_USE_PUBLIC_DEVNET=1.`
  );
}

export async function apiJson<T>(
  url: string,
  init: RequestInit & { token?: string }
): Promise<{ ok: boolean; status: number; data: T; text: string }> {
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string>),
  };
  if (init.token) {
    headers.Authorization = `Bearer ${init.token}`;
  }
  if (!headers["Content-Type"] && init.method && init.method !== "GET") {
    headers["Content-Type"] = "application/json";
  }
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch (e: unknown) {
    const err = e as Error & { cause?: NodeJS.ErrnoException };
    if (err.cause?.code === "ECONNREFUSED") {
      let origin = url;
      try {
        origin = new URL(url).origin;
      } catch {
        /* keep url */
      }
      throw new Error(
        `No hay servidor en ${origin} (ECONNREFUSED). Arranca la API en otra terminal: npm run api:dev (raíz del monorepo). Comprueba API_URL y PORT.`
      );
    }
    throw e;
  }
  const text = await res.text();
  let data: T = undefined as T;
  try {
    data = text ? (JSON.parse(text) as T) : (undefined as T);
  } catch {
    data = undefined as T;
  }
  return { ok: res.ok, status: res.status, data, text };
}

/** Respuesta JSON de `POST /merso-prepare-wsol-wrap`. */
export type MersoPrepareWsolWrapBody = {
  success?: boolean;
  wrapNeeded?: boolean;
  transactionBase64?: string;
  error?: string;
  code?: string;
};

const PREFUND_WSOL_BUY_CODES = new Set([
  "UPFRONT_WSOL_PREFUND_REQUIRED",
  "BNPL_WSOL_PREFUND_REQUIRED",
]);

/**
 * Si `buyRes` es 422 por falta de WSOL en modo prefund, llama a `/merso-prepare-wsol-wrap`,
 * firma y confirma la tx de wrap, y devuelve `true` para que el cliente reintente `merso-buy-item`.
 */
export async function maybePrefundWsolAfterBuy422(
  buyRes: { ok: boolean; status: number; data: unknown },
  opts: {
    apiUrl: string;
    token: string;
    userAddress: string;
    itemPrice: string;
    tokenAddress?: string;
    connection: Connection;
    signer: Keypair;
  }
): Promise<boolean> {
  if (buyRes.ok || buyRes.status !== 422) {
    return false;
  }
  const errBody = buyRes.data as { code?: string };
  const code = errBody?.code;
  if (!code || !PREFUND_WSOL_BUY_CODES.has(code)) {
    return false;
  }

  const body: Record<string, unknown> = {
    userAddress: opts.userAddress,
    needAtLeastWsolLamports: opts.itemPrice,
  };
  if (opts.tokenAddress) {
    body.tokenAddress = opts.tokenAddress;
  }

  const wrap = await apiJson<MersoPrepareWsolWrapBody>(
    `${opts.apiUrl}/merso-prepare-wsol-wrap`,
    {
      method: "POST",
      token: opts.token,
      body: JSON.stringify(body),
    }
  );

  if (!wrap.ok || !wrap.data?.success) {
    throw new Error(
      `merso-prepare-wsol-wrap falló tras ${code}: HTTP ${
        wrap.status
      } ${JSON.stringify(wrap.data)}`
    );
  }

  const w = wrap.data;
  if (!w.wrapNeeded) {
    throw new Error(
      `Prefund WSOL: la API devolvió wrapNeeded=false tras ${code}; revisa mint/saldo.`
    );
  }
  if (!w.transactionBase64) {
    throw new Error("Prefund WSOL: respuesta sin transactionBase64");
  }

  const sig = await sendTransactionBase64(
    opts.connection,
    opts.signer,
    w.transactionBase64,
    { preferSkipPreflight: false }
  );
  await confirmSignatureRobust(opts.connection, sig);
  return true;
}

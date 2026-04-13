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

export function makeConnection(): Connection {
  loadRootEnv();
  const raw = process.env.RWA_CLIENT_CONFIRM_TX_TIMEOUT_MS?.trim();
  const parsed = raw ? parseInt(raw, 10) : NaN;
  const confirmMs =
    Number.isFinite(parsed) && parsed >= 5000 ? parsed : 120_000;
  return new Connection(getRpcUrl(), {
    commitment: "confirmed",
    confirmTransactionInitialTimeout: confirmMs,
  });
}

/**
 * Envía una tx devuelta por la API (BNPL suele ser VersionedTransaction v0+ALT; upfront puede ser legacy).
 */
export async function sendTransactionBase64(
  connection: Connection,
  signer: Keypair,
  transactionBase64: string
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
      return await connection.sendTransaction(versioned, {
        skipPreflight: false,
        maxRetries: 3,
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
    return await connection.sendRawTransaction(tx.serialize(), {
      skipPreflight: false,
      maxRetries: 3,
    });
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

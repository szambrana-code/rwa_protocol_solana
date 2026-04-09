/**
 * Utilidades compartidas para scripts cliente RWA (API + wallet + RPC).
 */

import * as fs from "fs";
import * as path from "path";
import { Connection, Keypair } from "@solana/web3.js";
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
  return new Connection(getRpcUrl(), "confirmed");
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
  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let data: T = undefined as T;
  try {
    data = text ? (JSON.parse(text) as T) : (undefined as T);
  } catch {
    data = undefined as T;
  }
  return { ok: res.ok, status: res.status, data, text };
}

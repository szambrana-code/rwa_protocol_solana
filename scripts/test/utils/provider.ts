/**
 * Provider Anchor para scripts RWA (localnet / devnet vía ANCHOR_PROVIDER_URL).
 *
 * - Por defecto: `ANCHOR_WALLET` o `wallets/localnet/roles/owner.json` (ver env.ts).
 * - Firmante admin/owner para CPI (add-new-customer, allowed-mint, etc.):
 *   `ADMIN_WALLET` → si no, `SIGNER_WALLET` → si no, `ANCHOR_WALLET` (ruta a keypair JSON).
 */
import * as anchor from "@coral-xyz/anchor";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
} from "@solana/web3.js";
import * as fs from "fs";
import * as path from "path";
import {
  ensureAnchorEnvDefaults,
  expandHome,
  loadEnvFileOptional,
} from "./env";

loadEnvFileOptional();
ensureAnchorEnvDefaults();

const DEFAULT_PUBLIC_DEVNET_WS = "wss://api.devnet.solana.com/";

/**
 * Helius WSS devnet suele responder 520; `confirmTransaction` usa WebSocket.
 * Misma convención que `scripts/client/common-rwa.ts` y la API.
 */
function connectionConfigForHttpRpc(httpUrl: string): {
  commitment: "confirmed";
  httpAgent: false;
  wsEndpoint?: string;
} {
  const base = {
    commitment: "confirmed" as const,
    httpAgent: false as const,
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

export function expandWalletPath(walletPath: string): string {
  const expanded = expandHome(walletPath);
  return path.isAbsolute(expanded)
    ? expanded
    : path.join(process.cwd(), expanded);
}

export function loadKeypairFromFile(filePath: string): Keypair {
  const full = expandWalletPath(filePath);
  if (!fs.existsSync(full)) {
    throw new Error(`Keypair no encontrada: ${full}`);
  }
  const raw = JSON.parse(fs.readFileSync(full, "utf-8"));
  return Keypair.fromSecretKey(new Uint8Array(raw));
}

export async function getConnection(): Promise<Connection> {
  const url = process.env.ANCHOR_PROVIDER_URL!;
  const connection = new Connection(url, connectionConfigForHttpRpc(url));
  await connection.getVersion();
  return connection;
}

/** `localhost` / `127.0.0.1` — no aplicar airdrop automático en devnet/mainnet. */
function rpcLooksLikeLocalValidator(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

/**
 * Si el RPC es un validador local y el firmante no tiene SOL, pide airdrop.
 * Desactivar: `SCRIPT_SKIP_AUTO_AIRDROP=1`.
 */
export async function ensureSignerFundedIfLocal(
  connection: Connection,
  publicKey: PublicKey,
  minSol = 1
): Promise<void> {
  const url = process.env.ANCHOR_PROVIDER_URL ?? "";
  if (!rpcLooksLikeLocalValidator(url)) return;
  if (process.env.SCRIPT_SKIP_AUTO_AIRDROP === "1") return;

  const minLamports = Math.floor(minSol * LAMPORTS_PER_SOL);
  const bal = await connection.getBalance(publicKey);
  if (bal >= minLamports) return;

  const need = minLamports - bal;
  console.warn(
    `Saldo bajo (${bal} lamports). Airdrop local de ${need} lamports a ${publicKey.toBase58()}…`
  );
  const sig = await connection.requestAirdrop(publicKey, need);
  await connection.confirmTransaction(sig, "confirmed");
}

/** RPC público devnet (no validador local). */
function rpcLooksLikePublicDevnet(url: string): boolean {
  try {
    const h = new URL(url).hostname.toLowerCase();
    if (h === "localhost" || h === "127.0.0.1" || h === "::1") {
      return false;
    }
    return h.includes("devnet");
  } catch {
    return false;
  }
}

/**
 * En devnet público, si la cuenta tiene pocos lamports (fees / rent), pide airdrop.
 * Desactivar: `SCRIPT_SKIP_DEVNET_AIRDROP=1`.
 */
export async function ensureWalletSolMinDevnet(
  connection: Connection,
  publicKey: PublicKey,
  minLamports = 50_000_000
): Promise<void> {
  const url = process.env.ANCHOR_PROVIDER_URL ?? "";
  if (!rpcLooksLikePublicDevnet(url)) return;
  if (process.env.SCRIPT_SKIP_DEVNET_AIRDROP === "1") return;

  const bal = await connection.getBalance(publicKey);
  if (bal >= minLamports) return;

  const need = Math.min(
    Math.max(minLamports - bal, LAMPORTS_PER_SOL),
    2 * LAMPORTS_PER_SOL
  );
  console.warn(
    `Devnet: ${publicKey.toBase58()} tiene ${bal} lamports; pidiendo airdrop de ${need}…`
  );
  try {
    const sig = await connection.requestAirdrop(publicKey, need);
    await connection.confirmTransaction(sig, "confirmed");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(
      `No se pudo asegurar SOL en devnet para ${publicKey.toBase58()}: ${msg}. ` +
        `Fondea manualmente (p. ej. solana airdrop 1 ${publicKey.toBase58()} --url devnet) o define SCRIPT_SKIP_DEVNET_AIRDROP=1.`
    );
  }
}

export function getProviderForKeypair(
  kp: Keypair,
  connection: Connection
): anchor.AnchorProvider {
  const wallet = new anchor.Wallet(kp);
  const provider = new anchor.AnchorProvider(connection, wallet, {
    commitment: "confirmed",
  });
  anchor.setProvider(provider);
  return provider;
}

/** Wallet por defecto: ANCHOR_WALLET (ya expandido en env). */
export async function getProvider(): Promise<anchor.AnchorProvider> {
  const connection = await getConnection();
  const walletPath = expandWalletPath(process.env.ANCHOR_WALLET!);
  const kp = loadKeypairFromFile(walletPath);
  console.log("Wallet (ANCHOR_WALLET):", kp.publicKey.toBase58());
  await ensureSignerFundedIfLocal(connection, kp.publicKey);
  return getProviderForKeypair(kp, connection);
}

/**
 * Firmante explícito para scripts (owner/admin en master: add-new-customer, mints, ALT, etc.).
 * Prioridad: ADMIN_WALLET > SIGNER_WALLET > ANCHOR_WALLET.
 */
export async function getScriptProvider(): Promise<anchor.AnchorProvider> {
  const connection = await getConnection();
  const admin = process.env.ADMIN_WALLET?.trim();
  const signer = process.env.SIGNER_WALLET?.trim();
  const anchorW = process.env.ANCHOR_WALLET!;
  const signerPath = admin || signer || anchorW;
  const source = admin
    ? "ADMIN_WALLET"
    : signer
    ? "SIGNER_WALLET"
    : "ANCHOR_WALLET";
  const kp = loadKeypairFromFile(expandWalletPath(signerPath));
  console.log(`Wallet (script, ${source}):`, kp.publicKey.toBase58());
  await ensureSignerFundedIfLocal(connection, kp.publicKey);
  return getProviderForKeypair(kp, connection);
}

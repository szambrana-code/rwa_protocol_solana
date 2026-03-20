/**
 * Provider Anchor para scripts RWA (localnet / devnet vía ANCHOR_PROVIDER_URL).
 *
 * - Por defecto: `ANCHOR_WALLET` o `wallets/localnet/roles/owner.json` (ver env.ts).
 * - Override de firmante: `SIGNER_WALLET=/ruta/a/keypair.json`
 */
import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair } from "@solana/web3.js";
import * as fs from "fs";
import * as path from "path";
import {
  ensureAnchorEnvDefaults,
  expandHome,
  loadEnvFileOptional,
} from "./env";

loadEnvFileOptional();
ensureAnchorEnvDefaults();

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
  const connection = new Connection(url, "confirmed");
  await connection.getVersion();
  return connection;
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
  return getProviderForKeypair(kp, connection);
}

/**
 * Firmante explícito para scripts (owner/admin al pausar con roles, etc.).
 * Prioridad: SIGNER_WALLET > ANCHOR_WALLET.
 */
export async function getScriptProvider(): Promise<anchor.AnchorProvider> {
  const connection = await getConnection();
  const signerPath =
    process.env.SIGNER_WALLET?.trim() || process.env.ANCHOR_WALLET!;
  const kp = loadKeypairFromFile(expandWalletPath(signerPath));
  console.log("Wallet (script):", kp.publicKey.toBase58());
  return getProviderForKeypair(kp, connection);
}

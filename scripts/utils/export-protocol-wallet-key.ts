#!/usr/bin/env ts-node
/**
 * Exporta la clave de la wallet del protocolo en formatos útiles (Phantom, etc.).
 * Basado en bnpl_protocol_solana/scripts/test/utils/export-protocol-wallet-key.ts.
 *
 * Uso: npm run wallets:export-protocol
 *
 * Requiere PROTOCOL_WALLET_PATH o PROTOCOL_WALLET_BASE64 en .env, o
 * .wallets/devnet/protocol-keypair.json
 *
 * No compartas la salida.
 */

import * as dotenv from "dotenv";
import * as path from "path";
import * as fs from "fs";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

function loadKeypair(): Keypair {
  const base64 = process.env.PROTOCOL_WALLET_BASE64;
  const walletPath =
    process.env.PROTOCOL_WALLET_PATH ||
    path.join(process.cwd(), ".wallets", "devnet", "protocol-keypair.json");

  if (base64 && !base64.includes("/") && !base64.includes("\\")) {
    try {
      const walletJson = Buffer.from(base64, "base64").toString("utf-8");
      const walletData = JSON.parse(walletJson);
      return Keypair.fromSecretKey(Uint8Array.from(walletData));
    } catch {
      // fallback to path
    }
  }

  const expandedPath = walletPath.startsWith("~")
    ? path.join(process.env.HOME || "", walletPath.slice(1))
    : path.isAbsolute(walletPath)
    ? walletPath
    : path.resolve(process.cwd(), walletPath);

  if (!fs.existsSync(expandedPath)) {
    throw new Error(`No se encontró la wallet: ${expandedPath}`);
  }
  const walletData = JSON.parse(fs.readFileSync(expandedPath, "utf-8"));
  return Keypair.fromSecretKey(Uint8Array.from(walletData));
}

function main(): void {
  const keypair = loadKeypair();
  const secret = keypair.secretKey;

  console.log("Dirección pública:", keypair.publicKey.toString());
  console.log("");
  console.log("--- Para Phantom (probar en este orden) ---");
  console.log("");
  console.log("1) Base58 (32 bytes seed):");
  console.log(bs58.encode(secret.slice(0, 32)));
  console.log("");
  console.log("2) Base58 (64 bytes):");
  console.log(bs58.encode(secret));
  console.log("");
  console.log(
    "3) O importar el JSON array desde .wallets/devnet/protocol-keypair.json"
  );
  console.log("");
}

main();

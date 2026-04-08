#!/usr/bin/env ts-node
/**
 * Comprueba que las cuentas Squads (SQUADS_MULTISIG_PDA y SQUADS_VAULT_PDA)
 * estén exentas de renta. Si alguna tiene menos lamports que el mínimo, transfiere
 * la diferencia desde la wallet del protocolo.
 *
 * Uso (desde la raíz):
 *   npm run squads:ensure-rent-exempt
 *   # o: npx ts-node scripts/squads/ensure-squads-rent-exempt.ts
 *
 * Requiere en .env: SQUADS_MULTISIG_PDA, SQUADS_VAULT_PDA, y la wallet del protocolo
 * (PROTOCOL_WALLET_PATH o PROTOCOL_WALLET_BASE64) con SOL para pagar posibles transferencias.
 */

import * as dotenv from "dotenv";
import * as path from "path";
import * as fs from "fs";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

function loadKeypair(
  envPath: string,
  envBase64: string,
  defaultPath: string
): Keypair {
  const base64 = process.env[envBase64];
  const walletPath = process.env[envPath] || defaultPath;

  if (base64 && !base64.includes("/") && !base64.includes("\\")) {
    try {
      const walletJson = Buffer.from(base64, "base64").toString("utf-8");
      const walletData = JSON.parse(walletJson);
      return Keypair.fromSecretKey(Uint8Array.from(walletData));
    } catch (_) {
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

function getConnection(): Connection {
  const rpc =
    process.env.HELIUS_RPC_URL ||
    process.env.SOLANA_RPC_URL ||
    process.env.ANCHOR_PROVIDER_URL ||
    "https://api.devnet.solana.com";
  return new Connection(rpc, "confirmed");
}

async function main() {
  const multisigPdaStr = process.env.SQUADS_MULTISIG_PDA;
  const vaultPdaStr = process.env.SQUADS_VAULT_PDA;

  if (!multisigPdaStr || !vaultPdaStr) {
    console.error("Faltan SQUADS_MULTISIG_PDA o SQUADS_VAULT_PDA en .env");
    process.exit(1);
  }

  const connection = getConnection();
  const multisigPda = new PublicKey(multisigPdaStr);
  const vaultPda = new PublicKey(vaultPdaStr);

  const payer = loadKeypair(
    "PROTOCOL_WALLET_PATH",
    "PROTOCOL_WALLET_BASE64",
    path.join(process.cwd(), ".wallets", "devnet", "protocol-keypair.json")
  );

  console.log("Comprobando exención de renta de las cuentas Squads...\n");

  const accounts = [
    { name: "SQUADS_MULTISIG_PDA", pubkey: multisigPda },
    { name: "SQUADS_VAULT_PDA", pubkey: vaultPda },
  ];

  const transfers: { to: PublicKey; lamports: number; name: string }[] = [];

  for (const { name, pubkey } of accounts) {
    const info = await connection.getAccountInfo(pubkey);
    if (!info) {
      console.log(
        `⚠️  ${name} (${pubkey.toBase58()}): cuenta no existe en chain.`
      );
      continue;
    }

    const dataLength = info.data.length;
    const minRent = await connection.getMinimumBalanceForRentExemption(
      dataLength
    );
    const current = info.lamports;
    const needed = minRent > current ? minRent - current : 0;

    const ok = current >= minRent;
    console.log(`${ok ? "✅" : "❌"} ${name}`);
    console.log(`   Dirección: ${pubkey.toBase58()}`);
    console.log(
      `   Datos: ${dataLength} bytes, mínimo rent-exempt: ${minRent} lamports`
    );
    console.log(`   Balance actual: ${current} lamports`);
    if (needed > 0) {
      console.log(
        `   Falta: ${needed} lamports → se transferirán desde la wallet del protocolo.`
      );
      transfers.push({ to: pubkey, lamports: needed, name });
    } else {
      console.log(`   Exenta de renta.`);
    }
    console.log("");
  }

  if (transfers.length === 0) {
    console.log("Todas las cuentas están exentas de renta. Nada que hacer.");
    return;
  }

  console.log(
    `Enviando ${transfers.length} transferencia(s) para cubrir renta...`
  );
  const tx = new Transaction();
  for (const { to, lamports, name } of transfers) {
    tx.add(
      SystemProgram.transfer({
        fromPubkey: payer.publicKey,
        toPubkey: to,
        lamports,
      })
    );
    console.log(`   + ${name}: ${lamports} lamports`);
  }

  const sig = await sendAndConfirmTransaction(connection, tx, [payer], {
    skipPreflight: false,
    commitment: "confirmed",
  });
  console.log("\n✅ Transacción confirmada:", sig);
  console.log("Las cuentas Squads quedan exentas de renta.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

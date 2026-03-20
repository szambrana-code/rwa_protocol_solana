/**
 * Airdrop SOL a las wallets de roles (wallets/localnet/roles) en localnet.
 * Ejecutar con el validador local encendido: solana-test-validator
 *
 * Uso: npx ts-node scripts/utils/airdrop-roles-localnet.ts
 *      npm run wallets:roles:airdrop
 *
 * Variables de entorno: ANCHOR_PROVIDER_URL (default: http://localhost:8899)
 */

import * as fs from "fs";
import * as path from "path";
import * as anchor from "@coral-xyz/anchor";

const ROLES_DIR = path.join("wallets", "localnet", "roles");
const ROLES = ["owner", "admin", "executor"] as const;
const SOL_PER_AIRDROP = 10;
const LAMPORTS_PER_SOL = 1e9;

async function airdropTo(
  connection: anchor.web3.Connection,
  pubkey: anchor.web3.PublicKey,
  label: string
): Promise<boolean> {
  try {
    const sig = await connection.requestAirdrop(
      pubkey,
      SOL_PER_AIRDROP * LAMPORTS_PER_SOL
    );
    await connection.confirmTransaction(sig, "confirmed");
    const balance = await connection.getBalance(pubkey);
    console.log(
      `   ${label}: ${pubkey.toBase58()} → ${balance / LAMPORTS_PER_SOL} SOL`
    );
    return true;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`   ❌ ${label} (${pubkey.toBase58()}): ${msg}`);
    return false;
  }
}

async function main(): Promise<void> {
  const cluster = process.env.ANCHOR_PROVIDER_URL ?? "http://localhost:8899";
  const connection = new anchor.web3.Connection(cluster, "confirmed");

  const baseDir = path.resolve(process.cwd(), ROLES_DIR);
  if (!fs.existsSync(baseDir)) {
    console.error(`❌ Carpeta no encontrada: ${baseDir}`);
    console.log("   Crea las wallets antes: npm run wallets:roles:create");
    process.exit(1);
  }

  console.log("💧 Airdrop SOL a wallets de roles (localnet)");
  console.log(`   Cluster: ${cluster}\n`);

  let ok = 0;
  for (const role of ROLES) {
    const file = path.join(baseDir, `${role}.json`);
    if (!fs.existsSync(file)) {
      console.warn(`   ⚠️ No existe ${role}.json en ${ROLES_DIR}`);
      continue;
    }
    const keypair = anchor.web3.Keypair.fromSecretKey(
      new Uint8Array(JSON.parse(fs.readFileSync(file, "utf-8")))
    );
    if (await airdropTo(connection, keypair.publicKey, role)) ok++;
  }

  console.log(`\n✅ Airdrop completado para ${ok}/${ROLES.length} wallets.`);
  if (ok === 0) {
    console.log(
      "   Asegúrate de tener el validador local en marcha: solana-test-validator"
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("❌ Error:", err);
  process.exit(1);
});

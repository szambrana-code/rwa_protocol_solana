/**
 * Lee keypairs en .wallets/<red>/ y escribe sus direcciones públicas en .env.
 * Basado en bnpl_protocol_solana/scripts/test/utils/save-user-wallets-to-env.ts,
 * adaptado a RWA (p. ej. TEST_USER_ADDRESS para test-user-keypair.json).
 *
 * Uso: npm run env:wallets-save -- devnet
 * Prioriza `wallets/<red>/`; si no existe, usa `.wallets/<red>/`.
 */

import * as dotenv from "dotenv";
import * as fs from "fs";
import * as path from "path";
import { Keypair } from "@solana/web3.js";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });

function envKeyForWalletFile(file: string): string {
  if (file === "test-user-keypair.json") {
    return "TEST_USER_ADDRESS";
  }
  if (file === "test-customer-keypair.json") {
    return "TEST_CUSTOMER_ADDRESS";
  }
  const base = file
    .replace(/\.json$/, "")
    .replace(/-/g, "_")
    .toUpperCase();
  return `${base}_ADDRESS`;
}

function updateEnvFile(walletAddresses: Record<string, string>): void {
  const envPath = path.join(process.cwd(), ".env");

  let envContent = "";
  if (fs.existsSync(envPath)) {
    envContent = fs.readFileSync(envPath, "utf-8");
  }

  for (const [key, value] of Object.entries(walletAddresses)) {
    const regex = new RegExp(`^${key}=.*$`, "m");
    if (envContent.match(regex)) {
      envContent = envContent.replace(regex, `${key}=${value}`);
      console.log(`   Actualizado: ${key}`);
    } else {
      if (envContent && !envContent.endsWith("\n")) {
        envContent += "\n";
      }
      envContent += `# Wallet de prueba (${key})\n${key}=${value}\n`;
      console.log(`   Añadido: ${key}`);
    }
  }

  fs.writeFileSync(envPath, envContent, "utf-8");
  console.log("\nGuardado en .env");
}

async function main() {
  const network = process.argv[2] || "devnet";

  console.log("Guardando direcciones de wallets de prueba en .env...");
  console.log("   Red:", network);

  const cwd = process.cwd();
  const modernDir = path.join(cwd, "wallets", network);
  const legacyDir = path.join(cwd, ".wallets", network);
  const walletsDir = fs.existsSync(modernDir)
    ? modernDir
    : fs.existsSync(legacyDir)
      ? legacyDir
      : null;

  if (!walletsDir) {
    console.error(
      `\nNo existe wallets/${network} ni .wallets/${network}. Ejecuta: npm run wallet:init-devnet`
    );
    process.exit(1);
  }

  console.log(`   Leyendo: ${walletsDir}`);

  const walletFiles = fs
    .readdirSync(walletsDir)
    .filter(
      (file) =>
        file.endsWith(".json") &&
        (file.startsWith("test-user") || file.startsWith("test-customer"))
    )
    .sort();

  if (walletFiles.length === 0) {
    console.error(
      `\nNo hay test-user*.json ni test-customer*.json en ${walletsDir}`
    );
    process.exit(1);
  }

  console.log(`\nEncontradas ${walletFiles.length} wallet(s):\n`);

  const walletAddresses: Record<string, string> = {};

  for (const walletFile of walletFiles) {
    const walletPath = path.join(walletsDir, walletFile);
    try {
      const keypairData = JSON.parse(fs.readFileSync(walletPath, "utf-8"));
      const keypair = Keypair.fromSecretKey(new Uint8Array(keypairData));
      const address = keypair.publicKey.toString();
      const envKey = envKeyForWalletFile(walletFile);
      walletAddresses[envKey] = address;
      console.log(`   ${walletFile} → ${envKey}=${address}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`   Error al leer ${walletFile}: ${msg}`);
    }
  }

  if (Object.keys(walletAddresses).length === 0) {
    process.exit(1);
  }

  updateEnvFile(walletAddresses);
  console.log("\nListo.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

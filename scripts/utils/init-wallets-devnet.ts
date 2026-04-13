#!/usr/bin/env ts-node
/**
 * Crea en `wallets/devnet/` todo lo habitual para Squads, roles RWA y pruebas customer/user.
 * No sobrescribe ficheros existentes (mismo criterio que el antiguo init de Squads).
 *
 *   npm run wallet:init-devnet
 *
 * Después: airdrop devnet en las cuentas que firmen txs; opcionalmente
 *   npm run env:wallets-save -- devnet
 * para volcar TEST_USER_ADDRESS / TEST_CUSTOMER_ADDRESS / TEST_USER_1_ADDRESS al .env.
 */

import * as fs from "fs";
import * as path from "path";
import { Keypair } from "@solana/web3.js";

const SQUADS_FILES = [
  "protocol-keypair.json",
  "treasury-keypair.json",
  "fee-collector-keypair.json",
] as const;

const ROLE_FILES = ["owner", "admin", "executor"] as const;

/** Comprador / usuario final (API BNPL, scripts cliente). Incluye extras para preconfig multi-usuario. */
const TEST_USER_FILES = [
  "test-user-keypair.json",
  "test-user-1.json",
  "test-user-2.json",
  "test-user-3.json",
  "test-user-4.json",
] as const;

function ensureKeypairJson(
  filePath: string,
  label: string,
  useExclusiveCreate: boolean
): void {
  if (fs.existsSync(filePath)) {
    const data = JSON.parse(fs.readFileSync(filePath, "utf-8")) as number[];
    const kp = Keypair.fromSecretKey(Uint8Array.from(data));
    console.log(`Ya existe ${label} → ${kp.publicKey.toBase58()}`);
    return;
  }
  const kp = Keypair.generate();
  const payload = JSON.stringify(Array.from(kp.secretKey));
  if (useExclusiveCreate) {
    try {
      fs.writeFileSync(filePath, `${payload}\n`, { flag: "wx" });
    } catch (e: unknown) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") {
        ensureKeypairJson(filePath, label, false);
        return;
      }
      throw e;
    }
  } else {
    fs.writeFileSync(filePath, payload);
  }
  console.log(`Creado ${label} → ${kp.publicKey.toBase58()}`);
}

function main(): void {
  const base = path.join(process.cwd(), "wallets", "devnet");
  const rolesDir = path.join(base, "roles");
  fs.mkdirSync(rolesDir, { recursive: true });

  console.log(
    "Inicializando wallets devnet (Squads + roles + test customer/user)\n"
  );
  console.log("Base:", base, "\n");

  console.log("--- Squads (npm run squads:create-devnet) ---");
  for (const name of SQUADS_FILES) {
    ensureKeypairJson(path.join(base, name), name, false);
  }

  console.log(
    "\n--- Roles RWA (owner / admin / executor) → wallets/devnet/roles/ ---"
  );
  for (const role of ROLE_FILES) {
    const fileName = `${role}.json`;
    ensureKeypairJson(path.join(rolesDir, fileName), `roles/${fileName}`, true);
  }

  console.log(
    "\n--- Test customer (comerciante / customer_wallet en on-chain) ---"
  );
  ensureKeypairJson(
    path.join(base, "test-customer-keypair.json"),
    "test-customer-keypair.json",
    false
  );
  ensureKeypairJson(
    path.join(base, "test-customer-2-keypair.json"),
    "test-customer-2-keypair.json",
    false
  );

  console.log("\n--- Test users (compradores / buyer_wallet) ---");
  for (const name of TEST_USER_FILES) {
    ensureKeypairJson(path.join(base, name), name, false);
  }

  console.log("\n--- ATL v0 (firma / cuentas auxiliares compra v0) ---");
  ensureKeypairJson(
    path.join(base, "atl-v0-keypair.json"),
    "atl-v0-keypair.json",
    false
  );

  console.log(
    "\n--- Variables sugeridas (copiar al .env o usar env:wallets-save) ---"
  );
  for (const role of ROLE_FILES) {
    const p = path.join(rolesDir, `${role}.json`);
    if (fs.existsSync(p)) {
      const data = JSON.parse(fs.readFileSync(p, "utf-8")) as number[];
      const kp = Keypair.fromSecretKey(Uint8Array.from(data));
      console.log(
        `RWA_${role.toUpperCase()}_PUBKEY=${kp.publicKey.toBase58()}`
      );
    }
  }

  console.log(
    "\nPróximos pasos: airdrop devnet; Squads → airdrop protocol/treasury/fee-collector;"
  );
  console.log(
    "scripts cliente → `npm run env:wallets-save -- devnet` o USER_KEYPAIR_PATH=wallets/devnet/test-user-keypair.json"
  );
}

main();

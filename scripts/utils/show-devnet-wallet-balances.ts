#!/usr/bin/env ts-node
/**
 * Muestra el saldo (lamports / SOL) en la RPC configurada de todas las keypairs
 * bajo `wallets/devnet/` (recursivo: roles/, etc.).
 *
 * RPC (en orden): HELIUS_RPC_URL | SOLANA_RPC_URL | ANCHOR_PROVIDER_URL | devnet público
 *
 *   npm run wallets:balances-devnet
 *   npx ts-node scripts/utils/show-devnet-wallet-balances.ts
 *   npx ts-node scripts/utils/show-devnet-wallet-balances.ts --json
 */

import * as dotenv from "dotenv";
import * as fs from "fs";
import * as path from "path";
import { Connection, Keypair } from "@solana/web3.js";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

const DEVNET_DIR = path.join(process.cwd(), "wallets", "devnet");

function getRpcUrl(): string {
  return (
    process.env.HELIUS_RPC_URL?.trim() ||
    process.env.SOLANA_RPC_URL?.trim() ||
    process.env.ANCHOR_PROVIDER_URL?.trim() ||
    "https://api.devnet.solana.com"
  );
}

function collectJsonFiles(dir: string, base: string = dir): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }
  const out: string[] = [];
  for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, name.name);
    if (name.isDirectory()) {
      out.push(...collectJsonFiles(full, base));
    } else if (name.isFile() && name.name.endsWith(".json")) {
      out.push(full);
    }
  }
  return out.sort((a, b) => a.localeCompare(b));
}

function tryLoadKeypair(filePath: string): Keypair | null {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    if (!Array.isArray(raw) || raw.length < 32) {
      return null;
    }
    return Keypair.fromSecretKey(Uint8Array.from(raw));
  } catch {
    return null;
  }
}

type Row = {
  rel: string;
  pubkey: string;
  lamports: number | null;
  error?: string;
};

async function main(): Promise<void> {
  const asJson = process.argv.includes("--json");
  const rpc = getRpcUrl();
  const connection = new Connection(rpc, "confirmed");

  const files = collectJsonFiles(DEVNET_DIR);
  if (files.length === 0) {
    console.error(
      `No hay ficheros .json en ${DEVNET_DIR}. Ejecuta: npm run wallet:init-devnet`
    );
    process.exit(1);
  }

  const rows: Row[] = [];
  for (const abs of files) {
    const kp = tryLoadKeypair(abs);
    if (!kp) {
      continue;
    }
    const rel = path.relative(process.cwd(), abs);
    const pubkey = kp.publicKey.toBase58();
    try {
      const lamports = await connection.getBalance(kp.publicKey, "confirmed");
      rows.push({ rel, pubkey, lamports });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      rows.push({ rel, pubkey, lamports: null, error: msg });
    }
  }

  if (rows.length === 0) {
    console.error("Ningún keypair válido (array de secret key) encontrado.");
    process.exit(1);
  }

  if (asJson) {
    console.log(JSON.stringify({ rpc, wallets: rows }, null, 2));
    return;
  }

  console.log("Saldos devnet — carpeta wallets/devnet/");
  console.log("RPC:", rpc);
  console.log("");

  const wRel = Math.max(...rows.map((r) => r.rel.length), 8);
  const wPk = Math.max(...rows.map((r) => r.pubkey.length), 10);

  console.log(
    `${"Wallet (ruta)".padEnd(wRel)}  ${"Pubkey".padEnd(
      wPk
    )}  Lamports      SOL / error`
  );
  console.log("-".repeat(wRel + wPk + 40));

  let total = 0;
  for (const r of rows) {
    if (r.lamports !== null) {
      total += r.lamports;
      const sol = (r.lamports / 1e9).toFixed(9);
      console.log(
        `${r.rel.padEnd(wRel)}  ${r.pubkey.padEnd(wPk)}  ${String(
          r.lamports
        ).padStart(12)}  ${sol}`
      );
    } else {
      console.log(
        `${r.rel.padEnd(wRel)}  ${r.pubkey.padEnd(
          wPk
        )}  ${"(RPC error)".padStart(12)}  ${r.error ?? "?"}`
      );
    }
  }
  console.log("-".repeat(wRel + wPk + 40));
  console.log(
    `${"TOTAL (consultas OK)".padEnd(wRel)}  ${"".padEnd(wPk)}  ${String(
      total
    ).padStart(12)}  ${(total / 1e9).toFixed(9)}`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

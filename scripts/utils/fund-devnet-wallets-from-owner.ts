/**
 * Rellena SOL (top-up) desde la wallet **owner** hacia las keypairs de devnet
 * que usan las suites de test / flujos (admin, executor, protocol, tests, etc.).
 *
 * Comprueba que la pubkey del owner coincida con `RWA_OWNER_PUBKEY` o con
 * `MERSO_FUND_FROM_OWNER_EXPECT_PUBKEY` (default: la owner del .env típico).
 *
 * Uso (raíz del repo, con `.env` y RPC devnet):
 *   npx ts-node scripts/utils/fund-devnet-wallets-from-owner.ts
 *   npm run wallets:fund-devnet-from-owner
 *
 * Opciones:
 *   --dry-run   Solo muestra transferencias calculadas.
 *
 * Env: HELIUS_RPC_URL | ANCHOR_PROVIDER_URL | SOLANA_RPC_URL
 *      RWA_ROLES_DIR, RWA_OWNER_WALLET, RWA_OWNER_PUBKEY
 */

import * as fs from "fs";
import * as path from "path";

import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";

import { expandHome, loadEnvFileOptional } from "../test/utils/env";

loadEnvFileOptional();

const DEFAULT_EXPECT_OWNER = "2b9B5RSz6er1c7SBDkNKqKpGjXXtMSZxomUmew2ijZfW";

type Target = { relPath: string; minSol: number };

function rpcUrl(): string {
  return (
    process.env.HELIUS_RPC_URL?.trim() ||
    process.env.ANCHOR_PROVIDER_URL?.trim() ||
    process.env.SOLANA_RPC_URL?.trim() ||
    "https://api.devnet.solana.com"
  );
}

function rolesDir(): string {
  const d =
    process.env.RWA_ROLES_DIR?.trim() ||
    path.join("wallets", "devnet", "roles");
  return path.isAbsolute(d) ? d : path.join(process.cwd(), expandHome(d));
}

function ownerKeypairPath(): string {
  const w = process.env.RWA_OWNER_WALLET?.trim();
  if (w) {
    return path.isAbsolute(w) ? w : path.join(process.cwd(), expandHome(w));
  }
  return path.join(rolesDir(), "owner.json");
}

function loadKeypair(p: string): Keypair {
  const raw = JSON.parse(fs.readFileSync(p, "utf8")) as number[];
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}

function devnetTargets(): Target[] {
  const base = path.join(process.cwd(), "wallets", "devnet");
  const rd = rolesDir();
  return [
    { relPath: path.join(rd, "admin.json"), minSol: 5 },
    { relPath: path.join(rd, "executor.json"), minSol: 5 },
    { relPath: path.join(base, "protocol-keypair.json"), minSol: 4 },
    { relPath: path.join(base, "treasury-keypair.json"), minSol: 3 },
    { relPath: path.join(base, "fee-collector-keypair.json"), minSol: 3 },
    { relPath: path.join(base, "test-customer-keypair.json"), minSol: 3 },
    { relPath: path.join(base, "test-user-keypair.json"), minSol: 3 },
    { relPath: path.join(base, "test-user-1.json"), minSol: 3 },
    { relPath: path.join(base, "test-user-2.json"), minSol: 3 },
    { relPath: path.join(base, "atl-v0-keypair.json"), minSol: 2 },
  ];
}

async function topUp(
  connection: Connection,
  from: Keypair,
  to: PublicKey,
  minSol: number,
  dryRun: boolean
): Promise<void> {
  const minLamports = Math.floor(minSol * LAMPORTS_PER_SOL);
  const cur = await connection.getBalance(to, "confirmed");
  if (cur >= minLamports) {
    console.log(
      `  ⏭  ${to.toBase58().slice(0, 8)}… ya ≥ ${minSol} SOL (${(
        cur / LAMPORTS_PER_SOL
      ).toFixed(4)} SOL)`
    );
    return;
  }
  const need = minLamports - cur;
  console.log(
    `  → ${to.toBase58().slice(0, 8)}… +${(need / LAMPORTS_PER_SOL).toFixed(
      4
    )} SOL (objetivo ${minSol} SOL)`
  );
  if (dryRun) {
    return;
  }
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: from.publicKey,
      toPubkey: to,
      lamports: need,
    })
  );
  await sendAndConfirmTransaction(connection, tx, [from], {
    commitment: "confirmed",
  });
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const expectPk =
    process.env.MERSO_FUND_FROM_OWNER_EXPECT_PUBKEY?.trim() ||
    process.env.RWA_OWNER_PUBKEY?.trim() ||
    DEFAULT_EXPECT_OWNER;

  const ownerPath = ownerKeypairPath();
  if (!fs.existsSync(ownerPath)) {
    throw new Error(`No existe owner keypair: ${ownerPath}`);
  }
  const owner = loadKeypair(ownerPath);
  if (owner.publicKey.toBase58() !== expectPk) {
    throw new Error(
      `La pubkey de ${ownerPath} (${owner.publicKey.toBase58()}) ≠ esperada (${expectPk}). Ajusta RWA_OWNER_WALLET / RWA_OWNER_PUBKEY o MERSO_FUND_FROM_OWNER_EXPECT_PUBKEY.`
    );
  }

  const url = rpcUrl();
  console.log("Fund devnet desde owner (top-up hacia suites / wallets devnet)");
  console.log("Owner:", owner.publicKey.toBase58());
  console.log("RPC:", url.split("?")[0] + (url.includes("?") ? "?…" : ""));
  if (dryRun) {
    console.log("(dry-run)\n");
  }
  console.log("");

  const connection = new Connection(url, "confirmed");
  const targets = devnetTargets();

  let plannedLamports = 0n;
  let pendingTxs = 0;
  for (const { relPath, minSol } of targets) {
    if (!fs.existsSync(relPath)) {
      continue;
    }
    const kp = loadKeypair(relPath);
    if (kp.publicKey.equals(owner.publicKey)) {
      continue;
    }
    const minLamports = BigInt(Math.floor(minSol * LAMPORTS_PER_SOL));
    const cur = BigInt(await connection.getBalance(kp.publicKey, "confirmed"));
    if (cur < minLamports) {
      plannedLamports += minLamports - cur;
      pendingTxs += 1;
    }
  }

  const bal = BigInt(await connection.getBalance(owner.publicKey, "confirmed"));
  const feeBuffer = 50_000n;
  const needTotal = plannedLamports + BigInt(pendingTxs) * feeBuffer;

  if (pendingTxs > 0) {
    console.log(
      `Resumen: ${pendingTxs} top-up(s), ~${(
        Number(plannedLamports) / LAMPORTS_PER_SOL
      ).toFixed(4)} SOL + fees\n`
    );
  }

  if (bal < needTotal && !dryRun) {
    throw new Error(
      `Saldo owner insuficiente: tiene ${(
        Number(bal) / LAMPORTS_PER_SOL
      ).toFixed(4)} SOL, hacen falta ~${(
        Number(needTotal) / LAMPORTS_PER_SOL
      ).toFixed(4)} SOL para top-ups + fees.`
    );
  }

  for (const { relPath, minSol } of targets) {
    if (!fs.existsSync(relPath)) {
      console.log(
        `  ⚠ Omitido (no existe): ${path.relative(process.cwd(), relPath)}`
      );
      continue;
    }
    const kp = loadKeypair(relPath);
    if (kp.publicKey.equals(owner.publicKey)) {
      continue;
    }
    console.log(path.relative(process.cwd(), relPath));
    await topUp(connection, owner, kp.publicKey, minSol, dryRun);
  }

  console.log("");
  console.log(
    dryRun
      ? "Dry-run terminado."
      : "Listo. Puedes ejecutar npm run test:rwa:all (devnet + ANCHOR_WALLET con SOL)."
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Sube o actualiza el IDL on-chain de los 6 programas RWA (misma lógica que `anchor idl init` / `upgrade`).
 *
 * No invoca el binario `anchor idl` (en algunos entornos falla con
 * "No random values implementation could be found" al crear el buffer de upgrade).
 *
 * Requisitos: `anchor build`, programas desplegados, wallet con autoridad del IDL.
 *
 * Uso (raíz del repo):
 *   npx ts-node scripts/utils/push-rwa-idls-onchain.ts
 *   npm run idl:push-onchain
 *
 * Opciones: `--dry-run`, `--only=<crate>`
 *
 * Env: HELIUS_RPC_URL | ANCHOR_PROVIDER_URL | SOLANA_RPC_URL, ANCHOR_WALLET,
 * MERSO_*_PROGRAM_ID, MERSO_IDL_PRIORITY_FEE (micro-lamports/CU, opcional).
 */

import * as fs from "fs";
import * as path from "path";
import { deflateSync } from "zlib";

import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";

import { expandHome, loadEnvFileOptional } from "../test/utils/env";

loadEnvFileOptional();

type ProgramRow = { crate: string; programIdEnv: string };

const PROGRAMS: ProgramRow[] = [
  { crate: "merso_master_rwa", programIdEnv: "MERSO_MASTER_RWA_PROGRAM_ID" },
  {
    crate: "merso_authorization_rwa",
    programIdEnv: "MERSO_AUTHORIZATION_RWA_PROGRAM_ID",
  },
  { crate: "merso_limits_rwa", programIdEnv: "MERSO_LIMITS_RWA_PROGRAM_ID" },
  { crate: "merso_pool_rwa", programIdEnv: "MERSO_POOL_RWA_PROGRAM_ID" },
  { crate: "merso_bnpl_rwa", programIdEnv: "MERSO_BNPL_RWA_PROGRAM_ID" },
  { crate: "merso_upfront_rwa", programIdEnv: "MERSO_UPFRONT_RWA_PROGRAM_ID" },
];

/** Sha256(anchor:idl)[..8] LE — anchor_lang::idl::IDL_IX_TAG */
const IDL_IX_TAG = Buffer.alloc(8);
IDL_IX_TAG.writeBigUInt64LE(0x0a69e9a778bcf440n, 0);

const COMPUTE_BUDGET_ID = new PublicKey(
  "ComputeBudget111111111111111111111111111111"
);

const PDA_MAX_GROWTH = 60_000;
const IDL_HEADER_SIZE = 44;
const MAX_WRITE_CHUNK = 600;
const TX_RETRIES = 25;

function mustEnv(k: string): string {
  const v = process.env[k]?.trim();
  if (!v) {
    throw new Error(`Falta ${k} en .env`);
  }
  return v;
}

function rpcUrl(): string {
  return (
    process.env.HELIUS_RPC_URL?.trim() ||
    process.env.ANCHOR_PROVIDER_URL?.trim() ||
    process.env.SOLANA_RPC_URL?.trim() ||
    "https://api.devnet.solana.com"
  );
}

function walletPath(): string {
  const w = process.env.ANCHOR_WALLET?.trim();
  if (!w) {
    throw new Error("Falta ANCHOR_WALLET en .env (keypair que firma el IDL)");
  }
  return path.isAbsolute(w) ? w : path.join(process.cwd(), expandHome(w));
}

function loadKeypair(p: string): Keypair {
  const secret = JSON.parse(fs.readFileSync(p, "utf8")) as number[];
  return Keypair.fromSecretKey(Uint8Array.from(secret));
}

function parseArgs(): { dryRun: boolean; only: string | null } {
  let dryRun = false;
  let only: string | null = null;
  for (const a of process.argv.slice(2)) {
    if (a === "--dry-run") {
      dryRun = true;
    } else if (a.startsWith("--only=")) {
      only = a.slice("--only=".length).trim() || null;
    }
  }
  return { dryRun, only };
}

function priorityFeeMicroLamports(): bigint | null {
  const raw = process.env.MERSO_IDL_PRIORITY_FEE?.trim();
  if (!raw) {
    return null;
  }
  const n = BigInt(raw);
  if (n < 0n) {
    throw new Error(`MERSO_IDL_PRIORITY_FEE inválido: ${raw}`);
  }
  return n;
}

function prependCuPrice(
  ixs: TransactionInstruction[],
  microLamports: bigint | null
): TransactionInstruction[] {
  if (microLamports === null || microLamports === 0n) {
    return ixs;
  }
  const data = Buffer.alloc(9);
  data.writeUInt8(3, 0);
  data.writeBigUInt64LE(microLamports, 1);
  const cuIx = new TransactionInstruction({
    programId: COMPUTE_BUDGET_ID,
    keys: [],
    data,
  });
  return [cuIx, ...ixs];
}

function programSignerPda(programId: PublicKey): PublicKey {
  const [p] = PublicKey.findProgramAddressSync([], programId);
  return p;
}

async function idlAccountAddress(programId: PublicKey): Promise<PublicKey> {
  const base = programSignerPda(programId);
  return PublicKey.createWithSeed(base, "anchor:idl", programId);
}

function ixDataCreate(dataLen: bigint): Buffer {
  const body = Buffer.alloc(9);
  body.writeUInt8(0, 0);
  body.writeBigUInt64LE(dataLen, 1);
  return Buffer.concat([IDL_IX_TAG, body]);
}

function ixDataResize(dataLen: bigint): Buffer {
  const body = Buffer.alloc(9);
  body.writeUInt8(6, 0);
  body.writeBigUInt64LE(dataLen, 1);
  return Buffer.concat([IDL_IX_TAG, body]);
}

function ixDataWrite(chunk: Buffer): Buffer {
  const disc = Buffer.from([2]);
  const len = Buffer.alloc(4);
  len.writeUInt32LE(chunk.length, 0);
  return Buffer.concat([IDL_IX_TAG, disc, len, chunk]);
}

function ixDataCreateBuffer(): Buffer {
  return Buffer.concat([IDL_IX_TAG, Buffer.from([1])]);
}

function ixDataSetBuffer(): Buffer {
  return Buffer.concat([IDL_IX_TAG, Buffer.from([3])]);
}

function ixDataClose(): Buffer {
  return Buffer.concat([IDL_IX_TAG, Buffer.from([5])]);
}

function serializeIdl(idl: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(idl), "utf8");
  return Buffer.from(deflateSync(json));
}

async function sendWithRetries(
  connection: Connection,
  payer: Keypair,
  signers: Keypair[],
  instructions: TransactionInstruction[],
  label: string
): Promise<void> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < TX_RETRIES; attempt++) {
    try {
      const { blockhash } = await connection.getLatestBlockhash("confirmed");
      const tx = new Transaction({
        feePayer: payer.publicKey,
        recentBlockhash: blockhash,
      });
      tx.add(...instructions);
      await sendAndConfirmTransaction(connection, tx, signers, {
        commitment: "confirmed",
        maxRetries: 3,
      });
      return;
    } catch (e) {
      lastErr = e;
      if (attempt < TX_RETRIES - 1) {
        console.log(`  Reintento ${label} (${attempt + 1}/${TX_RETRIES})…`);
      }
    }
  }
  throw lastErr;
}

/** Lee authority del IdlAccount on-chain (tras discriminador Anchor 8 bytes). */
function readIdlAuthority(data: Buffer): PublicKey {
  return new PublicKey(data.subarray(8, 40));
}

async function idlWriteChunks(
  connection: Connection,
  payer: Keypair,
  programId: PublicKey,
  target: PublicKey,
  idlCompressed: Buffer,
  priorityFee: bigint | null
): Promise<void> {
  let offset = 0;
  let step = 0;
  while (offset < idlCompressed.length) {
    const end = Math.min(offset + MAX_WRITE_CHUNK, idlCompressed.length);
    const chunk = idlCompressed.subarray(offset, end);
    const ix = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: target, isSigner: false, isWritable: true },
        { pubkey: payer.publicKey, isSigner: true, isWritable: false },
      ],
      data: ixDataWrite(Buffer.from(chunk)),
    });
    const ixs = prependCuPrice([ix], priorityFee);
    await sendWithRetries(
      connection,
      payer,
      [payer],
      ixs,
      `write ${step}/${idlCompressed.length}`
    );
    offset = end;
    step += 1;
  }
}

async function createIdlAccount(
  connection: Connection,
  payer: Keypair,
  programId: PublicKey,
  idlCompressed: Buffer,
  priorityFee: bigint | null
): Promise<void> {
  const idlAddr = await idlAccountAddress(programId);
  const programSigner = programSignerPda(programId);
  const idlDataLen = BigInt(idlCompressed.length);
  if (idlDataLen > BigInt(PDA_MAX_GROWTH)) {
    throw new Error(
      "IDL comprimido > 60KB: no soportado (igual que anchor CLI)"
    );
  }
  const dataLen = BigInt(
    Math.min(Number(idlDataLen * 2n), PDA_MAX_GROWTH - IDL_HEADER_SIZE)
  );
  const numResize = Number(dataLen / 10000n);

  const createIx = new TransactionInstruction({
    programId,
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: false },
      { pubkey: idlAddr, isSigner: false, isWritable: true },
      { pubkey: programSigner, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: programId, isSigner: false, isWritable: false },
    ],
    data: ixDataCreate(dataLen),
  });

  const resizeIxs: TransactionInstruction[] = [];
  for (let i = 0; i < numResize; i++) {
    resizeIxs.push(
      new TransactionInstruction({
        programId,
        keys: [
          { pubkey: idlAddr, isSigner: false, isWritable: true },
          { pubkey: payer.publicKey, isSigner: true, isWritable: false },
          {
            pubkey: SystemProgram.programId,
            isSigner: false,
            isWritable: false,
          },
        ],
        data: ixDataResize(dataLen),
      })
    );
  }

  const firstBatch = prependCuPrice([createIx, ...resizeIxs], priorityFee);
  await sendWithRetries(
    connection,
    payer,
    [payer],
    firstBatch,
    "create+resize"
  );

  await idlWriteChunks(
    connection,
    payer,
    programId,
    idlAddr,
    idlCompressed,
    priorityFee
  );
}

async function upgradeIdl(
  connection: Connection,
  payer: Keypair,
  programId: PublicKey,
  idlCompressed: Buffer,
  priorityFee: bigint | null
): Promise<void> {
  const idlAddr = await idlAccountAddress(programId);
  const acc = await connection.getAccountInfo(idlAddr, "confirmed");
  if (!acc) {
    throw new Error("No existe cuenta IDL canónica; usa init primero");
  }
  const idlAuthority = readIdlAuthority(acc.data);
  if (!idlAuthority.equals(payer.publicKey)) {
    throw new Error(
      `La wallet (${payer.publicKey.toBase58()}) no es authority del IDL (${idlAuthority.toBase58()}).`
    );
  }

  const buffer = Keypair.generate();
  const space = 8 + 32 + 4 + idlCompressed.length;
  const lamports = await connection.getMinimumBalanceForRentExemption(space);

  const createAccIx = SystemProgram.createAccount({
    fromPubkey: payer.publicKey,
    newAccountPubkey: buffer.publicKey,
    lamports,
    space,
    programId,
  });

  const createBufIx = new TransactionInstruction({
    programId,
    keys: [
      { pubkey: buffer.publicKey, isSigner: false, isWritable: true },
      { pubkey: payer.publicKey, isSigner: true, isWritable: false },
    ],
    data: ixDataCreateBuffer(),
  });

  const openIxs = prependCuPrice([createAccIx, createBufIx], priorityFee);
  await sendWithRetries(connection, payer, [payer, buffer], openIxs, "buffer");

  await idlWriteChunks(
    connection,
    payer,
    programId,
    buffer.publicKey,
    idlCompressed,
    priorityFee
  );

  const setBufIx = new TransactionInstruction({
    programId,
    keys: [
      { pubkey: buffer.publicKey, isSigner: false, isWritable: true },
      { pubkey: idlAddr, isSigner: false, isWritable: true },
      { pubkey: payer.publicKey, isSigner: true, isWritable: false },
    ],
    data: ixDataSetBuffer(),
  });

  const closeIx = new TransactionInstruction({
    programId,
    keys: [
      { pubkey: buffer.publicKey, isSigner: false, isWritable: true },
      { pubkey: payer.publicKey, isSigner: true, isWritable: false },
      { pubkey: payer.publicKey, isSigner: false, isWritable: true },
    ],
    data: ixDataClose(),
  });

  const finishIxs = prependCuPrice([setBufIx, closeIx], priorityFee);
  await sendWithRetries(
    connection,
    payer,
    [payer],
    finishIxs,
    "setBuffer+close"
  );
}

function readIdlJson(crate: string, programId: string): unknown {
  const src = path.join(process.cwd(), "target", "idl", `${crate}.json`);
  if (!fs.existsSync(src)) {
    throw new Error(`No existe ${src}. Ejecuta: anchor build -p ${crate}`);
  }
  const raw = JSON.parse(fs.readFileSync(src, "utf8")) as Record<
    string,
    unknown
  >;
  raw.address = programId;
  const meta = raw.metadata;
  if (meta && typeof meta === "object" && meta !== null) {
    (meta as Record<string, unknown>).address = programId;
  }
  return raw;
}

async function main(): Promise<void> {
  const { dryRun, only } = parseArgs();
  const wpath = walletPath();
  if (!fs.existsSync(wpath)) {
    throw new Error(`No existe la wallet: ${wpath}`);
  }
  const payer = loadKeypair(wpath);
  const url = rpcUrl();
  const priorityFee = priorityFeeMicroLamports();

  console.log("Subida de IDLs RWA on-chain (TypeScript / web3.js)");
  console.log("RPC:", url.split("?")[0] + (url.includes("?") ? "?…" : ""));
  console.log("Wallet:", wpath);
  if (dryRun) {
    console.log("(modo --dry-run)\n");
  }
  console.log("");

  const rows = only ? PROGRAMS.filter((p) => p.crate === only) : PROGRAMS;
  if (only && rows.length === 0) {
    throw new Error(
      `--only=${only} no coincide. Válidos: ${PROGRAMS.map((p) => p.crate).join(
        ", "
      )}`
    );
  }

  const connection = new Connection(url, "confirmed");

  let failed = 0;
  for (const { crate, programIdEnv } of rows) {
    const programIdStr = mustEnv(programIdEnv);
    const programId = new PublicKey(programIdStr);
    console.log(`→ ${crate} (${programIdStr})`);

    let idlObj: unknown;
    try {
      idlObj = readIdlJson(crate, programIdStr);
    } catch (e) {
      console.error(e);
      failed += 1;
      continue;
    }

    const idlCompressed = serializeIdl(idlObj);
    const idlAddr = await idlAccountAddress(programId);

    if (dryRun) {
      const exists = await connection.getAccountInfo(idlAddr, "confirmed");
      console.log(
        `  [dry-run] ${
          exists ? "upgrade" : "init"
        } → idl PDA ${idlAddr.toBase58()} (${idlCompressed.length} bytes zlib)`
      );
      console.log("");
      continue;
    }

    try {
      const exists = await connection.getAccountInfo(idlAddr, "confirmed");
      if (!exists) {
        await createIdlAccount(
          connection,
          payer,
          programId,
          idlCompressed,
          priorityFee
        );
      } else {
        await upgradeIdl(
          connection,
          payer,
          programId,
          idlCompressed,
          priorityFee
        );
      }
      console.log(`  ✅ ${crate}\n`);
    } catch (e) {
      failed += 1;
      console.error(`  ❌ ${crate}:`, e);
      console.log("");
    }
  }

  if (failed > 0) {
    console.error(`Terminado con ${failed} error(es).`);
    process.exit(1);
  }
  console.log("Listo. Opcional: npm run idl:sync-api");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

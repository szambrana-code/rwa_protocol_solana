#!/usr/bin/env ts-node
/**
 * Paridad mínima con Ethereum `scripts/send-op-tx.ts`: envía una transacción trivial
 * para comprobar RPC + firmante (1 lamport a la misma wallet).
 *
 * Requiere: ANCHOR_PROVIDER_URL, ANCHOR_WALLET (o defaults de scripts/test/utils/env).
 *
 * Uso: npx ts-node scripts/payments/send-solana-test-tx.ts
 */

import {
  Connection,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import * as dotenv from "dotenv";
import * as path from "path";
import { loadKeypairFromFile } from "../test/utils/provider";
import {
  loadEnvFileOptional,
  ensureAnchorEnvDefaults,
} from "../test/utils/env";

const ROOT = path.join(__dirname, "../..");

loadEnvFileOptional();
ensureAnchorEnvDefaults();
dotenv.config({ path: path.join(ROOT, "api", ".env") });
dotenv.config({ path: path.join(ROOT, ".env") });

async function main(): Promise<void> {
  const rpc = process.env.ANCHOR_PROVIDER_URL?.trim();
  if (!rpc) {
    console.error("ANCHOR_PROVIDER_URL no definido.");
    process.exit(1);
  }
  const walletPath =
    process.env.ANCHOR_WALLET?.trim() ||
    process.env.SIGNER_WALLET?.trim() ||
    "";
  if (!walletPath) {
    console.error("ANCHOR_WALLET o SIGNER_WALLET requerido.");
    process.exit(1);
  }

  const kp = loadKeypairFromFile(walletPath);
  const connection = new Connection(rpc, "confirmed");

  console.log("RPC:", rpc);
  console.log("Firmante:", kp.publicKey.toBase58());

  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: kp.publicKey,
    recentBlockhash: blockhash,
  }).add(
    SystemProgram.transfer({
      fromPubkey: kp.publicKey,
      toPubkey: kp.publicKey,
      lamports: 1,
    })
  );

  const sig = await sendAndConfirmTransaction(connection, tx, [kp], {
    commitment: "confirmed",
  });

  console.log("OK signature:", sig);
  console.log("lastValidBlockHeight:", lastValidBlockHeight);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

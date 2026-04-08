/**
 * Verifica una transacción en Solana (RPC configurada en la API).
 * Uso (desde api/): npx ts-node scripts/verify-transaction.ts <signature>
 */

import "dotenv/config";
import { Connection } from "@solana/web3.js";

function rpcUrl(): string {
  return (
    process.env.ANCHOR_PROVIDER_URL?.trim() ||
    process.env.SOLANA_RPC_URL?.trim() ||
    "https://api.devnet.solana.com"
  );
}

async function main(): Promise<void> {
  const signature = process.argv[2];
  if (!signature) {
    console.error("Uso: npx ts-node scripts/verify-transaction.ts <signature_base58>");
    process.exit(1);
  }

  const connection = new Connection(rpcUrl(), "confirmed");
  console.log("RPC:", rpcUrl());
  console.log("Signature:", signature);

  const version = await connection.getVersion();
  console.log("Solana version:", version["solana-core"]);

  const tx = await connection.getTransaction(signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });

  if (!tx) {
    console.log(
      "Transacción no encontrada (revisión de historial o firma incorrecta)."
    );
    process.exit(1);
  }

  console.log("Slot:", tx.slot);
  console.log(
    "Block time:",
    tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : "N/A"
  );
  if (tx.meta) {
    console.log("Éxito:", tx.meta.err ? "no" : "sí");
    if (tx.meta.err) {
      console.log("Error:", JSON.stringify(tx.meta.err));
    }
    console.log("Fee (lamports):", tx.meta.fee);
    if (tx.meta.logMessages?.length) {
      console.log("Logs (primeros 15):");
      tx.meta.logMessages
        .slice(0, 15)
        .forEach((l, i) => console.log(`  ${i + 1}. ${l}`));
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

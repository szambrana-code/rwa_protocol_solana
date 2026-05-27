/**
 * Carga un préstamo por UUID en BD y comprueba si la cuenta loan_pda existe en la RPC.
 * Uso (desde api/): npx ts-node scripts/verify-loan-pda.ts <loan_uuid>
 */

import "dotenv/config";
import { PublicKey } from "@solana/web3.js";
import { connectDatabase, getPool, closeDatabase } from "../src/config/database";
import { getConnection } from "../src/config/solana";

async function main(): Promise<void> {
  const loanId = process.argv[2];
  if (!loanId) {
    console.error("Uso: npx ts-node scripts/verify-loan-pda.ts <loan_uuid>");
    process.exit(1);
  }

  await connectDatabase();
  const pool = getPool();
  try {
    const { rows } = await pool.query(
      `SELECT id, loan_pda, network_id, status, purchase_tx_signature
       FROM loans WHERE id = $1`,
      [loanId]
    );
    const row = rows[0] as
      | {
          loan_pda: string;
          network_id: number;
          status: string;
          purchase_tx_signature: string | null;
        }
      | undefined;
    if (!row) {
      console.error("Préstamo no encontrado");
      process.exit(1);
    }
    console.log("BD:", row.status, "network_id", row.network_id);
    console.log("loan_pda:", row.loan_pda);
    if (row.purchase_tx_signature) {
      console.log("purchase_tx_signature:", row.purchase_tx_signature);
    }

    const pk = new PublicKey(row.loan_pda);
    const conn = getConnection();
    const info = await conn.getAccountInfo(pk);
    if (!info) {
      console.log(
        "RPC: cuenta no encontrada (¿red distinta o aún no creada on-chain?)"
      );
      process.exit(1);
    }
    console.log(
      "RPC: cuenta existe, owner",
      info.owner.toBase58(),
      "lamports",
      info.lamports,
      "data len",
      info.data.length
    );
  } finally {
    await closeDatabase();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

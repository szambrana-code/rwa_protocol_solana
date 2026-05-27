import { PublicKey, SystemProgram } from "@solana/web3.js";
import { printOperationResult } from "../utils/limit-script-print";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoMasterRwaProgram,
  getMersoPoolRwaProgram,
} from "../utils/program";
import {
  allowedBuyerPda,
  masterStatePda,
  poolStatePda,
  rolesStatePda,
} from "../utils/pdas";

async function main(): Promise<void> {
  const [buyerStr] = process.argv.slice(2);
  if (!buyerStr) {
    console.error("Uso: add-allowed-buyer.ts <buyer_pubkey>");
    process.exit(1);
  }
  const buyer = new PublicKey(buyerStr);

  const provider = await getScriptProvider();
  const pool = getMersoPoolRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);

  const poolState = poolStatePda(pool.programId);
  const allowedBuyer = allowedBuyerPda(pool.programId, poolState, buyer);

  const tx = await (pool.methods as any)
    .addAllowedBuyer(buyer)
    .accounts({
      admin: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      poolState,
      allowedBuyer,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  const rec = await (pool.account as any).allowedBuyer.fetch(allowedBuyer);
  console.log("✅ add_allowed_buyer OK");
  printOperationResult("add_allowed_buyer", tx, {
    buyer: buyer.toBase58(),
    poolState: poolState.toBase58(),
    allowedBuyer: allowedBuyer.toBase58(),
    cuenta: rec,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

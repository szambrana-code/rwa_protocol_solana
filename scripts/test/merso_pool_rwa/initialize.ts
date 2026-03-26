import { SystemProgram } from "@solana/web3.js";
import { printOperationResult } from "../utils/limit-script-print";
import { getScriptProvider } from "../utils/provider";
import { getMersoPoolRwaProgram } from "../utils/program";
import { poolStatePda } from "../utils/pdas";

async function main(): Promise<void> {
  const provider = await getScriptProvider();
  const pool = getMersoPoolRwaProgram(provider);
  const poolState = poolStatePda(pool.programId);

  const existing = await provider.connection.getAccountInfo(
    poolState,
    "confirmed"
  );
  let tx: string | null = null;
  if (!existing) {
    tx = await (pool.methods as any)
      .initialize()
      .accounts({
        payer: provider.wallet.publicKey,
        poolState,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  }

  const state = await (pool.account as any).poolState.fetch(poolState);
  console.log(
    existing
      ? "✅ pool_state ya existía (no se creó de nuevo)"
      : "✅ initialize (merso_pool_rwa) OK"
  );
  printOperationResult("initialize", tx, {
    poolState: poolState.toBase58(),
    cuenta: state,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

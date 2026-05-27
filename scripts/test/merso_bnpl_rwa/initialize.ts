import { SystemProgram } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import { getMersoBnplRwaProgram } from "../utils/program";
import { bnplStatePda } from "../utils/pdas";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const provider = await getScriptProvider();
  const bnpl = getMersoBnplRwaProgram(provider);
  const bnplState = bnplStatePda(bnpl.programId);

  const existing = await provider.connection.getAccountInfo(
    bnplState,
    "confirmed"
  );
  let tx: string | null = null;
  if (!existing) {
    tx = await (bnpl.methods as any)
      .initialize()
      .accounts({
        authority: provider.wallet.publicKey,
        bnplState,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  }

  const state = await (bnpl.account as any).bnplState.fetch(bnplState);
  console.log(
    existing ? "✅ bnpl_state ya existía" : "✅ initialize (bnpl_rwa) OK"
  );
  printOperationResult("initialize", tx, {
    bnplState: bnplState.toBase58(),
    cuenta: state,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

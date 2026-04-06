import { PublicKey } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoBnplRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import { bnplStatePda, masterStatePda, rolesStatePda } from "../utils/pdas";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const [stoppedStr] = process.argv.slice(2);
  if (!stoppedStr || !["true", "false"].includes(stoppedStr.toLowerCase())) {
    console.error("Uso: set-pause.ts <true|false>");
    process.exit(1);
  }
  const stopped = stoppedStr.toLowerCase() === "true";

  const provider = await getScriptProvider();
  const bnpl = getMersoBnplRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const bnplState = bnplStatePda(bnpl.programId);
  const tx = await (bnpl.methods as any)
    .setPause(stopped)
    .accounts({
      authority: provider.wallet.publicKey,
      mersoMasterProgram: new PublicKey(master.programId),
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      bnplState,
    })
    .rpc();

  const state = await (bnpl.account as any).bnplState.fetch(bnplState);
  console.log("✅ set_pause OK");
  printOperationResult("set_pause", tx, {
    stopped,
    bnplState: bnplState.toBase58(),
    cuenta: state,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

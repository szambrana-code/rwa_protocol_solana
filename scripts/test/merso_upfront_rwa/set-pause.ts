/**
 * Cliente: `set_pause` (merso_upfront_rwa). Paridad Solidity: no exige master activo.
 *
 * Uso:
 *   npx ts-node scripts/test/merso_upfront_rwa/set-pause.ts <true|false>
 */
import { getScriptProvider } from "../utils/provider";
import {
  getMersoMasterRwaProgram,
  getMersoUpfrontRwaProgram,
} from "../utils/program";
import { masterStatePda, rolesStatePda, upfrontStatePda } from "../utils/pdas";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const [stoppedStr] = process.argv.slice(2);
  if (!stoppedStr || !["true", "false"].includes(stoppedStr.toLowerCase())) {
    console.error("Uso: set-pause.ts <true|false>");
    process.exit(1);
  }
  const stopped = stoppedStr.toLowerCase() === "true";

  const provider = await getScriptProvider();
  const upfront = getMersoUpfrontRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const upfrontState = upfrontStatePda(upfront.programId);

  const tx = await (upfront.methods as any)
    .setPause(stopped)
    .accounts({
      authority: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      upfrontState,
    })
    .rpc();

  const state = await (upfront.account as any).upfrontState.fetch(upfrontState);
  console.log("✅ set_pause OK");
  printOperationResult("set_pause", tx, {
    stopped,
    upfrontState: upfrontState.toBase58(),
    cuenta: state,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

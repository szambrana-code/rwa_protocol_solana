/**
 * Cliente: `get_merso_treasury` (merso_upfront_rwa).
 *
 * Uso:
 *   npx ts-node scripts/test/merso_upfront_rwa/get-merso-treasury.ts
 */
import { getScriptProvider } from "../utils/provider";
import { getMersoUpfrontRwaProgram } from "../utils/program";
import { upfrontStatePda } from "../utils/pdas";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const provider = await getScriptProvider();
  const upfront = getMersoUpfrontRwaProgram(provider);
  const upfrontState = upfrontStatePda(upfront.programId);

  const tx = await (upfront.methods as any)
    .getMersoTreasury()
    .accounts({ upfrontState })
    .rpc();

  const st = await (upfront.account as any).upfrontState.fetch(upfrontState);
  console.log("✅ get_merso_treasury OK");
  printOperationResult("get_merso_treasury", tx, {
    upfrontState: upfrontState.toBase58(),
    mersoTreasury: st.mersoTreasury.toBase58(),
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Uso: npx ts-node scripts/test/merso_master/assert-executor.ts <pubkey>
 */
import { PublicKey } from "@solana/web3.js";
import { getProvider } from "../utils/provider";
import { getMersoMasterRwaProgram } from "../utils/program";
import { masterStatePda, rolesStatePda } from "../utils/pdas";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length < 1) {
    console.error("Uso: assert-executor.ts <pubkey>");
    process.exit(1);
  }
  const addr = new PublicKey(args[0]);
  const provider = await getProvider();
  const program = getMersoMasterRwaProgram(provider);
  const masterPda = masterStatePda(program.programId);
  const rolesPda = rolesStatePda(program.programId);

  await (program.methods as any)
    .assertExecutor(addr)
    .accounts({ masterState: masterPda, rolesState: rolesPda })
    .simulate();

  console.log("✅ assert_executor OK");
}

main().catch((err) => {
  console.error("❌ assert_executor:", err);
  process.exit(1);
});

/**
 * Ejecuta instrucción on-chain `assert_master_active` (simulación).
 * Falla si el protocolo está pausado.
 *
 * Uso: npx ts-node scripts/test/merso_master/assert-master-active.ts
 */
import { getProvider } from "../utils/provider";
import { getMersoMasterRwaProgram } from "../utils/program";
import { masterStatePda } from "../utils/pdas";

async function main(): Promise<void> {
  const provider = await getProvider();
  const program = getMersoMasterRwaProgram(provider);
  const masterPda = masterStatePda(program.programId);

  await (program.methods as any)
    .assertMasterActive()
    .accounts({ masterState: masterPda })
    .simulate();

  console.log("✅ assert_master_active: OK (protocolo activo)");
}

main().catch((err) => {
  console.error("❌ assert_master_active falló:", err);
  process.exit(1);
});

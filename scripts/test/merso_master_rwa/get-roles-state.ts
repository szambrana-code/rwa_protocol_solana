/**
 * Muestra solo RolesState (requiere MasterState con roles inicializados).
 * Uso: npx ts-node scripts/test/merso_master/get-roles-state.ts
 */
import { PublicKey } from "@solana/web3.js";
import { getProvider } from "../utils/provider";
import { getMersoMasterRwaProgram } from "../utils/program";
import { masterStatePda, rolesStatePda } from "../utils/pdas";

async function main(): Promise<void> {
  const provider = await getProvider();
  const program = getMersoMasterRwaProgram(provider);
  const masterPda = masterStatePda(program.programId);
  const rolesPda = rolesStatePda(program.programId);

  const ms = await program.account.masterState.fetch(masterPda);
  if (!ms.rolesState) {
    console.log("⚠️  RolesState no inicializado.");
    console.log(
      "  Ejecuta: npx ts-node scripts/test/merso_master/initialize-roles.ts"
    );
    return;
  }

  const rs = await program.account.rolesState.fetch(rolesPda);
  console.log("RolesState @", rolesPda.toBase58());
  console.log("  owner:", rs.owner.toBase58());
  console.log(
    "  admins:",
    rs.admins.map((p: PublicKey) => p.toBase58()).join(", ") || "(ninguno)"
  );
  console.log(
    "  executors:",
    rs.executors.map((p: PublicKey) => p.toBase58()).join(", ") || "(ninguno)"
  );
  console.log("  bump:", rs.bump);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

/**
 * Comprueba rol leyendo RolesState on-chain (sin instrucción `check_role` en RWA).
 *
 * Uso: npx ts-node scripts/test/merso_master/check-role.ts <user_pubkey> <owner|admin|executor>
 */
import { PublicKey } from "@solana/web3.js";
import { getProvider } from "../utils/provider";
import { getMersoMasterRwaProgram } from "../utils/program";
import { masterStatePda, rolesStatePda } from "../utils/pdas";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.error("Uso: check-role.ts <user_pubkey> <owner|admin|executor>");
    process.exit(1);
  }
  const user = new PublicKey(args[0]);
  const kind = args[1].toLowerCase();

  const provider = await getProvider();
  const program = getMersoMasterRwaProgram(provider);
  const masterPda = masterStatePda(program.programId);
  const rolesPda = rolesStatePda(program.programId);

  const ms = await program.account.masterState.fetch(masterPda);
  if (!ms.rolesState) {
    console.error("❌ RolesState no inicializado.");
    process.exit(1);
  }

  const rs = await program.account.rolesState.fetch(rolesPda);
  let ok = false;
  if (kind === "owner") ok = rs.owner.equals(user);
  else if (kind === "admin")
    ok = rs.admins.some((p: PublicKey) => p.equals(user));
  else if (kind === "executor")
    ok = rs.executors.some((p: PublicKey) => p.equals(user));
  else {
    console.error("Rol debe ser owner, admin o executor");
    process.exit(1);
  }

  if (ok) {
    console.log(`✅ ${user.toBase58()} tiene rol ${kind}`);
  } else {
    console.log(`❌ ${user.toBase58()} NO tiene rol ${kind}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

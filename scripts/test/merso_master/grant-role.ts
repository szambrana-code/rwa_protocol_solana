/**
 * Concede rol admin o executor (requiere RolesState). Solo Owner o Admin firma.
 *
 * Uso: npx ts-node scripts/test/merso_master/grant-role.ts <admin|executor> <user_pubkey>
 */
import { PublicKey } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import { getMersoMasterRwaProgram } from "../utils/program";
import { masterStatePda, rolesStatePda } from "../utils/pdas";

const roleAdmin = { admin: {} };
const roleExecutor = { executor: {} };

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.error("Uso: grant-role.ts <admin|executor> <user_pubkey>");
    process.exit(1);
  }
  const roleStr = args[0].toLowerCase();
  const role =
    roleStr === "admin"
      ? roleAdmin
      : roleStr === "executor"
      ? roleExecutor
      : null;
  if (!role) {
    console.error("Rol debe ser admin o executor");
    process.exit(1);
  }
  const user = new PublicKey(args[1]);

  const provider = await getScriptProvider();
  const program = getMersoMasterRwaProgram(provider);
  const masterPda = masterStatePda(program.programId);
  const rolesPda = rolesStatePda(program.programId);

  const masterState = await program.account.masterState.fetch(masterPda);
  if (!masterState.rolesState) {
    console.error("❌ RolesState no inicializado.");
    process.exit(1);
  }

  const rolesState = await program.account.rolesState.fetch(rolesPda);
  const w = provider.wallet.publicKey;
  const isOwner = rolesState.owner.equals(w);
  const isAdmin = rolesState.admins.some((a: PublicKey) => a.equals(w));
  if (!isOwner && !isAdmin) {
    console.error("❌ Solo Owner o Admin pueden grant. Usa SIGNER_WALLET.");
    process.exit(1);
  }

  const tx = await (program.methods as any)
    .grantRole(role, user)
    .accounts({
      signer: w,
      masterState: masterPda,
      rolesState: rolesPda,
    })
    .rpc();

  console.log("✅ Rol concedido. Tx:", tx);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

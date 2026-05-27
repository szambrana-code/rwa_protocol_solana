/**
 * Lee y muestra MasterState (+ RolesState si existe). Sin pool/treasury (RWA).
 * Uso: npx ts-node scripts/test/merso_master/get-state.ts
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

  console.log("📊 merso_master_rwa\n");
  console.log("Program ID:", program.programId.toBase58());
  console.log("RPC:", provider.connection.rpcEndpoint);
  console.log("Wallet:", provider.wallet.publicKey.toBase58());
  console.log("\nPDAs:");
  console.log("  master_state:", masterPda.toBase58());
  console.log("  roles_state:", rolesPda.toBase58());

  try {
    const ms = await program.account.masterState.fetch(masterPda);
    console.log("\nMasterState:");
    console.log("  authority:", ms.authority.toBase58());
    console.log("  upgrade_authority:", ms.upgradeAuthority.toBase58());
    console.log("  is_active:", ms.isActive);
    console.log("  version:", ms.version);
    console.log("  bump:", ms.bump);
    console.log("  roles_state:", ms.rolesState?.toBase58() ?? "(null)");

    if (ms.rolesState) {
      try {
        const rs = await program.account.rolesState.fetch(rolesPda);
        console.log("\nRolesState:");
        console.log("  owner:", rs.owner.toBase58());
        console.log(
          "  admins:",
          rs.admins.map((p: PublicKey) => p.toBase58()).join(", ") ||
            "(ninguno)"
        );
        console.log(
          "  executors:",
          rs.executors.map((p: PublicKey) => p.toBase58()).join(", ") ||
            "(ninguno)"
        );
        console.log("  bump:", rs.bump);
      } catch {
        console.log("\n⚠️  roles_state enlazado pero cuenta no legible.");
      }
    }
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("Account does not exist")) {
      console.log("\n⚠️  MasterState no existe. Ejecuta initialize-master.");
      return;
    }
    throw e;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

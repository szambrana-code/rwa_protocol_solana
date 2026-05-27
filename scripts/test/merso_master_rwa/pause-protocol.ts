/**
 * Pausa o reanuda el protocolo.
 * Con RolesState: solo OWNER o Admin (usa SIGNER_WALLET con esa keypair).
 * Sin RolesState: solo `master.authority`.
 *
 * Uso: npx ts-node scripts/test/merso_master/pause-protocol.ts <true|false>
 */
import { PublicKey } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import { getMersoMasterRwaProgram } from "../utils/program";
import { masterStatePda, rolesStatePda } from "../utils/pdas";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length < 1) {
    console.error("Uso: pause-protocol.ts <true|false>");
    process.exit(1);
  }
  const paused = args[0].toLowerCase() === "true";

  const provider = await getScriptProvider();
  const program = getMersoMasterRwaProgram(provider);
  const masterPda = masterStatePda(program.programId);
  const rolesPda = rolesStatePda(program.programId);

  const masterState = await program.account.masterState.fetch(masterPda);
  const wallet = provider.wallet.publicKey;

  if (masterState.rolesState != null) {
    const rolesState = await program.account.rolesState.fetch(rolesPda);
    const isOwner = rolesState.owner.equals(wallet);
    const isAdmin = rolesState.admins.some((a: PublicKey) => a.equals(wallet));
    if (!isOwner && !isAdmin) {
      console.error(
        "❌ Con RolesState activo solo OWNER o Admin pueden pausar/reanudar."
      );
      console.error("  Configura SIGNER_WALLET con owner.json o admin.json.");
      process.exit(1);
    }
  } else if (!masterState.authority.equals(wallet)) {
    console.error("❌ La wallet actual no es la authority del MasterState.");
    process.exit(1);
  }

  const accounts: Record<string, PublicKey> = {
    signer: wallet,
    masterState: masterPda,
  };
  if (masterState.rolesState != null) {
    accounts.rolesState = rolesPda;
  }

  const tx = await (program.methods as any)
    .pauseProtocol(paused)
    .accounts(accounts)
    .rpc();

  const updated = await program.account.masterState.fetch(masterPda);
  console.log(paused ? "⏸️  Pausado." : "▶️  Reanudado.");
  console.log("  is_active:", updated.isActive);
  console.log("  Tx:", tx);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

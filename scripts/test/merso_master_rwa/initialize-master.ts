/**
 * Inicializa MasterState (solo si no existe).
 * Uso: npx ts-node scripts/test/merso_master/initialize-master.ts [version] [upgrade_authority_pubkey]
 *
 * - authority / payer: ANCHOR_WALLET (o SIGNER_WALLET si lo defines)
 * - upgrade_authority: 2º arg o misma que authority si omites
 */
import * as anchor from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import { getMersoMasterRwaProgram } from "../utils/program";
import { masterStatePda } from "../utils/pdas";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const version = args[0] ? parseInt(args[0], 10) : 1;
  if (Number.isNaN(version) || version < 1) {
    console.error("❌ version debe ser un entero >= 1");
    process.exit(1);
  }

  const provider = await getScriptProvider();
  const program = getMersoMasterRwaProgram(provider);
  const masterPda = masterStatePda(program.programId);

  try {
    const existing = await program.account.masterState.fetch(masterPda);
    console.log("⚠️  MasterState ya existe.");
    console.log("  authority:", existing.authority.toBase58());
    console.log("  upgrade_authority:", existing.upgradeAuthority.toBase58());
    console.log("  version:", existing.version);
    console.log("  is_active:", existing.isActive);
    return;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!msg.includes("Account does not exist")) throw e;
  }

  const auth = provider.wallet.publicKey;
  const upgradePk = args.length >= 2 ? new PublicKey(args[1]) : auth;

  console.log("Inicializando MasterState…");
  console.log("  master PDA:", masterPda.toBase58());
  console.log("  authority:", auth.toBase58());
  console.log("  upgrade_authority:", upgradePk.toBase58());
  console.log("  version:", version);

  const tx = await (program.methods as any)
    .initializeMaster(version)
    .accounts({
      authority: auth,
      upgradeAuthority: upgradePk,
      masterState: masterPda,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .rpc();

  const ms = await program.account.masterState.fetch(masterPda);
  console.log("✅ MasterState creado. Tx:", tx);
  console.log("  roles_state link:", ms.rolesState?.toBase58() ?? "(null)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

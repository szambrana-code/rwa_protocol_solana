/**
 * Cambia `master.authority` firmando con `upgrade_authority` (recuperación).
 *
 * Uso: npx ts-node scripts/test/merso_master/set-authority-by-upgrade.ts <nueva_authority_pubkey>
 *
 * SIGNER_WALLET / ANCHOR_WALLET = keypair de upgrade_authority.
 */
import { PublicKey } from "@solana/web3.js";
import {
  expandWalletPath,
  getConnection,
  getProviderForKeypair,
  loadKeypairFromFile,
} from "../utils/provider";
import { getMersoMasterRwaProgram } from "../utils/program";
import { masterStatePda } from "../utils/pdas";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length < 1) {
    console.error("Uso: set-authority-by-upgrade.ts <nueva_authority_pubkey>");
    process.exit(1);
  }
  let newAuthority: PublicKey;
  try {
    newAuthority = new PublicKey(args[0]);
  } catch {
    console.error("Pubkey inválida:", args[0]);
    process.exit(1);
  }

  const connection = await getConnection();
  const signerPath =
    process.env.SIGNER_WALLET?.trim() || process.env.ANCHOR_WALLET!;
  const kp = loadKeypairFromFile(expandWalletPath(signerPath));
  const provider = getProviderForKeypair(kp, connection);
  const program = getMersoMasterRwaProgram(provider);
  const masterPda = masterStatePda(program.programId);

  const ms = await program.account.masterState.fetch(masterPda);
  if (!ms.upgradeAuthority.equals(provider.wallet.publicKey)) {
    console.error("❌ La wallet no es upgrade_authority.");
    console.error("  On-chain:", ms.upgradeAuthority.toBase58());
    process.exit(1);
  }

  const tx = await (program.methods as any)
    .setAuthorityByUpgradeAuthority(newAuthority)
    .accounts({
      signer: provider.wallet.publicKey,
      masterState: masterPda,
    })
    .rpc();

  const after = await program.account.masterState.fetch(masterPda);
  console.log("✅ authority actualizada (via upgrade). Tx:", tx);
  console.log("  Nueva authority:", after.authority.toBase58());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

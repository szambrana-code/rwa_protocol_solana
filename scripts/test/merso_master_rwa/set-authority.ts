/**
 * Cambia `master.authority`. Con RolesState: firma Owner o Admin.
 * Sin RolesState: debe firmar la authority actual.
 *
 * Uso: npx ts-node scripts/test/merso_master/set-authority.ts <nueva_authority_pubkey>
 *
 * Override de firmante:
 *   AUTHORITY_WALLET=/ruta/keypair.json  o  SIGNER_WALLET=/ruta/keypair.json
 */
import { PublicKey } from "@solana/web3.js";
import {
  expandWalletPath,
  getConnection,
  getProviderForKeypair,
  loadKeypairFromFile,
} from "../utils/provider";
import { getMersoMasterRwaProgram } from "../utils/program";
import { masterStatePda, rolesStatePda } from "../utils/pdas";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length < 1) {
    console.error("Uso: set-authority.ts <nueva_authority_pubkey>");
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

  const authPath =
    process.env.AUTHORITY_WALLET?.trim() ||
    process.env.AUTHORITY_KEYPAIR?.trim() ||
    process.env.SIGNER_WALLET?.trim();

  const signerKp = authPath
    ? loadKeypairFromFile(expandWalletPath(authPath))
    : loadKeypairFromFile(expandWalletPath(process.env.ANCHOR_WALLET!));

  console.log("Firmando con:", signerKp.publicKey.toBase58());

  const provider = getProviderForKeypair(signerKp, connection);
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
        "❌ Con RolesState solo Owner o Admin pueden cambiar authority."
      );
      process.exit(1);
    }
  } else if (!masterState.authority.equals(wallet)) {
    console.error("❌ La wallet no es la authority del MasterState.");
    process.exit(1);
  }

  const acc: Record<string, PublicKey> = {
    signer: wallet,
    masterState: masterPda,
  };
  if (masterState.rolesState != null) acc.rolesState = rolesPda;

  const tx = await (program.methods as any)
    .setAuthority(newAuthority)
    .accounts(acc)
    .rpc();

  const updated = await program.account.masterState.fetch(masterPda);
  console.log("✅ Authority actualizada. Tx:", tx);
  console.log("  Nueva authority:", updated.authority.toBase58());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

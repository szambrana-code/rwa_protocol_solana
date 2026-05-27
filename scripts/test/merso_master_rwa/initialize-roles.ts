/**
 * Inicializa RolesState (una vez). Debe firmar la `authority` del MasterState.
 *
 * Uso:
 *   npx ts-node scripts/test/merso_master/initialize-roles.ts <owner> <admin> <executor>
 *   npx ts-node scripts/test/merso_master_rwa/initialize-roles.ts
 *     (usa RWA_OWNER_PUBKEY, RWA_ADMIN_PUBKEY, RWA_EXECUTOR_PUBKEY del .env)
 *
 *   Si MERSO_USE_SQUADS_VAULT_AS_ROLES_OWNER=1 y existe SQUADS_VAULT_PDA, el owner
 *   inicial es el vault de Squads (gobernanza Owner vía multisig).
 */
import * as anchor from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import { getMersoMasterRwaProgram } from "../utils/program";
import { masterStatePda, rolesStatePda } from "../utils/pdas";

function requirePubkey(label: string, s: string | undefined): PublicKey {
  if (!s?.trim()) {
    console.error(`❌ Falta ${label} (argumento o variable de entorno).`);
    process.exit(1);
  }
  try {
    return new PublicKey(s.trim());
  } catch {
    console.error(`❌ Pubkey inválida (${label}):`, s);
    process.exit(1);
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  let owner: PublicKey;
  let admin: PublicKey;
  let executor: PublicKey;

  const useSquadsVaultOwner =
    process.env.MERSO_USE_SQUADS_VAULT_AS_ROLES_OWNER === "1" ||
    process.env.MERSO_USE_SQUADS_VAULT_AS_ROLES_OWNER === "true";

  if (args.length >= 3) {
    owner = requirePubkey("owner", args[0]);
    admin = requirePubkey("admin", args[1]);
    executor = requirePubkey("executor", args[2]);
  } else {
    if (useSquadsVaultOwner) {
      owner = requirePubkey("SQUADS_VAULT_PDA", process.env.SQUADS_VAULT_PDA);
    } else {
      owner = requirePubkey("RWA_OWNER_PUBKEY", process.env.RWA_OWNER_PUBKEY);
    }
    admin = requirePubkey("RWA_ADMIN_PUBKEY", process.env.RWA_ADMIN_PUBKEY);
    executor = requirePubkey(
      "RWA_EXECUTOR_PUBKEY",
      process.env.RWA_EXECUTOR_PUBKEY
    );
  }

  const provider = await getScriptProvider();
  const program = getMersoMasterRwaProgram(provider);
  const masterPda = masterStatePda(program.programId);
  const rolesPda = rolesStatePda(program.programId);

  const masterState = await program.account.masterState.fetch(masterPda);
  if (masterState.rolesState) {
    console.log("⚠️  RolesState ya inicializado.");
    console.log("  PDA roles:", masterState.rolesState.toBase58());
    return;
  }

  if (!masterState.authority.equals(provider.wallet.publicKey)) {
    console.error("❌ La wallet actual no es `authority` del MasterState.");
    console.error("  Requerida:", masterState.authority.toBase58());
    console.error("  Actual:  ", provider.wallet.publicKey.toBase58());
    console.error(
      "  Usa ANCHOR_WALLET o SIGNER_WALLET con la keypair correcta."
    );
    process.exit(1);
  }

  console.log("Inicializando RolesState…");
  console.log("  owner:", owner.toBase58());
  console.log("  admin:", admin.toBase58());
  console.log("  executor:", executor.toBase58());

  const tx = await (program.methods as any)
    .initializeRoles(owner, admin, executor)
    .accounts({
      authority: provider.wallet.publicKey,
      masterState: masterPda,
      rolesState: rolesPda,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .rpc();

  const rs = await program.account.rolesState.fetch(rolesPda);
  console.log("✅ RolesState creado. Tx:", tx);
  console.log("  owner:", rs.owner.toBase58());
  console.log(
    "  admins:",
    rs.admins.map((p: PublicKey) => p.toBase58()).join(", ")
  );
  console.log(
    "  executors:",
    rs.executors.map((p: PublicKey) => p.toBase58()).join(", ")
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

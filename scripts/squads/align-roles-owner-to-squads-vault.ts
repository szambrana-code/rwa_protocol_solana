/**
 * Alinea roles del master con Squads en devnet (o cualquier cluster):
 *
 * 1) Por defecto: `update_roles_owner` → `SQUADS_VAULT_PDA`.
 *    Debe firmar la keypair que sea el **owner on-chain actual** (ANCHOR_WALLET / SIGNER_WALLET).
 *
 * 2) `--grant-admin-only`: añade el vault como **admin** sin cambiar owner (Owner sigue siendo quien sea).
 *
 * Requiere programa desplegado con la instrucción `update_roles_owner` y `anchor build` reciente.
 */
import { PublicKey } from "@solana/web3.js";
import { getScriptProvider } from "../test/utils/provider";
import { getMersoMasterRwaProgram } from "../test/utils/program";
import { masterStatePda, rolesStatePda } from "../test/utils/pdas";

const roleAdmin = { admin: {} };

function requirePubkey(label: string, s: string | undefined): PublicKey {
  if (!s?.trim()) {
    console.error(`❌ Falta ${label} en el entorno.`);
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
  const grantAdminOnly = args.includes("--grant-admin-only");
  const vault = requirePubkey("SQUADS_VAULT_PDA", process.env.SQUADS_VAULT_PDA);

  const provider = await getScriptProvider();
  const program = getMersoMasterRwaProgram(provider);
  const masterPda = masterStatePda(program.programId);
  const rolesPda = rolesStatePda(program.programId);

  const masterState = await program.account.masterState.fetch(masterPda);
  if (!masterState.rolesState) {
    console.error(
      "❌ RolesState no inicializado. Ejecuta initialize-roles primero."
    );
    process.exit(1);
  }

  const roles = await program.account.rolesState.fetch(rolesPda);
  const w = provider.wallet.publicKey;

  if (grantAdminOnly) {
    if (roles.admins.some((a: PublicKey) => a.equals(vault))) {
      console.log("✅ SQUADS_VAULT_PDA ya está en admins.");
      return;
    }
    const isOwner = roles.owner.equals(w);
    const isAdmin = roles.admins.some((a: PublicKey) => a.equals(w));
    if (!isOwner && !isAdmin) {
      console.error(
        "❌ Solo Owner o Admin pueden grant. Firmante actual:",
        w.toBase58()
      );
      console.error(
        "   Owner on-chain:",
        roles.owner.toBase58(),
        "(si es el vault de Squads, no tiene keypair: debes firmar con una cuenta que ya sea admin)."
      );
      console.error(
        "   Prueba: SIGNER_WALLET=/ruta/admin.json npm run squads:align-roles-grant-admin-only"
      );
      process.exit(1);
    }
    const tx = await (program.methods as any)
      .grantRole(roleAdmin, vault)
      .accounts({
        signer: w,
        masterState: masterPda,
        rolesState: rolesPda,
      })
      .rpc();
    console.log("✅ Admin concedido al vault. Tx:", tx);
    return;
  }

  if (roles.owner.equals(vault)) {
    console.log("✅ RolesState.owner ya es SQUADS_VAULT_PDA.");
    return;
  }

  if (!roles.owner.equals(w)) {
    console.error(
      "❌ El firmante debe ser el owner on-chain actual para transferir el owner al vault."
    );
    console.error("   Owner on-chain:", roles.owner.toBase58());
    console.error("   Firmante:     ", w.toBase58());
    console.error(
      "   Usa ANCHOR_WALLET o SIGNER_WALLET con la keypair del owner actual."
    );
    process.exit(1);
  }

  const tx = await (program.methods as any)
    .updateRolesOwner(vault)
    .accounts({
      signer: w,
      masterState: masterPda,
      rolesState: rolesPda,
    })
    .rpc();

  const rs = await program.account.rolesState.fetch(rolesPda);
  console.log("✅ Owner transferido al vault de Squads. Tx:", tx);
  console.log("   Nuevo owner:", rs.owner.toBase58());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

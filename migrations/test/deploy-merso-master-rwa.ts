/**
 * Despliegue e inicialización de merso_master_rwa (TEST/LOCALNET).
 * Lógica RWA: solo MasterState + RolesState (sin pool/treasury del BNPL legacy).
 *
 * Uso (desde la raíz del repo):
 *   npx ts-node migrations/test/deploy-merso-master-rwa.ts
 *   npx ts-node migrations/test/deploy-merso-master-rwa.ts --skip-build
 *   npx ts-node migrations/test/deploy-merso-master-rwa.ts --skip-init
 *
 * La wallet de despliegue (y upgrade authority) es la RWA owner: por defecto
 * wallets/localnet/roles/owner.json (misma que RWA_OWNER_PUBKEY en initialize_roles).
 *
 * Variables de entorno (opcionales):
 *   ANCHOR_PROVIDER_URL  — RPC (default: http://localhost:8899)
 *   ANCHOR_WALLET       — wallet de despliegue = RWA owner (default: wallets/localnet/roles/owner.json)
 *   RWA_OWNER_PUBKEY    — pubkey owner en initialize_roles (override; si no se pone, se usa ANCHOR_WALLET/owner.json)
 *   RWA_ADMIN_PUBKEY    — pubkey admin (override opcional)
 *   RWA_EXECUTOR_PUBKEY — pubkey executor (override opcional)
 *   RWA_ROLES_DIR       — carpeta wallets de roles (default: wallets/localnet/roles)
 *
 * Antes del build se ejecuta `anchor keys sync` para que el program id (declare_id!)
 * coincida con target/deploy/<program>-keypair.json y se evite DeclaredProgramIdMismatch.
 * El deploy usa --program-keypair con ese keypair.
 */

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { execSync } from "child_process";
import { existsSync } from "fs";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { loadEnvFileOptional } from "../../scripts/test/utils/env";
// PublicKey/Keypair vía anchor.web3 (no requiere @solana/web3.js aparte)

const PROGRAM_NAME = "merso_master_rwa";
const DEFAULT_ROLES_DIR = path.join("wallets", "localnet", "roles");

/** Forma del MasterState/account desde el IDL (para type-safe access en scripts). */
interface MasterStateAccount {
  authority: anchor.web3.PublicKey;
  version: number;
  isActive: boolean;
  rolesState?: anchor.web3.PublicKey;
}
/** Forma del RolesState desde el IDL. */
interface RolesStateAccount {
  owner: anchor.web3.PublicKey;
  admins: anchor.web3.PublicKey[];
  executors: anchor.web3.PublicKey[];
}

// Program ID por defecto si no existe keypair (debe coincidir con declare_id! tras keys sync)
const PROGRAM_ID_LOCALNET = "Hy8twh1kPC1VG8zZpEh3qA8hSnAR2hajGkeWXRuF4xdH";

// Seeds (alineados con common/constants y merso_master_rwa)
const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");

function getProgramKeypairPath(): string {
  return path.resolve(
    process.cwd(),
    "target",
    "deploy",
    `${PROGRAM_NAME}-keypair.json`
  );
}

/** Obtiene el program id del keypair en target/deploy (debe coincidir con declare_id! tras anchor keys sync). */
function getProgramId(): anchor.web3.PublicKey {
  const keypairPath = getProgramKeypairPath();
  if (!existsSync(keypairPath)) {
    return new anchor.web3.PublicKey(PROGRAM_ID_LOCALNET);
  }
  try {
    const keypair = anchor.web3.Keypair.fromSecretKey(
      new Uint8Array(JSON.parse(fs.readFileSync(keypairPath, "utf-8")))
    );
    return keypair.publicKey;
  } catch {
    return new anchor.web3.PublicKey(PROGRAM_ID_LOCALNET);
  }
}

function getProgram(provider: anchor.AnchorProvider): Program | null {
  const ws = anchor.workspace as Record<string, Program>;
  const fromWs = ws.mersoMasterRwa ?? ws.merso_master_rwa;
  if (fromWs) return fromWs;
  const idlPath = path.join(
    process.cwd(),
    "target",
    "idl",
    `${PROGRAM_NAME}.json`
  );
  if (!existsSync(idlPath)) return null;
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf-8")) as anchor.Idl;
  const programId = getProgramId();
  (idl as anchor.Idl & { address?: string }).address = programId.toString();
  return new Program(idl, provider);
}

async function buildProgram(): Promise<boolean> {
  console.log(`🔨 Sincronizando program keys (anchor keys sync)...`);
  try {
    execSync("anchor keys sync 2>&1", {
      encoding: "utf-8",
      cwd: process.cwd(),
    });
  } catch {
    // keys sync puede fallar si no hay keypairs; continuamos con build
  }
  console.log(`🔨 Compilando ${PROGRAM_NAME}...`);
  try {
    const buildOutput = execSync("anchor build 2>&1", { encoding: "utf-8" });
    const ok =
      buildOutput.includes("Finished `release` profile") &&
      existsSync(`target/deploy/${PROGRAM_NAME}.so`);
    if (ok) {
      console.log("✅ Compilación completada\n");
      return true;
    }
    if (!existsSync(`target/deploy/${PROGRAM_NAME}.so`)) {
      console.error(`❌ No se encontró target/deploy/${PROGRAM_NAME}.so`);
      return false;
    }
    console.error("❌ Error en la compilación");
    console.error(buildOutput);
    return false;
  } catch (error: any) {
    const out =
      error.stdout?.toString() ||
      error.stderr?.toString() ||
      error.message ||
      "";
    if (
      (out.includes("Finished `release` profile") ||
        out.includes("Finished `test` profile")) &&
      existsSync(`target/deploy/${PROGRAM_NAME}.so`)
    ) {
      console.log("✅ Compilación completada\n");
      return true;
    }
    console.error("❌ Error en la compilación");
    console.error(out);
    return false;
  }
}

async function deployProgram(
  walletPath: string,
  cluster: string
): Promise<boolean> {
  console.log(`📦 Desplegando ${PROGRAM_NAME}...`);
  if (!existsSync(`target/deploy/${PROGRAM_NAME}.so`)) {
    console.error(`❌ No encontrado: target/deploy/${PROGRAM_NAME}.so`);
    return false;
  }
  try {
    const programKeypairPath = getProgramKeypairPath();
    if (!existsSync(programKeypairPath)) {
      console.error(
        `❌ No encontrado keypair del programa: ${programKeypairPath}`
      );
      return false;
    }
    // --provider.wallet = upgrade authority (RWA owner); --program-keypair = programa se despliega a esta dirección (evita DeclaredProgramIdMismatch)
    const cmd = `anchor deploy --program-name ${PROGRAM_NAME} --provider.wallet "${walletPath}" --provider.cluster "${cluster}" --program-keypair "${programKeypairPath}"`;
    execSync(cmd, {
      stdio: "inherit",
      cwd: process.cwd(),
    });
    console.log(`✅ ${PROGRAM_NAME} desplegado\n`);
    return true;
  } catch (error: any) {
    console.error(`❌ Error al desplegar:`, error.message);
    return false;
  }
}

async function initializeProtocol(
  provider: anchor.AnchorProvider
): Promise<boolean> {
  console.log("🔧 Inicializando protocolo merso_master_rwa...");

  const program = getProgram(provider);
  if (!program) {
    console.error(
      "❌ Programa no cargado (workspace o target/idl). Ejecuta 'anchor build' primero."
    );
    return false;
  }

  const programId = program.programId;
  const [masterStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
    [MASTER_SEED],
    programId
  );
  const [rolesStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
    [ROLES_STATE_SEED],
    programId
  );

  try {
    const existing = (await (
      program.account as Record<
        string,
        { fetch: (pk: anchor.web3.PublicKey) => Promise<unknown> }
      >
    ).masterState.fetch(masterStatePda)) as MasterStateAccount;
    console.log("\n⚠️  Master ya inicializado.");
    console.log("   Authority:", existing.authority.toString());
    console.log("   Version:", existing.version);
    console.log("   Is Active:", existing.isActive);
    if (existing.rolesState) {
      console.log("   RolesState:", existing.rolesState.toString());
    }
    console.log("\n✅ Saltando inicialización.\n");
    return true;
  } catch {
    console.log("   MasterState no existe; se inicializará.");
  }

  const version = 1;
  const authority = provider.wallet.publicKey;
  const upgradeAuthority = authority; // En test, mismo que authority

  console.log("\n📋 initialize_master:");
  console.log("   Version:", version);
  console.log("   Authority:", authority.toString());
  console.log("   Upgrade Authority:", upgradeAuthority.toString());

  await (program.methods as any)
    .initializeMaster(version)
    .accounts({
      authority,
      upgradeAuthority,
      masterState: masterStatePda,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .rpc();

  console.log("   ✅ Master inicializado.");

  // initialize_roles: owner, admin, executor
  const rolesDir = process.env.RWA_ROLES_DIR ?? DEFAULT_ROLES_DIR;
  const ownerPubkey = resolveRolePubkey(
    "owner",
    process.env.RWA_OWNER_PUBKEY,
    rolesDir,
    authority
  );
  const adminPubkey = resolveRolePubkey(
    "admin",
    process.env.RWA_ADMIN_PUBKEY,
    rolesDir,
    authority
  );
  const executorPubkey = resolveRolePubkey(
    "executor",
    process.env.RWA_EXECUTOR_PUBKEY,
    rolesDir,
    authority
  );

  console.log("\n📋 initialize_roles:");
  console.log("   Roles dir:", path.resolve(process.cwd(), rolesDir));
  console.log("   Owner:", ownerPubkey.toString());
  console.log("   Admin:", adminPubkey.toString());
  console.log("   Executor:", executorPubkey.toString());

  await (program.methods as any)
    .initializeRoles(ownerPubkey, adminPubkey, executorPubkey)
    .accounts({
      authority,
      masterState: masterStatePda,
      rolesState: rolesStatePda,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .rpc();

  console.log("   ✅ Roles inicializados.");

  const account = program.account as Record<
    string,
    { fetch: (pk: anchor.web3.PublicKey) => Promise<unknown> }
  >;
  const masterState = (await account.masterState.fetch(
    masterStatePda
  )) as MasterStateAccount;
  const rolesState = (await account.rolesState.fetch(
    rolesStatePda
  )) as RolesStateAccount;
  console.log("\n📊 Estado final:");
  console.log("   MasterState.isActive:", masterState.isActive);
  console.log("   MasterState.rolesState:", masterState.rolesState?.toString());
  console.log("   RolesState.owner:", rolesState.owner.toString());
  console.log("   RolesState.admins:", rolesState.admins.length);
  console.log("   RolesState.executors:", rolesState.executors.length);

  return true;
}

function resolvePubkey(
  envValue: string | undefined,
  defaultPubkey: anchor.web3.PublicKey,
  envName: string
): anchor.web3.PublicKey {
  if (!envValue || envValue === "") return defaultPubkey;
  try {
    return new anchor.web3.PublicKey(envValue);
  } catch {
    console.warn(`   ⚠️  ${envName} inválido; usando wallet.`);
    return defaultPubkey;
  }
}

function resolveRolePubkey(
  role: "owner" | "admin" | "executor",
  envValue: string | undefined,
  rolesDir: string,
  defaultPubkey: anchor.web3.PublicKey
): anchor.web3.PublicKey {
  if (envValue && envValue !== "") {
    return resolvePubkey(
      envValue,
      defaultPubkey,
      `RWA_${role.toUpperCase()}_PUBKEY`
    );
  }

  const roleWalletPath = path.resolve(process.cwd(), rolesDir, `${role}.json`);
  if (!existsSync(roleWalletPath)) {
    console.warn(
      `   ⚠️ Wallet de rol no encontrada (${roleWalletPath}); usando wallet del deployer.`
    );
    return defaultPubkey;
  }

  try {
    const roleKeypair = anchor.web3.Keypair.fromSecretKey(
      new Uint8Array(JSON.parse(fs.readFileSync(roleWalletPath, "utf-8")))
    );
    return roleKeypair.publicKey;
  } catch {
    console.warn(
      `   ⚠️ Wallet de rol invalida (${roleWalletPath}); usando wallet del deployer.`
    );
    return defaultPubkey;
  }
}

async function main() {
  loadEnvFileOptional();

  const args = process.argv.slice(2);
  const skipBuild = args.includes("--skip-build");
  const skipInit = args.includes("--skip-init");

  console.log("🚀 Deployer merso_master_rwa (RWA)");
  console.log("====================================\n");

  let cluster = process.env.ANCHOR_PROVIDER_URL ?? "http://localhost:8899";
  const rolesDirForDeployer = process.env.RWA_ROLES_DIR ?? DEFAULT_ROLES_DIR;
  const defaultDeployerWallet = path.resolve(
    process.cwd(),
    rolesDirForDeployer,
    "owner.json"
  );
  // Wallet de despliegue = RWA owner; por defecto owner.json bajo RWA_ROLES_DIR o localnet.
  let walletPath = process.env.ANCHOR_WALLET;
  if (!walletPath || walletPath === "") {
    walletPath = defaultDeployerWallet;
    if (!existsSync(walletPath)) {
      console.error(
        `❌ Wallet de despliegue (RWA owner) no encontrada: ${walletPath}`
      );
      console.log(
        "   Crea las wallets de roles (p. ej. npm run wallets:roles:create -- " +
          rolesDirForDeployer +
          ") o define ANCHOR_WALLET con la ruta al keypair del owner."
      );
      process.exit(1);
    }
  } else {
    if (walletPath.startsWith("~")) {
      walletPath = path.join(os.homedir(), walletPath.slice(1));
    }
    walletPath = path.resolve(process.cwd(), walletPath);
    if (!existsSync(walletPath)) {
      console.error(`❌ Wallet no encontrada: ${walletPath}`);
      process.exit(1);
    }
  }

  const connection = new anchor.web3.Connection(cluster, "confirmed");
  const walletKeypair = anchor.web3.Keypair.fromSecretKey(
    new Uint8Array(JSON.parse(fs.readFileSync(walletPath, "utf-8")))
  );
  const wallet = new anchor.Wallet(walletKeypair);
  const provider = new anchor.AnchorProvider(connection, wallet, {
    commitment: "confirmed",
  });
  anchor.setProvider(provider);

  console.log("📋 Configuración:");
  console.log("   Cluster:", provider.connection.rpcEndpoint);
  console.log(
    "   Wallet (RWA owner / upgrade authority):",
    provider.wallet.publicKey.toString()
  );
  if (skipBuild) console.log("   ⏭️  Saltando compilación");
  if (skipInit) console.log("   ⏭️  Saltando inicialización");

  if (!skipBuild && !(await buildProgram())) {
    console.error("\n❌ Falló la compilación");
    process.exit(1);
  }

  if (!(await deployProgram(walletPath, cluster))) {
    console.error("\n❌ Falló el despliegue");
    process.exit(1);
  }

  if (!skipInit) {
    if (!(await initializeProtocol(provider))) {
      console.error("\n❌ Falló la inicialización");
      process.exit(1);
    }
  }

  console.log("\n✨ Despliegue merso_master_rwa completado.");
  console.log("\n📝 Próximos pasos (guía RWA):");
  console.log("   - yarn deploy:authorization-rwa  (merso_authorization_rwa)");
  console.log("   - merso_limits_rwa, merso_pool_rwa, etc.");
  console.log("   - Tests: yarn test");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Error fatal:", err);
    process.exit(1);
  });

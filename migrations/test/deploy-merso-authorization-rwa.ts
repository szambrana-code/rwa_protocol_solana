/**
 * Despliegue de merso_authorization_rwa (TEST/LOCALNET).
 * Este programa no tiene instrucción de inicialización on-chain: tras el deploy solo se
 * verifica que el binario esté cargado y que merso_master_rwa (MasterState + RolesState) exista.
 *
 * Uso (desde la raíz del repo):
 *   npx ts-node migrations/test/deploy-merso-authorization-rwa.ts
 *   npx ts-node migrations/test/deploy-merso-authorization-rwa.ts --skip-build
 *   npx ts-node migrations/test/deploy-merso-authorization-rwa.ts --skip-init
 *
 * La wallet de despliegue es la misma convención que el master RWA:
 *   wallets/localnet/roles/owner.json (o ANCHOR_WALLET).
 *
 * Variables de entorno (opcionales):
 *   ANCHOR_PROVIDER_URL        — RPC (default: http://localhost:8899)
 *   ANCHOR_WALLET              — keypair del pagador del deploy (default: wallets/localnet/roles/owner.json)
 *   MERSO_AUTHORIZATION_RWA_PROGRAM_ID — debe coincidir con keypair / declare_id! (carga .env al inicio)
 *   MERSO_MASTER_RWA_PROGRAM_ID o MERSO_MASTER_PROGRAM_ID — program id del master (default Anchor.toml)
 *
 * Antes del build se ejecuta `anchor keys sync` para alinear declare_id! con target/deploy/<program>-keypair.json.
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
import { runAnchorProgramDeploy } from "./utils/run-anchor-program-deploy";

const PROGRAM_NAME = "merso_authorization_rwa";
const DEFAULT_ROLES_DIR = path.join("wallets", "localnet", "roles");
const DEFAULT_DEPLOYER_WALLET = path.join(DEFAULT_ROLES_DIR, "owner.json");

/** Fallback si no hay keypair ni MERSO_AUTHORIZATION_RWA_PROGRAM_ID en .env (alinear con merso_common). */
const PROGRAM_ID_LOCALNET = "4Pce7HVoMp6bnaN3HRuqZxRcRyDPRQDPBbiTvMJRMa27";

/** Debe coincidir con merso_common::MERSO_MASTER_RWA_PROGRAM_ID y merso_master_rwa declare_id!. */
const DEFAULT_MERSO_MASTER_PROGRAM_ID =
  "Hy8twh1kPC1VG8zZpEh3qA8hSnAR2hajGkeWXRuF4xdH";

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

function getProgramId(): anchor.web3.PublicKey {
  const fromEnv = process.env.MERSO_AUTHORIZATION_RWA_PROGRAM_ID?.trim();
  const keypairPath = getProgramKeypairPath();
  if (existsSync(keypairPath)) {
    try {
      const keypair = anchor.web3.Keypair.fromSecretKey(
        new Uint8Array(JSON.parse(fs.readFileSync(keypairPath, "utf-8")))
      );
      const pk = keypair.publicKey.toBase58();
      if (fromEnv && fromEnv !== pk) {
        console.warn(
          `⚠️  MERSO_AUTHORIZATION_RWA_PROGRAM_ID en .env (${fromEnv}) ≠ keypair (${pk}). Se usa el keypair (fuente de verdad on-chain). Actualiza .env.`
        );
      }
      return keypair.publicKey;
    } catch {
      /* continuar a env / fallback */
    }
  }
  if (fromEnv) {
    try {
      return new anchor.web3.PublicKey(fromEnv);
    } catch {
      console.warn(
        "   ⚠️  MERSO_AUTHORIZATION_RWA_PROGRAM_ID inválido; usando fallback."
      );
    }
  }
  return new anchor.web3.PublicKey(PROGRAM_ID_LOCALNET);
}

function getProgram(provider: anchor.AnchorProvider): Program | null {
  const ws = anchor.workspace as Record<string, Program>;
  const fromWs = ws.mersoAuthorizationRwa ?? ws.merso_authorization_rwa;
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

function getMasterProgramId(): anchor.web3.PublicKey {
  const raw =
    process.env.MERSO_MASTER_RWA_PROGRAM_ID?.trim() ||
    process.env.MERSO_MASTER_PROGRAM_ID?.trim();
  if (raw) {
    try {
      return new anchor.web3.PublicKey(raw);
    } catch {
      console.warn(
        "   ⚠️  MERSO_MASTER_RWA_PROGRAM_ID / MERSO_MASTER_PROGRAM_ID inválido; usando default."
      );
    }
  }
  return new anchor.web3.PublicKey(DEFAULT_MERSO_MASTER_PROGRAM_ID);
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
    const result = runAnchorProgramDeploy({
      programName: PROGRAM_NAME,
      walletPath,
      cluster,
      programKeypairPath,
    });
    if (!result.ok) {
      console.error(
        `❌ Error al desplegar:`,
        result.combinedOutput || "(sin salida)"
      );
      return false;
    }
    if (result.usedNoIdlFallback) {
      console.log(`✅ ${PROGRAM_NAME} desplegado (sin IDL on-chain)\n`);
    } else {
      console.log(`✅ ${PROGRAM_NAME} desplegado\n`);
    }
    return true;
  } catch (error: any) {
    console.error(`❌ Error al desplegar:`, error.message);
    return false;
  }
}

/**
 * Sin instrucción init en el programa: comprobaciones de entorno y prerequisito master.
 */
async function verifyPostDeploy(
  provider: anchor.AnchorProvider
): Promise<boolean> {
  console.log("🔧 Verificación post-despliegue (sin init on-chain)...");

  const program = getProgram(provider);
  if (!program) {
    console.error(
      "❌ Programa no cargado (workspace o target/idl). Ejecuta 'anchor build' primero."
    );
    return false;
  }

  const authProgramId = program.programId;
  const conn = provider.connection;

  const authInfo = await conn.getAccountInfo(authProgramId, "confirmed");
  if (!authInfo) {
    console.error(
      "❌ Cuenta del programa authorization no encontrada on-chain."
    );
    return false;
  }
  if (!authInfo.executable) {
    console.error("❌ La cuenta del programa authorization no es ejecutable.");
    return false;
  }
  console.log("   ✅ Programa authorization cargado y ejecutable.");
  console.log("   Program ID:", authProgramId.toString());

  const masterProgramId = getMasterProgramId();
  const masterProgInfo = await conn.getAccountInfo(
    masterProgramId,
    "confirmed"
  );
  if (!masterProgInfo?.executable) {
    console.error(
      "❌ merso_master_rwa no está desplegado o no es ejecutable en esta red."
    );
    console.error("   Program ID esperado:", masterProgramId.toString());
    console.error("   Ejecuta antes: yarn deploy:master-rwa");
    return false;
  }
  console.log("   ✅ Programa master encontrado:", masterProgramId.toString());

  const [masterStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
    [MASTER_SEED],
    masterProgramId
  );
  const [rolesStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
    [ROLES_STATE_SEED],
    masterProgramId
  );

  const masterAcc = await conn.getAccountInfo(masterStatePda, "confirmed");
  const rolesAcc = await conn.getAccountInfo(rolesStatePda, "confirmed");

  console.log("\n📋 PDAs del master (verify_authorization las necesita):");
  console.log("   master_state:     ", masterStatePda.toString());
  console.log("   roles_state:      ", rolesStatePda.toString());
  console.log("   merso_master_program:", masterProgramId.toString());

  if (!masterAcc?.data.length) {
    console.warn(
      "\n⚠️  MasterState aún no existe. Ejecuta: yarn deploy:master-rwa (sin --skip-init)."
    );
  } else {
    console.log("\n   ✅ MasterState presente on-chain.");
  }

  if (!rolesAcc?.data.length) {
    console.warn(
      "⚠️  RolesState aún no existe. Completa initialize_roles vía deploy master."
    );
  } else {
    console.log("   ✅ RolesState presente on-chain.");
  }

  console.log("\n📝 verify_authorization (recordatorio):");
  console.log(
    "   Cuentas en orden: payer, mersoMasterProgram, masterState, authoritySigner, rolesState, usedDigest, systemProgram."
  );
  console.log(
    "   El program id pasado en mersoMasterProgram debe ser exactamente:",
    masterProgramId.toString()
  );
  console.log(
    "   Debe coincidir con MERSO_MASTER_RWA_PROGRAM_ID en merso_common (Rust)."
  );

  return true;
}

async function main() {
  loadEnvFileOptional();

  const args = process.argv.slice(2);
  const skipBuild = args.includes("--skip-build");
  const skipInit = args.includes("--skip-init");

  console.log("🚀 Deployer merso_authorization_rwa (RWA)");
  console.log("==========================================\n");

  let cluster = process.env.ANCHOR_PROVIDER_URL ?? "http://localhost:8899";
  let walletPath = process.env.ANCHOR_WALLET;
  if (!walletPath || walletPath === "") {
    walletPath = path.resolve(process.cwd(), DEFAULT_DEPLOYER_WALLET);
    if (!existsSync(walletPath)) {
      console.error(`❌ Wallet de despliegue no encontrada: ${walletPath}`);
      console.log(
        "   Crea wallets: npm run wallets:roles:create -- wallets/localnet/roles"
      );
      console.log("   O define ANCHOR_WALLET.");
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
    "   Wallet (payer deploy):",
    provider.wallet.publicKey.toString()
  );
  if (skipBuild) console.log("   ⏭️  Saltando compilación");
  if (skipInit) console.log("   ⏭️  Saltando verificación post-deploy");

  if (!skipBuild && !(await buildProgram())) {
    console.error("\n❌ Falló la compilación");
    process.exit(1);
  }

  if (!(await deployProgram(walletPath, cluster))) {
    console.error("\n❌ Falló el despliegue");
    process.exit(1);
  }

  if (!skipInit) {
    if (!(await verifyPostDeploy(provider))) {
      console.error("\n❌ Falló la verificación post-despliegue");
      process.exit(1);
    }
  }

  console.log("\n✨ Despliegue merso_authorization_rwa completado.");
  console.log("\n📝 Próximos pasos:");
  console.log(
    "   - Integrar verify_authorization en el cliente (mensaje 120 bytes + Ed25519)."
  );
  console.log("   - Ver docs/GUIA_MERSO_AUTHORIZATION_RWA.md");
  console.log(
    "   - Desplegar el resto del stack (limits, pool, bnpl, upfront) según la guía RWA."
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Error fatal:", err);
    process.exit(1);
  });

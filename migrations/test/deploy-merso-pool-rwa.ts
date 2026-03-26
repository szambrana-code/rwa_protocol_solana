/**
 * Despliegue e inicialización de merso_pool_rwa (TEST/LOCALNET).
 *
 * Uso (desde la raíz del repo):
 *   npx ts-node migrations/test/deploy-merso-pool-rwa.ts
 *   npx ts-node migrations/test/deploy-merso-pool-rwa.ts --skip-build
 *   npx ts-node migrations/test/deploy-merso-pool-rwa.ts --skip-init
 *
 * Variables de entorno (opcionales):
 *   ANCHOR_PROVIDER_URL          — RPC (default: http://localhost:8899)
 *   ANCHOR_WALLET                — wallet de deploy (default: wallets/localnet/roles/owner.json)
 *   MERSO_POOL_RWA_PROGRAM_ID    — Program ID esperado (si no hay keypair local)
 *   MERSO_MASTER_RWA_PROGRAM_ID  — Program ID del master (o MERSO_MASTER_PROGRAM_ID)
 *
 * Antes del build se ejecuta `anchor keys sync` para alinear declare_id!
 * con target/deploy/<program>-keypair.json.
 *
 * Si ves `initialize is not a function`, el IDL en target/idl estaba obsoleto.
 * Este script borra IDLs sin instrucción `initialize` y usa `anchor build -p merso_pool_rwa`.
 */

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { execSync } from "child_process";
import { existsSync } from "fs";
import * as fs from "fs";
import * as path from "path";

import { loadEnvFileOptional } from "../../scripts/test/utils/env";

const PROGRAM_NAME = "merso_pool_rwa";
const DEFAULT_ROLES_DIR = path.join("wallets", "localnet", "roles");
const DEFAULT_DEPLOYER_WALLET = path.join(DEFAULT_ROLES_DIR, "owner.json");

// Fallback local si no hay keypair ni env (debe coincidir con Anchor.toml / declare_id cuando sync).
const PROGRAM_ID_LOCALNET = "AWs9QDRPWWHXnCDNHjoZFuqudS8f7TN6tyDcNoJ2CZEc";
const DEFAULT_MERSO_MASTER_PROGRAM_ID =
  "Hy8twh1kPC1VG8zZpEh3qA8hSnAR2hajGkeWXRuF4xdH";

const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");
const POOL_STATE_SEED = Buffer.from("pool_state");

interface PoolStateAccount {
  bump: number;
}

function getIdlPath(): string {
  return path.join(process.cwd(), "target", "idl", `${PROGRAM_NAME}.json`);
}

/** Si el IDL en disco no incluye `initialize` (p. ej. resto de un esqueleto con `ping`), se borra para forzar regeneración en `anchor build`. */
function removeStalePoolIdlIfNeeded(): void {
  const idlPath = getIdlPath();
  if (!existsSync(idlPath)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(idlPath, "utf-8")) as {
      instructions?: { name?: string }[];
    };
    const names = (raw.instructions ?? []).map((i) => i.name);
    if (!names.includes("initialize")) {
      console.warn(
        `⚠️  IDL obsoleto en ${idlPath} (instrucciones: ${
          names.join(", ") || "ninguna"
        }). Se elimina para regenerar con anchor build.`
      );
      fs.unlinkSync(idlPath);
    }
  } catch {
    console.warn(`⚠️  IDL ilegible; eliminando ${idlPath} para regenerar.`);
    try {
      fs.unlinkSync(idlPath);
    } catch {
      /* ignore */
    }
  }
}

function getProgramKeypairPath(): string {
  return path.resolve(
    process.cwd(),
    "target",
    "deploy",
    `${PROGRAM_NAME}-keypair.json`
  );
}

function getProgramId(): anchor.web3.PublicKey {
  const fromEnv = process.env.MERSO_POOL_RWA_PROGRAM_ID?.trim();
  const keypairPath = getProgramKeypairPath();
  if (existsSync(keypairPath)) {
    try {
      const keypair = anchor.web3.Keypair.fromSecretKey(
        new Uint8Array(JSON.parse(fs.readFileSync(keypairPath, "utf-8")))
      );
      const pk = keypair.publicKey.toBase58();
      if (fromEnv && fromEnv !== pk) {
        console.warn(
          `⚠️  MERSO_POOL_RWA_PROGRAM_ID en .env (${fromEnv}) ≠ keypair (${pk}). Se usa keypair.`
        );
      }
      return keypair.publicKey;
    } catch {
      // fallback env / local
    }
  }
  if (fromEnv) {
    try {
      return new anchor.web3.PublicKey(fromEnv);
    } catch {
      console.warn(
        "   ⚠️  MERSO_POOL_RWA_PROGRAM_ID inválido; usando fallback."
      );
    }
  }
  return new anchor.web3.PublicKey(PROGRAM_ID_LOCALNET);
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

function getProgram(provider: anchor.AnchorProvider): Program | null {
  const idlPath = getIdlPath();
  if (existsSync(idlPath)) {
    const idl = JSON.parse(fs.readFileSync(idlPath, "utf-8")) as anchor.Idl;
    const programId = getProgramId();
    (idl as anchor.Idl & { address?: string }).address = programId.toString();
    return new Program(idl, provider);
  }
  const ws = anchor.workspace as Record<string, Program>;
  return ws.mersoPoolRwa ?? ws.merso_pool_rwa ?? null;
}

async function buildProgram(): Promise<boolean> {
  console.log("🔨 Sincronizando program keys (anchor keys sync)...");
  try {
    execSync("anchor keys sync 2>&1", {
      encoding: "utf-8",
      cwd: process.cwd(),
    });
  } catch {
    // Puede fallar si no hay keypairs todavía.
  }

  removeStalePoolIdlIfNeeded();

  console.log(`🔨 Compilando ${PROGRAM_NAME} (anchor build -p)...`);
  try {
    const buildOutput = execSync(`anchor build -p ${PROGRAM_NAME} 2>&1`, {
      encoding: "utf-8",
    });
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
  const programKeypairPath = getProgramKeypairPath();
  if (!existsSync(programKeypairPath)) {
    console.error(
      `❌ No encontrado keypair del programa: ${programKeypairPath}`
    );
    return false;
  }

  const baseCmd = `anchor deploy --program-name ${PROGRAM_NAME} --provider.wallet "${walletPath}" --provider.cluster "${cluster}" --program-keypair "${programKeypairPath}"`;
  try {
    const out = execSync(baseCmd, {
      encoding: "utf-8",
      cwd: process.cwd(),
    });
    if (out?.trim()) console.log(out);
    console.log(`✅ ${PROGRAM_NAME} desplegado\n`);
    return true;
  } catch (error: any) {
    const out = [
      error?.stdout?.toString?.() ?? "",
      error?.stderr?.toString?.() ?? "",
      error?.message ?? "",
    ].join("\n");
    if (out.trim()) console.log(out);

    const idlSizeError =
      out.includes("IdlSetBuffer") ||
      out.includes("RequireGteViolated") ||
      out.includes("custom program error: 0x9ca");

    if (!idlSizeError) {
      console.error("❌ Error al desplegar.");
      return false;
    }

    console.warn(
      "⚠️  Falló actualización de IDL por tamaño de buffer. Reintentando con --no-idl..."
    );
    try {
      const fallbackCmd = `anchor deploy --program-name ${PROGRAM_NAME} --provider.wallet "${walletPath}" --provider.cluster "${cluster}" --program-keypair "${programKeypairPath}" --no-idl`;
      const fallbackOut = execSync(fallbackCmd, {
        encoding: "utf-8",
        cwd: process.cwd(),
      });
      if (fallbackOut?.trim()) console.log(fallbackOut);
      console.log(`✅ ${PROGRAM_NAME} desplegado (sin IDL on-chain)\n`);
      return true;
    } catch (fallbackError: any) {
      const fallbackOut = [
        fallbackError?.stdout?.toString?.() ?? "",
        fallbackError?.stderr?.toString?.() ?? "",
        fallbackError?.message ?? "",
      ].join("\n");
      console.error("❌ Error al desplegar (incluyendo fallback --no-idl):");
      console.error(fallbackOut || fallbackError);
      return false;
    }
  }
}

async function initializeAndVerify(
  provider: anchor.AnchorProvider
): Promise<boolean> {
  console.log("🔧 Inicialización/verificación de merso_pool_rwa...");

  const program = getProgram(provider);
  if (!program) {
    console.error(
      "❌ Programa no cargado (target/idl o workspace). Ejecuta: anchor build -p merso_pool_rwa"
    );
    return false;
  }

  const initMethod = (program.methods as Record<string, unknown>)["initialize"];
  if (typeof initMethod !== "function") {
    console.error(
      "❌ El IDL no expone `program.methods.initialize` (IDL obsoleto o distinto al .so)."
    );
    console.error(
      `   Revisa ${getIdlPath()} y ejecuta: anchor clean && anchor build -p ${PROGRAM_NAME}`
    );
    return false;
  }

  const conn = provider.connection;
  const poolProgramId = program.programId;
  const masterProgramId = getMasterProgramId();

  const poolProgInfo = await conn.getAccountInfo(poolProgramId, "confirmed");
  if (!poolProgInfo?.executable) {
    console.error("❌ merso_pool_rwa no está desplegado o no es ejecutable.");
    return false;
  }

  const masterProgInfo = await conn.getAccountInfo(
    masterProgramId,
    "confirmed"
  );
  if (!masterProgInfo?.executable) {
    console.error(
      "❌ merso_master_rwa no está desplegado o no es ejecutable en esta red."
    );
    console.error("   Ejecuta antes: yarn deploy:master-rwa");
    return false;
  }

  const [masterStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
    [MASTER_SEED],
    masterProgramId
  );
  const [rolesStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
    [ROLES_STATE_SEED],
    masterProgramId
  );
  const [poolStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
    [POOL_STATE_SEED],
    poolProgramId
  );

  const masterAcc = await conn.getAccountInfo(masterStatePda, "confirmed");
  const rolesAcc = await conn.getAccountInfo(rolesStatePda, "confirmed");
  if (!masterAcc?.data.length || !rolesAcc?.data.length) {
    console.error(
      "❌ master_state/roles_state no existen. Ejecuta deploy master sin --skip-init."
    );
    return false;
  }

  const account = program.account as Record<
    string,
    { fetch: (pk: anchor.web3.PublicKey) => Promise<unknown> }
  >;
  try {
    const existing = (await account.poolState.fetch(
      poolStatePda
    )) as PoolStateAccount;
    console.log("   ✅ pool_state ya existe.");
    console.log("   pool_state:", poolStatePda.toString());
    console.log("   bump:", existing.bump);
    return true;
  } catch {
    console.log("   pool_state no existe; ejecutando initialize...");
  }

  await (program.methods as any)
    .initialize()
    .accounts({
      payer: provider.wallet.publicKey,
      poolState: poolStatePda,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .rpc();

  const created = (await account.poolState.fetch(
    poolStatePda
  )) as PoolStateAccount;
  console.log("   ✅ initialize ejecutado.");
  console.log("   pool_state:", poolStatePda.toString());
  console.log("   bump:", created.bump);
  return true;
}

async function main() {
  loadEnvFileOptional();

  const args = process.argv.slice(2);
  const skipBuild = args.includes("--skip-build");
  const skipInit = args.includes("--skip-init");

  console.log("🚀 Deployer merso_pool_rwa (RWA)");
  console.log("==================================\n");

  const cluster = process.env.ANCHOR_PROVIDER_URL ?? "http://localhost:8899";
  let walletPath = process.env.ANCHOR_WALLET;
  if (!walletPath || walletPath === "") {
    walletPath = path.resolve(process.cwd(), DEFAULT_DEPLOYER_WALLET);
  } else {
    walletPath = path.resolve(process.cwd(), walletPath);
  }
  if (!existsSync(walletPath)) {
    console.error(`❌ Wallet de despliegue no encontrada: ${walletPath}`);
    process.exit(1);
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
  console.log("   Wallet deploy:", provider.wallet.publicKey.toString());
  if (skipBuild) console.log("   ⏭️  Saltando compilación");
  if (skipInit) console.log("   ⏭️  Saltando init/verificación");

  if (!skipBuild && !(await buildProgram())) {
    console.error("\n❌ Falló la compilación");
    process.exit(1);
  }
  if (!(await deployProgram(walletPath, cluster))) {
    console.error("\n❌ Falló el despliegue");
    process.exit(1);
  }
  if (!skipInit && !(await initializeAndVerify(provider))) {
    console.error("\n❌ Falló la inicialización/verificación");
    process.exit(1);
  }

  console.log("\n✨ Despliegue merso_pool_rwa completado.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Error fatal:", err);
    process.exit(1);
  });

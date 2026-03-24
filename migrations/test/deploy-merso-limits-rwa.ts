/**
 * Despliegue e inicialización de merso_limits_rwa (TEST/LOCALNET).
 *
 * Uso (desde la raíz del repo):
 *   npx ts-node migrations/test/deploy-merso-limits-rwa.ts
 *   npx ts-node migrations/test/deploy-merso-limits-rwa.ts --skip-build
 *   npx ts-node migrations/test/deploy-merso-limits-rwa.ts --skip-init
 *
 * Variables de entorno (opcionales):
 *   ANCHOR_PROVIDER_URL         — RPC (default: http://localhost:8899)
 *   ANCHOR_WALLET               — wallet de deploy (default: wallets/localnet/roles/owner.json)
 *   MERSO_LIMITS_RWA_PROGRAM_ID — Program ID esperado (si no hay keypair local)
 *   MERSO_MASTER_RWA_PROGRAM_ID — Program ID del master (o MERSO_MASTER_PROGRAM_ID)
 *
 * Antes del build se ejecuta `anchor keys sync` para alinear declare_id!
 * con target/deploy/<program>-keypair.json.
 */

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { execSync } from "child_process";
import { existsSync } from "fs";
import * as fs from "fs";
import * as path from "path";

import { loadEnvFileOptional } from "../../scripts/test/utils/env";

const PROGRAM_NAME = "merso_limits_rwa";
const DEFAULT_ROLES_DIR = path.join("wallets", "localnet", "roles");
const DEFAULT_DEPLOYER_WALLET = path.join(DEFAULT_ROLES_DIR, "owner.json");

// Fallback local si no hay keypair ni env.
const PROGRAM_ID_LOCALNET = "8WSjcAkT3w5D69w22ujSKHigmjM3E5NvzEqwCdEvkKaf";
const DEFAULT_MERSO_MASTER_PROGRAM_ID =
  "3s9KS2qb8zm2A11xpsbNT25sgo9B2q88pei9Jqy8qxP4";

const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");
const LIMITS_AUTHORITY_SEED = Buffer.from("limits_authority");

interface LimitsAuthorityAccount {
  authority: anchor.web3.PublicKey;
  bump: number;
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
  const fromEnv = process.env.MERSO_LIMITS_RWA_PROGRAM_ID?.trim();
  const keypairPath = getProgramKeypairPath();
  if (existsSync(keypairPath)) {
    try {
      const keypair = anchor.web3.Keypair.fromSecretKey(
        new Uint8Array(JSON.parse(fs.readFileSync(keypairPath, "utf-8")))
      );
      const pk = keypair.publicKey.toBase58();
      if (fromEnv && fromEnv !== pk) {
        console.warn(
          `⚠️  MERSO_LIMITS_RWA_PROGRAM_ID en .env (${fromEnv}) ≠ keypair (${pk}). Se usa keypair.`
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
        "   ⚠️  MERSO_LIMITS_RWA_PROGRAM_ID inválido; usando fallback."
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
  const ws = anchor.workspace as Record<string, Program>;
  const fromWs = ws.mersoLimitsRwa ?? ws.merso_limits_rwa;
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
  console.log("🔨 Sincronizando program keys (anchor keys sync)...");
  try {
    execSync("anchor keys sync 2>&1", {
      encoding: "utf-8",
      cwd: process.cwd(),
    });
  } catch {
    // Puede fallar si no hay keypairs todavía.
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
  console.log("🔧 Inicialización/verificación de merso_limits_rwa...");

  const program = getProgram(provider);
  if (!program) {
    console.error(
      "❌ Programa no cargado (workspace o target/idl). Ejecuta 'anchor build'."
    );
    return false;
  }

  const conn = provider.connection;
  const limitsProgramId = program.programId;
  const masterProgramId = getMasterProgramId();

  const limitsProgInfo = await conn.getAccountInfo(
    limitsProgramId,
    "confirmed"
  );
  if (!limitsProgInfo?.executable) {
    console.error("❌ merso_limits_rwa no está desplegado o no es ejecutable.");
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
  const [limitsAuthorityPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [LIMITS_AUTHORITY_SEED],
    limitsProgramId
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
    const existing = (await account.limitsAuthority.fetch(
      limitsAuthorityPda
    )) as LimitsAuthorityAccount;
    console.log("   ✅ limits_authority ya existe.");
    console.log("   limits_authority:", limitsAuthorityPda.toString());
    console.log("   authority:", existing.authority.toString());
    return true;
  } catch {
    console.log("   limits_authority no existe; ejecutando initialize...");
  }

  await (program.methods as any)
    .initialize()
    .accounts({
      signer: provider.wallet.publicKey,
      limitsAuthority: limitsAuthorityPda,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .rpc();

  const created = (await account.limitsAuthority.fetch(
    limitsAuthorityPda
  )) as LimitsAuthorityAccount;
  console.log("   ✅ initialize ejecutado.");
  console.log("   limits_authority:", limitsAuthorityPda.toString());
  console.log("   authority:", created.authority.toString());
  return true;
}

async function main() {
  loadEnvFileOptional();

  const args = process.argv.slice(2);
  const skipBuild = args.includes("--skip-build");
  const skipInit = args.includes("--skip-init");

  console.log("🚀 Deployer merso_limits_rwa (RWA)");
  console.log("===================================\n");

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

  console.log("\n✨ Despliegue merso_limits_rwa completado.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Error fatal:", err);
    process.exit(1);
  });

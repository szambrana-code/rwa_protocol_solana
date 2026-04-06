/**
 * Despliegue e inicialización de merso_upfront_rwa (TEST/LOCALNET).
 *
 * Uso (desde la raíz del repo):
 *   npx ts-node migrations/test/deploy-merso-upfront-rwa.ts
 *   npx ts-node migrations/test/deploy-merso-upfront-rwa.ts --skip-build
 *   npx ts-node migrations/test/deploy-merso-upfront-rwa.ts --skip-init
 *
 * Variables de entorno (opcionales):
 *   ANCHOR_PROVIDER_URL              — RPC (default: http://localhost:8899)
 *   ANCHOR_WALLET                    — wallet de deploy (default: wallets/localnet/roles/owner.json)
 *   MERSO_UPFRONT_RWA_PROGRAM_ID     — Program ID esperado (si no hay keypair local)
 *   MERSO_MASTER_RWA_PROGRAM_ID      — Program ID del master (o MERSO_MASTER_PROGRAM_ID)
 *   MERSO_UPFRONT_RWA_MERSO_TREASURY — Pubkey que recibe fees Merso en `initialize` (default: wallet deploy o RWA_OWNER_PUBKEY)
 *
 * Recomendado desplegar antes: `yarn deploy:master-rwa` (el `initialize` del upfront no CPI al master,
 * pero el stack de pruebas lo asume desplegado).
 *
 * Antes del build se ejecuta `anchor keys sync` para alinear `declare_id!` con
 * `target/deploy/merso_upfront_rwa-keypair.json`.
 *
 * **Program ID mismatch** con `anchor build -p merso_upfront_rwa`: este script copia el keypair de
 * `target/deploy/` a `programs/merso_upfront_rwa/target/deploy/` antes de compilar (misma idea que BNPL).
 */

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { execSync } from "child_process";
import { existsSync } from "fs";
import * as fs from "fs";
import * as path from "path";

import { loadEnvFileOptional } from "../../scripts/test/utils/env";

const PROGRAM_NAME = "merso_upfront_rwa";
const DEFAULT_ROLES_DIR = path.join("wallets", "localnet", "roles");
const DEFAULT_DEPLOYER_WALLET = path.join(DEFAULT_ROLES_DIR, "owner.json");

const PROGRAM_ID_LOCALNET = "FVad2nFv7uuurZ9scbapFxqweaRELgXrDXMDNWQrcRVm";
const DEFAULT_MERSO_MASTER_PROGRAM_ID =
  "Hy8twh1kPC1VG8zZpEh3qA8hSnAR2hajGkeWXRuF4xdH";

const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");
const UPFRONT_STATE_SEED = Buffer.from("upfront_state");

interface UpfrontStateAccount {
  authority: anchor.web3.PublicKey;
  mersoTreasury: anchor.web3.PublicKey;
  isStopped: boolean;
  bump: number;
}

function getIdlPath(): string {
  return path.join(process.cwd(), "target", "idl", `${PROGRAM_NAME}.json`);
}

function removeStaleUpfrontIdlIfNeeded(): void {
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

function getProgramCrateDeployKeypairPath(): string {
  return path.resolve(
    process.cwd(),
    "programs",
    PROGRAM_NAME,
    "target",
    "deploy",
    `${PROGRAM_NAME}-keypair.json`
  );
}

function syncProgramCrateKeypairWithWorkspaceRoot(): void {
  const rootKp = getProgramKeypairPath();
  const crateKp = getProgramCrateDeployKeypairPath();
  if (!existsSync(rootKp)) {
    return;
  }
  let rootPub: string;
  try {
    rootPub = anchor.web3.Keypair.fromSecretKey(
      new Uint8Array(JSON.parse(fs.readFileSync(rootKp, "utf-8")))
    ).publicKey.toBase58();
  } catch {
    return;
  }
  let needCopy = true;
  if (existsSync(crateKp)) {
    try {
      const cratePub = anchor.web3.Keypair.fromSecretKey(
        new Uint8Array(JSON.parse(fs.readFileSync(crateKp, "utf-8")))
      ).publicKey.toBase58();
      needCopy = cratePub !== rootPub;
    } catch {
      needCopy = true;
    }
  }
  if (!needCopy) {
    return;
  }
  fs.mkdirSync(path.dirname(crateKp), { recursive: true });
  fs.copyFileSync(rootKp, crateKp);
  console.log(
    `   📎 Keypair alineado: programs/${PROGRAM_NAME}/target/deploy/ ← target/deploy/ (requerido por anchor build -p).`
  );
}

function getProgramId(): anchor.web3.PublicKey {
  const fromEnv = process.env.MERSO_UPFRONT_RWA_PROGRAM_ID?.trim();
  const keypairPath = getProgramKeypairPath();
  if (existsSync(keypairPath)) {
    try {
      const keypair = anchor.web3.Keypair.fromSecretKey(
        new Uint8Array(JSON.parse(fs.readFileSync(keypairPath, "utf-8")))
      );
      const pk = keypair.publicKey.toBase58();
      if (fromEnv && fromEnv !== pk) {
        console.warn(
          `⚠️  MERSO_UPFRONT_RWA_PROGRAM_ID en .env (${fromEnv}) ≠ keypair (${pk}). Se usa keypair.`
        );
      }
      return keypair.publicKey;
    } catch {
      /* fallback */
    }
  }
  if (fromEnv) {
    try {
      return new anchor.web3.PublicKey(fromEnv);
    } catch {
      console.warn(
        "   ⚠️  MERSO_UPFRONT_RWA_PROGRAM_ID inválido; usando fallback."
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

/** Tesorería Merso para `initialize` (paridad `MERSO_WALLET` en Solidity). */
function getMersoTreasuryPubkey(
  deployWallet: anchor.web3.PublicKey
): anchor.web3.PublicKey {
  const fromEnv = process.env.MERSO_UPFRONT_RWA_MERSO_TREASURY?.trim();
  if (fromEnv) {
    try {
      return new anchor.web3.PublicKey(fromEnv);
    } catch {
      console.warn(
        "   ⚠️  MERSO_UPFRONT_RWA_MERSO_TREASURY inválido; usando RWA_OWNER_PUBKEY o wallet deploy."
      );
    }
  }
  const ownerPk = process.env.RWA_OWNER_PUBKEY?.trim();
  if (ownerPk) {
    try {
      return new anchor.web3.PublicKey(ownerPk);
    } catch {
      console.warn("   ⚠️  RWA_OWNER_PUBKEY inválido; usando wallet deploy.");
    }
  }
  return deployWallet;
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
  return ws.mersoUpfrontRwa ?? ws.merso_upfront_rwa ?? null;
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

  syncProgramCrateKeypairWithWorkspaceRoot();

  removeStaleUpfrontIdlIfNeeded();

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
  } catch (error: unknown) {
    const err = error as {
      stdout?: Buffer;
      stderr?: Buffer;
      message?: string;
    };
    const out =
      err.stdout?.toString() || err.stderr?.toString() || err.message || "";
    if (
      (out.includes("Finished `release` profile") ||
        out.includes("Finished `test` profile")) &&
      existsSync(`target/deploy/${PROGRAM_NAME}.so`)
    ) {
      console.log("✅ Compilación completada\n");
      return true;
    }
    if (out.includes("Program ID mismatch")) {
      console.error("❌ Program ID del keypair ≠ declare_id en el código.");
      console.error(
        "   Solución: desde la raíz ejecuta `anchor keys sync` y vuelve a lanzar este script."
      );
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
  } catch (error: unknown) {
    const err = error as {
      stdout?: string;
      stderr?: string;
      message?: string;
    };
    const out = [
      err?.stdout?.toString?.() ?? "",
      err?.stderr?.toString?.() ?? "",
      err?.message ?? "",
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
    } catch (fallbackError: unknown) {
      const fe = fallbackError as {
        stdout?: string;
        stderr?: string;
        message?: string;
      };
      const fallbackOut = [
        fe?.stdout?.toString?.() ?? "",
        fe?.stderr?.toString?.() ?? "",
        fe?.message ?? "",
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
  console.log("🔧 Inicialización/verificación de merso_upfront_rwa...");

  const program = getProgram(provider);
  if (!program) {
    console.error(
      `❌ Programa no cargado (target/idl o workspace). Ejecuta: anchor build -p ${PROGRAM_NAME}`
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
  const upfrontProgramId = program.programId;
  const masterProgramId = getMasterProgramId();
  const mersoTreasury = getMersoTreasuryPubkey(provider.wallet.publicKey);

  const upfrontProgInfo = await conn.getAccountInfo(
    upfrontProgramId,
    "confirmed"
  );
  if (!upfrontProgInfo?.executable) {
    console.error(
      "❌ merso_upfront_rwa no está desplegado o no es ejecutable."
    );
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
  const [upfrontStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
    [UPFRONT_STATE_SEED],
    upfrontProgramId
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
    const existing = (await account.upfrontState.fetch(
      upfrontStatePda
    )) as UpfrontStateAccount;
    console.log("   ✅ upfront_state ya existe.");
    console.log("   upfront_state:", upfrontStatePda.toString());
    console.log("   authority:", existing.authority.toString());
    console.log("   merso_treasury:", existing.mersoTreasury.toString());
    console.log("   is_stopped:", existing.isStopped);
    console.log("   bump:", existing.bump);
    if (!existing.mersoTreasury.equals(mersoTreasury)) {
      console.warn(
        `⚠️  merso_treasury on-chain (${existing.mersoTreasury.toString()}) ≠ valor esperado por env/wallet (${mersoTreasury.toString()}). Para cambiarlo haría falta otra instrucción (no existe upgrade de treasury en este programa).`
      );
    }
    return true;
  } catch {
    console.log("   upfront_state no existe; ejecutando initialize...");
  }

  await (program.methods as any)
    .initialize(mersoTreasury)
    .accounts({
      authority: provider.wallet.publicKey,
      upfrontState: upfrontStatePda,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .rpc();

  const created = (await account.upfrontState.fetch(
    upfrontStatePda
  )) as UpfrontStateAccount;
  console.log("   ✅ initialize ejecutado.");
  console.log("   upfront_state:", upfrontStatePda.toString());
  console.log("   merso_treasury:", created.mersoTreasury.toString());
  console.log("   bump:", created.bump);
  console.log(
    "\n   Añade a .env (opcional): npm run env:sync-rwa-pdas → MERSO_UPFRONT_RWA_UPFRONT_STATE_PDA"
  );
  return true;
}

async function main() {
  loadEnvFileOptional();

  const args = process.argv.slice(2);
  const skipBuild = args.includes("--skip-build");
  const skipInit = args.includes("--skip-init");

  console.log("🚀 Deployer merso_upfront_rwa (RWA)");
  console.log("====================================\n");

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
  console.log(
    "   merso_treasury (init):",
    getMersoTreasuryPubkey(provider.wallet.publicKey).toString()
  );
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

  console.log("\n✨ Despliegue merso_upfront_rwa completado.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Error fatal:", err);
    process.exit(1);
  });

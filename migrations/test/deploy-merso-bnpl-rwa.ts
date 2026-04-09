/**
 * Despliegue e inicialización de merso_bnpl_rwa (TEST/LOCALNET).
 *
 * Uso (desde la raíz del repo):
 *   npx ts-node migrations/test/deploy-merso-bnpl-rwa.ts
 *   npx ts-node migrations/test/deploy-merso-bnpl-rwa.ts --skip-build
 *   npx ts-node migrations/test/deploy-merso-bnpl-rwa.ts --skip-init
 *
 * Variables de entorno (opcionales):
 *   ANCHOR_PROVIDER_URL            — RPC (default: http://localhost:8899)
 *   ANCHOR_WALLET                  — wallet de deploy (default: wallets/localnet/roles/owner.json)
 *   MERSO_BNPL_RWA_PROGRAM_ID      — Program ID esperado (si no hay keypair local)
 *   MERSO_MASTER_RWA_PROGRAM_ID    — Program ID del master (o MERSO_MASTER_PROGRAM_ID)
 *   MERSO_LIMITS_RWA_PROGRAM_ID    — Para verificación post-init (default: common / Anchor.toml)
 *   MERSO_POOL_RWA_PROGRAM_ID      — Para verificación post-init (default: common / Anchor.toml)
 *   MERSO_PROGRAM_DEPLOY_MAX_SIGN_ATTEMPTS — Reintentos si expira blockhash durante `solana program deploy`
 *     (default: 80). En devnet con RPC público, BNPL es grande y suele hacer falta ≥ 30–60.
 *   MERSO_PROGRAM_DEPLOY_CU_PRICE — Opcional: micro-lamports/CU (`--with-compute-unit-price`) para priorizar inclusion.
 *   HELIUS_RPC_URL / SOLANA_RPC_URL — RPC más estable que api.devnet.solana.com reduce fallos por blockhash.
 *
 * Recomendado desplegar antes (mismo orden que el stack RWA):
 *   yarn deploy:master-rwa
 *   yarn deploy:limits-rwa
 *   yarn deploy:pool-rwa
 *
 * `initialize` fija en `BnplState` los IDs de límites y pool compilados en el .so (`merso_common`).
 *
 * Antes del build se ejecuta `anchor keys sync` para alinear `declare_id!`,
 * `Anchor.toml` y el keypair en `target/deploy/` (raíz del repo).
 *
 * **Program ID mismatch:** `anchor build -p merso_bnpl_rwa` valida el keypair bajo
 * `programs/merso_bnpl_rwa/target/deploy/merso_bnpl_rwa-keypair.json` (Anchor puede
 * generar uno distinto al de la raíz). Este script **copia** el keypair de
 * `target/deploy/` a esa ruta antes de compilar. Si prefieres alinear el código al
 * keypair existente: `anchor keys sync` desde la raíz.
 */

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { execFileSync, execSync } from "child_process";
import { existsSync } from "fs";
import * as fs from "fs";
import * as path from "path";

import { loadEnvFileOptional } from "../../scripts/test/utils/env";

const PROGRAM_NAME = "merso_bnpl_rwa";
const DEFAULT_ROLES_DIR = path.join("wallets", "localnet", "roles");
const DEFAULT_DEPLOYER_WALLET = path.join(DEFAULT_ROLES_DIR, "owner.json");

const PROGRAM_ID_LOCALNET = "2HuQzZfPGK2fqkTyiMcVk9oxHXr1PCYBQnRBnq6nJqAh";
const DEFAULT_MERSO_MASTER_PROGRAM_ID =
  "Hy8twh1kPC1VG8zZpEh3qA8hSnAR2hajGkeWXRuF4xdH";
const DEFAULT_LIMITS_PROGRAM_ID =
  "Cn2ihv4aLWDwKX9Z1R3FzJj5Vh2oJx4RWLzo5PeUgxgw";
const DEFAULT_POOL_PROGRAM_ID = "AWs9QDRPWWHXnCDNHjoZFuqudS8f7TN6tyDcNoJ2CZEc";

const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");
const BNPL_STATE_SEED = Buffer.from("bnpl_state");

interface BnplStateAccount {
  authority: anchor.web3.PublicKey;
  limitsProgram: anchor.web3.PublicKey;
  poolProgram: anchor.web3.PublicKey;
  isStopped: boolean;
  bump: number;
}

function getIdlPath(): string {
  return path.join(process.cwd(), "target", "idl", `${PROGRAM_NAME}.json`);
}

function removeStaleBnplIdlIfNeeded(): void {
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

/** Keypair que Anchor comprueba al usar `anchor build -p merso_bnpl_rwa` (directorio del crate). */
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

/** Evita `Program ID mismatch` cuando el keypair en `programs/.../target/deploy` ≠ `target/deploy`. */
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
  const fromEnv = process.env.MERSO_BNPL_RWA_PROGRAM_ID?.trim();
  const keypairPath = getProgramKeypairPath();
  if (existsSync(keypairPath)) {
    try {
      const keypair = anchor.web3.Keypair.fromSecretKey(
        new Uint8Array(JSON.parse(fs.readFileSync(keypairPath, "utf-8")))
      );
      const pk = keypair.publicKey.toBase58();
      if (fromEnv && fromEnv !== pk) {
        console.warn(
          `⚠️  MERSO_BNPL_RWA_PROGRAM_ID en .env (${fromEnv}) ≠ keypair (${pk}). Se usa keypair.`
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
        "   ⚠️  MERSO_BNPL_RWA_PROGRAM_ID inválido; usando fallback."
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

function getExpectedLimitsProgramId(): anchor.web3.PublicKey {
  const raw = process.env.MERSO_LIMITS_RWA_PROGRAM_ID?.trim();
  if (raw) {
    try {
      return new anchor.web3.PublicKey(raw);
    } catch {
      console.warn(
        "   ⚠️  MERSO_LIMITS_RWA_PROGRAM_ID inválido; usando default."
      );
    }
  }
  return new anchor.web3.PublicKey(DEFAULT_LIMITS_PROGRAM_ID);
}

function getExpectedPoolProgramId(): anchor.web3.PublicKey {
  const raw = process.env.MERSO_POOL_RWA_PROGRAM_ID?.trim();
  if (raw) {
    try {
      return new anchor.web3.PublicKey(raw);
    } catch {
      console.warn(
        "   ⚠️  MERSO_POOL_RWA_PROGRAM_ID inválido; usando default."
      );
    }
  }
  return new anchor.web3.PublicKey(DEFAULT_POOL_PROGRAM_ID);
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
  return ws.mersoBnplRwa ?? ws.merso_bnpl_rwa ?? null;
}

function runAnchorKeysSync(): boolean {
  console.log("🔨 Sincronizando program keys (anchor keys sync)...");
  try {
    execSync("anchor keys sync", {
      stdio: "inherit",
      cwd: process.cwd(),
    });
    return true;
  } catch {
    console.error(
      "❌ anchor keys sync falló. Desde la raíz del repo ejecuta manualmente:\n" +
        "   anchor keys sync\n" +
        "Eso actualiza declare_id!, Anchor.toml y alinea el Program ID con target/deploy/*-keypair.json."
    );
    return false;
  }
}

async function buildProgram(): Promise<boolean> {
  if (!runAnchorKeysSync()) {
    return false;
  }

  syncProgramCrateKeypairWithWorkspaceRoot();

  removeStaleBnplIdlIfNeeded();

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
    if (out.includes("Program ID mismatch")) {
      console.error("❌ Program ID del keypair ≠ declare_id en el código.");
      console.error(
        "   Solución: desde la raíz ejecuta `anchor keys sync` y vuelve a lanzar este script.\n" +
          "   Si acordaste un ID fijo en el equipo, sustituye target/deploy/merso_bnpl_rwa-keypair.json por el keypair correcto."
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

  const programSoPath = path.resolve(
    process.cwd(),
    "target",
    "deploy",
    `${PROGRAM_NAME}.so`
  );

  const maxAttemptsRaw = process.env.MERSO_PROGRAM_DEPLOY_MAX_SIGN_ATTEMPTS;
  const maxSignAttempts = Math.max(
    5,
    parseInt(maxAttemptsRaw ?? "250", 10) || 250
  );
  const cuPriceRaw = process.env.MERSO_PROGRAM_DEPLOY_CU_PRICE?.trim();
  const cuPrice =
    cuPriceRaw !== undefined && cuPriceRaw !== ""
      ? parseInt(cuPriceRaw, 10)
      : NaN;

  const deployArgs: string[] = [
    "program",
    "deploy",
    "--url",
    cluster,
    "--program-id",
    programKeypairPath,
    "--keypair",
    walletPath,
    "--use-rpc",
    "--commitment",
    "confirmed",
    "--max-sign-attempts",
    String(maxSignAttempts),
    "--verbose",
  ];
  if (Number.isFinite(cuPrice) && cuPrice > 0) {
    deployArgs.push("--with-compute-unit-price", String(cuPrice));
  }
  deployArgs.push(programSoPath);

  console.log(
    `   (solana program deploy: max-sign-attempts=${maxSignAttempts}` +
      (Number.isFinite(cuPrice) && cuPrice > 0 ? `, cu-price=${cuPrice}` : "") +
      ")\n"
  );

  try {
    // Salida en vivo para evitar sensación de "colgado" y permitir Ctrl+C manual si hiciera falta.
    execFileSync("solana", deployArgs, {
      stdio: "inherit",
      cwd: process.cwd(),
    });
    console.log(`✅ ${PROGRAM_NAME} desplegado\n`);
    return true;
  } catch (error: any) {
    const out = [
      error?.stdout?.toString?.() ?? "",
      error?.stderr?.toString?.() ?? "",
      error?.message ?? "",
    ].join("\n");
    if (out.trim()) console.log(out);
    console.error("❌ Error al desplegar.");
    if (
      out.includes("Blockhash expired") ||
      out.includes("Max retries exceeded") ||
      out.includes("blockhash")
    ) {
      console.error(
        "\n   Suele deberse a RPC lento (devnet público) + programa grande: sube el valor, p. ej.\n" +
          "   MERSO_PROGRAM_DEPLOY_MAX_SIGN_ATTEMPTS=120\n" +
          "   y usa HELIUS_RPC_URL o SOLANA_RPC_URL en .env (misma URL en ANCHOR_PROVIDER_URL).\n" +
          "   Opcional: MERSO_PROGRAM_DEPLOY_CU_PRICE=5000 (micro-lamports/CU) para priorizar la tx.\n"
      );
    }
    if (
      out.includes("Recover the intermediate account") ||
      out.includes("program close")
    ) {
      console.error(
        "\n   Si el CLI imprimió una frase de recuperación de buffer: guárdala en sitio seguro.\n" +
          "   Puedes reanudar con el keypair del buffer en --buffer, o cerrar la cuenta buffer con\n" +
          "   solana program close <BUFFER_PUBKEY> --url <RPC> (recuperas rent) y volver a desplegar.\n"
      );
    }
    return false;
  }
}

async function initializeAndVerify(
  provider: anchor.AnchorProvider
): Promise<boolean> {
  console.log("🔧 Inicialización/verificación de merso_bnpl_rwa...");

  const program = getProgram(provider);
  if (!program) {
    console.error(
      "❌ Programa no cargado (target/idl o workspace). Ejecuta: anchor build -p merso_bnpl_rwa"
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
  const bnplProgramId = program.programId;
  const masterProgramId = getMasterProgramId();
  const expectedLimits = getExpectedLimitsProgramId();
  const expectedPool = getExpectedPoolProgramId();

  const bnplProgInfo = await conn.getAccountInfo(bnplProgramId, "confirmed");
  if (!bnplProgInfo?.executable) {
    console.error("❌ merso_bnpl_rwa no está desplegado o no es ejecutable.");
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

  for (const [label, pk] of [
    ["merso_limits_rwa", expectedLimits],
    ["merso_pool_rwa", expectedPool],
  ] as const) {
    const info = await conn.getAccountInfo(pk, "confirmed");
    if (!info?.executable) {
      console.error(
        `❌ ${label} (${pk.toString()}) no está desplegado o no es ejecutable.`
      );
      console.error(
        label.includes("limits")
          ? "   Ejecuta antes: yarn deploy:limits-rwa"
          : "   Ejecuta antes: yarn deploy:pool-rwa"
      );
      return false;
    }
  }

  const [masterStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
    [MASTER_SEED],
    masterProgramId
  );
  const [rolesStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
    [ROLES_STATE_SEED],
    masterProgramId
  );
  const [bnplStatePda] = anchor.web3.PublicKey.findProgramAddressSync(
    [BNPL_STATE_SEED],
    bnplProgramId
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
    const existing = (await account.bnplState.fetch(
      bnplStatePda
    )) as BnplStateAccount;
    console.log("   ✅ bnpl_state ya existe.");
    console.log("   bnpl_state:", bnplStatePda.toString());
    console.log("   authority:", existing.authority.toString());
    console.log("   limits_program:", existing.limitsProgram.toString());
    console.log("   pool_program:", existing.poolProgram.toString());
    console.log("   is_stopped:", existing.isStopped);
    if (!existing.limitsProgram.equals(expectedLimits)) {
      console.warn(
        `⚠️  limits_program en cadena ≠ esperado (${expectedLimits.toString()}). Revisa compilación / redespliegue.`
      );
    }
    if (!existing.poolProgram.equals(expectedPool)) {
      console.warn(
        `⚠️  pool_program en cadena ≠ esperado (${expectedPool.toString()}). Revisa compilación / redespliegue.`
      );
    }
    return true;
  } catch {
    console.log("   bnpl_state no existe; ejecutando initialize...");
  }

  await (program.methods as any)
    .initialize()
    .accounts({
      authority: provider.wallet.publicKey,
      bnplState: bnplStatePda,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .rpc();

  const created = (await account.bnplState.fetch(
    bnplStatePda
  )) as BnplStateAccount;
  console.log("   ✅ initialize ejecutado.");
  console.log("   bnpl_state:", bnplStatePda.toString());
  console.log("   authority:", created.authority.toString());
  console.log("   limits_program:", created.limitsProgram.toString());
  console.log("   pool_program:", created.poolProgram.toString());
  console.log("   bump:", created.bump);

  if (!created.limitsProgram.equals(expectedLimits)) {
    console.warn(
      `⚠️  limits_program en estado (${created.limitsProgram.toString()}) ≠ MERSO_LIMITS_RWA_PROGRAM_ID esperado (${expectedLimits.toString()}).`
    );
  }
  if (!created.poolProgram.equals(expectedPool)) {
    console.warn(
      `⚠️  pool_program en estado (${created.poolProgram.toString()}) ≠ MERSO_POOL_RWA_PROGRAM_ID esperado (${expectedPool.toString()}).`
    );
  }

  return true;
}

async function main() {
  loadEnvFileOptional();

  const args = process.argv.slice(2);
  const skipBuild = args.includes("--skip-build");
  const skipInit = args.includes("--skip-init");

  console.log("🚀 Deployer merso_bnpl_rwa (RWA)");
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

  console.log("\n✨ Despliegue merso_bnpl_rwa completado.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Error fatal:", err);
    process.exit(1);
  });

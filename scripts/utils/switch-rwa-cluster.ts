/**
 * Activa localnet, devnet o mainnet para scripts RWA, migraciones y tests que lean `.env`.
 *
 * - Fusiona en `.env` las variables del perfil (no borra MERSO_* ni mints: solo cluster/RPC/wallets).
 * - Actualiza `cluster` en `Anchor.toml` → `[provider]` (para `anchor deploy` / CLI).
 *
 * Uso (raíz del repo):
 *   npm run env:cluster -- localnet
 *   npm run env:cluster -- devnet
 *   npm run env:cluster -- mainnet
 *   npm run env:cluster -- status
 *   npx ts-node scripts/utils/switch-rwa-cluster.ts devnet --dry-run
 *
 * Primera vez en devnet/mainnet: crea `wallets/<red>/roles/` y keypairs (no reutilizar devnet en mainnet).
 * Edita `config/rwa-cluster/<red>.profile.env` (p. ej. TU_HELIUS_API_KEY en mainnet).
 * Tras desplegar, actualiza `MERSO_*_PROGRAM_ID` en `.env` y `[programs.<red>]` en Anchor.toml.
 */
import * as fs from "fs";
import * as path from "path";

type ClusterName = "localnet" | "devnet" | "mainnet";

const REPO_ROOT = path.join(__dirname, "..", "..");
const PROFILES_DIR = path.join(REPO_ROOT, "config", "rwa-cluster");
const ENV_PATH = path.join(REPO_ROOT, ".env");
const ANCHOR_TOML = path.join(REPO_ROOT, "Anchor.toml");

function usage(msg?: string): never {
  if (msg) console.error(msg);
  console.error(
    "Uso: npx ts-node scripts/utils/switch-rwa-cluster.ts <localnet|devnet|mainnet|status> [--dry-run]"
  );
  process.exit(1);
}

function parseProfile(filePath: string): Record<string, string> {
  const text = fs.readFileSync(filePath, "utf8");
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq <= 0) continue;
    const key = t.slice(0, eq).trim();
    let val = t.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      out[key] = val;
    }
  }
  return out;
}

function mergeEnvWithProfile(
  envPath: string,
  profile: Record<string, string>,
  dryRun: boolean
): void {
  const keys = Object.keys(profile);
  if (keys.length === 0) return;

  const lines = fs.existsSync(envPath)
    ? fs.readFileSync(envPath, "utf8").split(/\r?\n/)
    : [];
  const keySet = new Set(keys);
  const applied = new Set<string>();
  const out: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const eq = trimmed.indexOf("=");
    if (eq > 0 && !trimmed.startsWith("#")) {
      const key = trimmed.slice(0, eq).trim();
      if (keySet.has(key)) {
        if (!applied.has(key)) {
          out.push(`${key}=${profile[key]}`);
          applied.add(key);
        }
        continue;
      }
    }
    out.push(line);
  }

  const missing = keys.filter((k) => !applied.has(k));
  if (missing.length > 0) {
    if (out.length > 0 && out[out.length - 1] !== "") {
      out.push("");
    }
    out.push("# RWA cluster (scripts/utils/switch-rwa-cluster.ts)");
    for (const k of missing) {
      out.push(`${k}=${profile[k]}`);
    }
  }

  const body = out.join("\n").replace(/\n+$/, "") + "\n";
  if (dryRun) {
    console.log("--- .env (simulación, primeras líneas tocadas) ---");
    for (const k of keys) {
      console.log(`${k}=${profile[k]}`);
    }
    return;
  }
  fs.writeFileSync(envPath, body, "utf8");
}

function patchAnchorCluster(cluster: ClusterName, dryRun: boolean): void {
  if (!fs.existsSync(ANCHOR_TOML)) {
    console.warn(
      "Aviso: no se encontró Anchor.toml, se omite actualización de cluster."
    );
    return;
  }
  let text = fs.readFileSync(ANCHOR_TOML, "utf8");
  const next = `cluster = "${cluster}"`;
  const replaced = text.replace(/^cluster = "[^"]+"/m, next);
  if (replaced === text) {
    console.warn(
      'Aviso: no se encontró línea `cluster = "..."` en Anchor.toml; revisa a mano.'
    );
    return;
  }
  if (dryRun) {
    console.log("--- Anchor.toml [provider] cluster ---");
    console.log(next);
    return;
  }
  fs.writeFileSync(ANCHOR_TOML, replaced, "utf8");
}

function printStatus(): void {
  if (!fs.existsSync(ENV_PATH)) {
    console.log("No hay .env en la raíz del repo.");
    process.exit(0);
  }
  const text = fs.readFileSync(ENV_PATH, "utf8");
  const pick = (key: string): string | undefined => {
    const m = text.match(new RegExp(`^${key}=(.*)$`, "m"));
    return m ? m[1].trim() : undefined;
  };
  console.log("Estado actual (.env):");
  console.log("  RWA_CLUSTER        ", pick("RWA_CLUSTER") ?? "(no definido)");
  console.log(
    "  ANCHOR_PROVIDER_URL",
    pick("ANCHOR_PROVIDER_URL") ?? "(no definido)"
  );
  console.log(
    "  ANCHOR_WALLET      ",
    pick("ANCHOR_WALLET") ?? "(no definido)"
  );
  console.log(
    "  RWA_EXECUTOR_WALLET",
    pick("RWA_EXECUTOR_WALLET") ?? "(no definido)"
  );
  console.log(
    "  RWA_ROLES_DIR      ",
    pick("RWA_ROLES_DIR") ?? "(no definido)"
  );
  console.log(
    "  HELIUS_RPC_URL     ",
    pick("HELIUS_RPC_URL") ?? "(no definido)"
  );
  if (fs.existsSync(ANCHOR_TOML)) {
    const m = fs
      .readFileSync(ANCHOR_TOML, "utf8")
      .match(/^cluster = "([^"]+)"/m);
    console.log(
      "Anchor.toml [provider].cluster:",
      m ? m[1] : "(no encontrado)"
    );
  }
}

async function main(): Promise<void> {
  const raw = process.argv.slice(2);
  const dryRun = raw.includes("--dry-run");
  const argv = raw.filter((a) => a !== "--dry-run");

  if (argv.length < 1) {
    usage();
  }

  const cmd = argv[0].toLowerCase();
  if (cmd === "status" || cmd === "st") {
    printStatus();
    return;
  }

  if (cmd !== "localnet" && cmd !== "devnet" && cmd !== "mainnet") {
    usage(`Cluster desconocido: ${argv[0]}`);
  }

  const cluster = cmd as ClusterName;
  const profilePath = path.join(PROFILES_DIR, `${cluster}.profile.env`);
  if (!fs.existsSync(profilePath)) {
    console.error(`No existe el perfil: ${profilePath}`);
    process.exit(1);
  }

  const profile = parseProfile(profilePath);
  console.log(`Cluster: ${cluster}`);
  console.log(`Perfil:  ${profilePath}`);

  mergeEnvWithProfile(ENV_PATH, profile, dryRun);
  patchAnchorCluster(cluster, dryRun);

  if (dryRun) {
    console.log("\n(dry-run: no se escribió .env ni Anchor.toml)");
    return;
  }

  if (!fs.existsSync(ENV_PATH)) {
    console.log("\n✅ Creado .env desde el perfil.");
  } else {
    console.log(
      "\n✅ Actualizado .env (variables de cluster / RPC / wallets)."
    );
  }
  console.log("✅ Anchor.toml → cluster =", `"${cluster}"`);
  if (cluster === "mainnet") {
    console.log(
      "\nRecuerda: sustituye TU_HELIUS_API_KEY en .env (perfil mainnet) y crea wallets/mainnet/ sin reutilizar devnet."
    );
    console.log(
      "Tras deploy: MERSO_*_PROGRAM_ID y [programs.mainnet] en Anchor.toml; API con network_id=2."
    );
  } else if (cluster === "devnet") {
    console.log(
      "\nRecuerda: MERSO_*_PROGRAM_ID y [programs.devnet] deben coincidir con tu despliegue."
    );
    console.log(
      "Wallets: crea wallets/devnet/roles/ y keypairs antes de migrar."
    );
  } else {
    console.log("\nWallets: wallets/localnet/roles/ (validator local).");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

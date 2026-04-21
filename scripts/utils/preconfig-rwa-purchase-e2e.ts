#!/usr/bin/env ts-node
/**
 * Preconfiguración end-to-end alineada con docs/GUIA_PRECONFIGURACION_COMPRA_RWA.md:
 * migraciones API, mints SPL legacy + Token-2022 por comercio, BNPL (add-new-customer + add-customer-allowed-mint **legacy y Token-2022**),
 * Upfront (add-new-customer), ATAs de compra (comercio × mint × usuario), allowed buyers pool,
 * ALT BNPL: solo **extiende** la tabla ya configurada (`BNPL_PURCHASE_ALT_ADDRESS` o estado); no crea una ALT v0 nueva salvo `PRECONFIG_CREATE_ALT=1`.
 * Liquidez BNPL legacy (fund-bnpl), ATAs del flujo BNPL por mint legacy y Token-2022 (ensure-bnpl-purchase-atas),
 * set-customer-and-user-loans-limit (idempotente si add-new-customer ya fijó límites vía CPI),
 * y alta de compañías en PostgreSQL (4 por defecto; solo si no hay estado guardado por comercio).
 *
 * Actores con tokens: cada comercio (3 keypairs de prueba), comprador (test-user), vault pool, ATA bnpl_state.
 * Token-2022: ATAs BNPL cubiertos por ensure-bnpl; liquidez pool BNPL en script = solo SPL legacy (fund-bnpl).
 *
 * Requisitos previos (no automatizados aquí):
 *   - Programas RWA desplegados e inicializados; .env raíz con MERSO_*_PROGRAM_ID y PDAs.
 *   - Wallets: npm run wallet:init-devnet + SOL en devnet (roles/admin u owner como ANCHOR_WALLET).
 *
 * Uso (raíz del monorepo):
 *   npx ts-node scripts/utils/preconfig-rwa-purchase-e2e.ts
 *   PRECONFIG_SKIP_MIGRATE=1 PRECONFIG_SKIP_COMPANIES=1 npx ts-node ...
 *
 * Variables:
 *   PRECONFIG_STATE_PATH   (default: scripts/state/preconfig-rwa-purchase.json)
 *   PRECONFIG_SKIP_MIGRATE, PRECONFIG_SKIP_MINTS, PRECONFIG_SKIP_COMPANIES, PRECONFIG_SKIP_ALT
 *   PRECONFIG_EXTRA_ALLOWED_MINTS — mints SPL extra (base58, separados por coma o espacio) a registrar en BNPL
 *     vía `add_customer_allowed_mint` para **cada** comercio del preconfig (además del legacy y Token-2022).
 *     El programa `merso_pool_rwa` no mantiene lista de mints; el allowlist por comercio es del BNPL.
 *   PRECONFIG_SKIP_SYNC_DEFAULT_TOKEN=1 — no actualiza `companies.default_token` en PostgreSQL (por defecto sí,
 *     para que la API use el mismo mint que customer_allowed_mint tras recrear mints).
 *   Firmante on-chain BNPL (allowed-mint, etc.): SIGNER_WALLET o ANCHOR_WALLET con rol owner/admin en master.
 *   PRECONFIG_CREATE_ALT=1 — permitir crear una ALT **nueva** si no hay BNPL_PURCHASE_ALT_ADDRESS ni alt en estado.
 *     Por defecto **no** se crea ninguna ALT: se reutiliza `BNPL_PURCHASE_ALT_ADDRESS` del .env o `bnplAltAddress` en el JSON de estado (solo `extend`).
 *   TEST_USER_ADDRESS / USER_KEYPAIR_PATH — comprador primario (default: test-user-keypair.json)
 *   PRECONFIG_EXTRA_BUYER_KEYPAIRS — opcional: lista de keypairs extra (coma/espacio). Vacío = sin extras.
 *     Si no se define, se usan test-user-3.json y test-user-4.json cuando existan.
 *   DEFAULT_NETWORK_ID     (default: 1) — companies + deployments
 *
 * Comercios por defecto (keypairs tras wallet:init-devnet):
 *   1) test-customer-keypair.json   — Alpha: PNPL, default legacy
 *   2) test-user-1.json             — Beta: UPFRONT, default legacy
 *   3) test-user-2.json             — Gamma: PNPL, default Token-2022
 *   4) test-customer-2-keypair.json — Delta: PNPL, default legacy (segundo comercio legacy)
 *
 * Compradores (ATAs + saldos en los mints de cada comercio):
 *   - Primario: USER_KEYPAIR_PATH o wallets/devnet/test-user-keypair.json
 *   - Extra (mismo comercio, otros mints / otros usuarios): por defecto
 *     test-user-3.json y test-user-4.json. Override con PRECONFIG_EXTRA_BUYER_KEYPAIRS
 *     (rutas separadas por coma o espacio); cadena vacía = solo el primario.
 *
 * Después: estrés BNPL vía API → docs/GUIA_COMPRAS_STRESS_BNPL.md (npm run client:rwa:token → client:rwa:stress).
 * Estrés UPFRONT → docs/GUIA_COMPRAS_STRESS_UPFRONT.md (compañía Beta, npm run client:rwa:stress-upfront).
 * Atajo en docs/GUIA_PRECONFIGURACION_COMPRA_RWA.md §13.
 *
 * Exportación .env (ordenada): al finalizar escribe un bloque marcado en `.env` raíz (mints, compañías, comprador, ALT)
 * y actualiza `BNPL_PURCHASE_ALT_ADDRESS` en `api/.env` si aplica. Desactivar: PRECONFIG_SKIP_ENV_EXPORT=1.
 */

import * as fs from "fs";
import * as path from "path";
import { spawnSync } from "child_process";
import { Keypair } from "@solana/web3.js";
import * as dotenv from "dotenv";

const ROOT = path.join(__dirname, "..", "..");
const API = path.join(ROOT, "api");

type PaymentMode = "PNPL" | "UPFRONT";

type MerchantState = {
  keypairPath: string;
  pubkey: string;
  name: string;
  email: string;
  paymentMode: PaymentMode;
  defaultTokenKind: "legacy" | "token2022";
  legacyMint?: string;
  token2022Mint?: string;
  companyId?: string;
  apiKeyPlain?: string;
};

type PreconfigState = {
  v: number;
  bnplAltAddress?: string;
  merchants: MerchantState[];
};

const STATE_VERSION = 2;

const MERCHANT_SLUGS = ["ALPHA", "BETA", "GAMMA", "DELTA"] as const;

const MERCHANT_DEFS: Omit<
  MerchantState,
  "pubkey" | "legacyMint" | "token2022Mint" | "companyId" | "apiKeyPlain"
>[] = [
  {
    keypairPath: "wallets/devnet/test-customer-keypair.json",
    name: "Preconfig RWA Alpha",
    email: "preconfig-alpha@merso.test",
    paymentMode: "PNPL",
    defaultTokenKind: "legacy",
  },
  {
    keypairPath: "wallets/devnet/test-user-1.json",
    name: "Preconfig RWA Beta",
    email: "preconfig-beta@merso.test",
    paymentMode: "UPFRONT",
    defaultTokenKind: "legacy",
  },
  {
    keypairPath: "wallets/devnet/test-user-2.json",
    name: "Preconfig RWA Gamma",
    email: "preconfig-gamma@merso.test",
    paymentMode: "PNPL",
    defaultTokenKind: "token2022",
  },
  {
    keypairPath: "wallets/devnet/test-customer-2-keypair.json",
    name: "Preconfig RWA Delta",
    email: "preconfig-delta@merso.test",
    paymentMode: "PNPL",
    defaultTokenKind: "legacy",
  },
];

const DECIMALS = "9";
/** Unidades mínimas por wallet (comercio + comprador) en create-spl-mint */
const WALLET_UM = "10000000000";
const POOL_UM = "50000000000";
const BNPL_UM = "5000000000";
const FEE_BPS = "50";
const DAILY_LIMIT = "100";
const MAX_USER = "10";
const DEFAULT_NETWORK_ID = process.env.DEFAULT_NETWORK_ID?.trim() || "1";

function parseExtraAllowedMintsFromEnv(): string[] {
  const raw = process.env.PRECONFIG_EXTRA_ALLOWED_MINTS?.trim();
  if (!raw) return [];
  return [
    ...new Set(
      raw
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ];
}

function loadRootEnv(): void {
  dotenv.config({ path: path.join(ROOT, ".env") });
  dotenv.config({ path: path.join(ROOT, ".env.local") });
}

function statePath(): string {
  const p =
    process.env.PRECONFIG_STATE_PATH?.trim() ||
    path.join(ROOT, "scripts", "state", "preconfig-rwa-purchase.json");
  const dir = path.dirname(p);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return p;
}

function readState(p: string): PreconfigState | null {
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8")) as PreconfigState;
  } catch {
    return null;
  }
}

function writeState(p: string, s: PreconfigState): void {
  fs.writeFileSync(p, JSON.stringify(s, null, 2) + "\n", "utf-8");
}

function resolveKeypair(rel: string): string {
  return path.join(ROOT, rel);
}

function loadPubkeyFromKeypair(rel: string): string {
  const full = resolveKeypair(rel);
  if (!fs.existsSync(full)) {
    throw new Error(
      `Falta keypair (${rel}). Ejecuta: npm run wallet:init-devnet`
    );
  }
  const raw = JSON.parse(fs.readFileSync(full, "utf-8")) as number[];
  return Keypair.fromSecretKey(Uint8Array.from(raw)).publicKey.toBase58();
}

function run(
  label: string,
  command: string,
  args: string[],
  cwd: string = ROOT,
  allowFail = false
): { ok: boolean; stdout: string; stderr: string } {
  console.log(`\n── ${label} ──`);
  console.log([command, ...args].join(" "));
  const r = spawnSync(command, args, {
    cwd,
    encoding: "utf-8",
    env: { ...process.env },
    maxBuffer: 20 * 1024 * 1024,
  });
  const stdout = r.stdout ?? "";
  const stderr = r.stderr ?? "";
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  if (r.status !== 0 && !allowFail) {
    throw new Error(`Paso fallido: ${label} (exit ${r.status})`);
  }
  return { ok: r.status === 0, stdout, stderr };
}

function runTsNode(
  relScript: string,
  args: string[],
  cwd: string = ROOT,
  extraEnv?: Record<string, string>
): string {
  const scriptPath = path.join(ROOT, relScript);
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Script no encontrado: ${relScript}`);
  }
  const env = extraEnv ? { ...process.env, ...extraEnv } : { ...process.env };
  const r = spawnSync("npx", ["ts-node", relScript, ...args], {
    cwd,
    encoding: "utf-8",
    env,
    maxBuffer: 20 * 1024 * 1024,
  });
  const stdout = r.stdout ?? "";
  const stderr = r.stderr ?? "";
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  if (r.status !== 0) {
    throw new Error(`ts-node ${relScript} falló (exit ${r.status})`);
  }
  return stdout;
}

function parseMintFromCreateSplOutput(out: string): string {
  const m = out.match(/^\s*mint:\s*([1-9A-HJ-NP-Za-km-z]{32,44})\s*$/m);
  if (!m) {
    throw new Error(
      "No se pudo parsear la pubkey del mint en la salida de create-spl-mint"
    );
  }
  return m[1]!;
}

function parseCompanyFromCreateOutput(out: string): {
  id: string;
  apiKey: string;
} {
  const idM = out.match(/id \(company_id[^)]*\):\s*([a-f0-9-]{36})/i);
  const keyM = out.match(/api_key \(plana[^)]*\):\s*(\S+)/i);
  if (!idM || !keyM) {
    throw new Error(
      "No se pudo parsear company_id / api_key de create-company"
    );
  }
  return { id: idM[1]!, apiKey: keyM[1]! };
}

function parseAltAddress(out: string): string | undefined {
  const m = out.match(/direccion:\s*([1-9A-HJ-NP-Za-km-z]{32,44})/);
  return m ? m[1] : undefined;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Ejecuta ts-node; si falla pero el output coincide (p. ej. upfront ya registrado), no lanza.
 */
function runTsNodeIdempotent(
  relScript: string,
  args: string[],
  cwd: string,
  extraEnv: Record<string, string> | undefined,
  treatFailureAsOkIfMatches: RegExp[]
): void {
  const scriptPath = path.join(ROOT, relScript);
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Script no encontrado: ${relScript}`);
  }
  const env = extraEnv ? { ...process.env, ...extraEnv } : { ...process.env };
  const r = spawnSync("npx", ["ts-node", relScript, ...args], {
    cwd,
    encoding: "utf-8",
    env,
    maxBuffer: 20 * 1024 * 1024,
  });
  const stdout = r.stdout ?? "";
  const stderr = r.stderr ?? "";
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  if (r.status === 0) return;
  const combined = stdout + stderr;
  for (const rx of treatFailureAsOkIfMatches) {
    if (rx.test(combined)) {
      console.log(
        `[preconfig] OK (idempotente): ${relScript} — ya aplicado en cadena, se continúa.`
      );
      return;
    }
  }
  throw new Error(`ts-node ${relScript} falló (exit ${r.status})`);
}

const MARKER_PRECONFIG_ENV_START =
  "# >>> BEGIN_PRECONFIG_RWA_PURCHASE_E2E (no editar a mano; npm run rwa:preconfig-purchase-e2e)";
const MARKER_PRECONFIG_ENV_END = "# <<< END_PRECONFIG_RWA_PURCHASE_E2E";

function upsertRootEnvPreconfigBlock(lines: string[]): void {
  const envPath = path.join(ROOT, ".env");
  const iso = new Date().toISOString();
  const body = [
    MARKER_PRECONFIG_ENV_START,
    `# actualizado: ${iso}`,
    ...lines,
    MARKER_PRECONFIG_ENV_END,
    "",
  ].join("\n");
  if (!fs.existsSync(envPath)) {
    fs.writeFileSync(envPath, body, "utf-8");
    console.log("\n✅ Creado", envPath, "(bloque preconfig)");
    return;
  }
  let c = fs.readFileSync(envPath, "utf-8");
  const re = new RegExp(
    `${escapeRegex(MARKER_PRECONFIG_ENV_START)}[\\s\\S]*?${escapeRegex(
      MARKER_PRECONFIG_ENV_END
    )}\\n?`,
    "m"
  );
  if (re.test(c)) {
    c = c.replace(re, body);
  } else {
    if (c.length > 0 && !c.endsWith("\n")) c += "\n";
    c += body;
  }
  fs.writeFileSync(envPath, c, "utf-8");
  console.log("\n✅ Actualizado bloque preconfig en", envPath);
}

function upsertApiEnvKey(
  key: string,
  value: string,
  commentLine: string
): void {
  const envPath = path.join(API, ".env");
  if (!fs.existsSync(envPath)) {
    console.warn(
      "[preconfig] No existe api/.env; no se escribe",
      key,
      "(añádelo manualmente a la API)"
    );
    return;
  }
  let c = fs.readFileSync(envPath, "utf-8");
  const line = `${key}=${value}`;
  const reKey = new RegExp(`^#?\\s*${escapeRegex(key)}=.*$`, "m");
  if (reKey.test(c)) {
    c = c.replace(reKey, line);
  } else {
    const block = `\n${commentLine}\n${line}\n`;
    c = c.trimEnd() + block;
  }
  fs.writeFileSync(envPath, c, "utf-8");
  console.log("✅ api/.env:", key, "=", value.slice(0, 12) + "…");
}

function printGuideCoverage(): void {
  console.log(
    "\n=== Cobertura vs GUIA_PRECONFIGURACION_COMPRA_RWA (pasos 3–10) ==="
  );
  console.log(
    "§3 Token SPL + mints:     SÍ — legacy + Token-2022 por comercio (Alpha/Beta/Gamma/Delta)."
  );
  console.log(
    "§3.3 Compañía PostgreSQL: SÍ — create-company x4 (append api/.api-keys.json)."
  );
  console.log(
    "§3.3b default_token BD:   SÍ — sync con mint del estado (update-company) por comercio."
  );
  console.log(
    "§4 Pool + allowed buyer:  SÍ — add-allowed-buyer bnpl_state y upfront_state."
  );
  console.log(
    "§5 Límites (limits program): add-new-customer hace CPI; además set-customer-and-user-loans-limit (idempotente) si faltaban."
  );
  console.log(
    "§5b ATAs BNPL (legacy+2022): SÍ — ensure-bnpl-purchase-atas por comercio × mint × comprador (multi-usuario)."
  );
  console.log(
    "§6 Upfront alta cliente:  SÍ — add-new-customer upfront (idempotente si ya existía)."
  );
  console.log(
    "§6b BNPL allowed mints:   SÍ — add-customer-allowed-mint legacy + Token-2022 por comercio (idempotente)."
  );
  console.log(
    "§7 ALT BNPL:              SÍ — extend de la ALT existente (env/estado); create solo con PRECONFIG_CREATE_ALT=1."
  );
  console.log(
    "§8 Migraciones BD:        SÍ — npm run api:migrate (si no SKIP)."
  );
  console.log(
    "§9 Variables API:         Parcial — BNPL_PURCHASE_ALT_ADDRESS en api/.env; resto ya en tu plantilla."
  );
  console.log(
    "§10 Auth:                 Preparado — TEST_USER_ADDRESS + USER_KEYPAIR_PATH (usuario);"
  );
  console.log(
    "                          TEST_COMPANY_ID + TEST_API_KEY por compañía (export RWA_PRECONFIG_* en .env)."
  );
}

function buildPreconfigEnvLines(params: {
  buyer: string;
  buyerKeypairPaths: string[];
  buyerPubkeys: string[];
  userKeypairRel: string;
  networkId: string;
  alt: string | undefined;
  merchants: MerchantState[];
}): string[] {
  const {
    buyer,
    buyerKeypairPaths,
    buyerPubkeys,
    userKeypairRel,
    networkId,
    alt,
    merchants,
  } = params;
  const out: string[] = [
    "",
    "# --- Comprador primario (§10.3): auth on-chain = firma; sin JWT de usuario ---",
    `TEST_USER_ADDRESS=${buyer}`,
    `USER_KEYPAIR_PATH=${userKeypairRel}`,
    "",
    "# --- Precio ítem alineado con fund-bnpl del script (u.m., 9 dec) ---",
    "TEST_ITEM_PRICE=1000000000",
    "",
    `# --- Red BD (companies.default_network_id) ---`,
    `DEFAULT_NETWORK_ID=${networkId}`,
  ];
  if (alt) {
    out.push(
      "",
      "# --- ALT compra BNPL v0 (también en api/.env para el servidor) ---",
      `BNPL_PURCHASE_ALT_ADDRESS=${alt}`
    );
  }
  out.push(
    "",
    "# --- Compañías preconfig (§10.1 POST /auth: company_id + api_key) ---",
    "# Valores por defecto para pruebas rápidas (Alpha = PNPL + default legacy):"
  );
  const alpha = merchants[0];
  if (alpha?.companyId && alpha.apiKeyPlain) {
    out.push(`TEST_COMPANY_ID=${alpha.companyId}`);
    out.push(`TEST_API_KEY=${alpha.apiKeyPlain}`);
  }
  out.push(
    "",
    "# --- Detalle por comercio (pubkeys y mints; api keys solo devnet) ---"
  );
  if (buyerPubkeys.length > 1) {
    out.push(
      "# --- Compradores extra (mismo comercio: TOKEN_ADDRESS legacy vs Token-2022; cambia USER_KEYPAIR_PATH) ---"
    );
    for (let i = 1; i < buyerPubkeys.length; i++) {
      out.push(
        `RWA_PRECONFIG_BUYER_EXTRA_${i}_KEYPAIR_PATH=${buyerKeypairPaths[i]}`
      );
      out.push(`RWA_PRECONFIG_BUYER_EXTRA_${i}_PUBKEY=${buyerPubkeys[i]}`);
    }
    out.push("");
  }
  for (let i = 0; i < merchants.length; i++) {
    const m = merchants[i]!;
    const slug = MERCHANT_SLUGS[i] ?? `M${i}`;
    out.push(
      `# ${m.name} (${slug}) payment=${m.paymentMode} defaultToken=${m.defaultTokenKind}`
    );
    out.push(`RWA_PRECONFIG_${slug}_MERCHANT_PUBKEY=${m.pubkey}`);
    out.push(`RWA_PRECONFIG_${slug}_KEYPAIR_PATH=${m.keypairPath}`);
    if (m.legacyMint) {
      out.push(`RWA_PRECONFIG_${slug}_LEGACY_MINT=${m.legacyMint}`);
    }
    if (m.token2022Mint) {
      out.push(`RWA_PRECONFIG_${slug}_TOKEN2022_MINT=${m.token2022Mint}`);
    }
    if (m.companyId) {
      out.push(`RWA_PRECONFIG_${slug}_COMPANY_ID=${m.companyId}`);
    }
    if (m.apiKeyPlain) {
      out.push(`RWA_PRECONFIG_${slug}_API_KEY=${m.apiKeyPlain}`);
    }
    out.push("");
  }
  out.push(
    "# Para Beta/Gamma: export TEST_COMPANY_ID=$RWA_PRECONFIG_BETA_COMPANY_ID (etc.) antes de client:rwa:token",
    "# Siguiente: npm run api:dev → npm run client:rwa:token → npm run client:rwa:stress"
  );
  return out;
}

function readPubkeyFromJsonKeypair(fullPath: string): string {
  const raw = JSON.parse(fs.readFileSync(fullPath, "utf-8")) as number[];
  return Keypair.fromSecretKey(Uint8Array.from(raw)).publicKey.toBase58();
}

/** Keypairs comprador en orden: primario primero, luego extras (sin duplicar rutas). */
function resolveAllBuyerKeypairPaths(): string[] {
  const primary =
    process.env.USER_KEYPAIR_PATH?.trim() ||
    "wallets/devnet/test-user-keypair.json";
  let extras: string[] = [];
  const envExtra = process.env.PRECONFIG_EXTRA_BUYER_KEYPAIRS;
  if (envExtra !== undefined) {
    const t = envExtra.trim();
    if (t) extras = t.split(/[\s,]+/).filter(Boolean);
  } else {
    extras = [
      "wallets/devnet/test-user-3.json",
      "wallets/devnet/test-user-4.json",
    ];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of [primary, ...extras]) {
    if (seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

function allBuyerPubkeys(): string[] {
  return resolveAllBuyerKeypairPaths().map((rel) => loadPubkeyFromKeypair(rel));
}

function buyerPubkey(): string {
  const envAddr =
    process.env.TEST_USER_ADDRESS?.trim() ||
    process.env.USER_ADDRESS?.trim() ||
    "";
  const paths = resolveAllBuyerKeypairPaths();
  const kpRel = paths[0]!;
  const full = path.isAbsolute(kpRel) ? kpRel : path.join(ROOT, kpRel);
  if (fs.existsSync(full)) {
    const pk = readPubkeyFromJsonKeypair(full);
    if (envAddr && envAddr !== pk) {
      throw new Error(
        `TEST_USER_ADDRESS (${envAddr}) no coincide con la keypair primaria (${pk})`
      );
    }
    return pk;
  }
  if (envAddr) return envAddr;
  throw new Error(
    `Define TEST_USER_ADDRESS o coloca la keypair primaria (${kpRel})`
  );
}

function mergeMerchants(prev: PreconfigState | null): MerchantState[] {
  return MERCHANT_DEFS.map((def) => {
    const prevM = prev?.merchants?.find(
      (m) => m.keypairPath === def.keypairPath
    );
    return {
      ...def,
      pubkey: loadPubkeyFromKeypair(def.keypairPath),
      legacyMint: prevM?.legacyMint,
      token2022Mint: prevM?.token2022Mint,
      companyId: prevM?.companyId,
      apiKeyPlain: prevM?.apiKeyPlain,
    };
  });
}

function shouldSkipMints(): boolean {
  return (
    process.env.PRECONFIG_SKIP_MINTS === "1" ||
    process.env.PRECONFIG_SKIP_MINTS === "true"
  );
}

function shouldSkipCompanies(): boolean {
  return (
    process.env.PRECONFIG_SKIP_COMPANIES === "1" ||
    process.env.PRECONFIG_SKIP_COMPANIES === "true"
  );
}

function shouldSkipSyncDefaultToken(): boolean {
  return (
    process.env.PRECONFIG_SKIP_SYNC_DEFAULT_TOKEN === "1" ||
    process.env.PRECONFIG_SKIP_SYNC_DEFAULT_TOKEN === "true"
  );
}

function main(): void {
  loadRootEnv();
  process.chdir(ROOT);

  const sp = statePath();
  const prev = readState(sp);
  let state: PreconfigState = {
    v: STATE_VERSION,
    bnplAltAddress: prev?.bnplAltAddress,
    merchants: mergeMerchants(prev),
  };

  for (const m of state.merchants) {
    if (!fs.existsSync(resolveKeypair(m.keypairPath))) {
      throw new Error(
        `Falta ${m.keypairPath}. Ejecuta: npm run wallet:init-devnet`
      );
    }
  }

  const buyerPaths = resolveAllBuyerKeypairPaths();
  for (const rel of buyerPaths) {
    if (!fs.existsSync(resolveKeypair(rel))) {
      throw new Error(
        `Falta keypair comprador ${rel}. Ejecuta: npm run wallet:init-devnet`
      );
    }
  }

  const buyer = buyerPubkey();
  const buyersAll = allBuyerPubkeys();
  console.log("=== preconfig-rwa-purchase-e2e ===");
  console.log("Estado:", sp);
  console.log("Comprador primario:", buyer);
  if (buyersAll.length > 1) {
    console.log(
      "Compradores adicionales (ATAs + saldos en todos los mints):",
      buyersAll
        .slice(1)
        .map((p) => p.slice(0, 8) + "…")
        .join(", ")
    );
  }
  console.log(
    "RPC:",
    process.env.ANCHOR_PROVIDER_URL || process.env.SOLANA_RPC_URL || "(default)"
  );

  if (
    process.env.PRECONFIG_SKIP_MIGRATE !== "1" &&
    process.env.PRECONFIG_SKIP_MIGRATE !== "true"
  ) {
    run("Migraciones PostgreSQL (api)", "npm", ["run", "api:migrate"], ROOT);
  } else {
    console.log("\n(Omitido PRECONFIG_SKIP_MIGRATE)");
  }

  const skipMints = shouldSkipMints();
  if (!skipMints) {
    for (const m of state.merchants) {
      console.log(
        `\n→ Mints para comercio ${m.pubkey.slice(0, 8)}… (${m.name})`
      );

      const mintOwners = [m.keypairPath, ...buyerPaths];

      const outLegacy = runTsNode(
        "scripts/test/utils/create-spl-mint-and-mint.ts",
        [
          "legacy",
          DECIMALS,
          WALLET_UM,
          ...mintOwners,
          "--pool-amount",
          POOL_UM,
          "--bnpl-amount",
          BNPL_UM,
        ]
      );
      m.legacyMint = parseMintFromCreateSplOutput(outLegacy);

      const out2022 = runTsNode(
        "scripts/test/utils/create-spl-mint-and-mint.ts",
        [
          "token2022",
          DECIMALS,
          WALLET_UM,
          ...mintOwners,
          "--pool-amount",
          POOL_UM,
          "--bnpl-amount",
          BNPL_UM,
        ]
      );
      m.token2022Mint = parseMintFromCreateSplOutput(out2022);
    }
    writeState(sp, state);
  } else {
    console.log("\n(PRECONFIG_SKIP_MINTS: reutilizando mints del estado)");
    for (const m of state.merchants) {
      if (!m.legacyMint || !m.token2022Mint) {
        throw new Error(
          "Sin mints en estado; quita PRECONFIG_SKIP_MINTS o borra el state para recrear."
        );
      }
    }
  }

  const bnplState = process.env.MERSO_BNPL_RWA_BNPL_STATE_PDA?.trim();
  const upfrontState = process.env.MERSO_UPFRONT_RWA_UPFRONT_STATE_PDA?.trim();
  if (!bnplState || !upfrontState) {
    throw new Error(
      "Define MERSO_BNPL_RWA_BNPL_STATE_PDA y MERSO_UPFRONT_RWA_UPFRONT_STATE_PDA en .env"
    );
  }

  const extraAllowedMints = parseExtraAllowedMintsFromEnv();
  if (extraAllowedMints.length > 0) {
    console.log(
      `\n→ PRECONFIG_EXTRA_ALLOWED_MINTS (${
        extraAllowedMints.length
      }): ${extraAllowedMints.join(", ")}`
    );
  }

  for (const m of state.merchants) {
    const leg = m.legacyMint!;
    const t22 = m.token2022Mint!;

    runTsNode("scripts/test/merso_bnpl_rwa/add-new-customer.ts", [
      m.pubkey,
      leg,
      FEE_BPS,
      DAILY_LIMIT,
      MAX_USER,
    ]);

    /** Obligatorio para open_bnpl: PDA customer_allowed_mint por (comercio, mint). add_new_customer solo crea la primera; si el cliente ya existía hay que registrar cada mint. */
    const addAllowedMintOkPatterns = [
      /already in use/i,
      /Allocate: account .* already in use/i,
      /AccountDiscriminatorMismatch/i,
      /custom program error: 0x0\b/i,
    ];
    for (const [label, mintPk] of [
      ["legacy", leg],
      ["token2022", t22],
    ] as const) {
      console.log(
        `   → add-customer-allowed-mint (${label}) ${m.pubkey.slice(
          0,
          8
        )}… + ${mintPk.slice(0, 8)}…`
      );
      runTsNodeIdempotent(
        "scripts/test/merso_bnpl_rwa/add-customer-allowed-mint.ts",
        [m.pubkey, mintPk],
        ROOT,
        undefined,
        addAllowedMintOkPatterns
      );
    }

    for (const extraMint of extraAllowedMints) {
      console.log(
        `   → add-customer-allowed-mint (extra) ${m.pubkey.slice(
          0,
          8
        )}… + ${extraMint.slice(0, 8)}…`
      );
      runTsNodeIdempotent(
        "scripts/test/merso_bnpl_rwa/add-customer-allowed-mint.ts",
        [m.pubkey, extraMint],
        ROOT,
        undefined,
        addAllowedMintOkPatterns
      );
    }

    console.log(
      `   → set-customer-and-user-loans-limit (red de seguridad; sin tx si ya hay límites)`
    );
    runTsNode(
      "scripts/test/merso_limits_rwa/set-customer-and-user-loans-limit.ts",
      [bnplState, m.pubkey, DAILY_LIMIT, MAX_USER]
    );

    runTsNodeIdempotent(
      "scripts/test/merso_upfront_rwa/add-new-customer.ts",
      [m.pubkey, FEE_BPS],
      ROOT,
      undefined,
      [/already in use/i]
    );

    for (const mint of [leg, t22, ...extraAllowedMints]) {
      for (const bPk of buyersAll) {
        runTsNode("scripts/test/merso_upfront_rwa/ensure-buy-item-atas.ts", [
          m.pubkey,
          mint,
          bPk,
        ]);
      }
    }
  }

  try {
    runTsNode("scripts/test/merso_pool_rwa/add-allowed-buyer.ts", [bnplState]);
  } catch (e) {
    console.warn("add-allowed-buyer BNPL:", e instanceof Error ? e.message : e);
  }
  try {
    runTsNode("scripts/test/merso_pool_rwa/add-allowed-buyer.ts", [
      upfrontState,
    ]);
  } catch (e) {
    console.warn(
      "add-allowed-buyer Upfront:",
      e instanceof Error ? e.message : e
    );
  }

  const altEnv = process.env.BNPL_PURCHASE_ALT_ADDRESS?.trim();
  const skipAlt =
    process.env.PRECONFIG_SKIP_ALT === "1" ||
    process.env.PRECONFIG_SKIP_ALT === "true";

  if (!skipAlt) {
    const extras: string[] = [];
    for (const em of extraAllowedMints) {
      extras.push(em);
    }
    for (const m of state.merchants) {
      extras.push(m.pubkey, m.legacyMint!, m.token2022Mint!);
    }
    for (const b of buyersAll) {
      extras.push(b);
    }

    if (altEnv) {
      runTsNode(
        "scripts/test/merso_bnpl_rwa/create-extend-alt-purchase-flow.ts",
        ["extend", altEnv, ...extras]
      );
      state.bnplAltAddress = altEnv;
    } else if (state.bnplAltAddress) {
      runTsNode(
        "scripts/test/merso_bnpl_rwa/create-extend-alt-purchase-flow.ts",
        ["extend", state.bnplAltAddress, ...extras]
      );
    } else if (
      process.env.PRECONFIG_CREATE_ALT === "1" ||
      process.env.PRECONFIG_CREATE_ALT === "true"
    ) {
      const out = runTsNode(
        "scripts/test/merso_bnpl_rwa/create-extend-alt-purchase-flow.ts",
        ["create", ...extras]
      );
      const addr = parseAltAddress(out);
      if (addr) {
        state.bnplAltAddress = addr;
      }
    } else {
      console.warn(
        "[preconfig] Sin BNPL_PURCHASE_ALT_ADDRESS en .env ni bnplAltAddress en estado: " +
          "no se crea una ALT nueva (comportamiento por defecto). " +
          "Define BNPL_PURCHASE_ALT_ADDRESS con tu ALT actual o ejecuta manualmente create-extend-alt-purchase-flow. " +
          "Para forzar creación automática como antes: PRECONFIG_CREATE_ALT=1."
      );
    }
    writeState(sp, state);
  }

  for (const m of state.merchants) {
    for (const bPk of buyersAll) {
      runTsNode(
        "scripts/test/merso_bnpl_rwa/fund-bnpl-purchase-liquidity.ts",
        [
          "--item-price-um",
          "1000000000",
          "--num-purchases",
          "8",
          "--fee-bps-1000",
          FEE_BPS,
          "--mint",
          m.legacyMint!,
          "--merchant-wallet",
          m.keypairPath,
          "--user",
          bPk,
        ],
        ROOT,
        {
          RWA_MERCHANT_PC_COMPONENTES_ITEM_MINT_SPL_LEGACY: m.legacyMint!,
          RWA_MERCHANT_PC_COMPONENTES_WALLET: m.keypairPath,
          TEST_USER_ADDRESS: bPk,
        }
      );
    }
  }

  for (const m of state.merchants) {
    const leg = m.legacyMint!;
    const t22 = m.token2022Mint!;
    for (const [label, mintPk] of [
      ["legacy", leg],
      ["token2022", t22],
    ] as const) {
      console.log(
        `\n→ ensure-bnpl-purchase-atas (${label}) comercio ${m.pubkey.slice(
          0,
          8
        )}…`
      );
      for (const bPk of buyersAll) {
        runTsNode("scripts/test/merso_bnpl_rwa/ensure-bnpl-purchase-atas.ts", [
          m.pubkey,
          mintPk,
          bPk,
        ]);
      }
    }
    for (const extraMint of extraAllowedMints) {
      console.log(
        `\n→ ensure-bnpl-purchase-atas (extra) comercio ${m.pubkey.slice(
          0,
          8
        )}… + ${extraMint.slice(0, 8)}…`
      );
      for (const bPk of buyersAll) {
        runTsNode("scripts/test/merso_bnpl_rwa/ensure-bnpl-purchase-atas.ts", [
          m.pubkey,
          extraMint,
          bPk,
        ]);
      }
    }
  }

  const skipCo = shouldSkipCompanies();
  if (!skipCo) {
    const needCreate = state.merchants.some(
      (m) => !m.companyId || !m.apiKeyPlain
    );
    if (!needCreate) {
      console.log(
        "\nCompañías ya en estado; no se vuelve a llamar create-company."
      );
    } else {
      for (const m of state.merchants) {
        if (m.companyId && m.apiKeyPlain) continue;

        const defaultTok =
          m.defaultTokenKind === "legacy" ? m.legacyMint! : m.token2022Mint!;

        const r = spawnSync(
          "npx",
          [
            "ts-node",
            "scripts/create-company.ts",
            "--name",
            m.name,
            "--wallet-address",
            m.pubkey,
            "--email",
            m.email,
            "--default-token",
            defaultTok,
            "--default-network-id",
            DEFAULT_NETWORK_ID,
            "--payment-mode",
            m.paymentMode,
            "--append-keys",
          ],
          {
            cwd: API,
            encoding: "utf-8",
            env: { ...process.env },
            maxBuffer: 10 * 1024 * 1024,
          }
        );
        const combined = (r.stdout ?? "") + (r.stderr ?? "");
        process.stdout.write(r.stdout ?? "");
        process.stderr.write(r.stderr ?? "");
        if (r.status !== 0) {
          throw new Error(`create-company falló para ${m.name}`);
        }
        const parsed = parseCompanyFromCreateOutput(combined);
        m.companyId = parsed.id;
        m.apiKeyPlain = parsed.apiKey;
      }
      writeState(sp, state);
    }
  } else {
    console.log("\n(PRECONFIG_SKIP_COMPANIES)");
  }

  if (!shouldSkipSyncDefaultToken()) {
    for (const m of state.merchants) {
      if (!m.companyId) continue;
      const defaultTok =
        m.defaultTokenKind === "legacy" ? m.legacyMint! : m.token2022Mint!;
      console.log(
        `\n── Sync BD default_token (${m.name}) → ${defaultTok.slice(
          0,
          12
        )}… ──`
      );
      run(
        `update-company-default-token ${m.companyId.slice(0, 8)}…`,
        "npx",
        [
          "ts-node",
          "scripts/update-company-default-token.ts",
          "--company-id",
          m.companyId,
          "--default-token",
          defaultTok,
        ],
        API
      );
    }
  } else {
    console.log(
      "\n(PRECONFIG_SKIP_SYNC_DEFAULT_TOKEN: no se actualiza default_token en PostgreSQL)"
    );
  }

  console.log("\n=== Resumen ===");
  console.table(
    state.merchants.map((m) => ({
      nombre: m.name,
      comercio: m.pubkey.slice(0, 12) + "…",
      modo: m.paymentMode,
      default: m.defaultTokenKind,
      legacyMint: m.legacyMint?.slice(0, 10) + "…",
      mint2022: m.token2022Mint?.slice(0, 10) + "…",
      companyId: m.companyId || "—",
    }))
  );
  console.log("Compradores (pubkeys):", buyersAll.join(", "));
  if (state.bnplAltAddress) {
    console.log("ALT BNPL:", state.bnplAltAddress);
  }

  if (
    process.env.PRECONFIG_SKIP_ENV_EXPORT !== "1" &&
    process.env.PRECONFIG_SKIP_ENV_EXPORT !== "true"
  ) {
    const userKpRel = buyerPaths[0]!;
    upsertRootEnvPreconfigBlock(
      buildPreconfigEnvLines({
        buyer,
        buyerKeypairPaths: buyerPaths,
        buyerPubkeys: buyersAll,
        userKeypairRel: userKpRel,
        networkId: DEFAULT_NETWORK_ID,
        alt: state.bnplAltAddress,
        merchants: state.merchants,
      })
    );
    if (state.bnplAltAddress) {
      upsertApiEnvKey(
        "BNPL_PURCHASE_ALT_ADDRESS",
        state.bnplAltAddress,
        "# BNPL v0 — escrito por rwa:preconfig-purchase-e2e"
      );
    }
  } else {
    console.log("\n(PRECONFIG_SKIP_ENV_EXPORT: no se modifica .env)");
  }

  printGuideCoverage();

  console.log(
    "\nSiguiente BNPL: docs/GUIA_COMPRAS_STRESS_BNPL.md — npm run client:rwa:token → npm run client:rwa:stress (§13 guía preconfig)."
  );
  console.log(
    "Siguiente UPFRONT: docs/GUIA_COMPRAS_STRESS_UPFRONT.md — compañía Beta → npm run client:rwa:stress-upfront."
  );
  console.log("Archivo de estado (contiene api keys):", sp);
}

try {
  main();
} catch (e) {
  console.error(e);
  process.exit(1);
}

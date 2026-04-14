/**
 * Comprueba que los `MERSO_*_PROGRAM_ID` del entorno coinciden con `common/src/constants.rs`.
 * Evita desvíos entre `.env`, despliegue on-chain y el binario que valida CPI/constraints.
 *
 * Uso (desde api/): npx ts-node scripts/check-rwa-env-alignment.ts
 *        npm run script:check-rwa-env-alignment
 */

import * as fs from "fs";
import * as path from "path";
import { config as dotenvConfig } from "dotenv";
import { resolveMersoIdlPath } from "../src/utils/resolve-merso-idl-path";

const ENV_KEYS = [
  "MERSO_MASTER_RWA_PROGRAM_ID",
  "MERSO_AUTHORIZATION_RWA_PROGRAM_ID",
  "MERSO_LIMITS_RWA_PROGRAM_ID",
  "MERSO_POOL_RWA_PROGRAM_ID",
  "MERSO_BNPL_RWA_PROGRAM_ID",
  "MERSO_UPFRONT_RWA_PROGRAM_ID",
] as const;

function loadEnv(apiDir: string): void {
  dotenvConfig({ path: path.join(apiDir, ".env") });
  dotenvConfig({ path: path.join(apiDir, "..", ".env") });
}

function parseCommonConstants(rs: string): Map<string, string> {
  const map = new Map<string, string>();
  const re =
    /pub const (MERSO_\w+_PROGRAM_ID)\s*:\s*Pubkey\s*=\s*[\s\r\n]*pubkey!\("([1-9A-HJ-NP-Za-km-z]+)"\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rs)) !== null) {
    map.set(m[1], m[2]);
  }
  return map;
}

function main(): void {
  const apiDir = path.join(__dirname, "..");
  const monorepoRoot = path.join(apiDir, "..");
  const constantsPath = path.join(monorepoRoot, "common", "src", "constants.rs");

  loadEnv(apiDir);

  if (!fs.existsSync(constantsPath)) {
    console.error(`No se encuentra ${constantsPath}`);
    process.exit(1);
  }
  const rs = fs.readFileSync(constantsPath, "utf8");
  const fromCommon = parseCommonConstants(rs);

  console.log("Alineación MERSO_*_PROGRAM_ID: entorno vs common/src/constants.rs\n");

  let bad = 0;
  for (const key of ENV_KEYS) {
    const envVal = process.env[key]?.trim();
    const commonVal = fromCommon.get(key);
    if (!commonVal) {
      console.log(`⚠️  ${key}: no hallado en constants.rs (regex)`);
      bad++;
      continue;
    }
    if (!envVal) {
      console.log(`❌ ${key}: no definido en entorno (.env api o raíz)`);
      bad++;
      continue;
    }
    if (envVal !== commonVal) {
      console.log(`❌ ${key}`);
      console.log(`   .env:     ${envVal}`);
      console.log(`   common:  ${commonVal}`);
      bad++;
    } else {
      console.log(`✅ ${key}`);
    }
  }

  const srcConfigDir = path.join(apiDir, "src", "config");
  const idlUp = resolveMersoIdlPath(srcConfigDir, "merso_upfront_rwa");
  console.log(`\nIDL upfront resuelto (como la API con __dirname en src/config):`);
  console.log(`   ${idlUp}`);
  console.log(fs.existsSync(idlUp) ? "   (archivo existe)" : "   (archivo NO existe)");

  if (bad > 0) {
    console.log(
      `\nCorrige las variables en api/.env o .env raíz para que coincidan con common.`
    );
    process.exit(1);
  }
  console.log("\nTodo alineado.");
}

main();

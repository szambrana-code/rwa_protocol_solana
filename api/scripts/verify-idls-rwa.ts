/**
 * Comprueba que existen los IDL RWA en target/idl (monorepo) o en api/idls.
 * Uso (desde api/): npx ts-node scripts/verify-idls-rwa.ts
 */

import * as fs from "fs";
import * as path from "path";

const NAMES = [
  "merso_master_rwa",
  "merso_authorization_rwa",
  "merso_limits_rwa",
  "merso_pool_rwa",
  "merso_bnpl_rwa",
  "merso_upfront_rwa",
];

function tryReadAddress(idlPath: string): string | undefined {
  try {
    const j = JSON.parse(fs.readFileSync(idlPath, "utf8")) as { address?: string };
    return j.address;
  } catch {
    return undefined;
  }
}

function main(): void {
  const apiDir = path.join(__dirname, "..");
  const targetIdl = path.join(apiDir, "..", "target", "idl");
  const apiIdls = path.join(apiDir, "idls");

  console.log("Comprobación de IDLs RWA\n");
  let ok = true;

  for (const name of NAMES) {
    const f = `${name}.json`;
    const pTarget = path.join(targetIdl, f);
    const pApi = path.join(apiIdls, f);
    let used: string | null = null;
    if (fs.existsSync(pTarget)) {
      used = pTarget;
    } else if (fs.existsSync(pApi)) {
      used = pApi;
    }
    if (!used) {
      console.log(`❌ ${f}: no encontrado en target/idl ni api/idls`);
      ok = false;
      continue;
    }
    const addr = tryReadAddress(used);
    console.log(`✅ ${f}`);
    console.log(`   ${used}`);
    if (addr) {
      console.log(`   address: ${addr}`);
    }
  }

  if (!ok) {
    console.log(
      "\nEjecuta en la raíz del monorepo: anchor build && npm run idl:sync-api"
    );
    process.exit(1);
  }
}

main();

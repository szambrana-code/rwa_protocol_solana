/**
 * Despliegue secuencial de **todos** los programas RWA (localnet / cluster de `ANCHOR_PROVIDER_URL`).
 *
 * Ejecuta los scripts de `migrations/test/` en orden de dependencias:
 *   1. merso_master_rwa
 *   2. merso_authorization_rwa
 *   3. merso_limits_rwa
 *   4. merso_pool_rwa
 *   5. merso_bnpl_rwa
 *   6. merso_upfront_rwa
 *
 * Uso (desde la raíz del repo):
 *   npx ts-node migrations/deploy.ts
 *   npm run deploy:rwa:all
 *   npx ts-node migrations/deploy.ts --skip-build
 *   npx ts-node migrations/deploy.ts --skip-build --skip-init
 *
 * Los flags se reenvían a cada script individual (misma semántica que en `migrations/test/deploy-*.ts`).
 *
 * Variables: `ANCHOR_PROVIDER_URL`, `ANCHOR_WALLET`, `.env` (vía `loadEnvFileOptional`), etc., como en cada deploy.
 *
 * Guía mainnet (init, PDAs, post-deploy): docs/GUIA_DESPLIEGUE_CONTRATOS_MAINNET.md
 */

import { execFileSync } from "child_process";
import * as path from "path";

import { loadEnvFileOptional } from "../scripts/test/utils/env";

const REPO_ROOT = path.resolve(__dirname, "..");

/** Orden: master → auth → limits → pool → BNPL → upfront. */
const DEPLOY_SCRIPTS = [
  "deploy-merso-master-rwa.ts",
  "deploy-merso-authorization-rwa.ts",
  "deploy-merso-limits-rwa.ts",
  "deploy-merso-pool-rwa.ts",
  "deploy-merso-bnpl-rwa.ts",
  "deploy-merso-upfront-rwa.ts",
] as const;

function main(): void {
  loadEnvFileOptional();

  const extraArgs = process.argv.slice(2);
  const testDir = path.join(__dirname, "test");

  console.log("🚀 Despliegue completo del stack RWA (orden de dependencias)\n");
  console.log("   Raíz del repo:", REPO_ROOT);
  if (extraArgs.length) {
    console.log("   Args reenviados:", extraArgs.join(" "));
  }
  console.log("");

  for (let i = 0; i < DEPLOY_SCRIPTS.length; i++) {
    const name = DEPLOY_SCRIPTS[i];
    const scriptPath = path.join(testDir, name);
    console.log(`\n─── [${i + 1}/${DEPLOY_SCRIPTS.length}] ${name} ───\n`);

    try {
      execFileSync("npx", ["ts-node", scriptPath, ...extraArgs], {
        cwd: REPO_ROOT,
        stdio: "inherit",
        env: process.env,
      });
    } catch {
      console.error(`\n❌ Falló: ${name}`);
      process.exit(1);
    }
  }

  console.log("\n✨ Despliegue multi-programa completado.\n");
}

main();

#!/usr/bin/env ts-node
/**
 * Genera JWT admin usando el script oficial de la API (JWT_MERSO_SECRET en api/.env).
 * Uso: npx ts-node scripts/client/get-admin-token.ts
 */

import { execFileSync } from "child_process";
import * as path from "path";

const apiDir = path.join(__dirname, "../../api");

try {
  execFileSync("npx", ["ts-node", "scripts/generate-admin-token.ts"], {
    cwd: apiDir,
    stdio: "inherit",
    env: process.env,
  });
} catch {
  process.exit(1);
}

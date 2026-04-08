/**
 * Actualiza o añade variables en el archivo .env del proyecto (utilidad reutilizable).
 * Basado en bnpl_protocol_solana/scripts/test/utils/update-dotenv.ts.
 *
 * Uso como módulo:
 *   import { updateDotenv } from '../utils/update-dotenv';
 *   updateDotenv({ MERSO_MASTER_RWA_PROGRAM_ID: '...' }, { comment: 'deploy devnet' });
 */

import * as fs from "fs";
import * as path from "path";

const ENV_PATH = path.join(process.cwd(), ".env");

export function normalizeForEnv(name: string): string {
  return name
    .toUpperCase()
    .replace(/\s+/g, "_")
    .replace(/[^A-Z0-9_]/g, "");
}

export interface UpdateDotenvOptions {
  comment?: string;
  /** Si se pasa, cada clave en vars se guarda como PREFIX_KEY. */
  prefix?: string;
}

export function updateDotenv(
  vars: Record<string, string>,
  options?: UpdateDotenvOptions | string
): void {
  const opts: UpdateDotenvOptions =
    typeof options === "string" ? { comment: options } : options || {};
  const { comment, prefix } = opts;

  const keys = Object.keys(vars);
  if (keys.length === 0) {
    return;
  }

  const resolvedVars: Record<string, string> = {};
  for (const key of keys) {
    const envKey = prefix ? `${prefix}_${key}` : key;
    resolvedVars[envKey] = vars[key];
  }

  let envContent = "";
  if (fs.existsSync(ENV_PATH)) {
    envContent = fs.readFileSync(ENV_PATH, "utf-8");
  }

  const resolvedKeys = Object.keys(resolvedVars);
  const added: string[] = [];
  const updated: string[] = [];

  for (const envKey of resolvedKeys) {
    const value = resolvedVars[envKey];
    const regex = new RegExp(
      `^${envKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}=.*$`,
      "m"
    );
    if (envContent.match(regex)) {
      envContent = envContent.replace(regex, `${envKey}=${value}`);
      updated.push(envKey);
    } else {
      added.push(envKey);
    }
  }

  if (added.length > 0) {
    if (envContent && !envContent.endsWith("\n")) {
      envContent += "\n";
    }
    if (comment) {
      envContent += `# ${comment}\n`;
    }
    for (const envKey of added) {
      envContent += `${envKey}=${resolvedVars[envKey]}\n`;
    }
  }

  fs.writeFileSync(ENV_PATH, envContent, "utf-8");

  if (updated.length > 0 || added.length > 0) {
    console.log("\nVariables de entorno actualizadas en .env:");
    [...updated, ...added].forEach((k) => {
      const v = resolvedVars[k];
      console.log(`   ${k}=${v.length > 44 ? `${v.slice(0, 20)}...` : v}`);
    });
  }
}

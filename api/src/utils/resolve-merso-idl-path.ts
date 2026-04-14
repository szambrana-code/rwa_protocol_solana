import * as fs from "fs";
import * as path from "path";

/**
 * Raíz del paquete `api/` desde `api/src/<subdir>` o `api/dist/<subdir>`.
 */
function apiPackageRoot(fromFileDir: string): string {
  return path.join(fromFileDir, "..", "..");
}

/**
 * Resuelve un IDL RWA: `MERSO_IDL_DIR`, luego `api/idls` (versionado en repo),
 * luego `target/idl` en la raíz del monorepo (build Anchor local).
 *
 * Priorizar `api/idls` evita usar un `target/idl` viejo que desalinee cuentas
 * con el `.so` desplegado (p. ej. error Anchor 3008 en `token_program`).
 */
export function resolveMersoIdlPath(fromFileDir: string, idlBaseName: string): string {
  const dir = process.env.MERSO_IDL_DIR?.trim();
  if (dir) {
    return path.join(dir, `${idlBaseName}.json`);
  }
  const apiRoot = apiPackageRoot(fromFileDir);
  const apiIdl = path.join(apiRoot, "idls", `${idlBaseName}.json`);
  if (fs.existsSync(apiIdl)) {
    return apiIdl;
  }
  const monorepoRoot = path.join(apiRoot, "..");
  return path.join(monorepoRoot, "target", "idl", `${idlBaseName}.json`);
}

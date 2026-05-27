/**
 * Rutas de keypairs de roles para tests; respeta `RWA_ROLES_DIR` (p. ej. tras `npm run env:cluster`).
 */
import * as path from "path";

export function defaultRwaRolesDir(): string {
  return process.env.RWA_ROLES_DIR ?? path.join("wallets", "localnet", "roles");
}

/**
 * Prueba RPC usada por la API (ANCHOR_PROVIDER_URL / SOLANA_RPC_URL).
 * Uso (desde api/): npx ts-node scripts/test-rpc-connection.ts
 */

import { getConnection } from "../src/config/solana";

async function main(): Promise<void> {
  const c = getConnection();
  const rpc =
    process.env.ANCHOR_PROVIDER_URL?.trim() ||
    process.env.SOLANA_RPC_URL?.trim() ||
    "(default devnet)";
  console.log("RPC:", rpc);
  const v = await c.getVersion();
  console.log("Versión:", v["solana-core"]);
  const slot = await c.getSlot();
  console.log("Slot:", slot);
  console.log("Conexión OK.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

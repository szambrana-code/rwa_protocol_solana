/**
 * Verifica que los programas RWA estén desplegados en el cluster.
 * Lee RPC de ANCHOR_PROVIDER_URL / SOLANA_RPC_URL y los Program IDs del .env
 * (o los valores por defecto alineados con `npm run test:merso-*-rwa`).
 *
 * Uso: npm run verify:programs
 */

import * as dotenv from "dotenv";
import * as path from "path";
import { Connection, PublicKey } from "@solana/web3.js";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });

const BPF_LOADER_UPGRADEABLE = new PublicKey(
  "BPFLoaderUpgradeab1e11111111111111111111111"
);

/** Mismos defaults que en los scripts de test del package.json raíz. */
const DEFAULT_PROGRAM_IDS: Record<string, string> = {
  merso_master_rwa: "Hy8twh1kPC1VG8zZpEh3qA8hSnAR2hajGkeWXRuF4xdH",
  merso_authorization_rwa: "4Pce7HVoMp6bnaN3HRuqZxRcRyDPRQDPBbiTvMJRMa27",
  merso_limits_rwa: "Cn2ihv4aLWDwKX9Z1R3FzJj5Vh2oJx4RWLzo5PeUgxgw",
  merso_pool_rwa: "AWs9QDRPWWHXnCDNHjoZFuqudS8f7TN6tyDcNoJ2CZEc",
  merso_bnpl_rwa: "2HuQzZfPGK2fqkTyiMcVk9oxHXr1PCYBQnRBnq6nJqAh",
  merso_upfront_rwa: "FVad2nFv7uuurZ9scbapFxqweaRELgXrDXMDNWQrcRVm",
};

const ENV_PROGRAM_KEYS: Record<string, string> = {
  merso_master_rwa: "MERSO_MASTER_RWA_PROGRAM_ID",
  merso_authorization_rwa: "MERSO_AUTHORIZATION_RWA_PROGRAM_ID",
  merso_limits_rwa: "MERSO_LIMITS_RWA_PROGRAM_ID",
  merso_pool_rwa: "MERSO_POOL_RWA_PROGRAM_ID",
  merso_bnpl_rwa: "MERSO_BNPL_RWA_PROGRAM_ID",
  merso_upfront_rwa: "MERSO_UPFRONT_RWA_PROGRAM_ID",
};

function getProgramId(name: string): string {
  const envKey = ENV_PROGRAM_KEYS[name];
  const fromEnv = envKey ? process.env[envKey] : undefined;
  if (fromEnv) {
    return fromEnv;
  }
  return DEFAULT_PROGRAM_IDS[name] || "";
}

async function main() {
  const rpcUrl =
    process.env.ANCHOR_PROVIDER_URL ||
    process.env.SOLANA_RPC_URL ||
    "https://api.devnet.solana.com";
  const connection = new Connection(rpcUrl, "confirmed");

  console.log(`\n${"═".repeat(60)}`);
  console.log("Verificación de programas RWA desplegados");
  console.log("═".repeat(60));
  console.log("RPC:", rpcUrl);
  console.log("");

  const names = Object.keys(DEFAULT_PROGRAM_IDS);
  let allOk = true;

  for (const name of names) {
    const idStr = getProgramId(name);
    if (!idStr) {
      console.log(`   ⚠️  ${name}: sin Program ID configurado`);
      allOk = false;
      continue;
    }

    try {
      const pubkey = new PublicKey(idStr);
      const info = await connection.getAccountInfo(pubkey);

      if (!info) {
        console.log(`   ❌ ${name}: cuenta no encontrada`);
        console.log(`      ${idStr}`);
        allOk = false;
        continue;
      }

      if (!info.executable) {
        console.log(`   ❌ ${name}: cuenta no ejecutable`);
        console.log(`      ${idStr}`);
        allOk = false;
        continue;
      }

      const owner = info.owner.toString();
      const isBpf = owner === BPF_LOADER_UPGRADEABLE.toString();
      console.log(`   ✅ ${name}: desplegado`);
      console.log(`      ${idStr}`);
      if (!isBpf) {
        console.log(`      Owner: ${owner}`);
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.log(`   ❌ ${name}: error (${msg})`);
      console.log(`      ${idStr}`);
      allOk = false;
    }
  }

  console.log(`\n${"═".repeat(60)}`);
  if (allOk) {
    console.log("Todos los programas RWA verificados correctamente.");
  } else {
    console.log("Algunos programas no están desplegados o no son accesibles.");
    process.exitCode = 1;
  }
  console.log(`${"═".repeat(60)}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

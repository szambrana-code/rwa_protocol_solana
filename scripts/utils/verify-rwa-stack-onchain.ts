/**
 * Comprueba en RPC que los 6 programas RWA estén desplegados (ejecutables)
 * y que las PDAs globales del .env existan con el **owner** esperado.
 *
 * Uso (raíz del repo):
 *   npx ts-node scripts/utils/verify-rwa-stack-onchain.ts
 *
 * RPC: HELIUS_RPC_URL → ANCHOR_PROVIDER_URL → SOLANA_RPC_URL → devnet público
 */

import { Connection, PublicKey } from "@solana/web3.js";

import { loadEnvFileOptional } from "../test/utils/env";

loadEnvFileOptional();

const BPF_UPGRADEABLE = new PublicKey(
  "BPFLoaderUpgradeab1e11111111111111111111111"
);

function mustEnv(k: string): string {
  const v = process.env[k]?.trim();
  if (!v) {
    throw new Error(`Falta ${k} en .env`);
  }
  return v;
}

/** PDAs opcionales: si falta la clave, devuelve null (no lanza). */
function envOptional(k: string, fallbackKey?: string): string | null {
  const v = process.env[k]?.trim();
  if (v) return v;
  if (fallbackKey) {
    const fb = process.env[fallbackKey]?.trim();
    if (fb) return fb;
  }
  return null;
}

function rpcUrl(): string {
  return (
    process.env.HELIUS_RPC_URL?.trim() ||
    process.env.ANCHOR_PROVIDER_URL?.trim() ||
    process.env.SOLANA_RPC_URL?.trim() ||
    "https://api.devnet.solana.com"
  );
}

async function main(): Promise<void> {
  const url = rpcUrl();
  const conn = new Connection(url, "confirmed");

  console.log("Verificación stack RWA (programas + PDAs)");
  console.log("RPC:", url.split("?")[0] + (url.includes("?") ? "?…" : ""));
  console.log("");

  const master = new PublicKey(mustEnv("MERSO_MASTER_RWA_PROGRAM_ID"));
  const auth = new PublicKey(mustEnv("MERSO_AUTHORIZATION_RWA_PROGRAM_ID"));
  const limits = new PublicKey(mustEnv("MERSO_LIMITS_RWA_PROGRAM_ID"));
  const pool = new PublicKey(mustEnv("MERSO_POOL_RWA_PROGRAM_ID"));
  const bnpl = new PublicKey(mustEnv("MERSO_BNPL_RWA_PROGRAM_ID"));
  const upfront = new PublicKey(mustEnv("MERSO_UPFRONT_RWA_PROGRAM_ID"));

  const programs: { label: string; pk: PublicKey }[] = [
    { label: "merso_master_rwa", pk: master },
    { label: "merso_authorization_rwa", pk: auth },
    { label: "merso_limits_rwa", pk: limits },
    { label: "merso_pool_rwa", pk: pool },
    { label: "merso_bnpl_rwa", pk: bnpl },
    { label: "merso_upfront_rwa", pk: upfront },
  ];

  let okAll = true;

  for (const { label, pk } of programs) {
    const info = await conn.getAccountInfo(pk, "confirmed");
    if (!info) {
      console.log(
        `❌ Programa ${label}: cuenta inexistente (${pk.toBase58()})`
      );
      okAll = false;
      continue;
    }
    if (!info.executable) {
      console.log(`❌ Programa ${label}: no ejecutable`);
      okAll = false;
      continue;
    }
    if (!info.owner.equals(BPF_UPGRADEABLE)) {
      console.log(
        `⚠️  Programa ${label}: ejecutable pero owner ${info.owner.toBase58()} (esperado loader upgradeable)`
      );
    }
    console.log(`✅ Programa ${label}: desplegado (${pk.toBase58()})`);
  }

  console.log("");
  console.log("PDAs de estado (owner = programa correspondiente):");
  console.log("");

  type PdaRow = {
    label: string;
    addrEnv: string;
    owner: PublicKey;
    /** Se crean con add_allowed_buyer / registro customer, no en initialize. */
    optional?: boolean;
  };

  const pdaChecks: PdaRow[] = [
    {
      label: "master_state",
      addrEnv: "MERSO_MASTER_RWA_MASTER_STATE_PDA",
      owner: master,
    },
    {
      label: "roles_state",
      addrEnv: "MERSO_MASTER_RWA_ROLES_STATE_PDA",
      owner: master,
    },
    {
      label: "limits_authority",
      addrEnv: "MERSO_LIMITS_RWA_LIMITS_AUTHORITY_PDA",
      owner: limits,
    },
    {
      label: "pool_state",
      addrEnv: "MERSO_POOL_RWA_POOL_STATE_PDA",
      owner: pool,
    },
    {
      label: "bnpl_state",
      addrEnv: "MERSO_BNPL_RWA_BNPL_STATE_PDA",
      owner: bnpl,
    },
    {
      label: "upfront_state",
      addrEnv: "MERSO_UPFRONT_RWA_UPFRONT_STATE_PDA",
      owner: upfront,
    },
    {
      label: "allowed_buyer_bnpl (pool; add_allowed_buyer hacia BNPL)",
      addrEnv: "MERSO_POOL_RWA_ALLOWED_BUYER_BNPL_PDA",
      owner: pool,
      optional: true,
    },
    {
      label: "allowed_buyer_upfront (pool; add_allowed_buyer hacia upfront)",
      addrEnv: "MERSO_POOL_RWA_ALLOWED_BUYER_UPFRONT_PDA",
      owner: pool,
      optional: true,
    },
  ];

  if (process.env.MERSO_UPFRONT_RWA_TEST_CUSTOMER_PDA?.trim()) {
    pdaChecks.push({
      label: "upfront_test_customer (flujo add-customer / compra)",
      addrEnv: "MERSO_UPFRONT_RWA_TEST_CUSTOMER_PDA",
      owner: upfront,
      optional: true,
    });
  }

  for (const { label, addrEnv, owner, optional } of pdaChecks) {
    const addrStr =
      envOptional(addrEnv) ??
      (addrEnv === "MERSO_POOL_RWA_ALLOWED_BUYER_BNPL_PDA"
        ? envOptional("MERSO_POOL_RWA_ALLOWED_BUYER_PDA")
        : null);
    if (!addrStr) {
      if (optional) {
        console.log(
          `⚪ ${label}: sin ${addrEnv} en .env (añade con npm run env:sync-rwa-pdas)`
        );
        continue;
      }
      throw new Error(`Falta ${addrEnv} en .env`);
    }
    const addr = new PublicKey(addrStr);
    const info = await conn.getAccountInfo(addr, "confirmed");
    if (!info) {
      if (optional) {
        console.log(
          `⚪ ${label}: aún sin cuenta (normal hasta add_allowed_buyer / alta customer)`
        );
      } else {
        console.log(`❌ ${label}: sin cuenta (${addrStr})`);
        okAll = false;
      }
      continue;
    }
    if (info.executable) {
      console.log(`❌ ${label}: es ejecutable (no debería ser PDA de datos)`);
      okAll = false;
      continue;
    }
    if (!info.owner.equals(owner)) {
      console.log(
        `❌ ${label}: owner ${info.owner.toBase58()} ≠ esperado ${owner.toBase58()}`
      );
      okAll = false;
      continue;
    }
    console.log(
      `✅ ${label}: OK (${addrStr.slice(0, 8)}… lamports=${info.lamports})`
    );
  }

  console.log("");
  console.log(
    "merso_authorization_rwa: sin PDA de estado global (solo used_digest por mensaje)."
  );
  console.log("");
  console.log(
    okAll ? "✨ Resumen: todo correcto." : "⚠️  Hay incidencias arriba."
  );
  process.exit(okAll ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

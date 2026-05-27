#!/usr/bin/env ts-node
/**
 * Consulta RPC: pool RWA (`MERSO_POOL_RWA_*`) y/o mints BNPL permitidos para un comercio
 * con saldos SPL en las ATAs del comercio (más SOL nativo de la wallet).
 *
 * Mints permitidos (BNPL): cuentas `CustomerAllowedMint` del programa `merso_bnpl_rwa`
 * (`MERSO_BNPL_RWA_PROGRAM_ID`) filtradas por `customer_wallet` = comercio. Descubrimiento
 * on-chain vía `getProgramAccounts` (no depende de listar mints en `.env`).
 *
 * Opcional `--include-env-mints`: une mints candidatos del `.env` y marca si falta PDA
 * `customer_allowed_mint` aunque el comercio tenga ATA con saldo.
 *
 * Pool (fee vaults / PDAs): variables `MERSO_POOL_RWA_*` con pubkey, salvo `PROGRAM_ID`.
 * `--bnpl-vaults`: añade vaults de ítem por mints del `.env` (owner = `pool_state`).
 *
 * RPC: HELIUS_RPC_URL → ANCHOR_PROVIDER_URL → SOLANA_RPC_URL → api.devnet.solana.com
 *
 * Uso (raíz del monorepo):
 *   npx ts-node scripts/utils/show-pool-rwa-balances-devnet.ts
 *   npx ts-node scripts/utils/show-pool-rwa-balances-devnet.ts --merchant H4zWvh5BdVRcWKabFzmqcpnmnCQtwQYE2ECdVxsoCKFh
 *   npx ts-node scripts/utils/show-pool-rwa-balances-devnet.ts --merchant H4z… --pool --bnpl-vaults
 *   npx ts-node scripts/utils/show-pool-rwa-balances-devnet.ts --merchant H4z… --include-env-mints --json
 */

import { createHash } from "crypto";
import * as dotenv from "dotenv";
import * as path from "path";
import { Connection, PublicKey } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
} from "@solana/spl-token";

import {
  loadEnvFileOptional,
  ensureAnchorEnvDefaults,
} from "../test/utils/env";
import { customerAllowedMintPda, poolStatePda } from "../test/utils/pdas";

const ROOT = path.join(__dirname, "..", "..");

loadEnvFileOptional();
ensureAnchorEnvDefaults();
dotenv.config({ path: path.join(ROOT, "api", ".env") });
dotenv.config({ path: path.join(ROOT, ".env") });

/** Anchor 8-byte discriminator for `#[account] pub struct CustomerAllowedMint`. */
const CUSTOMER_ALLOWED_MINT_DISCRIMINATOR = createHash("sha256")
  .update("account:CustomerAllowedMint")
  .digest()
  .subarray(0, 8);

/** 8 (disc) + 32 (customer_wallet) + 32 (mint) + 1 (bump) */
const CUSTOMER_ALLOWED_MINT_DATA_LEN = 73;

function rpcUrl(): string {
  return (
    process.env.HELIUS_RPC_URL?.trim() ||
    process.env.ANCHOR_PROVIDER_URL?.trim() ||
    process.env.SOLANA_RPC_URL?.trim() ||
    "https://api.devnet.solana.com"
  );
}

function tryPubkey(s: string): PublicKey | null {
  const t = s.trim();
  if (t.length < 32 || t.length > 48) return null;
  if (!/^[1-9A-HJ-NP-Za-km-z]+$/.test(t)) return null;
  try {
    return new PublicKey(t);
  } catch {
    return null;
  }
}

function parseArgs(argv: string[]): {
  merchant?: PublicKey;
  showPool: boolean;
  bnplVaults: boolean;
  includeEnvMints: boolean;
  asJson: boolean;
} {
  const asJson = argv.includes("--json");
  const bnplVaults = argv.includes("--bnpl-vaults");
  const includeEnvMints = argv.includes("--include-env-mints");
  const showPool = argv.includes("--pool");
  const mi = argv.indexOf("--merchant");
  let merchant: PublicKey | undefined;
  if (mi >= 0) {
    const next = argv[mi + 1];
    if (!next || next.startsWith("--")) {
      throw new Error("Tras --merchant hace falta la pubkey del comercio.");
    }
    const pk = tryPubkey(next);
    if (!pk) throw new Error(`Pubkey de comercio inválida: ${next}`);
    merchant = pk;
  }
  return { merchant, showPool, bnplVaults, includeEnvMints, asJson };
}

function collectMersoPoolRwaEnvAccounts(): {
  envKey: string;
  address: PublicKey;
}[] {
  const out: { envKey: string; address: PublicKey }[] = [];
  for (const [k, v] of Object.entries(process.env)) {
    if (!k.startsWith("MERSO_POOL_RWA_")) continue;
    if (k === "MERSO_POOL_RWA_PROGRAM_ID") continue;
    if (k.endsWith("_PROGRAM_ID")) continue;
    if (!v?.trim()) continue;
    const pk = tryPubkey(v);
    if (!pk) continue;
    out.push({ envKey: k, address: pk });
  }
  return out.sort((a, b) => a.envKey.localeCompare(b.envKey));
}

function looksLikeItemMintEnvKey(key: string): boolean {
  const u = key.toUpperCase();
  if (!u.includes("MINT")) return false;
  if (u.includes("PROGRAM")) return false;
  if (u.includes("FEE_VAULT")) return false;
  if (u.includes("POOL_RWA_FEE")) return false;
  if (u.includes("TOKEN_ACCOUNT")) return false;
  return true;
}

function collectCandidateMintPubkeysFromEnv(): Map<string, string> {
  const m = new Map<string, string>();
  for (const [k, v] of Object.entries(process.env)) {
    if (!looksLikeItemMintEnvKey(k)) continue;
    if (!v?.trim()) continue;
    const pk = tryPubkey(v);
    if (!pk) continue;
    m.set(pk.toBase58(), k);
  }
  return m;
}

function formatTokenAmount(amount: bigint, decimals: number): string {
  if (decimals <= 0) return amount.toString();
  const base = 10n ** BigInt(decimals);
  const intPart = amount / base;
  const frac = (amount % base)
    .toString()
    .padStart(decimals, "0")
    .replace(/0+$/, "");
  return frac.length > 0 ? `${intPart.toString()}.${frac}` : intPart.toString();
}

function discMatches(data: Buffer): boolean {
  return data.subarray(0, 8).equals(CUSTOMER_ALLOWED_MINT_DISCRIMINATOR);
}

function parseMintFromCustomerAllowedMintData(data: Buffer): PublicKey {
  return new PublicKey(data.subarray(40, 72));
}

/**
 * Lista mints con cuenta `CustomerAllowedMint` inicializada para este comercio (BNPL).
 */
async function fetchAllowedMintsForMerchant(
  connection: Connection,
  bnplProgramId: PublicKey,
  merchant: PublicKey
): Promise<{ mint: PublicKey; pda: PublicKey }[]> {
  const res = await connection.getProgramAccounts(bnplProgramId, {
    commitment: "confirmed",
    filters: [
      { dataSize: CUSTOMER_ALLOWED_MINT_DATA_LEN },
      { memcmp: { offset: 8, bytes: merchant.toBase58() } },
    ],
  });

  const out: { mint: PublicKey; pda: PublicKey }[] = [];
  for (const { pubkey, account } of res) {
    const data = Buffer.from(account.data);
    if (data.length < CUSTOMER_ALLOWED_MINT_DATA_LEN) continue;
    if (!discMatches(data)) continue;
    const mint = parseMintFromCustomerAllowedMintData(data);
    out.push({ mint, pda: pubkey });
  }
  out.sort((a, b) => a.mint.toBase58().localeCompare(b.mint.toBase58()));
  return out;
}

async function readMerchantAtaBalance(
  connection: Connection,
  merchant: PublicKey,
  mint: PublicKey,
  tokenProgram: PublicKey
): Promise<{
  ata: PublicKey;
  exists: boolean;
  raw: bigint;
  decimals: number;
  ui: string;
}> {
  const ata = getAssociatedTokenAddressSync(
    mint,
    merchant,
    false,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  let decimalsFallback = 0;
  try {
    const mi = await getMint(connection, mint, "confirmed", tokenProgram);
    decimalsFallback = mi.decimals;
  } catch {
    /* mint inválido o RPC */
  }
  try {
    const acc = await getAccount(connection, ata, "confirmed", tokenProgram);
    const mintInfo = await getMint(connection, mint, "confirmed", tokenProgram);
    const decimals = mintInfo.decimals;
    return {
      ata,
      exists: true,
      raw: acc.amount,
      decimals,
      ui: formatTokenAmount(acc.amount, decimals),
    };
  } catch {
    return {
      ata,
      exists: false,
      raw: 0n,
      decimals: decimalsFallback,
      ui: formatTokenAmount(0n, decimalsFallback),
    };
  }
}

async function customerAllowedMintAccountExists(
  connection: Connection,
  bnplProgramId: PublicKey,
  merchant: PublicKey,
  mint: PublicKey
): Promise<boolean> {
  const pda = customerAllowedMintPda(bnplProgramId, merchant, mint);
  const info = await connection.getAccountInfo(pda, "confirmed");
  if (!info || info.data.length < CUSTOMER_ALLOWED_MINT_DATA_LEN) return false;
  const data = Buffer.from(info.data);
  return discMatches(data);
}

type SplRow = {
  kind: "spl";
  label: string;
  address: string;
  mint: string;
  decimals: number;
  amountRaw: string;
  amountUi: string;
  owner: string;
  program: "legacy" | "token2022";
};

type NativeRow = {
  kind: "native";
  label: string;
  address: string;
  lamports: string;
  solApprox: string;
  accountOwner: string;
  dataLen: number;
};

type MissingRow = { kind: "missing"; label: string; address: string };

type MintMetaRow = {
  kind: "mint_meta";
  label: string;
  address: string;
  decimals: number;
  supplyUi: string;
  program: "legacy" | "token2022";
};

type Row = SplRow | NativeRow | MissingRow | MintMetaRow;

async function classifyAccount(
  connection: Connection,
  label: string,
  address: PublicKey
): Promise<Row> {
  const info = await connection.getAccountInfo(address, "confirmed");
  if (!info) {
    return { kind: "missing", label, address: address.toBase58() };
  }

  if (info.owner.equals(TOKEN_PROGRAM_ID)) {
    try {
      const acc = await getAccount(
        connection,
        address,
        "confirmed",
        TOKEN_PROGRAM_ID
      );
      const mintInfo = await getMint(
        connection,
        acc.mint,
        "confirmed",
        TOKEN_PROGRAM_ID
      );
      const decimals = mintInfo.decimals;
      return {
        kind: "spl",
        label,
        address: address.toBase58(),
        mint: acc.mint.toBase58(),
        decimals,
        amountRaw: acc.amount.toString(),
        amountUi: formatTokenAmount(acc.amount, decimals),
        owner: acc.owner.toBase58(),
        program: "legacy",
      };
    } catch {
      try {
        const mintInfo = await getMint(
          connection,
          address,
          "confirmed",
          TOKEN_PROGRAM_ID
        );
        return {
          kind: "mint_meta",
          label,
          address: address.toBase58(),
          decimals: mintInfo.decimals,
          supplyUi: formatTokenAmount(mintInfo.supply, mintInfo.decimals),
          program: "legacy",
        };
      } catch {
        /* cae a nativo */
      }
    }
  }

  if (info.owner.equals(TOKEN_2022_PROGRAM_ID)) {
    try {
      const acc = await getAccount(
        connection,
        address,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      const mintInfo = await getMint(
        connection,
        acc.mint,
        "confirmed",
        TOKEN_2022_PROGRAM_ID
      );
      const decimals = mintInfo.decimals;
      return {
        kind: "spl",
        label,
        address: address.toBase58(),
        mint: acc.mint.toBase58(),
        decimals,
        amountRaw: acc.amount.toString(),
        amountUi: formatTokenAmount(acc.amount, decimals),
        owner: acc.owner.toBase58(),
        program: "token2022",
      };
    } catch {
      try {
        const mintInfo = await getMint(
          connection,
          address,
          "confirmed",
          TOKEN_2022_PROGRAM_ID
        );
        return {
          kind: "mint_meta",
          label,
          address: address.toBase58(),
          decimals: mintInfo.decimals,
          supplyUi: formatTokenAmount(mintInfo.supply, mintInfo.decimals),
          program: "token2022",
        };
      } catch {
        /* cae a nativo */
      }
    }
  }

  const lamports = info.lamports;
  return {
    kind: "native",
    label,
    address: address.toBase58(),
    lamports: String(lamports),
    solApprox: (lamports / 1e9).toFixed(9),
    accountOwner: info.owner.toBase58(),
    dataLen: info.data.length,
  };
}

async function buildPoolEntries(
  connection: Connection,
  bnplVaults: boolean
): Promise<{ envKey: string; address: PublicKey }[]> {
  const entries: { envKey: string; address: PublicKey }[] = [
    ...collectMersoPoolRwaEnvAccounts(),
  ];

  if (bnplVaults) {
    const poolPidStr = process.env.MERSO_POOL_RWA_PROGRAM_ID?.trim();
    if (!poolPidStr) {
      throw new Error(
        "Para --bnpl-vaults define MERSO_POOL_RWA_PROGRAM_ID en .env"
      );
    }
    const poolState = poolStatePda(new PublicKey(poolPidStr));
    const { fetchTokenProgramForMint } = await import(
      "../test/merso_upfront_rwa/common"
    );
    const mintMap = collectCandidateMintPubkeysFromEnv();
    for (const [mintStr, srcKey] of mintMap) {
      const mint = new PublicKey(mintStr);
      const tokenProgram = await fetchTokenProgramForMint(connection, mint);
      const vault = getAssociatedTokenAddressSync(
        mint,
        poolState,
        true,
        tokenProgram,
        ASSOCIATED_TOKEN_PROGRAM_ID
      );
      const label = `pool_item_vault (derivado mint←${srcKey})`;
      if (entries.some((e) => e.address.equals(vault))) continue;
      entries.push({ envKey: label, address: vault });
    }
  }
  return entries;
}

function printPoolRows(rows: Row[], url: string, bnplVaults: boolean): void {
  console.log("Saldos pool RWA (merso_pool_rwa)");
  console.log("RPC:", url.split("?")[0] + (url.includes("?") ? "?…" : ""));
  console.log(
    "Cuentas:",
    rows.length,
    bnplVaults ? "(incl. --bnpl-vaults)" : ""
  );
  console.log("");

  const spl = rows.filter((r): r is SplRow => r.kind === "spl");
  const mintMeta = rows.filter((r): r is MintMetaRow => r.kind === "mint_meta");
  const nat = rows.filter((r): r is NativeRow => r.kind === "native");
  const miss = rows.filter((r): r is MissingRow => r.kind === "missing");

  if (spl.length) {
    console.log("── ATAs SPL (saldo token) ──");
    for (const r of spl) {
      console.log(`${r.label}`);
      console.log(`  ATA:     ${r.address}`);
      console.log(`  Mint:    ${r.mint} (${r.program}, ${r.decimals} dec)`);
      console.log(`  Owner:   ${r.owner}`);
      console.log(`  Saldo:   ${r.amountUi} (raw ${r.amountRaw})`);
      console.log("");
    }
  }

  if (mintMeta.length) {
    console.log("── Cuentas mint SPL (metadatos / supply, no ATA) ──");
    for (const r of mintMeta) {
      console.log(`${r.label}`);
      console.log(`  Mint:    ${r.address} (${r.program}, ${r.decimals} dec)`);
      console.log(`  Supply:  ${r.supplyUi}`);
      console.log("");
    }
  }

  if (nat.length) {
    console.log("── Cuentas no-SPL (SOL nativo = lamports de la cuenta) ──");
    for (const r of nat) {
      console.log(`${r.label}`);
      console.log(`  Cuenta:  ${r.address}`);
      console.log(`  Owner:   ${r.accountOwner} | dataLen=${r.dataLen}`);
      console.log(`  SOL:     ${r.solApprox} (${r.lamports} lamports)`);
      console.log("");
    }
  }

  if (miss.length) {
    console.log("── Sin cuenta en cadena ──");
    for (const r of miss) {
      console.log(`${r.label}: ${r.address}`);
    }
    console.log("");
  }
}

async function main(): Promise<void> {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log(`Uso:
  npx ts-node scripts/utils/show-pool-rwa-balances-devnet.ts [--pool] [--bnpl-vaults] [--json]
    Saldos cuentas MERSO_POOL_RWA_* (+ opcional vaults ítem por mints .env).

  npx ts-node scripts/utils/show-pool-rwa-balances-devnet.ts --merchant <COMERCIO_PUBKEY> \\
    [--include-env-mints] [--pool] [--bnpl-vaults] [--json]
    Mints permitidos BNPL (on-chain) + saldo ATA del comercio por mint + SOL nativo.
    Requiere MERSO_BNPL_RWA_PROGRAM_ID en .env.

  --include-env-mints  Añade mints candidatos del .env no devueltos por getProgramAccounts
                       (marca allowed_on_chain / PDA ausente).
`);
    process.exit(0);
  }

  const { merchant, showPool, bnplVaults, includeEnvMints, asJson } = parseArgs(
    process.argv.slice(2)
  );

  const url = rpcUrl();
  const connection = new Connection(url, "confirmed");

  const wantPool = merchant ? showPool : true;
  const jsonOut: Record<string, unknown> = { rpc: url };

  if (merchant) {
    const bnplPidStr = process.env.MERSO_BNPL_RWA_PROGRAM_ID?.trim();
    if (!bnplPidStr) {
      throw new Error(
        "Con --merchant define MERSO_BNPL_RWA_PROGRAM_ID en .env para leer CustomerAllowedMint."
      );
    }
    const bnplProgramId = new PublicKey(bnplPidStr);
    const { fetchTokenProgramForMint } = await import(
      "../test/merso_upfront_rwa/common"
    );

    const onChain = await fetchAllowedMintsForMerchant(
      connection,
      bnplProgramId,
      merchant
    );
    const onChainMintStr = new Set(onChain.map((e) => e.mint.toBase58()));
    const byMint = new Map<string, { mint: PublicKey; pda: PublicKey }>();
    for (const e of onChain) {
      byMint.set(e.mint.toBase58(), e);
    }

    if (includeEnvMints) {
      for (const [mintStr] of collectCandidateMintPubkeysFromEnv()) {
        if (byMint.has(mintStr)) continue;
        const mint = new PublicKey(mintStr);
        byMint.set(mintStr, {
          mint,
          pda: customerAllowedMintPda(bnplProgramId, merchant, mint),
        });
      }
    }

    const lamports = await connection.getBalance(merchant, "confirmed");
    const merchantRows: Record<string, unknown>[] = [];

    for (const [, { mint, pda }] of [...byMint.entries()].sort((a, b) =>
      a[0].localeCompare(b[0])
    )) {
      const fromChainDiscovery = onChainMintStr.has(mint.toBase58());
      const allowedOnChain = await customerAllowedMintAccountExists(
        connection,
        bnplProgramId,
        merchant,
        mint
      );
      const tokenProgram = await fetchTokenProgramForMint(connection, mint);
      const progLabel = tokenProgram.equals(TOKEN_2022_PROGRAM_ID)
        ? "token2022"
        : "legacy";
      const bal = await readMerchantAtaBalance(
        connection,
        merchant,
        mint,
        tokenProgram
      );
      merchantRows.push({
        mint: mint.toBase58(),
        customer_allowed_mint_pda: pda.toBase58(),
        allowed_on_chain: allowedOnChain,
        source: fromChainDiscovery ? "bnpl_getProgramAccounts" : "env_probe",
        token_program: progLabel,
        merchant_ata: bal.ata.toBase58(),
        merchant_ata_exists: bal.exists,
        decimals: bal.decimals,
        balance_raw: bal.raw.toString(),
        balance_ui: bal.ui,
      });
    }

    jsonOut.merchant = {
      pubkey: merchant.toBase58(),
      native_sol_lamports: lamports,
      native_sol_approx: (lamports / 1e9).toFixed(9),
      allowed_mints: merchantRows,
    };

    if (!asJson) {
      console.log("Comercio (wallet BNPL / customer_wallet)");
      console.log("RPC:", url.split("?")[0] + (url.includes("?") ? "?…" : ""));
      console.log("Pubkey:", merchant.toBase58());
      console.log(
        "SOL nativo:",
        (lamports / 1e9).toFixed(9),
        `(${lamports} lamports)`
      );
      console.log("");
      console.log(
        "── Mints permitidos BNPL + saldo ATA del comercio (por mint) ──"
      );
      if (merchantRows.length === 0) {
        console.log(
          "(Ningún mint: getProgramAccounts vacío y sin --include-env-mints o .env sin mints.)"
        );
        console.log("");
      } else {
        for (const r of merchantRows) {
          const a = r as Record<string, string | boolean | null>;
          console.log(`Mint:          ${a.mint}`);
          console.log(`  PDA permitido: ${a.customer_allowed_mint_pda}`);
          console.log(`  Origen fila:   ${a.source}`);
          console.log(
            `  On-chain OK:   ${
              a.allowed_on_chain
                ? "sí (customer_allowed_mint)"
                : "no (solo .env o PDA no inicializado)"
            }`
          );
          console.log(`  Programa SPL:  ${a.token_program}`);
          console.log(`  ATA comercio:  ${a.merchant_ata}`);
          console.log(
            `  Saldo:         ${a.balance_ui} (raw ${a.balance_raw})${
              a.merchant_ata_exists ? "" : " — ATA inexistente"
            }`
          );
          console.log("");
        }
      }
    }
  }

  if (wantPool) {
    const entries = await buildPoolEntries(connection, bnplVaults);
    if (entries.length === 0) {
      if (!merchant) {
        console.error(
          "No hay direcciones MERSO_POOL_RWA_* en .env. Añade fee vaults / PDAs o usa --bnpl-vaults con mints en .env."
        );
        process.exit(1);
      }
      if (!asJson) {
        console.log(
          "(Sección pool omitida: no hay MERSO_POOL_RWA_* en .env y sin --bnpl-vaults.)"
        );
      }
    } else {
      const rows: Row[] = [];
      for (const { envKey, address } of entries) {
        rows.push(await classifyAccount(connection, envKey, address));
      }
      jsonOut.pool = { rows };
      if (!asJson) {
        console.log("");
        printPoolRows(rows, url, bnplVaults);
      }
    }
  }

  if (asJson) {
    console.log(JSON.stringify(jsonOut, null, 2));
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

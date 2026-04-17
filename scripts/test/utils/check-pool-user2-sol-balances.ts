/**
 * Lee balances **SOL nativo** y **WSOL** (ATA NATIVE_MINT) para el vault del pool y TEST_USER_2.
 * Útil para comprobar si hay liquidez para compras BNPL/upfront con mint WSOL.
 *
 * Uso (raíz monorepo, .env con ANCHOR_PROVIDER_URL, MERSO_POOL_RWA_POOL_STATE_PDA, TEST_USER_2_ADDRESS):
 *   npx ts-node scripts/test/utils/check-pool-user2-sol-balances.ts
 */
import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  NATIVE_MINT,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { unpackAccount } from "@solana/spl-token";
import { loadEnvFileOptional, resolveAnchorProviderUrl } from "./env";
import { poolStatePda } from "./pdas";

loadEnvFileOptional();

function mustEnv(k: string): string {
  const v = process.env[k]?.trim();
  if (!v) throw new Error(`Falta ${k} en .env`);
  return v;
}

function lamportsToSol(l: bigint): string {
  const neg = l < 0n;
  const n = neg ? -l : l;
  const unit = BigInt(LAMPORTS_PER_SOL);
  const whole = n / unit;
  const frac = n % unit;
  const fracStr = frac.toString().padStart(9, "0").replace(/0+$/, "");
  const s = fracStr ? `${whole}.${fracStr}` : `${whole}`;
  return (neg ? "-" : "") + s;
}

async function tokenAmountOrNull(
  connection: Connection,
  ata: PublicKey,
  tokenProgram: PublicKey
): Promise<{ raw: bigint; label: string } | null> {
  const info = await connection.getAccountInfo(ata, "confirmed");
  if (!info || !info.owner.equals(tokenProgram) || info.data.length < 165) {
    return null;
  }
  try {
    const u = unpackAccount(ata, info, tokenProgram);
    return { raw: BigInt(u.amount.toString()), label: "ATA existe" };
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const url = resolveAnchorProviderUrl();
  const connection = new Connection(url, "confirmed");

  const poolPid = new PublicKey(mustEnv("MERSO_POOL_RWA_PROGRAM_ID"));
  const poolStateStr = process.env.MERSO_POOL_RWA_POOL_STATE_PDA?.trim();
  const poolState = poolStateStr
    ? new PublicKey(poolStateStr)
    : poolStatePda(poolPid);
  const user2 = new PublicKey(mustEnv("TEST_USER_2_ADDRESS"));

  const poolWsolAta = getAssociatedTokenAddressSync(
    NATIVE_MINT,
    poolState,
    true,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const user2WsolAta = getAssociatedTokenAddressSync(
    NATIVE_MINT,
    user2,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const [poolNative, user2Native, poolWsol, user2Wsol] = await Promise.all([
    connection.getBalance(poolState, "confirmed"),
    connection.getBalance(user2, "confirmed"),
    tokenAmountOrNull(connection, poolWsolAta, TOKEN_PROGRAM_ID),
    tokenAmountOrNull(connection, user2WsolAta, TOKEN_PROGRAM_ID),
  ]);

  console.log("RPC:", url.replace(/\?api-key=.*/, "?api-key=***"));
  console.log("");
  console.log("Pool state PDA:", poolState.toBase58());
  console.log(
    "  SOL nativo (lamports en la PDA, solo rent):",
    poolNative,
    "≈",
    lamportsToSol(BigInt(poolNative)),
    "SOL"
  );
  console.log("  Vault WSOL (ATA pool):", poolWsolAta.toBase58());
  console.log(
    "    wrapped lamports:",
    poolWsol ? poolWsol.raw.toString() : "(sin ATA / vacía)",
    poolWsol ? `≈ ${lamportsToSol(poolWsol.raw)} SOL` : ""
  );
  console.log("");
  console.log("TEST_USER_2:", user2.toBase58());
  console.log(
    "  SOL nativo:",
    user2Native,
    "≈",
    lamportsToSol(BigInt(user2Native)),
    "SOL"
  );
  console.log("  ATA WSOL:", user2WsolAta.toBase58());
  console.log(
    "    wrapped lamports:",
    user2Wsol ? user2Wsol.raw.toString() : "(sin ATA / vacía)",
    user2Wsol ? `≈ ${lamportsToSol(user2Wsol.raw)} SOL` : ""
  );
  console.log("");
  console.log(
    "Notas: BNPL/upfront con mint WSOL exigen wrapped ≥ precio en el ATA del comprador; " +
      "el depósito BNPL mueve ~50% al vault del pool (liquidez del vault ayuda a retiros CPI)."
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Garantiza mínimos de **WSOL en el vault del pool** y **SOL + WSOL** en `TEST_USER_2_ADDRESS`
 * para flujos BNPL/upfront con mint WSOL en devnet. Transfiere desde **SIGNER_WALLET** o **ANCHOR_WALLET**
 * (típicamente el owner).
 *
 * Umbrales (override por env, valores en SOL decimales):
 *   MERSO_ENSURE_MIN_POOL_VAULT_WSOL       (default 2)
 *   MERSO_ENSURE_MIN_TEST_USER2_WSOL       (default 2)
 *   MERSO_ENSURE_MIN_TEST_USER2_NATIVE_SOL (default 0.25)
 *
 * Requiere .env raíz: ANCHOR_PROVIDER_URL, ANCHOR_WALLET, MERSO_POOL_RWA_PROGRAM_ID,
 * TEST_USER_2_ADDRESS; opcional MERSO_POOL_RWA_POOL_STATE_PDA.
 *
 * Uso (raíz monorepo):
 *   npx ts-node scripts/test/utils/ensure-devnet-pool-user2-wsol-liquidity-from-owner.ts
 */
import * as anchor from "@coral-xyz/anchor";
import { BN } from "@coral-xyz/anchor";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  NATIVE_MINT,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createSyncNativeInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
  transfer,
  unpackAccount,
} from "@solana/spl-token";
import { loadEnvFileOptional } from "./env";
import { getScriptProvider } from "./provider";
import { getMersoPoolRwaProgram } from "./program";
import { poolStatePda } from "./pdas";

loadEnvFileOptional();

function mustEnv(k: string): string {
  const v = process.env[k]?.trim();
  if (!v) throw new Error(`Falta ${k} en .env`);
  return v;
}

function envSolToLamports(k: string, defaultSol: string): bigint {
  const raw = process.env[k]?.trim() || defaultSol;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`${k} debe ser un número ≥ 0 (got ${raw})`);
  }
  return BigInt(Math.round(n * 1e9));
}

async function wrappedLamportsOrZero(
  connection: Connection,
  ata: PublicKey
): Promise<bigint> {
  const info = await connection.getAccountInfo(ata, "confirmed");
  if (!info || !info.owner.equals(TOKEN_PROGRAM_ID) || info.data.length < 165) {
    return 0n;
  }
  try {
    const u = unpackAccount(ata, info, TOKEN_PROGRAM_ID);
    return BigInt(u.amount.toString());
  } catch {
    return 0n;
  }
}

async function fundPoolVaultWsolFromOwner(params: {
  connection: Connection;
  provider: anchor.AnchorProvider;
  owner: PublicKey;
  poolState: PublicKey;
  poolTokenAccount: PublicKey;
  lamports: bigint;
}): Promise<void> {
  const { connection, provider, owner, poolState, poolTokenAccount, lamports } =
    params;
  if (lamports <= 0n) return;
  if (lamports > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Cantidad pool demasiado grande para este script");
  }
  const lam = Number(lamports);

  const pool = getMersoPoolRwaProgram(provider);
  const senderAta = getAssociatedTokenAddressSync(
    NATIVE_MINT,
    owner,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const ixs = [];
  const ataInfo = await connection.getAccountInfo(senderAta, "confirmed");
  const needCreate =
    ataInfo === null ||
    !ataInfo.owner.equals(TOKEN_PROGRAM_ID) ||
    ataInfo.data.length < 165;
  if (needCreate) {
    ixs.push(
      createAssociatedTokenAccountIdempotentInstruction(
        owner,
        senderAta,
        owner,
        NATIVE_MINT,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID
      )
    );
  }
  ixs.push(
    SystemProgram.transfer({
      fromPubkey: owner,
      toPubkey: senderAta,
      lamports: lam,
    }),
    createSyncNativeInstruction(senderAta, TOKEN_PROGRAM_ID)
  );

  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const wrapTx = new Transaction({
    feePayer: owner,
    recentBlockhash: blockhash,
  }).add(...ixs);
  const sigWrap = await provider.sendAndConfirm(wrapTx, [], {
    commitment: "confirmed",
  });
  console.log("✅ Pool: wrap WSOL en ATA del owner", sigWrap);

  const senderAfterWrap = await getAccount(
    connection,
    senderAta,
    "confirmed",
    TOKEN_PROGRAM_ID
  );
  if (senderAfterWrap.amount < BigInt(lam)) {
    throw new Error(
      `Tras wrap el ATA del owner tiene ${senderAfterWrap.amount} < ${lam} (¿saldo nativo insuficiente?)`
    );
  }

  const sigPool = await (pool.methods as any)
    .transferTokensToPool(NATIVE_MINT, new BN(lam.toString()))
    .accounts({
      sender: owner,
      poolState,
      tokenMint: NATIVE_MINT,
      tokenProgram: TOKEN_PROGRAM_ID,
      senderTokenAccount: senderAta,
      poolTokenAccount,
      systemProgram: SystemProgram.programId,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .rpc();

  const poolAfter = await getAccount(
    connection,
    poolTokenAccount,
    "confirmed",
    TOKEN_PROGRAM_ID
  );
  console.log(
    "✅ Pool: transfer_tokens_to_pool",
    sigPool,
    "| vault WSOL ahora:",
    poolAfter.amount.toString()
  );
}

async function main(): Promise<void> {
  const minPoolVault = envSolToLamports(
    "MERSO_ENSURE_MIN_POOL_VAULT_WSOL",
    "2"
  );
  const minUserWsol = envSolToLamports("MERSO_ENSURE_MIN_TEST_USER2_WSOL", "2");
  const minUserNative = envSolToLamports(
    "MERSO_ENSURE_MIN_TEST_USER2_NATIVE_SOL",
    "0.25"
  );

  const provider = await getScriptProvider();
  const connection = provider.connection;
  const owner = provider.wallet.publicKey;
  const payer = (provider.wallet as anchor.Wallet).payer;

  const poolPid = new PublicKey(mustEnv("MERSO_POOL_RWA_PROGRAM_ID"));
  const poolStateStr = process.env.MERSO_POOL_RWA_POOL_STATE_PDA?.trim();
  const poolState = poolStateStr
    ? new PublicKey(poolStateStr)
    : poolStatePda(poolPid);
  const user2 = new PublicKey(mustEnv("TEST_USER_2_ADDRESS"));

  const poolVaultAta = getAssociatedTokenAddressSync(
    NATIVE_MINT,
    poolState,
    true,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const poolWrapped = await wrappedLamportsOrZero(connection, poolVaultAta);
  const poolDelta =
    minPoolVault > poolWrapped ? minPoolVault - poolWrapped : 0n;
  console.log(
    "Pool vault WSOL:",
    poolWrapped.toString(),
    "lamports | objetivo mín:",
    minPoolVault.toString()
  );
  if (poolDelta > 0n) {
    console.log(
      "→ Aportar al vault pool:",
      poolDelta.toString(),
      "lamports (~" + Number(poolDelta) / 1e9 + " SOL)"
    );
    await fundPoolVaultWsolFromOwner({
      connection,
      provider,
      owner,
      poolState,
      poolTokenAccount: poolVaultAta,
      lamports: poolDelta,
    });
  } else {
    console.log("Pool vault WSOL: ya cumple el mínimo.");
  }

  const userNative = BigInt(await connection.getBalance(user2, "confirmed"));
  const nativeDelta =
    minUserNative > userNative ? minUserNative - userNative : 0n;
  if (nativeDelta > 0n) {
    if (nativeDelta > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("nativeDelta demasiado grande");
    }
    console.log(
      "→ TEST_USER_2: +SOL nativo",
      nativeDelta.toString(),
      "lamports"
    );
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: owner,
        toPubkey: user2,
        lamports: Number(nativeDelta),
      })
    );
    const sig = await sendAndConfirmTransaction(connection, tx, [payer], {
      commitment: "confirmed",
    });
    console.log("✅ Transferencia SOL nativo a TEST_USER_2:", sig);
  } else {
    console.log("TEST_USER_2 SOL nativo: ya ≥ mínimo.");
  }

  const userWsolAta = getAssociatedTokenAddressSync(
    NATIVE_MINT,
    user2,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  await getOrCreateAssociatedTokenAccount(
    connection,
    payer,
    NATIVE_MINT,
    user2,
    false,
    "confirmed",
    undefined,
    TOKEN_PROGRAM_ID
  );

  const userWrapped = await wrappedLamportsOrZero(connection, userWsolAta);
  const userWsolDelta =
    minUserWsol > userWrapped ? minUserWsol - userWrapped : 0n;
  console.log("TEST_USER_2 WSOL ATA:", userWsolAta.toBase58());
  console.log(
    "  wrapped actual:",
    userWrapped.toString(),
    "| objetivo mín:",
    minUserWsol.toString()
  );

  if (userWsolDelta > 0n) {
    if (userWsolDelta > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("userWsolDelta demasiado grande");
    }
    const lam = Number(userWsolDelta);
    const senderAta = getAssociatedTokenAddressSync(
      NATIVE_MINT,
      owner,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    const ixs = [];
    const ataInfo = await connection.getAccountInfo(senderAta, "confirmed");
    const needCreate =
      ataInfo === null ||
      !ataInfo.owner.equals(TOKEN_PROGRAM_ID) ||
      ataInfo.data.length < 165;
    if (needCreate) {
      ixs.push(
        createAssociatedTokenAccountIdempotentInstruction(
          owner,
          senderAta,
          owner,
          NATIVE_MINT,
          TOKEN_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID
        )
      );
    }
    ixs.push(
      SystemProgram.transfer({
        fromPubkey: owner,
        toPubkey: senderAta,
        lamports: lam,
      }),
      createSyncNativeInstruction(senderAta, TOKEN_PROGRAM_ID)
    );

    const { blockhash } = await connection.getLatestBlockhash("confirmed");
    const wrapTx = new Transaction({
      feePayer: owner,
      recentBlockhash: blockhash,
    }).add(...ixs);
    const sigWrap = await provider.sendAndConfirm(wrapTx, [], {
      commitment: "confirmed",
    });
    console.log("✅ Usuario: wrap WSOL en ATA del owner", sigWrap);

    const sigTr = await transfer(
      connection,
      payer,
      senderAta,
      userWsolAta,
      payer,
      userWsolDelta,
      [],
      { commitment: "confirmed" },
      TOKEN_PROGRAM_ID
    );
    console.log("✅ Transferencia WSOL owner → TEST_USER_2:", sigTr);
  } else {
    console.log("TEST_USER_2 WSOL: ya cumple el mínimo.");
  }

  const poolFinal = await wrappedLamportsOrZero(connection, poolVaultAta);
  const userWFinal = await wrappedLamportsOrZero(connection, userWsolAta);
  const userNFinal = BigInt(await connection.getBalance(user2, "confirmed"));
  console.log("");
  console.log("Resumen final:");
  console.log("  pool vault WSOL (lamports):", poolFinal.toString());
  console.log("  TEST_USER_2 nativo (lamports):", userNFinal.toString());
  console.log("  TEST_USER_2 WSOL (lamports):", userWFinal.toString());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

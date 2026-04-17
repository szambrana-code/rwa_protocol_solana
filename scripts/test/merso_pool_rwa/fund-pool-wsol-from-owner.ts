/**
 * Envuelve SOL nativo del firmante (SIGNER_WALLET o ANCHOR_WALLET, típ. owner) y lo transfiere
 * al **vault WSOL del pool** (ATA canónica de `pool_state` + NATIVE_MINT), vía `transfer_tokens_to_pool`.
 * Útil en devnet cuando el leg BNPL falla en el pool por liquidez baja en ese vault.
 *
 * Requiere .env raíz: ANCHOR_PROVIDER_URL, MERSO_POOL_RWA_PROGRAM_ID, ANCHOR_WALLET (owner con ≥ N SOL nativos + fee).
 *
 * Uso (raíz del monorepo):
 *   npx ts-node scripts/test/merso_pool_rwa/fund-pool-wsol-from-owner.ts [sol]
 * Default sol = 5
 */
import { SystemProgram, Transaction } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  NATIVE_MINT,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createSyncNativeInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { BN } from "@coral-xyz/anchor";
import { loadEnvFileOptional } from "../utils/env";
import { getScriptProvider } from "../utils/provider";
import { getMersoPoolRwaProgram } from "../utils/program";
import { poolStatePda } from "../utils/pdas";
import { printOperationResult } from "../utils/limit-script-print";

loadEnvFileOptional();

async function main(): Promise<void> {
  const solArg = process.argv[2]?.trim();
  const sol = solArg ? Number(solArg) : 5;
  if (!Number.isFinite(sol) || sol <= 0) {
    console.error(
      "Uso: fund-pool-wsol-from-owner.ts [sol]\n  sol: cantidad en SOL (default 5)"
    );
    process.exit(1);
  }
  const lamports = BigInt(Math.round(sol * 1e9));
  if (lamports > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Cantidad demasiado grande");
  }
  const lam = Number(lamports);

  const provider = await getScriptProvider();
  const connection = provider.connection;
  const owner = provider.wallet.publicKey;

  const pool = getMersoPoolRwaProgram(provider);
  const poolState = poolStatePda(pool.programId);
  const poolTokenAccount = getAssociatedTokenAddressSync(
    NATIVE_MINT,
    poolState,
    true,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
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
  console.log("✅ Wrap WSOL en ATA del owner:", sigWrap);

  const senderAfterWrap = await getAccount(
    connection,
    senderAta,
    "confirmed",
    TOKEN_PROGRAM_ID
  );
  if (senderAfterWrap.amount < lamports) {
    throw new Error(
      `Tras wrap el ATA del owner tiene ${senderAfterWrap.amount} < ${lamports} (¿saldo nativo insuficiente antes del wrap?)`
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
  const senderAfter = await getAccount(
    connection,
    senderAta,
    "confirmed",
    TOKEN_PROGRAM_ID
  );

  console.log("✅ transfer_tokens_to_pool (WSOL → vault pool)");
  printOperationResult("fund_pool_wsol_from_owner", sigPool, {
    owner: owner.toBase58(),
    pool_state: poolState.toBase58(),
    pool_vault_wsol: poolTokenAccount.toBase58(),
    sol,
    lamports: lam.toString(),
    wrap_tx: sigWrap,
    pool_tx: sigPool,
    sender_ata_wsol_after: senderAfter.amount.toString(),
    pool_vault_wsol_after: poolAfter.amount.toString(),
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

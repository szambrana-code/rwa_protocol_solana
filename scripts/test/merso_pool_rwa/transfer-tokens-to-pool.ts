import { PublicKey, SystemProgram } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getAccount,
} from "@solana/spl-token";
import { BN } from "@coral-xyz/anchor";
import { printOperationResult } from "../utils/limit-script-print";
import { getScriptProvider } from "../utils/provider";
import { getMersoPoolRwaProgram } from "../utils/program";
import { poolStatePda } from "../utils/pdas";

async function main(): Promise<void> {
  const [tokenMintStr, amountStr, senderTokenAccountStr, tokenProgramStr] =
    process.argv.slice(2);
  if (!tokenMintStr || !amountStr || !senderTokenAccountStr) {
    console.error(
      "Uso: transfer-tokens-to-pool.ts <token_mint> <amount_u64> <sender_token_account> [token_program]"
    );
    process.exit(1);
  }

  const tokenMint = new PublicKey(tokenMintStr);
  const amount = new BN(amountStr);
  const senderTokenAccount = new PublicKey(senderTokenAccountStr);
  const tokenProgram = new PublicKey(
    tokenProgramStr ?? TOKEN_PROGRAM_ID.toBase58()
  );

  const provider = await getScriptProvider();
  const pool = getMersoPoolRwaProgram(provider);
  const poolState = poolStatePda(pool.programId);

  const poolTokenAccount = getAssociatedTokenAddressSync(
    tokenMint,
    poolState,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const senderBefore = await getAccount(
    provider.connection,
    senderTokenAccount,
    "confirmed",
    tokenProgram
  );
  let poolBeforeAmount = 0n;
  try {
    const poolBefore = await getAccount(
      provider.connection,
      poolTokenAccount,
      "confirmed",
      tokenProgram
    );
    poolBeforeAmount = poolBefore.amount;
  } catch {
    poolBeforeAmount = 0n;
  }

  const tx = await (pool.methods as any)
    .transferTokensToPool(tokenMint, amount)
    .accounts({
      sender: provider.wallet.publicKey,
      poolState,
      tokenMint,
      tokenProgram,
      senderTokenAccount,
      poolTokenAccount,
      systemProgram: SystemProgram.programId,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .rpc();

  const senderAfter = await getAccount(
    provider.connection,
    senderTokenAccount,
    "confirmed",
    tokenProgram
  );
  const poolAfter = await getAccount(
    provider.connection,
    poolTokenAccount,
    "confirmed",
    tokenProgram
  );
  console.log("✅ transfer_tokens_to_pool OK");
  printOperationResult("transfer_tokens_to_pool", tx, {
    tokenMint: tokenMint.toBase58(),
    amount: amount.toString(10),
    senderTokenAccount: senderTokenAccount.toBase58(),
    poolTokenAccount: poolTokenAccount.toBase58(),
    senderBefore: senderBefore.amount.toString(),
    senderAfter: senderAfter.amount.toString(),
    poolBefore: poolBeforeAmount.toString(),
    poolAfter: poolAfter.amount.toString(),
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

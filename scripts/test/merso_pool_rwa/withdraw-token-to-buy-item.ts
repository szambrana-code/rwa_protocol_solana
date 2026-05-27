import { PublicKey } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getAccount,
} from "@solana/spl-token";
import { BN } from "@coral-xyz/anchor";
import { printOperationResult } from "../utils/limit-script-print";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoMasterRwaProgram,
  getMersoPoolRwaProgram,
} from "../utils/program";
import {
  allowedBuyerPda,
  masterStatePda,
  poolStatePda,
  rolesStatePda,
} from "../utils/pdas";

async function main(): Promise<void> {
  const [tokenMintStr, amountStr, buyerTokenAccountStr, tokenProgramStr] =
    process.argv.slice(2);
  if (!tokenMintStr || !amountStr || !buyerTokenAccountStr) {
    console.error(
      "Uso: withdraw-token-to-buy-item.ts <token_mint> <amount_u64> <buyer_token_account> [token_program]"
    );
    process.exit(1);
  }

  const tokenMint = new PublicKey(tokenMintStr);
  const amount = new BN(amountStr);
  const buyerTokenAccount = new PublicKey(buyerTokenAccountStr);
  const tokenProgram = new PublicKey(
    tokenProgramStr ?? TOKEN_PROGRAM_ID.toBase58()
  );

  const provider = await getScriptProvider();
  const pool = getMersoPoolRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const poolState = poolStatePda(pool.programId);
  const allowedBuyer = allowedBuyerPda(
    pool.programId,
    poolState,
    provider.wallet.publicKey
  );
  const poolTokenAccount = getAssociatedTokenAddressSync(
    tokenMint,
    poolState,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const buyerBefore = await getAccount(
    provider.connection,
    buyerTokenAccount,
    "confirmed",
    tokenProgram
  );
  const poolBefore = await getAccount(
    provider.connection,
    poolTokenAccount,
    "confirmed",
    tokenProgram
  );

  const tx = await (pool.methods as any)
    .withdrawTokenToBuyItem(tokenMint, amount)
    .accounts({
      buyer: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      poolState,
      allowedBuyer,
      tokenMint,
      tokenProgram,
      poolTokenAccount,
      buyerTokenAccount,
      poolStateSigner: poolState,
    })
    .rpc();

  const buyerAfter = await getAccount(
    provider.connection,
    buyerTokenAccount,
    "confirmed",
    tokenProgram
  );
  const poolAfter = await getAccount(
    provider.connection,
    poolTokenAccount,
    "confirmed",
    tokenProgram
  );
  console.log("✅ withdraw_token_to_buy_item OK");
  printOperationResult("withdraw_token_to_buy_item", tx, {
    tokenMint: tokenMint.toBase58(),
    amount: amount.toString(10),
    allowedBuyer: allowedBuyer.toBase58(),
    buyerTokenAccount: buyerTokenAccount.toBase58(),
    poolTokenAccount: poolTokenAccount.toBase58(),
    buyerBefore: buyerBefore.amount.toString(),
    buyerAfter: buyerAfter.amount.toString(),
    poolBefore: poolBefore.amount.toString(),
    poolAfter: poolAfter.amount.toString(),
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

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
import { masterStatePda, poolStatePda, rolesStatePda } from "../utils/pdas";

async function main(): Promise<void> {
  const [tokenMintStr, amountStr, ownerTokenAccountStr, tokenProgramStr] =
    process.argv.slice(2);
  if (!tokenMintStr || !amountStr || !ownerTokenAccountStr) {
    console.error(
      "Uso: withdraw-token.ts <token_mint> <amount_u64> <owner_token_account> [token_program]"
    );
    process.exit(1);
  }

  const tokenMint = new PublicKey(tokenMintStr);
  const amount = new BN(amountStr);
  const ownerTokenAccount = new PublicKey(ownerTokenAccountStr);
  const tokenProgram = new PublicKey(
    tokenProgramStr ?? TOKEN_PROGRAM_ID.toBase58()
  );

  const provider = await getScriptProvider();
  const pool = getMersoPoolRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const poolState = poolStatePda(pool.programId);
  const poolTokenAccount = getAssociatedTokenAddressSync(
    tokenMint,
    poolState,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const ownerBefore = await getAccount(
    provider.connection,
    ownerTokenAccount,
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
    .withdrawToken(tokenMint, amount)
    .accounts({
      owner: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      poolState,
      tokenMint,
      tokenProgram,
      poolTokenAccount,
      ownerTokenAccount,
      poolStateSigner: poolState,
    })
    .rpc();

  const ownerAfter = await getAccount(
    provider.connection,
    ownerTokenAccount,
    "confirmed",
    tokenProgram
  );
  const poolAfter = await getAccount(
    provider.connection,
    poolTokenAccount,
    "confirmed",
    tokenProgram
  );
  console.log("✅ withdraw_token OK");
  printOperationResult("withdraw_token", tx, {
    tokenMint: tokenMint.toBase58(),
    amount: amount.toString(10),
    ownerTokenAccount: ownerTokenAccount.toBase58(),
    poolTokenAccount: poolTokenAccount.toBase58(),
    ownerBefore: ownerBefore.amount.toString(),
    ownerAfter: ownerAfter.amount.toString(),
    poolBefore: poolBefore.amount.toString(),
    poolAfter: poolAfter.amount.toString(),
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

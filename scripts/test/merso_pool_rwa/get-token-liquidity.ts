import { PublicKey } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getAccount,
} from "@solana/spl-token";
import { printOperationResult } from "../utils/limit-script-print";
import { getScriptProvider } from "../utils/provider";
import { getMersoPoolRwaProgram } from "../utils/program";
import { poolStatePda } from "../utils/pdas";

async function main(): Promise<void> {
  const [tokenMintStr, poolTokenAccountStr, tokenProgramStr] =
    process.argv.slice(2);
  if (!tokenMintStr) {
    console.error(
      "Uso: get-token-liquidity.ts <token_mint> [pool_token_account] [token_program]"
    );
    process.exit(1);
  }

  const tokenMint = new PublicKey(tokenMintStr);
  const tokenProgram = new PublicKey(
    tokenProgramStr ?? TOKEN_PROGRAM_ID.toBase58()
  );

  const provider = await getScriptProvider();
  const pool = getMersoPoolRwaProgram(provider);
  const poolState = poolStatePda(pool.programId);
  const poolTokenAccount = poolTokenAccountStr
    ? new PublicKey(poolTokenAccountStr)
    : getAssociatedTokenAddressSync(
        tokenMint,
        poolState,
        true,
        tokenProgram,
        ASSOCIATED_TOKEN_PROGRAM_ID
      );

  const tx = await (pool.methods as any)
    .getTokenLiquidity()
    .accounts({
      reader: provider.wallet.publicKey,
      poolState,
      tokenMint,
      tokenProgram,
      poolTokenAccount,
    })
    .rpc();

  const vault = await getAccount(
    provider.connection,
    poolTokenAccount,
    "confirmed",
    tokenProgram
  );
  console.log("✅ get_token_liquidity OK");
  printOperationResult("get_token_liquidity", tx, {
    poolState: poolState.toBase58(),
    tokenMint: tokenMint.toBase58(),
    poolTokenAccount: poolTokenAccount.toBase58(),
    liquidity: vault.amount.toString(),
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

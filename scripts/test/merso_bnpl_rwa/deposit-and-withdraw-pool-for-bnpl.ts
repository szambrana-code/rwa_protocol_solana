import { PublicKey, SystemProgram } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoBnplRwaProgram,
  getMersoMasterRwaProgram,
  getMersoPoolRwaProgram,
} from "../utils/program";
import { allowedBuyerPda } from "../utils/pdas";
import { bn, deriveBnplContext, deriveTokenAccounts, parseU64 } from "./common";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const [customerStr, itemIdStr, userStr, itemMintStr] = process.argv.slice(2);
  if (!customerStr || !itemIdStr || !userStr || !itemMintStr) {
    console.error(
      "Uso: deposit-and-withdraw-pool-for-bnpl.ts <customer_wallet> <item_id> <user_wallet> <item_token_mint>"
    );
    process.exit(1);
  }
  const customer = new PublicKey(customerStr);
  const itemId = parseU64("item_id", itemIdStr);
  const user = new PublicKey(userStr);
  const itemMint = new PublicKey(itemMintStr);

  const provider = await getScriptProvider();
  const bnpl = getMersoBnplRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const pool = getMersoPoolRwaProgram(provider);
  const limitsProgramId = new PublicKey(
    process.env.MERSO_LIMITS_RWA_PROGRAM_ID as string
  );
  const c = deriveBnplContext({
    bnplProgramId: bnpl.programId,
    masterProgramId: master.programId,
    limitsProgramId,
    poolProgramId: pool.programId,
    customerWallet: customer,
    userWallet: user,
    itemMint,
    itemId,
  });
  const t = deriveTokenAccounts({
    tokenMint: itemMint,
    user,
    customer,
    bnplState: c.bnplState,
    poolState: c.poolState,
    tokenProgram: TOKEN_PROGRAM_ID,
  });

  const feePayer = provider.wallet.publicKey;
  const tx = await (bnpl.methods as any)
    .depositAndWithdrawPoolForBnpl(customer, bn(itemId))
    .accounts({
      bnpl: {
        user,
        feePayer,
        loan: c.loan,
        mersoMasterProgram: master.programId,
        masterState: c.masterState,
        rolesState: c.rolesState,
        bnplState: c.bnplState,
        customerConfig: c.customerConfigBnpl,
      },
      pool: {
        feePayer,
        bnplState: c.bnplState,
        poolProgram: pool.programId,
        poolState: c.poolState,
        allowedBuyer: allowedBuyerPda(pool.programId, c.poolState, c.bnplState),
        tokenMint: itemMint,
        tokenProgram: t.tokenProgram,
        userTokenAccount: t.userTokenAccount,
        poolTokenAccount: t.poolTokenAccount,
        bnplTokenAccount: t.bnplTokenAccount,
        systemProgram: SystemProgram.programId,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      },
    })
    .rpc();

  console.log("✅ deposit_and_withdraw_pool_for_bnpl OK");
  printOperationResult("deposit_and_withdraw_pool_for_bnpl", tx, {
    loan: c.loan.toBase58(),
    poolTokenAccount: t.poolTokenAccount.toBase58(),
    bnplTokenAccount: t.bnplTokenAccount.toBase58(),
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

import { PublicKey, SystemProgram } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoBnplRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import { bn, deriveBnplContext, deriveTokenAccounts, parseU64 } from "./common";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const [customerStr, itemIdStr, userStr, itemMintStr] = process.argv.slice(2);
  if (!customerStr || !itemIdStr || !userStr || !itemMintStr) {
    console.error(
      "Uso: forward-bnpl-pool-payout-to-merchant.ts <customer_wallet> <item_id> <user_wallet> <item_token_mint>"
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
  const limitsProgramId = new PublicKey(
    process.env.MERSO_LIMITS_RWA_PROGRAM_ID as string
  );
  const poolProgramId = new PublicKey(
    process.env.MERSO_POOL_RWA_PROGRAM_ID as string
  );
  const c = deriveBnplContext({
    bnplProgramId: bnpl.programId,
    masterProgramId: master.programId,
    limitsProgramId,
    poolProgramId,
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

  const tx = await (bnpl.methods as any)
    .forwardBnplPoolPayoutToMerchant(customer, bn(itemId))
    .accounts({
      user,
      feePayer: provider.wallet.publicKey,
      loan: c.loan,
      customer,
      bnplState: c.bnplState,
      customerConfig: c.customerConfigBnpl,
      delegate: c.bnplState,
      tokenMint: itemMint,
      tokenProgram: t.tokenProgram,
      bnplTokenAccount: t.bnplTokenAccount,
      userTokenAccount: t.userTokenAccount,
      customerTokenAccount: t.customerTokenAccount,
      systemProgram: SystemProgram.programId,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .rpc();

  console.log("✅ forward_bnpl_pool_payout_to_merchant OK");
  printOperationResult("forward_bnpl_pool_payout_to_merchant", tx, {
    loan: c.loan.toBase58(),
    customerTokenAccount: t.customerTokenAccount.toBase58(),
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

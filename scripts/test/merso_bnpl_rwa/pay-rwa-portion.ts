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
import { bn, deriveBnplContext, deriveTokenAccounts, parseU64 } from "./common";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const [customerStr, itemIdStr, userStr, itemMintStr] = process.argv.slice(2);
  if (!customerStr || !itemIdStr || !userStr || !itemMintStr) {
    console.error(
      "Uso: pay-rwa-portion.ts <customer_wallet> <item_id> <user_wallet> <item_token_mint>"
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

  const tx = await (bnpl.methods as any)
    .payRwaPortion(customer, bn(itemId), itemMint)
    .accounts({
      user,
      mersoMasterProgram: master.programId,
      masterState: c.masterState,
      rolesState: c.rolesState,
      bnplState: c.bnplState,
      loan: c.loan,
      customerAllowedMint: c.customerAllowedMint,
      limitsProgram: limitsProgramId,
      poolProgram: pool.programId,
      poolState: c.poolState,
      bnplCustomerRelation: c.bnplCustomerRelation,
      userCustomerConfig: c.userCustomerConfig,
      tokenMint: itemMint,
      tokenProgram: t.tokenProgram,
      userTokenAccount: t.userTokenAccount,
      poolTokenAccount: t.poolTokenAccount,
      systemProgram: SystemProgram.programId,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .rpc();

  const loan = await (bnpl.account as any).bnplLoan.fetch(c.loan);
  console.log("✅ pay_rwa_portion OK");
  printOperationResult("pay_rwa_portion", tx, {
    loan: c.loan.toBase58(),
    cuenta: loan,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

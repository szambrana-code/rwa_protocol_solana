import * as anchor from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { printOperationResult } from "../utils/limit-script-print";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoLimitsRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import {
  customerConfigPda,
  masterStatePda,
  rolesStatePda,
} from "../utils/pdas";

async function main(): Promise<void> {
  const [customerStr, limitStr] = process.argv.slice(2);
  if (!customerStr || !limitStr) {
    console.error(
      "Uso: modify-customer-daily-loans-limit.ts <customer_wallet> <new_limit>"
    );
    process.exit(1);
  }
  const customer = new PublicKey(customerStr);

  const provider = await getScriptProvider();
  const limits = getMersoLimitsRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);

  const pda = customerConfigPda(limits.programId, customer);

  const tx = await (limits.methods as any)
    .modifyCustomerDailyLoansLimit(customer, new anchor.BN(limitStr))
    .accounts({
      signer: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      customerConfig: pda,
    })
    .rpc();

  const cfg = await (limits.account as any).customerConfig.fetch(pda);
  console.log("✅ modify_customer_daily_loans_limit OK");
  printOperationResult("modify_customer_daily_loans_limit", tx, {
    customerConfig: pda.toBase58(),
    cuenta: cfg,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

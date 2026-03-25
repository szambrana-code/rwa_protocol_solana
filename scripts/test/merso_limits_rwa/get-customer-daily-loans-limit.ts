import { PublicKey } from "@solana/web3.js";
import { printOperationResult } from "../utils/limit-script-print";
import { getScriptProvider } from "../utils/provider";
import { getMersoLimitsRwaProgram } from "../utils/program";
import { customerConfigPda } from "../utils/pdas";

async function main(): Promise<void> {
  const [customerStr] = process.argv.slice(2);
  if (!customerStr) {
    console.error("Uso: get-customer-daily-loans-limit.ts <customer_wallet>");
    process.exit(1);
  }
  const customer = new PublicKey(customerStr);
  const provider = await getScriptProvider();
  const limits = getMersoLimitsRwaProgram(provider);

  const pda = customerConfigPda(limits.programId, customer);

  const tx = await (limits.methods as any)
    .getCustomerDailyLoansLimit(customer)
    .accounts({ customerConfig: pda })
    .rpc();

  const acc = await (limits.account as any).customerConfig.fetch(pda);
  console.log("✅ get_customer_daily_loans_limit OK");
  printOperationResult("get_customer_daily_loans_limit", tx, {
    customerConfig: pda.toBase58(),
    valorLeido: Number(acc.customerMaxDailyLoans),
    cuenta: acc,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

import { PublicKey } from "@solana/web3.js";
import { printOperationResult } from "../utils/limit-script-print";
import { getScriptProvider } from "../utils/provider";
import { getMersoLimitsRwaProgram } from "../utils/program";
import { userCustomerConfigPda } from "../utils/pdas";

async function main(): Promise<void> {
  const [userStr, customerStr] = process.argv.slice(2);
  if (!userStr || !customerStr) {
    console.error(
      "Uso: get-user-loans-limit-for-customer.ts <user> <customer_wallet>"
    );
    process.exit(1);
  }
  const user = new PublicKey(userStr);
  const customer = new PublicKey(customerStr);
  const provider = await getScriptProvider();
  const limits = getMersoLimitsRwaProgram(provider);

  const pda = userCustomerConfigPda(limits.programId, customer, user);

  const tx = await (limits.methods as any)
    .getUserLoansLimitForCustomer(user, customer)
    .accounts({
      userCustomerConfig: pda,
    })
    .rpc();

  const acc = await (limits.account as any).userCustomerConfig.fetch(pda);
  console.log("✅ get_user_loans_limit_for_customer OK");
  printOperationResult("get_user_loans_limit_for_customer", tx, {
    userCustomerConfig: pda.toBase58(),
    valorLeido: Number(acc.specificUserLoans),
    cuenta: acc,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

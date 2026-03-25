import { PublicKey } from "@solana/web3.js";
import { printOperationResult } from "../utils/limit-script-print";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoLimitsRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import {
  bnplCustomerRelationPda,
  masterStatePda,
  rolesStatePda,
  userCustomerConfigPda,
} from "../utils/pdas";

async function main(): Promise<void> {
  const [mersoBnplStr, userStr, customerStr] = process.argv.slice(2);
  if (!mersoBnplStr || !userStr || !customerStr) {
    console.error(
      "Uso: subtract-loan-from-user.ts <merso_bnpl> <user> <customer_wallet>"
    );
    process.exit(1);
  }
  const mersoBnpl = new PublicKey(mersoBnplStr);
  const user = new PublicKey(userStr);
  const customer = new PublicKey(customerStr);

  const provider = await getScriptProvider();
  const limits = getMersoLimitsRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);

  const relation = bnplCustomerRelationPda(
    limits.programId,
    mersoBnpl,
    customer
  );
  const userConfig = userCustomerConfigPda(limits.programId, customer, user);

  const tx = await (limits.methods as any)
    .subtractLoanFromUser(mersoBnpl, user, customer)
    .accounts({
      signer: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      bnplCustomerRelation: relation,
      userCustomerConfig: userConfig,
    })
    .rpc();

  const ucfg = await (limits.account as any).userCustomerConfig.fetch(
    userConfig
  );
  console.log("✅ subtract_loan_from_user OK");
  printOperationResult("subtract_loan_from_user", tx, {
    userCustomerConfig: userConfig.toBase58(),
    cuenta: ucfg,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

import { PublicKey, SystemProgram } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoLimitsRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import { printOperationResult } from "../utils/limit-script-print";
import {
  bnplCustomerRelationPda,
  customerConfigPda,
  masterStatePda,
  rolesStatePda,
  userCustomerConfigPda,
} from "../utils/pdas";

async function main(): Promise<void> {
  const [mersoBnplStr, customerStr, userStr] = process.argv.slice(2);
  if (!mersoBnplStr || !customerStr || !userStr) {
    console.error("Uso: add-new-loan.ts <merso_bnpl> <customer_wallet> <user>");
    process.exit(1);
  }
  const mersoBnpl = new PublicKey(mersoBnplStr);
  const customer = new PublicKey(customerStr);
  const user = new PublicKey(userStr);

  const provider = await getScriptProvider();
  const limits = getMersoLimitsRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);

  const relation = bnplCustomerRelationPda(
    limits.programId,
    mersoBnpl,
    customer
  );
  const customerConfig = customerConfigPda(limits.programId, customer);
  const userConfig = userCustomerConfigPda(limits.programId, customer, user);

  const tx = await (limits.methods as any)
    .addNewLoan(mersoBnpl, customer, user)
    .accounts({
      signer: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      bnplCustomerRelation: relation,
      customerConfig,
      userCustomerConfig: userConfig,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  const cfg = await (limits.account as any).customerConfig.fetch(
    customerConfig
  );
  const ucfg = await (limits.account as any).userCustomerConfig.fetch(
    userConfig
  );
  console.log("✅ add_new_loan OK");
  printOperationResult("add_new_loan", tx, {
    customerConfig: customerConfig.toBase58(),
    userCustomerConfig: userConfig.toBase58(),
    customerConfigCuenta: cfg,
    userCustomerConfigCuenta: ucfg,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

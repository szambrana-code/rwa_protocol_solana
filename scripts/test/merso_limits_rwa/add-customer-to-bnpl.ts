import { PublicKey, SystemProgram } from "@solana/web3.js";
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
} from "../utils/pdas";

async function main(): Promise<void> {
  const [mersoBnplStr, customerStr] = process.argv.slice(2);
  if (!mersoBnplStr || !customerStr) {
    console.error(
      "Uso: add-customer-to-bnpl.ts <merso_bnpl> <customer_wallet>"
    );
    process.exit(1);
  }
  const mersoBnpl = new PublicKey(mersoBnplStr);
  const customer = new PublicKey(customerStr);

  const provider = await getScriptProvider();
  const limits = getMersoLimitsRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);

  const relation = bnplCustomerRelationPda(
    limits.programId,
    mersoBnpl,
    customer
  );
  const tx = await (limits.methods as any)
    .addCustomerToBnpl(mersoBnpl, customer)
    .accounts({
      signer: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      bnplCustomerRelation: relation,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  const relData = await (limits.account as any).bnplCustomerRelation.fetch(
    relation
  );
  console.log("✅ add_customer_to_bnpl OK");
  printOperationResult("add_customer_to_bnpl", tx, {
    bnplCustomerRelation: relation.toBase58(),
    cuenta: relData,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

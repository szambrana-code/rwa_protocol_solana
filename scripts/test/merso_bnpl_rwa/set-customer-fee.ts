import { PublicKey, SystemProgram } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoBnplRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import {
  bnplStatePda,
  customerConfigPda,
  masterStatePda,
  rolesStatePda,
} from "../utils/pdas";
import { parseU16 } from "./common";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const [customerStr, feeBpsStr] = process.argv.slice(2);
  if (!customerStr || !feeBpsStr) {
    console.error("Uso: set-customer-fee.ts <customer_wallet> <fee_bps_1000>");
    process.exit(1);
  }
  const customer = new PublicKey(customerStr);
  const feeBps = parseU16("fee_bps_1000", feeBpsStr);

  const provider = await getScriptProvider();
  const bnpl = getMersoBnplRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const customerConfig = customerConfigPda(bnpl.programId, customer);

  const tx = await (bnpl.methods as any)
    .setCustomerFee(customer, feeBps)
    .accounts({
      authority: provider.wallet.publicKey,
      mersoMasterProgram: new PublicKey(master.programId),
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      bnplState: bnplStatePda(bnpl.programId),
      customerConfig,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  const cfg = await (bnpl.account as any).customerConfig.fetch(customerConfig);
  console.log("✅ set_customer_fee OK");
  printOperationResult("set_customer_fee", tx, {
    customer: customer.toBase58(),
    feeBps1000: feeBps,
    customerConfig: customerConfig.toBase58(),
    cuenta: cfg,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

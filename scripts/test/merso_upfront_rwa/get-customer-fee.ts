/**
 * Cliente: `get_customer_fee` (merso_upfront_rwa) — lectura tipo view (evento + msg).
 *
 * Uso:
 *   npx ts-node scripts/test/merso_upfront_rwa/get-customer-fee.ts <customer_wallet>
 */
import { PublicKey } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoMasterRwaProgram,
  getMersoUpfrontRwaProgram,
} from "../utils/program";
import { upfrontPdas } from "./common";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const [cwStr] = process.argv.slice(2);
  if (!cwStr) {
    console.error(
      "Uso: npx ts-node scripts/test/merso_upfront_rwa/get-customer-fee.ts <customer_wallet>"
    );
    process.exit(1);
  }
  const customerWallet = new PublicKey(cwStr);

  const provider = await getScriptProvider();
  const upfront = getMersoUpfrontRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const pdas = upfrontPdas({
    upfrontProgramId: upfront.programId,
    masterProgramId: master.programId,
    customerWallet,
  });

  const tx = await (upfront.methods as any)
    .getCustomerFee(customerWallet)
    .accounts({ customer: pdas.customer })
    .rpc();

  const c = await (upfront.account as any).upfrontCustomer.fetch(pdas.customer);
  console.log("✅ get_customer_fee OK (ver logs / evento CustomerFeeRead)");
  printOperationResult("get_customer_fee", tx, {
    customerWallet: customerWallet.toBase58(),
    feeBps1000OnChain: c.feeBps1000,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

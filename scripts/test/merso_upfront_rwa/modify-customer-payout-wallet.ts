/**
 * Cliente: `modify_customer_payout_wallet` (merso_upfront_rwa).
 *
 * Uso:
 *   npx ts-node scripts/test/merso_upfront_rwa/modify-customer-payout-wallet.ts <customer_wallet> <new_payout_wallet>
 */
import { PublicKey } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoMasterRwaProgram,
  getMersoUpfrontRwaProgram,
} from "../utils/program";
import { upfrontPdas } from "./common";
import { printOperationResult } from "../utils/limit-script-print";

function usage(): void {
  console.error(
    "Uso: npx ts-node scripts/test/merso_upfront_rwa/modify-customer-payout-wallet.ts <customer_wallet> <new_payout_wallet>"
  );
}

async function main(): Promise<void> {
  const [cwStr, payoutStr] = process.argv.slice(2);
  if (!cwStr || !payoutStr) {
    usage();
    process.exit(1);
  }
  const customerWallet = new PublicKey(cwStr);
  const newPayout = new PublicKey(payoutStr);

  const provider = await getScriptProvider();
  const upfront = getMersoUpfrontRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const pdas = upfrontPdas({
    upfrontProgramId: upfront.programId,
    masterProgramId: master.programId,
    customerWallet,
  });

  const tx = await (upfront.methods as any)
    .modifyCustomerPayoutWallet(customerWallet, newPayout)
    .accounts({
      authority: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: pdas.masterState,
      rolesState: pdas.rolesState,
      upfrontState: pdas.upfrontState,
      customer: pdas.customer,
    })
    .rpc();

  const c = await (upfront.account as any).upfrontCustomer.fetch(pdas.customer);
  console.log("✅ modify_customer_payout_wallet OK");
  printOperationResult("modify_customer_payout_wallet", tx, {
    customerWallet: customerWallet.toBase58(),
    newPayoutWallet: newPayout.toBase58(),
    cuenta: c,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Cliente: `add_new_customer` (merso_upfront_rwa).
 *
 * Uso:
 *   npx ts-node scripts/test/merso_upfront_rwa/add-new-customer.ts <customer_wallet> <fee_bps_1000>
 *
 * Firmante: owner/admin del master (SIGNER_WALLET / ANCHOR_WALLET).
 */
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoMasterRwaProgram,
  getMersoUpfrontRwaProgram,
} from "../utils/program";
import { parseFeeBps1000, upfrontPdas } from "./common";
import { printOperationResult } from "../utils/limit-script-print";

function usage(): void {
  console.error(
    "Uso: npx ts-node scripts/test/merso_upfront_rwa/add-new-customer.ts <customer_wallet> <fee_bps_1000>"
  );
}

async function main(): Promise<void> {
  const [cwStr, feeStr] = process.argv.slice(2);
  if (!cwStr || !feeStr) {
    usage();
    process.exit(1);
  }
  const customerWallet = new PublicKey(cwStr);
  const feeBps = parseFeeBps1000("fee_bps_1000", feeStr);

  const provider = await getScriptProvider();
  const upfront = getMersoUpfrontRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const pdas = upfrontPdas({
    upfrontProgramId: upfront.programId,
    masterProgramId: master.programId,
    customerWallet,
  });

  const tx = await (upfront.methods as any)
    .addNewCustomer(customerWallet, feeBps)
    .accounts({
      authority: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: pdas.masterState,
      rolesState: pdas.rolesState,
      upfrontState: pdas.upfrontState,
      customer: pdas.customer,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  const c = await (upfront.account as any).upfrontCustomer.fetch(pdas.customer);
  console.log("✅ add_new_customer OK");
  printOperationResult("add_new_customer", tx, {
    customerWallet: customerWallet.toBase58(),
    customerPda: pdas.customer.toBase58(),
    cuenta: c,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

import { PublicKey } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoBnplRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import { bn, deriveBnplContext, parseU64 } from "./common";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const [customerStr, borrowerStr, itemIdStr, itemMintStr] =
    process.argv.slice(2);
  if (!customerStr || !borrowerStr || !itemIdStr || !itemMintStr) {
    console.error(
      "Uso: add-unpayment-rwa.ts <customer_wallet> <borrower_wallet> <item_id> <item_token_mint>"
    );
    process.exit(1);
  }
  const customer = new PublicKey(customerStr);
  const borrower = new PublicKey(borrowerStr);
  const itemId = parseU64("item_id", itemIdStr);
  const itemMint = new PublicKey(itemMintStr);

  const provider = await getScriptProvider();
  const bnpl = getMersoBnplRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const limitsProgramId = new PublicKey(
    process.env.MERSO_LIMITS_RWA_PROGRAM_ID as string
  );
  const poolProgramId = new PublicKey(
    process.env.MERSO_POOL_RWA_PROGRAM_ID as string
  );
  const c = deriveBnplContext({
    bnplProgramId: bnpl.programId,
    masterProgramId: master.programId,
    limitsProgramId,
    poolProgramId,
    customerWallet: customer,
    userWallet: borrower,
    itemMint,
    itemId,
  });

  const tx = await (bnpl.methods as any)
    .addUnpaymentRwa(customer, borrower, bn(itemId))
    .accounts({
      feePayer: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: c.masterState,
      rolesState: c.rolesState,
      bnplState: c.bnplState,
      loan: c.loan,
      limitsProgram: limitsProgramId,
      bnplCustomerRelation: c.bnplCustomerRelation,
      userCustomerConfig: c.userCustomerConfig,
    })
    .rpc();

  const loan = await (bnpl.account as any).bnplLoan.fetch(c.loan);
  console.log("✅ add_unpayment_rwa OK");
  printOperationResult("add_unpayment_rwa", tx, {
    loan: c.loan.toBase58(),
    cuenta: loan,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

import { PublicKey, SystemProgram } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoBnplRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import {
  bnplStatePda,
  customerAllowedMintPda,
  customerConfigPda,
  masterStatePda,
  rolesStatePda,
} from "../utils/pdas";
import { pickMethod } from "./common";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const [customerStr, mintStr] = process.argv.slice(2);
  if (!customerStr || !mintStr) {
    console.error("Uso: add-customer-allowed-mint.ts <customer_wallet> <mint>");
    process.exit(1);
  }
  const customer = new PublicKey(customerStr);
  const mint = new PublicKey(mintStr);

  const provider = await getScriptProvider();
  const bnpl = getMersoBnplRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const isLegacy = Boolean((bnpl.methods as any).addAllowedItemMint);
  const method = pickMethod(
    bnpl,
    "addCustomerAllowedMint",
    "addAllowedItemMint"
  );
  const args = isLegacy ? [mint] : [customer, mint];

  const tx = await method(...args)
    .accounts({
      authority: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      bnplState: bnplStatePda(bnpl.programId),
      registeredCustomer: customerConfigPda(bnpl.programId, customer),
      mintAccount: mint,
      allowedItemMint: customerAllowedMintPda(bnpl.programId, customer, mint),
      customerAllowedMint: customerAllowedMintPda(
        bnpl.programId,
        customer,
        mint
      ),
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  console.log("✅ add_customer_allowed_mint OK");
  printOperationResult("add_customer_allowed_mint", tx, {
    customer: customer.toBase58(),
    mint: mint.toBase58(),
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

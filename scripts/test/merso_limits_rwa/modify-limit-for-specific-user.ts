import * as anchor from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { printOperationResult } from "../utils/limit-script-print";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoLimitsRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import {
  masterStatePda,
  rolesStatePda,
  userCustomerConfigPda,
} from "../utils/pdas";

async function main(): Promise<void> {
  const [userStr, customerStr, limitStr] = process.argv.slice(2);
  if (!userStr || !customerStr || !limitStr) {
    console.error(
      "Uso: modify-limit-for-specific-user.ts <user> <customer_wallet> <new_limit>"
    );
    process.exit(1);
  }
  const user = new PublicKey(userStr);
  const customer = new PublicKey(customerStr);

  const provider = await getScriptProvider();
  const limits = getMersoLimitsRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);

  const pda = userCustomerConfigPda(limits.programId, customer, user);

  const tx = await (limits.methods as any)
    .modifyLimitForSpecificUser(user, customer, new anchor.BN(limitStr))
    .accounts({
      signer: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      userCustomerConfig: pda,
    })
    .rpc();

  const ucfg = await (limits.account as any).userCustomerConfig.fetch(pda);
  console.log("✅ modify_limit_for_specific_user OK");
  printOperationResult("modify_limit_for_specific_user", tx, {
    userCustomerConfig: pda.toBase58(),
    cuenta: ucfg,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

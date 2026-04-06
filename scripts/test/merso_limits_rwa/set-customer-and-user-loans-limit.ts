import * as anchor from "@coral-xyz/anchor";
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
} from "../utils/pdas";

async function main(): Promise<void> {
  const [mersoBnplStr, customerStr, dailyStr, userLimitStr] =
    process.argv.slice(2);
  if (!mersoBnplStr || !customerStr || !dailyStr || !userLimitStr) {
    console.error(
      "Uso: set-customer-and-user-loans-limit.ts <merso_bnpl> <customer_wallet> <daily_limit> <user_limit>"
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
  const customerConfig = customerConfigPda(limits.programId, customer);

  const existingInfo = await provider.connection.getAccountInfo(customerConfig);
  if (existingInfo) {
    const cfg = await (limits.account as any).customerConfig.fetch(
      customerConfig
    );
    const dailySet = Number(cfg.customerMaxDailyLoans) > 0;
    const userLimitSet = Number(cfg.customerUserLoans) > 0;
    if (dailySet || userLimitSet) {
      console.log(
        "ℹ️ Límites del customer ya estaban definidos; no se vuelve a ejecutar set (usa modify_* para cambiarlos)."
      );
      printOperationResult(
        "set_customer_and_user_loans_limit (sin cambios)",
        null,
        {
          customerConfig: customerConfig.toBase58(),
          cuenta: cfg,
          solicitado: { dailyLimit: dailyStr, userLimit: userLimitStr },
        }
      );
      return;
    }
  }

  const tx = await (limits.methods as any)
    .setCustomerAndUserLoansLimit(
      mersoBnpl,
      customer,
      new anchor.BN(dailyStr),
      new anchor.BN(userLimitStr)
    )
    .accounts({
      payer: provider.wallet.publicKey,
      signer: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      bnplCustomerRelation: relation,
      customerConfig,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  const cfg = await (limits.account as any).customerConfig.fetch(
    customerConfig
  );
  console.log("✅ set_customer_and_user_loans_limit OK");
  printOperationResult("set_customer_and_user_loans_limit", tx, {
    customerConfig: customerConfig.toBase58(),
    cuenta: cfg,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

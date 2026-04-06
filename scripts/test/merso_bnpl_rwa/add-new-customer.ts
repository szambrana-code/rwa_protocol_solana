import { PublicKey, SystemProgram } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoBnplRwaProgram,
  getMersoLimitsRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import {
  bnplCustomerRelationPda,
  bnplStatePda,
  customerAllowedMintPda,
  customerConfigPda,
  masterStatePda,
  rolesStatePda,
} from "../utils/pdas";
import { bn, parseU16, parseU64, pickMethod } from "./common";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const [customerStr, firstMintStr, feeBpsStr, dailyStr, maxUserStr] =
    process.argv.slice(2);
  if (!customerStr || !firstMintStr || !feeBpsStr || !dailyStr || !maxUserStr) {
    console.error(
      "Uso: add-new-customer.ts <customer_wallet> <first_item_mint> <fee_bps_1000> <customer_daily_limit> <maximum_user_limit>"
    );
    process.exit(1);
  }
  const customer = new PublicKey(customerStr);
  const firstMint = new PublicKey(firstMintStr);
  const feeBps = parseU16("fee_bps_1000", feeBpsStr);
  const customerDaily = parseU64("customer_daily_limit", dailyStr);
  const maximumUser = parseU64("maximum_user_limit", maxUserStr);

  const provider = await getScriptProvider();
  const bnpl = getMersoBnplRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const limits = getMersoLimitsRwaProgram(provider);
  const bnplState = bnplStatePda(bnpl.programId);
  const bnplCustomerConfig = customerConfigPda(bnpl.programId, customer);

  const existingBnplCfg = await provider.connection.getAccountInfo(
    bnplCustomerConfig,
    "confirmed"
  );
  if (existingBnplCfg && existingBnplCfg.data.length > 0) {
    console.log(
      "ℹ️  Ya existe `customer_config` de BNPL para este customer (PDA ya inicializada)."
    );
    console.log("   PDA:", bnplCustomerConfig.toBase58());
    console.log(
      "   `add_new_customer` usa `init` en esa cuenta: no puedes ejecutarlo dos veces para el mismo comercio."
    );
    console.log(
      "   Si necesitas otro mint permitido: `add-customer-allowed-mint.ts`. Si es prueba en localnet, usa otro `customer_wallet` o reinicia el validador."
    );
    printOperationResult("add_new_customer (omitido — ya registrado)", null, {
      customer: customer.toBase58(),
      customerConfigBnpl: bnplCustomerConfig.toBase58(),
    });
    return;
  }

  const addNewCustomerIx = pickMethod(
    bnpl,
    "addNewCustomer",
    "add_new_customer"
  );
  const tx = await addNewCustomerIx(
    customer,
    firstMint,
    feeBps,
    bn(customerDaily),
    bn(maximumUser)
  )
    .accounts({
      authority: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      bnplState,
      limitsProgram: limits.programId,
      bnplCustomerRelation: bnplCustomerRelationPda(
        limits.programId,
        bnplState,
        customer
      ),
      limitsCustomerConfig: customerConfigPda(limits.programId, customer),
      customerConfig: customerConfigPda(bnpl.programId, customer),
      firstMintAccount: firstMint,
      customerAllowedMint: customerAllowedMintPda(
        bnpl.programId,
        customer,
        firstMint
      ),
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  console.log("✅ add_new_customer OK");
  printOperationResult("add_new_customer", tx, {
    customer: customer.toBase58(),
    firstMint: firstMint.toBase58(),
    feeBps1000: feeBps,
    customerDailyLimit: customerDaily.toString(),
    maximumUserLimit: maximumUser.toString(),
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

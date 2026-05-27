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

/**
 * Cliente: `add_new_customer` (merso_bnpl_rwa).
 * Firmante: owner/admin del master (ADMIN_WALLET / SIGNER_WALLET / ANCHOR_WALLET).
 * Idempotente: si el PDA `customer_config` ya existe (o simulación "already in use"), omite y muestra datos.
 */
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

  const MIN_BNPL_CUSTOMER_CONFIG = 8 + 32 + 2 + 1;

  const existingBnplCfg = await provider.connection.getAccountInfo(
    bnplCustomerConfig,
    "confirmed"
  );
  if (
    existingBnplCfg &&
    existingBnplCfg.data.length >= MIN_BNPL_CUSTOMER_CONFIG
  ) {
    if (!existingBnplCfg.owner.equals(bnpl.programId)) {
      throw new Error(
        `El PDA ${bnplCustomerConfig.toBase58()} tiene datos pero owner ${existingBnplCfg.owner.toBase58()} ≠ programa BNPL ${bnpl.programId.toBase58()}.`
      );
    }
    const cfg = await (bnpl.account as any).customerConfig.fetch(
      bnplCustomerConfig
    );
    console.log(
      "ℹ️  Ya existe `customer_config` de BNPL para este comercio; no hace falta volver a ejecutar add_new_customer."
    );
    console.log("   Si necesitas otro mint: `add-customer-allowed-mint.ts`.");
    printOperationResult("add_new_customer (omitido — ya registrado)", null, {
      customer: customer.toBase58(),
      customerConfigBnpl: bnplCustomerConfig.toBase58(),
      customerConfig: cfg,
    });
    return;
  }

  const addNewCustomerIx = pickMethod(
    bnpl,
    "addNewCustomer",
    "add_new_customer"
  );
  let txSig: string;
  try {
    txSig = await addNewCustomerIx(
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
  } catch (e: unknown) {
    const logs =
      e && typeof e === "object" && "transactionLogs" in e
        ? (e as { transactionLogs?: string[] }).transactionLogs
        : undefined;
    const joined = logs?.join("\n") ?? "";
    if (/already in use/i.test(joined)) {
      console.log(
        "ℹ️  PDA customer_config (o cuenta `init` relacionada) ya ocupada. Leyendo BNPL on-chain…"
      );
      try {
        const cfg = await (bnpl.account as any).customerConfig.fetch(
          bnplCustomerConfig
        );
        printOperationResult(
          "add_new_customer (omitido — ya registrado)",
          null,
          {
            customer: customer.toBase58(),
            customerConfigBnpl: bnplCustomerConfig.toBase58(),
            customerConfig: cfg,
          }
        );
      } catch (inner: unknown) {
        const msg = inner instanceof Error ? inner.message : String(inner);
        throw new Error(
          `Simulación "already in use" pero no se pudo leer customer_config en ${bnplCustomerConfig.toBase58()}: ${msg}. ` +
            `Revisa logs de la tx o que el primer mint / PDAs coincidan con el despliegue.`
        );
      }
      return;
    }
    throw e;
  }

  console.log("Firma add_new_customer:", txSig);
  console.log("✅ add_new_customer OK");
  printOperationResult("add_new_customer", txSig, {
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

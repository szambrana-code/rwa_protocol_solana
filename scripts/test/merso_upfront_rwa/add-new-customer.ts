/**
 * Cliente: `add_new_customer` (merso_upfront_rwa).
 *
 * Uso:
 *   npx ts-node scripts/test/merso_upfront_rwa/add-new-customer.ts <customer_wallet> <fee_bps_1000>
 *
 * Firmante: owner/admin del master (ADMIN_WALLET / SIGNER_WALLET / ANCHOR_WALLET).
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

  const MIN_UPFRONT_CUSTOMER_DATA = 8 + 32 + 32 + 2 + 1;

  const existing = await provider.connection.getAccountInfo(
    pdas.customer,
    "confirmed"
  );
  if (existing && existing.data.length >= MIN_UPFRONT_CUSTOMER_DATA) {
    if (!existing.owner.equals(upfront.programId)) {
      throw new Error(
        `El PDA ${pdas.customer.toBase58()} tiene datos pero owner ${existing.owner.toBase58()} ≠ programa upfront ${upfront.programId.toBase58()}.`
      );
    }
    const c = await (upfront.account as any).upfrontCustomer.fetch(
      pdas.customer
    );
    console.log(
      "ℹ️  Ya existe `upfront_customer` on-chain para este comercio; no hace falta volver a ejecutar add_new_customer."
    );
    printOperationResult(
      "add_new_customer (omitido — cuenta ya existe)",
      null,
      {
        customerWallet: customerWallet.toBase58(),
        customerPda: pdas.customer.toBase58(),
        cuenta: c,
      }
    );
    return;
  }

  let txSig: string;
  try {
    txSig = await (upfront.methods as any)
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
  } catch (e: unknown) {
    const logs =
      e && typeof e === "object" && "transactionLogs" in e
        ? (e as { transactionLogs?: string[] }).transactionLogs
        : undefined;
    const joined = logs?.join("\n") ?? "";
    if (/already in use/i.test(joined)) {
      console.log(
        "ℹ️  PDA upfront_customer ya ocupada (init no aplica). Leyendo cuenta on-chain…"
      );
      const c = await (upfront.account as any).upfrontCustomer.fetch(
        pdas.customer
      );
      printOperationResult(
        "add_new_customer (omitido — cuenta ya existe)",
        null,
        {
          customerWallet: customerWallet.toBase58(),
          customerPda: pdas.customer.toBase58(),
          cuenta: c,
        }
      );
      return;
    }
    throw e;
  }

  console.log("Firma add_new_customer:", txSig);

  // Algunos RPC devuelven antes de que el nodo sirva `getAccountInfo` para la cuenta `init`.
  let lastInfo = await provider.connection.getAccountInfo(
    pdas.customer,
    "confirmed"
  );
  for (
    let i = 0;
    i < 24 && (!lastInfo || lastInfo.data.length < MIN_UPFRONT_CUSTOMER_DATA);
    i++
  ) {
    await new Promise((r) => setTimeout(r, 500));
    lastInfo = await provider.connection.getAccountInfo(
      pdas.customer,
      "confirmed"
    );
  }
  if (!lastInfo || lastInfo.data.length < MIN_UPFRONT_CUSTOMER_DATA) {
    throw new Error(
      `Tras la tx ${txSig} el PDA upfront_customer ${pdas.customer.toBase58()} sigue sin datos. ` +
        `Revisa en explorador (devnet/mainnet según ANCHOR_PROVIDER_URL) si la tx falló o está pendiente; ` +
        `y que MERSO_UPFRONT_RWA_PROGRAM_ID coincida con el despliegue.`
    );
  }

  const c = await (upfront.account as any).upfrontCustomer.fetch(pdas.customer);
  console.log("✅ add_new_customer OK");
  printOperationResult("add_new_customer", txSig, {
    customerWallet: customerWallet.toBase58(),
    customerPda: pdas.customer.toBase58(),
    cuenta: c,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

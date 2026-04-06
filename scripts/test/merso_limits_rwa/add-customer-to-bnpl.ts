import { PublicKey, SystemProgram } from "@solana/web3.js";
import { printOperationResult } from "../utils/limit-script-print";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoBnplRwaProgram,
  getMersoLimitsRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import {
  bnplCustomerRelationPda,
  bnplStatePda,
  masterStatePda,
  rolesStatePda,
} from "../utils/pdas";

async function main(): Promise<void> {
  const [mersoBnplStr, customerStr] = process.argv.slice(2);
  if (!mersoBnplStr || !customerStr) {
    console.error(
      "Uso: add-customer-to-bnpl.ts <merso_bnpl_pubkey> <customer_wallet>\n" +
        "  <merso_bnpl_pubkey>: PDA bnpl_state del programa BNPL, o el mismo program id de BNPL (se deriva bnpl_state automáticamente)."
    );
    process.exit(1);
  }
  const mersoBnplInput = new PublicKey(mersoBnplStr);
  const customer = new PublicKey(customerStr);

  const provider = await getScriptProvider();
  const limits = getMersoLimitsRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const bnplProg = getMersoBnplRwaProgram(provider);

  if (mersoBnplInput.equals(limits.programId)) {
    throw new Error(
      "El primer argumento coincide con merso_limits_rwa; pasa el program id de BNPL o el PDA bnpl_state."
    );
  }

  const bnplSeedKey = mersoBnplInput.equals(bnplProg.programId)
    ? bnplStatePda(bnplProg.programId)
    : mersoBnplInput;

  const relation = bnplCustomerRelationPda(
    limits.programId,
    bnplSeedKey,
    customer
  );
  const tx = await (limits.methods as any)
    .addCustomerToBnpl(bnplSeedKey, customer)
    .accounts({
      signer: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      bnplCustomerRelation: relation,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  const relData = await (limits.account as any).bnplCustomerRelation.fetch(
    relation
  );
  console.log("✅ add_customer_to_bnpl OK");
  printOperationResult("add_customer_to_bnpl", tx, {
    bnplCustomerRelation: relation.toBase58(),
    cuenta: relData,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

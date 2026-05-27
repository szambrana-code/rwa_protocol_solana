import { SystemProgram } from "@solana/web3.js";
import { printOperationResult } from "../utils/limit-script-print";
import { getScriptProvider } from "../utils/provider";
import { getMersoLimitsRwaProgram } from "../utils/program";
import { limitsAuthorityPda } from "../utils/pdas";

async function main(): Promise<void> {
  const provider = await getScriptProvider();
  const program = getMersoLimitsRwaProgram(provider);
  const limitsAuthority = limitsAuthorityPda(program.programId);

  const existing = await provider.connection.getAccountInfo(limitsAuthority);
  if (existing) {
    const data = await (program.account as any).limitsAuthority.fetch(
      limitsAuthority
    );
    console.log("ℹ️ limits_authority ya existe, no se reinicializa.");
    printOperationResult("initialize (sin cambios)", null, {
      limitsAuthority: limitsAuthority.toBase58(),
      cuenta: data,
    });
    return;
  }

  const tx = await (program.methods as any)
    .initialize()
    .accounts({
      signer: provider.wallet.publicKey,
      limitsAuthority,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  const data = await (program.account as any).limitsAuthority.fetch(
    limitsAuthority
  );
  console.log("✅ initialize OK");
  printOperationResult("initialize", tx, {
    limitsAuthority: limitsAuthority.toBase58(),
    cuenta: data,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

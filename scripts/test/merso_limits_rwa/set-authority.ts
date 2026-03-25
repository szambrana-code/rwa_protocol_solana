import { PublicKey } from "@solana/web3.js";
import { printOperationResult } from "../utils/limit-script-print";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoLimitsRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import {
  limitsAuthorityPda,
  masterStatePda,
  rolesStatePda,
} from "../utils/pdas";

async function main(): Promise<void> {
  const [newAuthorityStr] = process.argv.slice(2);
  if (!newAuthorityStr) {
    console.error("Uso: set-authority.ts <new_authority_pubkey>");
    process.exit(1);
  }
  const newAuthority = new PublicKey(newAuthorityStr);

  const provider = await getScriptProvider();
  const limits = getMersoLimitsRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);

  const limitsAuth = limitsAuthorityPda(limits.programId);

  const tx = await (limits.methods as any)
    .setAuthority(newAuthority)
    .accounts({
      signer: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      limitsAuthority: limitsAuth,
    })
    .rpc();

  const data = await (limits.account as any).limitsAuthority.fetch(limitsAuth);
  console.log("✅ set_authority OK");
  printOperationResult("set_authority", tx, {
    limitsAuthority: limitsAuth.toBase58(),
    nuevaAuthoritySolicitada: newAuthority.toBase58(),
    cuenta: data,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

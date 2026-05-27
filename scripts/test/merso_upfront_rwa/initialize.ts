/**
 * Cliente: `initialize` (merso_upfront_rwa) — crea `upfront_state` y fija `merso_treasury`.
 *
 * Uso (raíz del repo):
 *   npx ts-node scripts/test/merso_upfront_rwa/initialize.ts [merso_treasury_pubkey]
 *
 * Si omites el argumento: `RWA_OWNER_PUBKEY` en .env o la pubkey de SIGNER_WALLET/ANCHOR_WALLET.
 */
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import { getMersoUpfrontRwaProgram } from "../utils/program";
import { upfrontStatePda } from "../utils/pdas";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const provider = await getScriptProvider();
  const upfront = getMersoUpfrontRwaProgram(provider);
  const upfrontState = upfrontStatePda(upfront.programId);

  const treasuryArg = process.argv[2]?.trim();
  let mersoTreasury: PublicKey;
  if (treasuryArg) {
    mersoTreasury = new PublicKey(treasuryArg);
  } else if (process.env.RWA_OWNER_PUBKEY?.trim()) {
    mersoTreasury = new PublicKey(process.env.RWA_OWNER_PUBKEY.trim());
  } else {
    mersoTreasury = provider.wallet.publicKey;
  }

  const existing = await provider.connection.getAccountInfo(
    upfrontState,
    "confirmed"
  );
  let tx: string | null = null;
  if (!existing) {
    tx = await (upfront.methods as any)
      .initialize(mersoTreasury)
      .accounts({
        authority: provider.wallet.publicKey,
        upfrontState,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  }

  const state = await (upfront.account as any).upfrontState.fetch(upfrontState);
  console.log(
    existing
      ? "✅ upfront_state ya existía (no se repitió initialize)"
      : "✅ initialize (merso_upfront_rwa) OK"
  );
  printOperationResult("initialize", tx, {
    upfrontState: upfrontState.toBase58(),
    mersoTreasury: mersoTreasury.toBase58(),
    cuenta: state,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Mintea un mint SPL existente al ATA de un owner (crea ATA si falta).
 * El firmante debe ser la mint authority (típ. ANCHOR_WALLET / roles/owner.json).
 *
 * Uso (raíz del repo):
 *   npx ts-node scripts/test/utils/mint-spl-to-wallet.ts <mint> <owner_pubkey> <amount_u64>
 *   npx ts-node scripts/test/utils/mint-spl-to-wallet.ts <mint> <owner_pda> <amount_u64> --allow-owner-off-curve
 *     (ATA con owner PDA off-curve, p. ej. `pool_state` / `bnpl_state`.)
 */
import * as anchor from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";

import { fetchTokenProgramForMint } from "../merso_upfront_rwa/common";
import { getScriptProvider } from "./provider";

function usage(): void {
  console.error(
    "Uso: npx ts-node scripts/test/utils/mint-spl-to-wallet.ts <mint> <owner_pubkey> <amount_u64> [--allow-owner-off-curve]"
  );
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2).filter((a) => a.length > 0);
  const allowOwnerOffCurve = argv.includes("--allow-owner-off-curve");
  const pos = argv.filter((a) => !a.startsWith("--"));
  if (pos.length < 3) {
    usage();
    process.exit(1);
  }
  const [mintStr, ownerStr, amountStr] = pos;
  const mint = new PublicKey(mintStr);
  const owner = new PublicKey(ownerStr);
  const amount = BigInt(amountStr.trim());
  if (amount <= 0n) {
    throw new Error("amount_u64 debe ser > 0");
  }

  const provider = await getScriptProvider();
  const payer = (provider.wallet as anchor.Wallet).payer;
  const connection = provider.connection;
  const tokenProgram = await fetchTokenProgramForMint(connection, mint);

  console.log("mint:", mint.toBase58());
  console.log("owner:", owner.toBase58());
  console.log("token program:", tokenProgram.toBase58());
  console.log("mint authority (signer):", payer.publicKey.toBase58());

  const { address: ata } = await getOrCreateAssociatedTokenAccount(
    connection,
    payer,
    mint,
    owner,
    allowOwnerOffCurve,
    "confirmed",
    undefined,
    tokenProgram
  );

  const sig = await mintTo(
    connection,
    payer,
    mint,
    ata,
    payer,
    amount,
    [],
    undefined,
    tokenProgram
  );
  console.log("ATA:", ata.toBase58());
  console.log("unidades mínimas minteadas:", amount.toString());
  console.log("tx:", sig);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

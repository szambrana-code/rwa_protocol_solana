/**
 * Crea (idempotente) los ATAs SPL que el flujo BNPL usa para un mint (legacy o Token-2022):
 * comercio (customer), comprador (buyer), vault pool_state, vault bnpl_state.
 *
 * No mintea liquidez; solo rent de cuentas ATA. Liquidez: fund-bnpl-purchase-liquidity (legacy) u otro flujo.
 *
 * Uso (raíz del repo):
 *   npx ts-node scripts/test/merso_bnpl_rwa/ensure-bnpl-purchase-atas.ts \\
 *     <customer_wallet> <item_mint> <buyer_pubkey>
 *
 * Firmante / payer: SIGNER_WALLET o ANCHOR_WALLET.
 */
import * as anchor from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { getOrCreateAssociatedTokenAccount } from "@solana/spl-token";
import { fetchTokenProgramForMint } from "../merso_upfront_rwa/common";
import { loadEnvFileOptional } from "../utils/env";
import { getScriptProvider } from "../utils/provider";
import { bnplStatePda, poolStatePda } from "../utils/pdas";

loadEnvFileOptional();

async function main(): Promise<void> {
  const [cwStr, mintStr, buyerStr] = process.argv.slice(2);
  if (!cwStr || !mintStr || !buyerStr) {
    console.error(
      "Uso: ensure-bnpl-purchase-atas.ts <customer_wallet> <item_mint> <buyer_pubkey>"
    );
    process.exit(1);
  }
  const customer = new PublicKey(cwStr);
  const mint = new PublicKey(mintStr);
  const buyer = new PublicKey(buyerStr);

  const bnplPidStr = process.env.MERSO_BNPL_RWA_PROGRAM_ID?.trim();
  const poolPidStr = process.env.MERSO_POOL_RWA_PROGRAM_ID?.trim();
  if (!bnplPidStr || !poolPidStr) {
    throw new Error(
      "Define MERSO_BNPL_RWA_PROGRAM_ID y MERSO_POOL_RWA_PROGRAM_ID en .env"
    );
  }
  const bnplState = bnplStatePda(new PublicKey(bnplPidStr));
  const poolState = poolStatePda(new PublicKey(poolPidStr));

  const provider = await getScriptProvider();
  const connection = provider.connection;
  const payer = (provider.wallet as anchor.Wallet).payer;

  const tokenProgram = await fetchTokenProgramForMint(connection, mint);

  const owners: {
    label: string;
    pk: PublicKey;
    allowOwnerOffCurve: boolean;
  }[] = [
    { label: "comercio (customer)", pk: customer, allowOwnerOffCurve: false },
    { label: "comprador (buyer)", pk: buyer, allowOwnerOffCurve: false },
    { label: "bnpl_state (vault)", pk: bnplState, allowOwnerOffCurve: true },
    { label: "pool_state (vault)", pk: poolState, allowOwnerOffCurve: true },
  ];

  console.log("ensure-bnpl-purchase-atas", {
    mint: mint.toBase58(),
    tokenProgram: tokenProgram.toBase58(),
  });
  for (const { label, pk, allowOwnerOffCurve } of owners) {
    const { address } = await getOrCreateAssociatedTokenAccount(
      connection,
      payer,
      mint,
      pk,
      allowOwnerOffCurve,
      "confirmed",
      undefined,
      tokenProgram
    );
    console.log(`   ${label}: ${address.toBase58()}`);
  }
  console.log("✅ ensure-bnpl-purchase-atas OK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

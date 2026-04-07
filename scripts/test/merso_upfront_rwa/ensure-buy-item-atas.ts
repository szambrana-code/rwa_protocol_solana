/**
 * Crea (idempotente) los ATAs que `buy_item_from` espera para un mint y un cliente upfront.
 *
 * Payer / rent: SIGNER_WALLET o ANCHOR_WALLET (igual que el resto de scripts).
 *
 * Uso (raíz del repo):
 *   npx ts-node scripts/test/merso_upfront_rwa/ensure-buy-item-atas.ts \\
 *     <customer_wallet> <item_mint> <user_pubkey> [--only-treasury]
 *
 * `--only-treasury`: solo el ATA de `upfront_state.merso_treasury` (el que suele faltar tras initialize).
 */
import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getOrCreateAssociatedTokenAccount } from "@solana/spl-token";

import { getScriptProvider } from "../utils/provider";
import {
  getMersoMasterRwaProgram,
  getMersoUpfrontRwaProgram,
} from "../utils/program";
import { fetchTokenProgramForMint, upfrontPdas } from "./common";

function usage(): void {
  console.error(
    "Uso: npx ts-node scripts/test/merso_upfront_rwa/ensure-buy-item-atas.ts \\"
  );
  console.error(
    "       <customer_wallet> <item_mint> <user_pubkey> [--only-treasury]"
  );
}

async function ensureOne(params: {
  connection: Connection;
  payer: Keypair;
  mint: PublicKey;
  owner: PublicKey;
  tokenProgram: PublicKey;
  label: string;
}): Promise<void> {
  const { connection, payer, mint, owner, tokenProgram, label } = params;
  const acc = await getOrCreateAssociatedTokenAccount(
    connection,
    payer,
    mint,
    owner,
    true,
    "confirmed",
    undefined,
    tokenProgram
  );
  console.log(`   ✅ ${label}: ${acc.address.toBase58()}`);
}

async function main(): Promise<void> {
  const raw = process.argv.slice(2).filter((a) => a.length > 0);
  const onlyTreasury = raw.includes("--only-treasury");
  const argv = raw.filter((a) => a !== "--only-treasury");
  if (argv.length < 3) {
    usage();
    process.exit(1);
  }

  const [customerStr, mintStr, userStr] = argv;
  const customerWallet = new PublicKey(customerStr);
  const itemMint = new PublicKey(mintStr);
  const userPubkey = new PublicKey(userStr);

  const provider = await getScriptProvider();
  const payer = (provider.wallet as anchor.Wallet).payer;
  const connection = provider.connection;

  const upfront = getMersoUpfrontRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const masterProgramId = master.programId as PublicKey;

  const pdas = upfrontPdas({
    upfrontProgramId: upfront.programId,
    masterProgramId,
    customerWallet,
  });

  const cust = await (upfront.account as any).upfrontCustomer.fetch(
    pdas.customer
  );
  const st = await (upfront.account as any).upfrontState.fetch(
    pdas.upfrontState
  );

  const tokenProgram = await fetchTokenProgramForMint(connection, itemMint);
  console.log("\nensure-buy-item-atas");
  console.log("   mint:", itemMint.toBase58());
  console.log("   token program:", tokenProgram.toBase58());
  console.log("   payout_wallet:", cust.payoutWallet.toBase58());
  console.log("   merso_treasury:", st.mersoTreasury.toBase58());
  console.log("   user:", userPubkey.toBase58());
  if (onlyTreasury) {
    console.log("   (modo --only-treasury)\n");
  } else {
    console.log("");
  }

  if (!onlyTreasury) {
    await ensureOne({
      connection,
      payer,
      mint: itemMint,
      owner: userPubkey,
      tokenProgram,
      label: "ATA usuario (comprador)",
    });
    await ensureOne({
      connection,
      payer,
      mint: itemMint,
      owner: cust.payoutWallet,
      tokenProgram,
      label: "ATA payout_wallet (cliente)",
    });
  }

  await ensureOne({
    connection,
    payer,
    mint: itemMint,
    owner: st.mersoTreasury,
    tokenProgram,
    label: "ATA merso_treasury",
  });

  console.log(
    "\n✅ Listo. Vuelve a ejecutar buy-item-from.ts con los mismos argumentos."
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

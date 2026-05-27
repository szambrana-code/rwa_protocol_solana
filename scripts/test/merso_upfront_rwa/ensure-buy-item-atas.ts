/**
 * Crea (idempotente) los ATAs que `buy_item_from` espera para un mint y un cliente upfront.
 *
 * Payer / rent: SIGNER_WALLET o ANCHOR_WALLET (igual que el resto de scripts).
 *
 * Uso (raíz del repo):
 *   npx ts-node scripts/test/merso_upfront_rwa/ensure-buy-item-atas.ts \\
 *     <customer_wallet> <item_mint> <user_pubkey> [--only-pool-fee]
 *
 * `--only-pool-fee`: solo el ATA vault del pool (fee upfront, owner = PDA `pool_state`). Equivale al flag antiguo `--only-treasury`.
 */
import * as anchor from "@coral-xyz/anchor";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
} from "@solana/spl-token";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";

import { getScriptProvider } from "../utils/provider";
import {
  getMersoMasterRwaProgram,
  getMersoPoolRwaProgram,
  getMersoUpfrontRwaProgram,
} from "../utils/program";
import { poolStatePda } from "../utils/pdas";
import { fetchTokenProgramForMint, upfrontPdas } from "./common";

function usage(): void {
  console.error(
    "Uso: npx ts-node scripts/test/merso_upfront_rwa/ensure-buy-item-atas.ts \\"
  );
  console.error(
    "       <customer_wallet> <item_mint> <user_pubkey> [--only-pool-fee|--only-treasury]"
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
  const onlyPoolFee =
    raw.includes("--only-pool-fee") || raw.includes("--only-treasury");
  const argv = raw.filter(
    (a) => a !== "--only-pool-fee" && a !== "--only-treasury"
  );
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
  const tokenProgram = await fetchTokenProgramForMint(connection, itemMint);
  const poolProgram = getMersoPoolRwaProgram(provider);
  const poolState = poolStatePda(poolProgram.programId);
  const poolFeeAta = getAssociatedTokenAddressSync(
    itemMint,
    poolState,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  console.log("\nensure-buy-item-atas");
  console.log("   mint:", itemMint.toBase58());
  console.log("   token program:", tokenProgram.toBase58());
  console.log("   payout_wallet:", cust.payoutWallet.toBase58());
  console.log("   pool_state (fee vault owner):", poolState.toBase58());
  console.log("   ATA vault pool (fee):", poolFeeAta.toBase58());
  console.log("   user:", userPubkey.toBase58());
  if (onlyPoolFee) {
    console.log("   (modo --only-pool-fee)\n");
  } else {
    console.log("");
  }

  if (!onlyPoolFee) {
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
    owner: poolState,
    tokenProgram,
    label: "ATA vault pool (fee upfront)",
  });

  console.log(
    "\n✅ Listo. Vuelve a ejecutar buy-item-from.ts con los mismos argumentos."
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

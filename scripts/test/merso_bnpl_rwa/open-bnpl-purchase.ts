import * as anchor from "@coral-xyz/anchor";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoBnplRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import { bn, deriveBnplContext, parseU64 } from "./common";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const [
    customerStr,
    itemIdStr,
    itemMintStr,
    itemPriceStr,
    userStr,
    nonceStr,
    usedDigestStr,
  ] = process.argv.slice(2);
  if (
    !customerStr ||
    !itemIdStr ||
    !itemMintStr ||
    !itemPriceStr ||
    !userStr ||
    !nonceStr ||
    !usedDigestStr
  ) {
    console.error(
      "Uso: open-bnpl-purchase.ts <customer_wallet> <item_id> <item_token_mint> <item_price> <user_address> <nonce> <used_digest_pda>"
    );
    process.exit(1);
  }
  const customer = new PublicKey(customerStr);
  const itemId = parseU64("item_id", itemIdStr);
  const itemMint = new PublicKey(itemMintStr);
  const itemPrice = parseU64("item_price", itemPriceStr);
  const user = new PublicKey(userStr);
  const nonce = parseU64("nonce", nonceStr);
  const usedDigest = new PublicKey(usedDigestStr);

  const provider = await getScriptProvider();
  const bnpl = getMersoBnplRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);

  const limitsProgramId = new PublicKey(
    process.env.MERSO_LIMITS_RWA_PROGRAM_ID as string
  );
  const poolProgramId = new PublicKey(
    process.env.MERSO_POOL_RWA_PROGRAM_ID as string
  );
  const c = deriveBnplContext({
    bnplProgramId: bnpl.programId,
    masterProgramId: master.programId,
    limitsProgramId,
    poolProgramId,
    customerWallet: customer,
    userWallet: user,
    itemMint,
    itemId,
  });

  const tx = await (bnpl.methods as any)
    .openBnplPurchase(
      customer,
      bn(itemId),
      itemMint,
      bn(itemPrice),
      user,
      bn(nonce)
    )
    .accounts({
      user,
      feePayer: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: c.masterState,
      rolesState: c.rolesState,
      bnplState: c.bnplState,
      customerAllowedMint: c.customerAllowedMint,
      bnplCustomerConfig: c.customerConfigBnpl,
      itemMint,
      loan: c.loan,
      usedDigest,
      limitsProgram: limitsProgramId,
      bnplCustomerRelation: c.bnplCustomerRelation,
      customerConfig: c.customerConfigLimits,
      userCustomerConfig: c.userCustomerConfig,
      systemProgram: SystemProgram.programId,
    })
    .signers([(provider.wallet as anchor.Wallet).payer])
    .rpc();

  const loan = await (bnpl.account as any).bnplLoan.fetch(c.loan);
  console.log("✅ open_bnpl_purchase OK");
  printOperationResult("open_bnpl_purchase", tx, {
    loan: c.loan.toBase58(),
    cuenta: loan,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

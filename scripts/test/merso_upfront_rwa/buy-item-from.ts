/**
 * Cliente: `verify_authorization` (auth) + `buy_item_from` (upfront) — dos transacciones.
 *
 * Uso (raíz del repo):
 *   npx ts-node scripts/test/merso_upfront_rwa/buy-item-from.ts \\
 *     <customer_wallet> <item_id> <item_mint> <item_price> <user_pubkey> <nonce> [user_keypair.json]
 *
 * Keypair del comprador (debe coincidir con user_pubkey):
 *   arg opcional 7, o UPFRONT_USER_WALLET, RWA_TEST_LIMITS_USER_WALLET,
 *   o por defecto wallets/localnet/test-limits/user.json
 *
 * Payer de `verify_authorization`: ANCHOR_WALLET / getProvider (rent used_digest).
 * Executor: RWA_EXECUTOR_WALLET / EXECUTOR_KEYPAIR_PATH / wallets/.../executor.json (como verify_authorization.ts).
 *
 * Requisitos: master activo, upfront no pausado, cliente upfront dado de alta, usuario con saldo SPL en ATA del mint,
 * ATAs existentes para vault pool (fee) y payout del cliente (mismo mint y mismo programa Token / Token-2022 que el mint).
 */
import * as anchor from "@coral-xyz/anchor";
import { ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import * as fs from "fs";
import * as path from "path";

import {
  authorizationMessageDigestRwa,
  signAuthorizationDigestRwa,
} from "../utils/rwa-authorization-message";
import {
  getMersoAuthorizationRwaProgram,
  getMersoMasterRwaProgram,
  getMersoPoolRwaProgram,
  getMersoUpfrontRwaProgram,
} from "../utils/program";
import { poolStatePda } from "../utils/pdas";
import {
  expandWalletPath,
  getConnection,
  getProviderForKeypair,
  loadKeypairFromFile,
} from "../utils/provider";
import {
  upfrontPdas,
  bn,
  parseU64,
  upfrontBuyAtas,
  fetchTokenProgramForMint,
  assertSplTokenAccountsForBuy,
} from "./common";
import { printOperationResult } from "../utils/limit-script-print";

const USED_DIGEST_SEED = Buffer.from("used_digest");
const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");
const DEFAULT_EXECUTOR_REL = path.join(
  "wallets",
  "localnet",
  "roles",
  "executor.json"
);
const DEFAULT_USER_REL = path.join(
  "wallets",
  "localnet",
  "test-limits",
  "user.json"
);

function usage(): void {
  console.error(
    "Uso: npx ts-node scripts/test/merso_upfront_rwa/buy-item-from.ts \\"
  );
  console.error(
    "  <customer_wallet> <item_id> <item_mint> <item_price> <user_pubkey> <nonce> [user_keypair.json]"
  );
}

function loadExecutorKeypair(payer: Keypair): Keypair {
  const fromEnv =
    process.env.EXECUTOR_KEYPAIR_PATH?.trim() ||
    process.env.RWA_EXECUTOR_WALLET?.trim();
  const candidate = fromEnv
    ? path.isAbsolute(fromEnv)
      ? fromEnv
      : path.join(process.cwd(), fromEnv)
    : path.join(process.cwd(), DEFAULT_EXECUTOR_REL);
  if (fs.existsSync(candidate)) {
    const raw = JSON.parse(fs.readFileSync(candidate, "utf-8"));
    return Keypair.fromSecretKey(new Uint8Array(raw));
  }
  return payer;
}

function loadUserKeypair(
  userPubkey: PublicKey,
  explicitPath?: string
): Keypair {
  const fromEnv =
    explicitPath?.trim() ||
    process.env.UPFRONT_USER_WALLET?.trim() ||
    process.env.RWA_TEST_LIMITS_USER_WALLET?.trim();
  const candidate = fromEnv
    ? expandWalletPath(fromEnv)
    : path.join(process.cwd(), DEFAULT_USER_REL);
  if (!fs.existsSync(candidate)) {
    throw new Error(
      `Keypair del usuario no encontrada (${candidate}). Define UPFRONT_USER_WALLET o pasa la ruta como 7º argumento.`
    );
  }
  const kp = loadKeypairFromFile(candidate);
  if (!kp.publicKey.equals(userPubkey)) {
    throw new Error(
      `La pubkey del keypair (${kp.publicKey.toBase58()}) ≠ user_pubkey (${userPubkey.toBase58()}).`
    );
  }
  return kp;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.length < 6) {
    usage();
    process.exit(1);
  }

  const [
    customerStr,
    itemIdStr,
    itemMintStr,
    itemPriceStr,
    userStr,
    nonceStr,
    userKeypairPathOpt,
  ] = argv;

  const customerWallet = new PublicKey(customerStr);
  const itemId = parseU64("item_id", itemIdStr);
  const itemMint = new PublicKey(itemMintStr);
  const itemPriceBn = new anchor.BN(
    parseU64("item_price", itemPriceStr).toString()
  );
  const userAddress = new PublicKey(userStr);
  const nonce = parseU64("nonce", nonceStr);

  const connection = await getConnection();
  const payerPath =
    process.env.SIGNER_WALLET?.trim() || process.env.ANCHOR_WALLET!;
  const payerKp = loadKeypairFromFile(expandWalletPath(payerPath));
  const provider = getProviderForKeypair(payerKp, connection);

  const userKp = loadUserKeypair(userAddress, userKeypairPathOpt);
  const executorKp = loadExecutorKeypair(payerKp);

  const authProgram = getMersoAuthorizationRwaProgram(provider);
  const upfront = getMersoUpfrontRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);

  const masterProgramId = master.programId as PublicKey;
  const authProgramId = authProgram.programId as PublicKey;

  const [masterStatePda] = PublicKey.findProgramAddressSync(
    [MASTER_SEED],
    masterProgramId
  );
  const [rolesStatePda] = PublicKey.findProgramAddressSync(
    [ROLES_STATE_SEED],
    masterProgramId
  );

  const digest = authorizationMessageDigestRwa(
    customerWallet,
    itemId,
    itemMint,
    BigInt(itemPriceBn.toString()),
    userAddress,
    nonce
  );
  const signature = signAuthorizationDigestRwa(executorKp, digest);
  const [usedDigestPda] = PublicKey.findProgramAddressSync(
    [USED_DIGEST_SEED, digest],
    authProgramId
  );

  console.log("\n1) verify_authorization …");
  console.log("   used_digest PDA:", usedDigestPda.toBase58());

  const txVerify = await (authProgram.methods as any)
    .verifyAuthorization(
      customerWallet,
      bn(itemId),
      itemMint,
      itemPriceBn,
      userAddress,
      bn(nonce),
      Array.from(signature)
    )
    .accounts({
      payer: payerKp.publicKey,
      mersoMasterProgram: masterProgramId,
      masterState: masterStatePda,
      authoritySigner: executorKp.publicKey,
      rolesState: rolesStatePda,
      usedDigest: usedDigestPda,
      systemProgram: SystemProgram.programId,
    })
    .signers([payerKp])
    .rpc();

  console.log("   ✅ verify_authorization tx:", txVerify);

  const pdas = upfrontPdas({
    upfrontProgramId: upfront.programId,
    masterProgramId,
    customerWallet,
  });
  const cust = await (upfront.account as any).upfrontCustomer.fetch(
    pdas.customer
  );
  const poolProgram = getMersoPoolRwaProgram(provider);
  const poolState = poolStatePda(poolProgram.programId);
  const tokenProgramForMint = await fetchTokenProgramForMint(
    connection,
    itemMint
  );
  const atas = upfrontBuyAtas({
    mint: itemMint,
    user: userAddress,
    payoutWallet: cust.payoutWallet,
    poolState,
    tokenProgram: tokenProgramForMint,
  });
  console.log(
    "   token program (owner del mint):",
    tokenProgramForMint.toBase58()
  );
  console.log("   ATA usuario:", atas.userTokenAccount.toBase58());
  console.log("   ATA payout (cliente):", atas.customerTokenAccount.toBase58());
  console.log("   ATA vault pool (fee):", atas.poolTokenAccount.toBase58());

  await assertSplTokenAccountsForBuy(connection, tokenProgramForMint, [
    { label: "ATA del comprador (user)", pubkey: atas.userTokenAccount },
    {
      label: "ATA del payout_wallet del cliente",
      pubkey: atas.customerTokenAccount,
    },
    {
      label: "ATA vault pool (fee upfront)",
      pubkey: atas.poolTokenAccount,
    },
  ]);

  console.log("\n2) buy_item_from …");
  const txBuy = await (upfront.methods as any)
    .buyItemFrom(
      customerWallet,
      bn(itemId),
      itemPriceBn,
      userAddress,
      itemMint,
      bn(nonce)
    )
    .accounts({
      user: userAddress,
      mersoMasterProgram: masterProgramId,
      masterState: masterStatePda,
      rolesState: rolesStatePda,
      upfrontState: pdas.upfrontState,
      customer: pdas.customer,
      itemMint,
      usedDigest: usedDigestPda,
      userTokenAccount: atas.userTokenAccount,
      customerTokenAccount: atas.customerTokenAccount,
      poolProgram: poolProgram.programId,
      poolState,
      poolTokenAccount: atas.poolTokenAccount,
      systemProgram: SystemProgram.programId,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      tokenProgram: atas.tokenProgram,
    })
    .signers([userKp])
    .rpc();

  console.log("   ✅ buy_item_from tx:", txBuy);
  printOperationResult("buy_item_from (tras verify_authorization)", txBuy, {
    customerWallet: customerWallet.toBase58(),
    itemId: itemId.toString(),
    itemMint: itemMint.toBase58(),
    itemPrice: itemPriceBn.toString(),
    userAddress: userAddress.toBase58(),
    nonce: nonce.toString(),
    usedDigestPda: usedDigestPda.toBase58(),
    txVerify,
    txBuy,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

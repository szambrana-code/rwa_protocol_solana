import * as anchor from "@coral-xyz/anchor";
import {
  AddressLookupTableAccount,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAccount,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import * as fs from "fs";
import * as path from "path";

import {
  authorizationMessageDigestRwa,
  signAuthorizationDigestRwa,
} from "../utils/rwa-authorization-message";
import { getProvider, loadKeypairFromFile } from "../utils/provider";
import {
  getMersoAuthorizationRwaProgram,
  getMersoBnplRwaProgram,
  getMersoLimitsRwaProgram,
  getMersoMasterRwaProgram,
  getMersoPoolRwaProgram,
} from "../utils/program";
import {
  allowedBuyerPda,
  customerAllowedMintPda,
  authorizationUsedDigestPda,
  bnplCustomerRelationPda,
  bnplStatePda,
  customerConfigPda,
  loanPda,
  masterStatePda,
  poolStatePda,
  rolesStatePda,
  userCustomerConfigPda,
} from "../utils/pdas";

function parseU64(label: string, value: string): bigint {
  const v = value.trim();
  if (!/^\d+$/.test(v)) {
    throw new Error(
      `${label}: se esperaba entero decimal u64, recibido: ${value}`
    );
  }
  return BigInt(v);
}

function mustEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Falta variable de entorno ${name}`);
  return value;
}

function loadExecutorKeypair(relayerKp: Keypair): Keypair {
  const fromEnv =
    process.env.EXECUTOR_KEYPAIR_PATH?.trim() ||
    process.env.RWA_EXECUTOR_WALLET?.trim();
  if (!fromEnv) return relayerKp;
  const abs = path.isAbsolute(fromEnv)
    ? fromEnv
    : path.join(process.cwd(), fromEnv);
  const raw = JSON.parse(fs.readFileSync(abs, "utf-8"));
  return Keypair.fromSecretKey(new Uint8Array(raw));
}

async function fetchLookupTable(
  connection: anchor.web3.Connection,
  altAddress: PublicKey
): Promise<AddressLookupTableAccount> {
  const maybeAlt = await connection.getAddressLookupTable(altAddress, {
    commitment: "confirmed",
  });
  if (!maybeAlt.value) {
    throw new Error(`ALT no encontrada: ${altAddress.toBase58()}`);
  }
  return maybeAlt.value;
}

function usage(): void {
  console.error(
    "Uso: purchase-and-delegate-one-tx-v0.ts <alt_address> <user_keypair_path> <customer_wallet> <item_id> <item_token_mint> <item_price> <nonce> [token_program]"
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length < 7) {
    usage();
    process.exit(1);
  }

  const [
    altAddressStr,
    userKeypairPath,
    customerWalletStr,
    itemIdStr,
    itemTokenMintStr,
    itemPriceStr,
    nonceStr,
    tokenProgramStr,
  ] = args;

  const altAddress = new PublicKey(altAddressStr);
  const userKp = loadKeypairFromFile(userKeypairPath);
  const customerWallet = new PublicKey(customerWalletStr);
  const itemId = parseU64("item_id", itemIdStr);
  const itemTokenMint = new PublicKey(itemTokenMintStr);
  const itemPrice = parseU64("item_price", itemPriceStr);
  const nonce = parseU64("nonce", nonceStr);
  const tokenProgram = new PublicKey(
    tokenProgramStr?.trim() || TOKEN_PROGRAM_ID.toBase58()
  );

  const provider = await getProvider();
  const relayer = (provider.wallet as anchor.Wallet).payer;
  const connection = provider.connection;

  const master = getMersoMasterRwaProgram(provider);
  const auth = getMersoAuthorizationRwaProgram(provider);
  const bnpl = getMersoBnplRwaProgram(provider);
  const limits = getMersoLimitsRwaProgram(provider);
  const pool = getMersoPoolRwaProgram(provider);

  const masterProgramId = new PublicKey(mustEnv("MERSO_MASTER_RWA_PROGRAM_ID"));
  const limitsProgramId = new PublicKey(mustEnv("MERSO_LIMITS_RWA_PROGRAM_ID"));
  const poolProgramId = new PublicKey(mustEnv("MERSO_POOL_RWA_PROGRAM_ID"));

  if (!master.programId.equals(masterProgramId)) {
    throw new Error("El IDL/env de merso_master_rwa no coincide");
  }
  if (!limits.programId.equals(limitsProgramId)) {
    throw new Error("El IDL/env de merso_limits_rwa no coincide");
  }
  if (!pool.programId.equals(poolProgramId)) {
    throw new Error("El IDL/env de merso_pool_rwa no coincide");
  }

  const bnplState = bnplStatePda(bnpl.programId);
  const poolState = poolStatePda(pool.programId);
  const masterState = masterStatePda(master.programId);
  const rolesState = rolesStatePda(master.programId);
  const customerAllowedMint = customerAllowedMintPda(
    bnpl.programId,
    customerWallet,
    itemTokenMint
  );
  const loan = loanPda(
    bnpl.programId,
    customerWallet,
    userKp.publicKey,
    itemId
  );
  const bnplCustomerRelation = bnplCustomerRelationPda(
    limits.programId,
    bnplState,
    customerWallet
  );
  const customerConfigLimits = customerConfigPda(
    limits.programId,
    customerWallet
  );
  const userCustomerConfig = userCustomerConfigPda(
    limits.programId,
    customerWallet,
    userKp.publicKey
  );
  const customerConfigBnpl = customerConfigPda(bnpl.programId, customerWallet);
  const allowedBuyer = allowedBuyerPda(pool.programId, poolState, bnplState);

  const userTokenAccount = getAssociatedTokenAddressSync(
    itemTokenMint,
    userKp.publicKey,
    false,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const poolTokenAccount = getAssociatedTokenAddressSync(
    itemTokenMint,
    poolState,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const bnplTokenAccount = getAssociatedTokenAddressSync(
    itemTokenMint,
    bnplState,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const customerTokenAccount = getAssociatedTokenAddressSync(
    itemTokenMint,
    customerWallet,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const executorKp = loadExecutorKeypair(relayer);
  const digest = authorizationMessageDigestRwa(
    customerWallet,
    itemId,
    itemTokenMint,
    itemPrice,
    userKp.publicKey,
    nonce
  );
  const signature = signAuthorizationDigestRwa(executorKp, digest);
  const usedDigest = authorizationUsedDigestPda(auth.programId, digest);

  const ixVerify = await (auth.methods as any)
    .verifyAuthorization(
      customerWallet,
      new anchor.BN(itemId.toString()),
      itemTokenMint,
      new anchor.BN(itemPrice.toString()),
      userKp.publicKey,
      new anchor.BN(nonce.toString()),
      Array.from(signature)
    )
    .accounts({
      payer: relayer.publicKey,
      mersoMasterProgram: master.programId,
      masterState,
      authoritySigner: executorKp.publicKey,
      rolesState,
      usedDigest,
      systemProgram: SystemProgram.programId,
    })
    .instruction();

  const ixOpen = await (bnpl.methods as any)
    .openBnplPurchase(
      customerWallet,
      new anchor.BN(itemId.toString()),
      itemTokenMint,
      new anchor.BN(itemPrice.toString()),
      userKp.publicKey,
      new anchor.BN(nonce.toString())
    )
    .accounts({
      user: userKp.publicKey,
      feePayer: relayer.publicKey,
      mersoMasterProgram: master.programId,
      masterState,
      rolesState,
      bnplState,
      customerAllowedMint,
      bnplCustomerConfig: customerConfigBnpl,
      itemMint: itemTokenMint,
      loan,
      usedDigest,
      limitsProgram: limits.programId,
      bnplCustomerRelation,
      customerConfig: customerConfigLimits,
      userCustomerConfig,
      systemProgram: SystemProgram.programId,
    })
    .instruction();

  const ixDepositWithdraw = await (bnpl.methods as any)
    .depositAndWithdrawPoolForBnpl(
      customerWallet,
      new anchor.BN(itemId.toString())
    )
    .accounts({
      user: userKp.publicKey,
      feePayer: relayer.publicKey,
      loan,
      mersoMasterProgram: master.programId,
      masterState,
      rolesState,
      bnplState,
      customerConfig: customerConfigBnpl,
      poolProgram: pool.programId,
      poolState,
      allowedBuyer,
      tokenMint: itemTokenMint,
      tokenProgram,
      userTokenAccount,
      poolTokenAccount,
      bnplTokenAccount,
      systemProgram: SystemProgram.programId,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .instruction();

  const ixForward = await (bnpl.methods as any)
    .forwardBnplPoolPayoutToMerchant(
      customerWallet,
      new anchor.BN(itemId.toString())
    )
    .accounts({
      user: userKp.publicKey,
      feePayer: relayer.publicKey,
      loan,
      customer: customerWallet,
      bnplState,
      customerConfig: customerConfigBnpl,
      delegate: bnplState,
      tokenMint: itemTokenMint,
      tokenProgram,
      bnplTokenAccount,
      userTokenAccount,
      customerTokenAccount,
      systemProgram: SystemProgram.programId,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .instruction();

  const instructions: TransactionInstruction[] = [
    ixVerify,
    ixOpen,
    ixDepositWithdraw,
    ixForward,
  ];
  const alt = await fetchLookupTable(connection, altAddress);

  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const msg = new TransactionMessage({
    payerKey: relayer.publicKey,
    recentBlockhash: blockhash,
    instructions,
  }).compileToV0Message([alt]);

  const tx = new VersionedTransaction(msg);
  tx.sign([relayer, userKp]);

  const signatureTx = await connection.sendTransaction(tx, {
    skipPreflight: false,
    preflightCommitment: "confirmed",
    maxRetries: 3,
  });
  await connection.confirmTransaction(signatureTx, "confirmed");

  const loanData = await (bnpl.account as any).bnplLoan.fetch(loan);
  if (!loanData.poolLegComplete) {
    throw new Error("pool_leg_complete no quedó en true tras la tx única");
  }
  const userToken = await getAccount(
    connection,
    userTokenAccount,
    "confirmed",
    tokenProgram
  );
  if (!userToken.delegate || !userToken.delegate.equals(bnplState)) {
    throw new Error("La delegación SPL al PDA BNPL no quedó activa");
  }
  if (msg.header.numRequiredSignatures !== 2) {
    throw new Error(
      `Se esperaban 2 firmas (user+relayer), recibido: ${msg.header.numRequiredSignatures}`
    );
  }

  console.log("✅ Compra + delegación en 1 tx v0");
  console.log("   tx:", signatureTx);
  console.log(
    "   firmas requeridas:",
    msg.header.numRequiredSignatures.toString()
  );
  console.log("   user:", userKp.publicKey.toBase58());
  console.log("   relayer fee payer:", relayer.publicKey.toBase58());
  console.log("   ALT:", altAddress.toBase58());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Cliente: invoca `verify_authorization` en `merso_authorization_rwa`.
 * Mensaje RWA (6 campos) → SHA256 → firma Ed25519 del EXECUTOR (off-chain).
 *
 * Uso (desde la raíz del repo):
 *   npx ts-node scripts/test/merso_authorization_rwa/verify_authorization.ts \
 *     <customer> <item_id> <item_token> <item_price> <user_address> <nonce>
 *
 * El payer (ANCHOR_WALLET) paga la rent de la PDA `used_digest`.
 * El authority_signer debe ser un EXECUTOR en RolesState (firma off-chain con su keypair).
 */
import * as anchor from "@coral-xyz/anchor";
import { PublicKey, Keypair, SystemProgram } from "@solana/web3.js";
import * as fs from "fs";
import * as path from "path";

import {
  authorizationMessageDigestRwa,
  signAuthorizationDigestRwa,
} from "../utils/rwa-authorization-message";
import { getMersoAuthorizationRwaProgram } from "../utils/program";
import { getProvider } from "../utils/provider";

const USED_DIGEST_SEED = Buffer.from("used_digest");
const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");

const DEFAULT_EXECUTOR_REL = path.join(
  "wallets",
  "localnet",
  "roles",
  "executor.json"
);

function usage(): void {
  console.error(
    "❌ Uso: npx ts-node scripts/test/merso_authorization_rwa/verify_authorization.ts \\"
  );
  console.error(
    "     <customer> <item_id> <item_token> <item_price> <user_address> <nonce>"
  );
  console.error("");
  console.error(
    "  Campos RWA (paridad Authorization.sol / on-chain): customer, item_id, item_token,"
  );
  console.error("  item_price, user_address, nonce (u64 como decimal).");
}

function parseU64(label: string, s: string): bigint {
  const t = s.trim();
  if (!/^\d+$/.test(t)) {
    throw new Error(`${label}: se esperaba entero decimal u64, recibido: ${s}`);
  }
  return BigInt(t);
}

function loadExecutorKeypair(providerPayer: Keypair): Keypair {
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
    const kp = Keypair.fromSecretKey(new Uint8Array(raw));
    console.log(
      "   Executor (keypair):",
      kp.publicKey.toBase58(),
      `← ${candidate}`
    );
    return kp;
  }

  console.log(
    "   Executor (wallet payer / ANCHOR_WALLET):",
    providerPayer.publicKey.toBase58()
  );
  return providerPayer;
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
    itemTokenStr,
    itemPriceStr,
    userAddressStr,
    nonceStr,
  ] = argv;

  const customer = new PublicKey(customerStr);
  const itemId = parseU64("item_id", itemIdStr);
  const itemToken = new PublicKey(itemTokenStr);
  const itemPrice = parseU64("item_price", itemPriceStr);
  const userAddress = new PublicKey(userAddressStr);
  const nonce = parseU64("nonce", nonceStr);

  const provider = await getProvider();
  const payer = (provider.wallet as anchor.Wallet).payer;
  const authProgram = getMersoAuthorizationRwaProgram(provider);
  const authProgramId = authProgram.programId;

  const masterPidStr = process.env.MERSO_MASTER_RWA_PROGRAM_ID?.trim();
  if (!masterPidStr) {
    throw new Error("Define MERSO_MASTER_RWA_PROGRAM_ID en .env");
  }
  const masterProgramId = new PublicKey(masterPidStr);

  const [masterStatePda] = PublicKey.findProgramAddressSync(
    [MASTER_SEED],
    masterProgramId
  );
  const [rolesStatePda] = PublicKey.findProgramAddressSync(
    [ROLES_STATE_SEED],
    masterProgramId
  );

  const executorKp = loadExecutorKeypair(payer);

  const digest = authorizationMessageDigestRwa(
    customer,
    itemId,
    itemToken,
    itemPrice,
    userAddress,
    nonce
  );
  const signature = signAuthorizationDigestRwa(executorKp, digest);

  const [usedDigestPda] = PublicKey.findProgramAddressSync(
    [USED_DIGEST_SEED, digest],
    authProgramId
  );

  console.log("\n🚀 verify_authorization (merso_authorization_rwa)");
  console.log("   Payer:", provider.wallet.publicKey.toBase58());
  console.log("   merso_master_program:", masterProgramId.toBase58());
  console.log("   master_state:", masterStatePda.toBase58());
  console.log("   roles_state:", rolesStatePda.toBase58());
  console.log("   authority_signer:", executorKp.publicKey.toBase58());
  console.log("   used_digest PDA:", usedDigestPda.toBase58());
  console.log("   Digest (hex):", digest.toString("hex"));
  console.log("   Nonce:", nonce.toString());

  try {
    const tx = await (authProgram.methods as any)
      .verifyAuthorization(
        customer,
        new anchor.BN(itemId.toString()),
        itemToken,
        new anchor.BN(itemPrice.toString()),
        userAddress,
        new anchor.BN(nonce.toString()),
        Array.from(signature)
      )
      .accounts({
        payer: provider.wallet.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        authoritySigner: executorKp.publicKey,
        rolesState: rolesStatePda,
        usedDigest: usedDigestPda,
        systemProgram: SystemProgram.programId,
      })
      .signers([payer])
      .rpc();

    console.log("\n✅ verify_authorization OK. Tx:", tx);
    console.log("   PDA used_digest (anti-replay):", usedDigestPda.toBase58());
  } catch (err: unknown) {
    const e = err as { message?: string; logs?: string[] };
    console.error("\n❌ Error:", e.message ?? err);
    if (e.logs?.length) {
      console.log("\nLogs:");
      e.logs.forEach((log: string) => console.log("  ", log));
    }
    process.exit(1);
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

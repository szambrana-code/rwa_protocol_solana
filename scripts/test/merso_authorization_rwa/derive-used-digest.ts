/**
 * Utilidad: deriva digest SHA256 + PDA `used_digest` sin enviar transacción.
 * Mismos 6 argumentos que verify_authorization.ts.
 *
 * Uso:
 *   npx ts-node scripts/test/merso_authorization_rwa/derive-used-digest.ts \
 *     <customer> <item_id> <item_token> <item_price> <user_address> <nonce>
 *
 * Requiere MERSO_AUTHORIZATION_RWA_PROGRAM_ID en .env (para la PDA del programa).
 */
import { PublicKey } from "@solana/web3.js";

import { authorizationMessageDigestRwa } from "../utils/rwa-authorization-message";
import { loadEnvFileOptional } from "../utils/env";

const USED_DIGEST_SEED = Buffer.from("used_digest");

loadEnvFileOptional();

function parseU64(label: string, s: string): bigint {
  const t = s.trim();
  if (!/^\d+$/.test(t)) {
    throw new Error(`${label}: se esperaba entero decimal u64, recibido: ${s}`);
  }
  return BigInt(t);
}

function main(): void {
  const argv = process.argv.slice(2);
  if (argv.length < 6) {
    console.error(
      "Uso: npx ts-node scripts/test/merso_authorization_rwa/derive-used-digest.ts \\"
    );
    console.error(
      "  <customer> <item_id> <item_token> <item_price> <user_address> <nonce>"
    );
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

  const digest = authorizationMessageDigestRwa(
    customer,
    itemId,
    itemToken,
    itemPrice,
    userAddress,
    nonce
  );

  const pidStr = process.env.MERSO_AUTHORIZATION_RWA_PROGRAM_ID?.trim();
  if (!pidStr) {
    throw new Error(
      "Define MERSO_AUTHORIZATION_RWA_PROGRAM_ID en .env para derivar la PDA."
    );
  }
  const programId = new PublicKey(pidStr);

  const [usedDigestPda, bump] = PublicKey.findProgramAddressSync(
    [USED_DIGEST_SEED, digest],
    programId
  );

  console.log("Digest SHA256 (hex):", digest.toString("hex"));
  console.log("Digest (bytes):", digest.length);
  console.log("used_digest PDA:", usedDigestPda.toBase58());
  console.log("bump:", bump);
  console.log("program id:", programId.toBase58());
}

main();

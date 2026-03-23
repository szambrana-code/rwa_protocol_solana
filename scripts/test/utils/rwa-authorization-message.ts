/**
 * Mensaje canónico RWA (6 campos, 120 bytes) + digest SHA256 + firma Ed25519.
 * Debe coincidir con `merso_common::helpers::serialize_authorization_message` /
 * `authorization_message_digest` y con `contracts/Authorization.sol` (campos semánticos).
 *
 * Orden: customer(32), item_id(8 LE), item_token(32), item_price(8 LE), user_address(32), nonce(8 LE).
 */
import { Keypair, PublicKey } from "@solana/web3.js";
import * as crypto from "crypto";
import * as nacl from "tweetnacl";

export const AUTHORIZATION_MESSAGE_LEN = 120;

export function serializeAuthorizationMessageRwa(
  customer: PublicKey,
  itemId: number | bigint,
  itemToken: PublicKey,
  itemPrice: number | bigint,
  userAddress: PublicKey,
  nonce: number | bigint
): Buffer {
  const buf = Buffer.alloc(AUTHORIZATION_MESSAGE_LEN);
  let off = 0;
  buf.set(customer.toBytes(), off);
  off += 32;
  buf.writeBigUInt64LE(BigInt(itemId), off);
  off += 8;
  buf.set(itemToken.toBytes(), off);
  off += 32;
  buf.writeBigUInt64LE(BigInt(itemPrice), off);
  off += 8;
  buf.set(userAddress.toBytes(), off);
  off += 32;
  buf.writeBigUInt64LE(BigInt(nonce), off);
  return buf;
}

export function authorizationMessageDigestRwa(
  customer: PublicKey,
  itemId: number | bigint,
  itemToken: PublicKey,
  itemPrice: number | bigint,
  userAddress: PublicKey,
  nonce: number | bigint
): Buffer {
  const serialized = serializeAuthorizationMessageRwa(
    customer,
    itemId,
    itemToken,
    itemPrice,
    userAddress,
    nonce
  );
  return Buffer.from(crypto.createHash("sha256").update(serialized).digest());
}

/** Firma Ed25519 del digest (32 bytes); devuelve 64 bytes. */
export function signAuthorizationDigestRwa(
  executorKeypair: Keypair,
  digest: Buffer
): Uint8Array {
  if (digest.length !== 32) {
    throw new Error("Digest must be 32 bytes");
  }
  const secretKey = executorKeypair.secretKey;
  if (secretKey.length !== 64) {
    throw new Error("Keypair secretKey must be 64 bytes");
  }
  return nacl.sign.detached(digest, secretKey);
}

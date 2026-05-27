/**
 * Mensaje canónico RWA (6 campos) + SHA256 + firma Ed25519.
 * Alineado con `scripts/test/utils/rwa-authorization-message.ts` y on-chain `merso_common`.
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
  return nacl.sign.detached(new Uint8Array(digest), secretKey);
}

import type { AccountInfo } from "@solana/web3.js";
import { PublicKey, SystemProgram, type TransactionInstruction } from "@solana/web3.js";
import {
  createSyncNativeInstruction,
  NATIVE_MINT,
  NATIVE_MINT_2022,
  unpackAccount,
} from "@solana/spl-token";

export function isWrappedNativeSolMint(mint: PublicKey): boolean {
  return mint.equals(NATIVE_MINT) || mint.equals(NATIVE_MINT_2022);
}

/**
 * PNPL con mint WSOL: por defecto la tx de compra **no** incluye wrap nativo (hay que prefundir
 * vía `POST /merso-bnpl-prefund-wsol-wrap`); la firma de compra mueve principalmente el ~50% al pool.
 *
 * - `BNPL_WSOL_INLINE_WRAP=true` — legado: wrap en la misma tx PNPL (la wallet puede mostrar −SOL + WSOL).
 * - `BNPL_REQUIRE_PREFUNDED_WSOL=false` — mismo efecto que inline (compat con desactivar explícitamente).
 */
export function bnplWsolPrefundPurchaseRequired(itemMint: PublicKey): boolean {
  if (!isWrappedNativeSolMint(itemMint)) return false;
  const legacyOff = process.env.BNPL_REQUIRE_PREFUNDED_WSOL?.trim().toLowerCase();
  if (legacyOff === "0" || legacyOff === "false" || legacyOff === "no") {
    return false;
  }
  const inline = process.env.BNPL_WSOL_INLINE_WRAP?.trim().toLowerCase();
  if (inline === "1" || inline === "true" || inline === "yes") {
    return false;
  }
  return true;
}

export function readTokenAccountAmountOrZero(
  ata: PublicKey,
  info: AccountInfo<Buffer> | null,
  tokenProgram: PublicKey
): bigint {
  if (info === null || !info.owner.equals(tokenProgram) || info.data.length < 165) {
    return 0n;
  }
  try {
    const u = unpackAccount(ata, info, tokenProgram);
    return BigInt(u.amount.toString());
  } catch {
    return 0n;
  }
}

export type WrapNativeSolBuildResult = {
  instructions: TransactionInstruction[];
  wrapLamports: bigint;
  currentWrappedLamports: bigint;
};

/**
 * Anteponer a la ix que debita SPL: el comprador firma transfer nativo → su ATA WSOL + syncNative.
 * `requiredWrappedLamports`: mínimo en la ATA antes de esa ix (upfront = item_price; BNPL = item_price
 * porque tras el 50% al pool el approve exige el otro 50% aún en la ATA).
 */
export function buildWrapNativeSolInstructions(opts: {
  buyerWallet: PublicKey;
  userTokenAccount: PublicKey;
  itemMint: PublicKey;
  tokenProgram: PublicKey;
  requiredWrappedLamports: bigint;
  currentWrappedLamports: bigint;
  skipWrap: boolean;
}): WrapNativeSolBuildResult {
  const base = (): WrapNativeSolBuildResult => ({
    instructions: [],
    wrapLamports: 0n,
    currentWrappedLamports: opts.currentWrappedLamports,
  });
  if (!isWrappedNativeSolMint(opts.itemMint) || opts.skipWrap) {
    return base();
  }
  const need =
    opts.requiredWrappedLamports > opts.currentWrappedLamports
      ? opts.requiredWrappedLamports - opts.currentWrappedLamports
      : 0n;
  if (need <= 0n) {
    return base();
  }
  if (need > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(
      "Importe demasiado grande para wrap automático de SOL (límite SystemProgram.transfer)."
    );
  }
  return {
    instructions: [
      SystemProgram.transfer({
        fromPubkey: opts.buyerWallet,
        toPubkey: opts.userTokenAccount,
        lamports: Number(need),
      }),
      createSyncNativeInstruction(opts.userTokenAccount, opts.tokenProgram),
    ],
    wrapLamports: need,
    currentWrappedLamports: opts.currentWrappedLamports,
  };
}

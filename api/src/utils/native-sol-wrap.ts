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
 * Anteponer a la ix que debita SPL: el comprador firma `SystemProgram.transfer` (lamports nativos)
 * hacia su ATA WSOL + `sync_native`. Así el importe sale del **saldo SOL nativo** de la wallet hasta
 * el tope `need`; la parte SPL posterior opera sobre WSOL ya acreditado en la ATA.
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

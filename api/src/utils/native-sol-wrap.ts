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

/** Metadatos opcionales en JSON de `/merso-buy-item` cuando el mint es WSOL (pago en SOL vía SPL). */
export type WsolPaymentMeta = {
  wsolNativeWrapLamports: string;
  wsolExistingWrappedLamportsBeforeTx: string;
  wsolItemPriceLamports: string;
  wsolPaymentExplanation: string;
};

/**
 * Texto + cifras para que el cliente no confunda el «balance WSOL» de la simulación con un segundo pago:
 * el importe del ítem es siempre `itemPriceLamports`; el wrap solo aporta la diferencia desde SOL nativo.
 */
export type BnplNativeWrapSkipReason = "prefund" | "skip_env";

export function wsolPaymentMetaForResponse(params: {
  itemMint: PublicKey;
  itemPriceLamports: bigint;
  wrapLamports: bigint;
  existingWrappedLamports: bigint;
  nativeWrapSkipped: boolean;
  flow: "UPFRONT" | "PNPL";
  /** Solo flujo PNPL cuando `nativeWrapSkipped` es true. */
  bnplNativeWrapSkipReason?: BnplNativeWrapSkipReason;
}): WsolPaymentMeta | undefined {
  if (!isWrappedNativeSolMint(params.itemMint)) return undefined;
  const ip = params.itemPriceLamports.toString();
  const ex = params.existingWrappedLamports.toString();
  if (params.nativeWrapSkipped) {
    const upfrontNote =
      params.flow === "UPFRONT"
        ? " Por defecto UPFRONT+WSOL no incluye wrap en esta firma (`wsolNativeWrapLamports` 0). Para wrap en la misma tx: `UPFRONT_INLINE_WSOL_WRAP=true`."
        : "";
    return {
      wsolNativeWrapLamports: "0",
      wsolExistingWrappedLamportsBeforeTx: ex,
      wsolItemPriceLamports: ip,
      wsolPaymentExplanation:
        `Sin transfer nativo→WSOL en esta transacción: el cobro es solo SPL desde tu ATA (≥ ${ip} lamports ya en WSOL). itemPriceRaw es el total del ítem.${upfrontNote}` +
        (params.flow === "PNPL"
          ? params.bnplNativeWrapSkipReason === "prefund"
            ? " Modo prefund BNPL (`BNPL_INLINE_WSOL_WRAP=false`): sin wrap en esta firma. Usa `POST /merso-prepare-wsol-wrap` antes o activa `BNPL_INLINE_WSOL_WRAP=true`."
            : " (BNPL: wrap omitido por `BNPL_SKIP_NATIVE_WRAP=true` o equivalente.)"
          : ""),
    };
  }
  const wl = params.wrapLamports.toString();
  if (params.flow === "UPFRONT") {
    return {
      wsolNativeWrapLamports: wl,
      wsolExistingWrappedLamportsBeforeTx: ex,
      wsolItemPriceLamports: ip,
      wsolPaymentExplanation:
        `Pago del ítem en SOL (mint WSOL SPL): el precio total es ${ip} lamports (mismo valor que itemPriceRaw). ` +
        `Tu ATA WSOL ya tenía ${ex} lamports antes de esta tx; se convierten ${wl} lamports más desde tu saldo nativo (wrap) y el programa transfiere el total en la compra. ` +
        `La wallet puede mostrar SOL nativo y WSOL por separado: es un solo pago del ítem, no dos importes independientes.`,
    };
  }
  return {
    wsolNativeWrapLamports: wl,
    wsolExistingWrappedLamportsBeforeTx: ex,
    wsolItemPriceLamports: ip,
    wsolPaymentExplanation:
      `BNPL en SOL (WSOL): precio total del ítem ${ip} lamports; la tx necesita esa cantidad en tu ATA (≈50% al pool, resto delegado BNPL). ` +
      `Antes tenías ${ex} lamports WSOL en el ATA; se añaden ${wl} desde SOL nativo (wrap). ` +
      `Las líneas de «Wrapped SOL» / aprobaciones en la wallet no sustituyen itemPriceRaw: el coste del ítem es ${ip} lamports.`,
  };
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

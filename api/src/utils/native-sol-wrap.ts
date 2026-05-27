import type { AccountInfo, Commitment, Connection } from "@solana/web3.js";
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

/** Metadatos técnicos solo para logs de servidor (no se exponen en la respuesta HTTP de `/merso-buy-item`). */
export type WsolPaymentMeta = {
  wsolNativeWrapLamports: string;
  wsolExistingWrappedLamportsBeforeTx: string;
  wsolItemPriceLamports: string;
  wsolPaymentExplanation: string;
};

/**
 * Texto + cifras para logs internos (simulación wallet vs importe ítem). No se envía en el JSON público de compra.
 */
export type BnplNativeWrapSkipReason = "prefund" | "skip_env" | "phased";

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
            : params.bnplNativeWrapSkipReason === "phased"
            ? " Flujo WSOL en dos pasos: el wrap se firmó aparte (`POST /merso-prepare-wsol-purchase` phase=wrap). Esta firma es solo BNPL sin SOL nativo hacia el ATA."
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

/**
 * Saldo SPL en la ATA vía RPC (parseo oficial). Evita subestimar el wrap con Token-2022 / extensiones
 * frente a `unpackAccount` sobre `getAccountInfo` crudo.
 */
export async function readSplTokenBalanceU64FromRpc(
  connection: Connection,
  ata: PublicKey,
  commitment: Commitment
): Promise<bigint> {
  try {
    const r = await connection.getTokenAccountBalance(ata, commitment);
    return BigInt(r.value.amount);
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

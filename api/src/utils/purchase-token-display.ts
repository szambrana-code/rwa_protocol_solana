import type { Connection } from "@solana/web3.js";
import { PublicKey } from "@solana/web3.js";
import {
  getMint,
  NATIVE_MINT,
  NATIVE_MINT_2022,
} from "@solana/spl-token";

export type PurchaseTokenDisplay = {
  decimals: number;
  /** Para UI cuando la wallet no etiqueta el mint (p. ej. WSOL). Vacío si no hay heurística. */
  symbolHint: string;
};

export async function getPurchaseTokenDisplay(
  connection: Connection,
  mint: PublicKey,
  tokenProgram: PublicKey
): Promise<PurchaseTokenDisplay> {
  if (mint.equals(NATIVE_MINT) || mint.equals(NATIVE_MINT_2022)) {
    return { decimals: 9, symbolHint: "SOL" };
  }
  const m = await getMint(connection, mint, undefined, tokenProgram);
  return { decimals: m.decimals, symbolHint: "" };
}

/** Formato estable para bigint + decimales (evita float). */
export function formatRawTokenAmount(raw: bigint, decimals: number): string {
  if (decimals < 0 || decimals > 36) {
    return raw.toString();
  }
  const neg = raw < 0n;
  let n = neg ? -raw : raw;
  const scale = 10n ** BigInt(decimals);
  const intPart = n / scale;
  const frac = n % scale;
  if (decimals === 0) {
    return (neg ? "-" : "") + intPart.toString();
  }
  let fracStr = frac.toString().padStart(decimals, "0");
  fracStr = fracStr.replace(/0+$/, "");
  if (fracStr === "") {
    return (neg ? "-" : "") + intPart.toString();
  }
  return (neg ? "-" : "") + `${intPart.toString()}.${fracStr}`;
}

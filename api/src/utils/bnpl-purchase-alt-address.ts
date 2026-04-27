import { getBnplAltPointer } from "../models/bnpl-alt-pointer.model";

/**
 * Dirección ALT para compra BNPL v0: override en BD (`bnpl_alt_pointers`) si existe fila para `network_id`,
 * si no la variable `BNPL_PURCHASE_ALT_ADDRESS`.
 */
export async function requireBnplPurchaseAltPubkey(networkId: number): Promise<string> {
  const ptr = await getBnplAltPointer(networkId);
  if (ptr?.trim()) return ptr.trim();
  const env = process.env.BNPL_PURCHASE_ALT_ADDRESS?.trim();
  if (!env) {
    throw new Error(
      "Define BNPL_PURCHASE_ALT_ADDRESS (ALT extendida con las cuentas del flujo; ver scripts create-extend-alt-purchase-flow)."
    );
  }
  return env;
}

/**
 * ALT para upfront v0: `UPFRONT_PURCHASE_ALT_ADDRESS` tiene prioridad; si no, mismo puntero que BNPL (`bnpl_alt_pointers` → env).
 * Sin ninguna fuente, la compra upfront puede armarse sin ALT (legacy); el auto-extend usa las mismas variables BNPL_ALT_* que BNPL.
 */
export async function resolveUpfrontAltPubkey(
  networkId: number
): Promise<string | undefined> {
  const upfrontOnly = process.env.UPFRONT_PURCHASE_ALT_ADDRESS?.trim();
  if (upfrontOnly) return upfrontOnly;
  const ptr = await getBnplAltPointer(networkId);
  if (ptr?.trim()) return ptr.trim();
  return process.env.BNPL_PURCHASE_ALT_ADDRESS?.trim();
}

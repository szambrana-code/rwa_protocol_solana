import { PublicKey } from "@solana/web3.js";

function isPublicKeyLike(v: unknown): v is PublicKey {
  return (
    v !== null &&
    typeof v === "object" &&
    typeof (v as PublicKey).toBase58 === "function"
  );
}

/** Cuentas Anchor suelen traer `BN` (bn.js); serializar a string decimal. */
function isBnLike(v: unknown): boolean {
  if (v === null || typeof v !== "object") return false;
  const ctor = (v as object).constructor?.name;
  return ctor === "BN" || ctor === "Long" || ctor === "bn";
}

/**
 * Convierte PublicKey, BN y objetos anidados a tipos JSON-serializables.
 */
export function toPlainJson(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return value;
  if (typeof value === "bigint") return value.toString();
  if (isPublicKeyLike(value)) return value.toBase58();
  if (isBnLike(value)) return String(value);
  if (Array.isArray(value)) return value.map(toPlainJson);
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o)) out[k] = toPlainJson(o[k]);
    return out;
  }
  return value;
}

/**
 * Salida uniforme: firma de transacción + payload legible.
 */
export function printOperationResult(
  instructionLabel: string,
  signature: string | null,
  result: unknown
): void {
  console.log("\n── Resultado ──");
  console.log("instrucción:", instructionLabel);
  console.log("signature:", signature ?? "(ninguna — sin transacción enviada)");
  console.log("datos:");
  console.log(JSON.stringify(toPlainJson(result), null, 2));
}

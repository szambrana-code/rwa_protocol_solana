import * as fs from "fs";
import { Keypair } from "@solana/web3.js";

/**
 * Carga keypair desde JSON (array de bytes) en ruta o desde base64 del JSON.
 */
export function loadKeypairFromPathOrBase64(pathOrBase64: string): Keypair {
  const trimmed = pathOrBase64.trim();
  if (trimmed.startsWith("[")) {
    const data = JSON.parse(trimmed) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(data));
  }
  if (fs.existsSync(trimmed)) {
    const raw = JSON.parse(fs.readFileSync(trimmed, "utf8")) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(raw));
  }
  const decoded = Buffer.from(trimmed, "base64").toString("utf8");
  const data = JSON.parse(decoded) as number[];
  return Keypair.fromSecretKey(Uint8Array.from(data));
}

export function loadRelayerKeypair(): Keypair {
  const b64 = process.env.BNPL_RELAYER_KEYPAIR_BASE64?.trim();
  const p = process.env.BNPL_RELAYER_KEYPAIR_PATH?.trim();
  if (b64) {
    const json = Buffer.from(b64, "base64").toString("utf8");
    const data = JSON.parse(json) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(data));
  }
  if (p) {
    return loadKeypairFromPathOrBase64(p);
  }
  throw new Error(
    "Define BNPL_RELAYER_KEYPAIR_PATH o BNPL_RELAYER_KEYPAIR_BASE64 para firmar compras BNPL."
  );
}

export function loadExecutorKeypair(): Keypair {
  const b64 = process.env.BNPL_EXECUTOR_KEYPAIR_BASE64?.trim();
  const p =
    process.env.BNPL_EXECUTOR_KEYPAIR_PATH?.trim() ||
    process.env.EXECUTOR_KEYPAIR_PATH?.trim() ||
    process.env.RWA_EXECUTOR_WALLET?.trim();
  if (b64) {
    const json = Buffer.from(b64, "base64").toString("utf8");
    const data = JSON.parse(json) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(data));
  }
  if (p) {
    return loadKeypairFromPathOrBase64(p);
  }
  throw new Error(
    "Define BNPL_EXECUTOR_KEYPAIR_PATH (o EXECUTOR_KEYPAIR_PATH) para firmar el digest de autorización."
  );
}

/**
 * Keypair de **autoridad** de la ALT BNPL (extend on-chain). Opcional; solo si `BNPL_ALT_AUTO_EXTEND`.
 */
export function tryLoadBnplAltAuthorityKeypair(): Keypair | null {
  const b64 = process.env.BNPL_ALT_AUTHORITY_KEYPAIR_BASE64?.trim();
  const p = process.env.BNPL_ALT_AUTHORITY_KEYPAIR_PATH?.trim();
  try {
    if (b64) {
      const json = Buffer.from(b64, "base64").toString("utf8");
      const data = JSON.parse(json) as number[];
      return Keypair.fromSecretKey(Uint8Array.from(data));
    }
    if (p) {
      return loadKeypairFromPathOrBase64(p);
    }
  } catch {
    /* caller / logger */
  }
  return null;
}

import { Connection, type Commitment, PublicKey } from "@solana/web3.js";
import path from "path";

/** Mismo default que `declare_id!` en `programs/merso_master_rwa`. */
const DEFAULT_MERSO_MASTER_RWA_PROGRAM_ID =
  "Hy8twh1kPC1VG8zZpEh3qA8hSnAR2hajGkeWXRuF4xdH";

let connectionSingleton: Connection | null = null;

export function getMasterProgramId(): PublicKey {
  const raw = process.env.MERSO_MASTER_RWA_PROGRAM_ID?.trim();
  return new PublicKey(raw || DEFAULT_MERSO_MASTER_RWA_PROGRAM_ID);
}

export function getCommitment(): Commitment {
  const c = process.env.SOLANA_COMMITMENT?.trim();
  if (c === "processed" || c === "confirmed" || c === "finalized") {
    return c;
  }
  return "confirmed";
}

/**
 * RPC (orden): `HELIUS_RPC_URL` → `ANCHOR_PROVIDER_URL` → `SOLANA_RPC_URL` → devnet público.
 */
export function getConnection(): Connection {
  if (!connectionSingleton) {
    const rpc =
      process.env.HELIUS_RPC_URL?.trim() ||
      process.env.ANCHOR_PROVIDER_URL?.trim() ||
      process.env.SOLANA_RPC_URL?.trim() ||
      "https://api.devnet.solana.com";
    connectionSingleton = new Connection(rpc, getCommitment());
  }
  return connectionSingleton;
}

/** IDL `merso_master_rwa.json` respecto a la raíz del monorepo (`target/idl/`). */
export function resolveMasterIdlPath(): string {
  const envPath = process.env.MERSO_MASTER_RWA_IDL_PATH?.trim();
  if (envPath) {
    return envPath;
  }
  return path.join(__dirname, "../../..", "target", "idl", "merso_master_rwa.json");
}

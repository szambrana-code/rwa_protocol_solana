import { AddressLookupTableProgram, type Connection, PublicKey } from "@solana/web3.js";
import { getCommitment } from "../config/solana";
import { HttpError } from "../middleware/errorHandler";

export function dedupePubkeys(keys: PublicKey[]): PublicKey[] {
  const seen = new Set<string>();
  const out: PublicKey[] = [];
  for (const k of keys) {
    const s = k.toBase58();
    if (!seen.has(s)) {
      seen.add(s);
      out.push(k);
    }
  }
  return out;
}

/** Por debajo, `AddressLookupTableAccount.deserialize` revienta con buffer OOB. */
export const ALT_ACCOUNT_MIN_DATA_LEN = 56;

export async function fetchLookupTable(altAddress: PublicKey, connection: Connection) {
  const commitment = getCommitment();
  const rpcUrl = connection.rpcEndpoint;

  const info = await connection.getAccountInfo(altAddress, commitment);
  if (!info) {
    throw new Error(
      `ALT ${altAddress.toBase58()} no existe en la RPC de la API (${rpcUrl}). ` +
        "Crea o extiende la tabla en esa misma red y copia la pubkey a api/.env."
    );
  }
  if (!info.owner.equals(AddressLookupTableProgram.programId)) {
    throw new Error(
      `ALT ${altAddress.toBase58()} no es una Address Lookup Table: ` +
        `owner de la cuenta=${info.owner.toBase58()} (esperado programa ALT ${AddressLookupTableProgram.programId.toBase58()}).`
    );
  }
  if (info.data.length < ALT_ACCOUNT_MIN_DATA_LEN) {
    throw new Error(
      `ALT ${altAddress.toBase58()} tiene datos demasiado cortos (${
        info.data.length
      } bytes) para ser válida.`
    );
  }

  let maybeAlt: Awaited<ReturnType<typeof connection.getAddressLookupTable>>;
  try {
    maybeAlt = await connection.getAddressLookupTable(altAddress, {
      commitment,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(
      `No se pudo deserializar la ALT ${altAddress.toBase58()} (RPC ${rpcUrl}): ${msg}.`
    );
  }
  if (!maybeAlt.value) {
    throw new Error(
      `ALT ${altAddress.toBase58()}: la RPC devolvió cuenta sin estado utilizable.`
    );
  }
  return maybeAlt.value;
}

export function keysMissingFromAlt(
  keys: PublicKey[],
  altAddresses: readonly PublicKey[]
): PublicKey[] {
  return keys.filter((k) => !altAddresses.some((a) => a.equals(k)));
}

const ALT_RPC_SYNC_MAX_ATTEMPTS = 28;
const ALT_RPC_SYNC_INITIAL_MS = 100;

/**
 * Tras `extendLookupTable`, algunas RPC devuelven la ALT antigua unos ciclos;
 * compilar v0 con ese snapshot produce "Transaction address table lookup uses an invalid index".
 */
export async function fetchAltUntilKeysPresent(
  altAddress: PublicKey,
  keysRequiredInAlt: PublicKey[],
  connection: Connection
) {
  let lastMissing = keysRequiredInAlt;
  for (let attempt = 0; attempt < ALT_RPC_SYNC_MAX_ATTEMPTS; attempt++) {
    const altAcc = await fetchLookupTable(altAddress, connection);
    const addrs = altAcc.state.addresses;
    lastMissing = keysMissingFromAlt(keysRequiredInAlt, addrs);
    if (lastMissing.length === 0) {
      return altAcc;
    }
    if (attempt < ALT_RPC_SYNC_MAX_ATTEMPTS - 1) {
      const delayMs = Math.min(1200, ALT_RPC_SYNC_INITIAL_MS + attempt * 90);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  const preview = lastMissing
    .slice(0, 8)
    .map((p) => p.toBase58())
    .join(", ");
  throw new HttpError(
    422,
    `La ALT no reflejó todas las direcciones tras extenderla (${lastMissing.length} faltante(s); reintentos RPC agotados). ` +
      `Primeras: ${preview}. Reintenta o usa la misma RPC en cliente y API.`,
    "BNPL_ALT_RPC_STALE"
  );
}

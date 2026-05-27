import type { Connection, Finality, ParsedTransactionWithMeta } from "@solana/web3.js";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Cuentas tocadas por la tx: estáticas + las resueltas vía ALT (`loadedAddresses`).
 * Necesario para v0+ALT: el PDA del préstamo puede no aparecer solo en `accountKeys`.
 */
export function parsedTransactionAllAccountKeysBase58(
  parsed: ParsedTransactionWithMeta
): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  const add = (s: string) => {
    if (!seen.has(s)) {
      seen.add(s);
      keys.push(s);
    }
  };
  for (const a of parsed.transaction.message.accountKeys) {
    add(a.pubkey.toBase58());
  }
  const loaded = parsed.meta?.loadedAddresses;
  if (loaded) {
    for (const pk of loaded.writable) add(pk.toBase58());
    for (const pk of loaded.readonly) add(pk.toBase58());
  }
  return keys;
}

/**
 * Tras `sendTransaction`, el nodo a veces aún no sirve `getParsedTransaction` (null);
 * reintenta antes de fallar la confirmación HTTP.
 */
export async function getParsedTransactionWithRetry(
  connection: Connection,
  signature: string,
  opts: { commitment: Finality; maxAttempts?: number }
): Promise<ParsedTransactionWithMeta | null> {
  const max = opts.maxAttempts ?? 12;
  let delayMs = 80;
  for (let attempt = 0; attempt < max; attempt++) {
    const parsed = await connection.getParsedTransaction(signature, {
      maxSupportedTransactionVersion: 0,
      commitment: opts.commitment,
    });
    if (parsed) {
      return parsed;
    }
    await sleep(Math.min(delayMs, 400));
    delayMs = Math.min(Math.floor(delayMs * 1.4), 400);
  }
  return connection.getParsedTransaction(signature, {
    maxSupportedTransactionVersion: 0,
    commitment: "finalized",
  });
}

/**
 * Fondo de cuentas para tests Mocha contra Solana.
 *
 * - **Localnet** (`localhost` / `127.0.0.1` en ANCHOR_PROVIDER_URL o HELIUS_RPC_URL):
 *   usa `requestAirdrop` (salvo `RWA_TEST_NO_AIRDROP=1`).
 * - **Devnet / otros RPC** (p. ej. Helius): no usa airdrop (suele fallar con 403 “faucet limit”);
 *   transfiere desde `payer` (ANCHOR_WALLET). Si `recipient === payer` y falta SOL, lanza error claro.
 */
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";

function providerUrl(): string {
  return (
    process.env.ANCHOR_PROVIDER_URL?.trim() ||
    process.env.HELIUS_RPC_URL?.trim() ||
    process.env.SOLANA_RPC_URL?.trim() ||
    ""
  );
}

export function isLocalnetRpcUrl(url: string): boolean {
  return /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(url);
}

/** Si true, intenta airdrop en localnet. */
export function shouldUseAirdropForTests(): boolean {
  if (process.env.RWA_TEST_NO_AIRDROP === "1") {
    return false;
  }
  return isLocalnetRpcUrl(providerUrl());
}

/**
 * Deja `recipient` con al menos `minSol` SOL.
 */
export async function fundKeypairForTests(
  connection: Connection,
  payer: Keypair,
  recipient: Keypair,
  minSol: number
): Promise<void> {
  const minLamports = Math.floor(minSol * LAMPORTS_PER_SOL);
  const current = await connection.getBalance(recipient.publicKey);
  if (current >= minLamports) {
    return;
  }
  const need = minLamports - current;

  if (shouldUseAirdropForTests()) {
    const sig = await connection.requestAirdrop(recipient.publicKey, need);
    await connection.confirmTransaction(sig, "confirmed");
    return;
  }

  if (recipient.publicKey.equals(payer.publicKey)) {
    throw new Error(
      `[tests] La ANCHOR_WALLET (${recipient.publicKey.toBase58()}) tiene ${(
        current / LAMPORTS_PER_SOL
      ).toFixed(4)} SOL; se requieren ≥ ${minSol} SOL. ` +
        "En devnet el airdrop por RPC está limitado (p. ej. Helius 403). Transfiere SOL a esa cuenta o ejecuta los tests en localnet (solana-test-validator)."
    );
  }

  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    recentBlockhash: blockhash,
    feePayer: payer.publicKey,
  }).add(
    SystemProgram.transfer({
      fromPubkey: payer.publicKey,
      toPubkey: recipient.publicKey,
      lamports: need,
    })
  );
  tx.sign(payer);
  const sig = await connection.sendRawTransaction(tx.serialize(), {
    skipPreflight: false,
    maxRetries: 5,
  });
  await connection.confirmTransaction(
    { signature: sig, blockhash, lastValidBlockHeight },
    "confirmed"
  );
}

/**
 * Utilidades compartidas para scripts cliente `merso_upfront_rwa`.
 */
import * as anchor from "@coral-xyz/anchor";
import { Connection, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  masterStatePda,
  rolesStatePda,
  upfrontCustomerPda,
  upfrontStatePda,
} from "../utils/pdas";

export function parseU64(label: string, s: string): bigint {
  const t = s.trim();
  if (!/^\d+$/.test(t)) {
    throw new Error(`${label}: se esperaba entero decimal u64, recibido: ${s}`);
  }
  return BigInt(t);
}

/** Fee upfront: 10..=1000 bps/1000. */
export function parseFeeBps1000(label: string, s: string): number {
  const n = Number(s);
  if (!Number.isInteger(n) || n < 10 || n > 1000) {
    throw new Error(
      `${label}: fee en bps/1000 debe ser entero 10..1000, recibido: ${s}`
    );
  }
  return n;
}

export function bn(n: bigint): anchor.BN {
  return new anchor.BN(n.toString());
}

export function upfrontPdas(params: {
  upfrontProgramId: PublicKey;
  masterProgramId: PublicKey;
  customerWallet: PublicKey;
}) {
  const { upfrontProgramId, masterProgramId, customerWallet } = params;
  return {
    upfrontState: upfrontStatePda(upfrontProgramId),
    masterState: masterStatePda(masterProgramId),
    rolesState: rolesStatePda(masterProgramId),
    customer: upfrontCustomerPda(upfrontProgramId, customerWallet),
  };
}

/** Owner del mint en cadena: `Tokenkeg…` o `TokenzQdB…` (debe coincidir con `token_program` en el programa). */
export async function fetchTokenProgramForMint(
  connection: Connection,
  mint: PublicKey
): Promise<PublicKey> {
  const info = await connection.getAccountInfo(mint);
  if (!info) {
    throw new Error(`Mint no encontrado en cadena: ${mint.toBase58()}`);
  }
  const owner = info.owner;
  if (owner.equals(TOKEN_PROGRAM_ID) || owner.equals(TOKEN_2022_PROGRAM_ID)) {
    return owner;
  }
  throw new Error(
    `Mint ${mint.toBase58()}: owner ${owner.toBase58()} no es spl-token ni token-2022`
  );
}

/**
 * Comprueba que las cuentas existen y las posee el programa SPL del mint.
 * Si falta un ATA, en cadena el owner suele ser SystemProgram → el programa devuelve InvalidTokenProgram (6012).
 */
export async function assertSplTokenAccountsForBuy(
  connection: Connection,
  tokenProgram: PublicKey,
  accounts: { label: string; pubkey: PublicKey }[]
): Promise<void> {
  const infos = await connection.getMultipleAccountsInfo(
    accounts.map((a) => a.pubkey)
  );
  for (let i = 0; i < accounts.length; i++) {
    const { label, pubkey } = accounts[i];
    const info = infos[i];
    if (info === null) {
      throw new Error(
        `No existe la cuenta (${label}): ${pubkey.toBase58()}. Crea el ATA (p. ej. npx ts-node scripts/test/merso_upfront_rwa/ensure-buy-item-atas.ts <customer_wallet> <item_mint> <user_pubkey> o --only-treasury).`
      );
    }
    if (!info.owner.equals(tokenProgram)) {
      const looksEmpty =
        info.owner.equals(SystemProgram.programId) && info.data.length === 0;
      throw new Error(
        `${label} (${pubkey.toBase58()}): owner on-chain ${info.owner.toBase58()} ≠ ${tokenProgram.toBase58()}${
          looksEmpty
            ? " — suele indicar ATA no creado o dirección incorrecta."
            : ""
        }`
      );
    }
  }
}

/** ATAs para `buy_item_from` (Token o Token-2022 vía `tokenProgram`, por defecto legacy). */
export function upfrontBuyAtas(params: {
  mint: PublicKey;
  user: PublicKey;
  payoutWallet: PublicKey;
  mersoTreasury: PublicKey;
  tokenProgram?: PublicKey;
}) {
  const tp = params.tokenProgram ?? TOKEN_PROGRAM_ID;
  const assoc = ASSOCIATED_TOKEN_PROGRAM_ID;
  const allowOffCurve = true;
  return {
    tokenProgram: tp,
    userTokenAccount: getAssociatedTokenAddressSync(
      params.mint,
      params.user,
      allowOffCurve,
      tp,
      assoc
    ),
    customerTokenAccount: getAssociatedTokenAddressSync(
      params.mint,
      params.payoutWallet,
      allowOffCurve,
      tp,
      assoc
    ),
    mersoTreasuryTokenAccount: getAssociatedTokenAddressSync(
      params.mint,
      params.mersoTreasury,
      allowOffCurve,
      tp,
      assoc
    ),
  };
}

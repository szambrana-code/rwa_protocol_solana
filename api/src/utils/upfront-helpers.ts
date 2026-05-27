import { Connection, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";

export async function fetchTokenProgramForMint(
  connection: Connection,
  mint: PublicKey
): Promise<PublicKey> {
  const info = await connection.getAccountInfo(mint);
  if (!info) {
    throw new Error(`Mint no encontrado: ${mint.toBase58()}`);
  }
  if (info.owner.equals(TOKEN_PROGRAM_ID)) {
    return TOKEN_PROGRAM_ID;
  }
  if (info.owner.equals(TOKEN_2022_PROGRAM_ID)) {
    return TOKEN_2022_PROGRAM_ID;
  }
  throw new Error(`Mint ${mint.toBase58()}: owner no es spl-token ni token-2022`);
}

/** ATAs para `buy_item_from`: fee → vault del pool (`poolState`), neto → payout (paridad BNPL). */
export function upfrontBuyAtas(params: {
  mint: PublicKey;
  user: PublicKey;
  payoutWallet: PublicKey;
  poolState: PublicKey;
  tokenProgram: PublicKey;
}): {
  tokenProgram: PublicKey;
  userTokenAccount: PublicKey;
  customerTokenAccount: PublicKey;
  poolTokenAccount: PublicKey;
} {
  const tp = params.tokenProgram;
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
    poolTokenAccount: getAssociatedTokenAddressSync(
      params.mint,
      params.poolState,
      allowOffCurve,
      tp,
      assoc
    ),
  };
}

export async function assertSplTokenAccountsForBuy(
  connection: Connection,
  tokenProgram: PublicKey,
  accounts: { label: string; pubkey: PublicKey }[]
): Promise<void> {
  const infos = await connection.getMultipleAccountsInfo(accounts.map((a) => a.pubkey));
  for (let i = 0; i < accounts.length; i++) {
    const { label, pubkey } = accounts[i];
    const info = infos[i];
    if (info === null) {
      throw new Error(`No existe ${label}: ${pubkey.toBase58()}`);
    }
    if (!info.owner.equals(tokenProgram)) {
      const empty =
        info.owner.equals(SystemProgram.programId) && info.data.length === 0;
      throw new Error(
        `${label} (${pubkey.toBase58()}): owner distinto del token program esperado${
          empty ? " (¿ATA no creado?)" : ""
        }`
      );
    }
  }
}

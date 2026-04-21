import {
  PublicKey,
  SystemProgram,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createSyncNativeInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { getCommitment, getConnection } from "../config/solana";
import { HttpError } from "../middleware/errorHandler";
import { loadRelayerKeypair } from "../utils/keypair-loader";
import {
  isWrappedNativeSolMint,
  readTokenAccountAmountOrZero,
} from "../utils/native-sol-wrap";
import { fetchTokenProgramForMint } from "../utils/upfront-helpers";

function parseReserveLamports(): bigint {
  const raw = process.env.WRAP_SOL_NATIVE_RESERVE_LAMPORTS?.trim();
  if (!raw) return 5_000_000n;
  try {
    const n = BigInt(raw);
    return n < 0n ? 5_000_000n : n;
  } catch {
    return 5_000_000n;
  }
}

export type BuildWsolWrapPrepareParams = {
  buyerWallet: PublicKey;
  wsolMint: PublicKey;
  /** Si se omite, se envuelve todo el SOL nativo disponible tras la reserva. */
  wrapLamports?: bigint;
  /**
   * Si se indica y el saldo WSOL actual ya es ≥ este valor, no se devuelve transacción (`wrapNeeded: false`).
   * Si es mayor que el actual, se calcula el déficit y se envuelve `min(déficit, máximo por saldo nativo)`.
   */
  needAtLeastWsolLamports?: bigint;
};

export type WsolWrapPrepareResponse = {
  wrapNeeded: boolean;
  transactionBase64?: string;
  blockhash?: string;
  lastValidBlockHeight?: number;
  wrapLamports: string;
  nativeBalanceLamports: string;
  nativeReserveLamports: string;
  wsolAta: string;
  wsolBalanceBeforeLamports: string;
  itemMintAddress: string;
  message: string;
};

export class WsolWrapPrepareService {
  /**
   * Arma una transacción legacy (fee payer = relayer) con transfer nativo → ATA WSOL + syncNative.
   * El comprador debe firmar (`userAddress`); la API no mueve fondos sin esa firma.
   */
  static async buildWrapNativeToWsolTransaction(
    params: BuildWsolWrapPrepareParams
  ): Promise<WsolWrapPrepareResponse> {
    if (!isWrappedNativeSolMint(params.wsolMint)) {
      throw new HttpError(
        422,
        `El mint ${params.wsolMint.toBase58()} no es WSOL (mint nativo wrapped).`,
        "WRAP_MINT_NOT_WSOL"
      );
    }

    const connection = getConnection();
    const relayer = loadRelayerKeypair();
    const tokenProgram = await fetchTokenProgramForMint(connection, params.wsolMint);
    const commitment = getCommitment() as "confirmed";

    const userAta = getAssociatedTokenAddressSync(
      params.wsolMint,
      params.buyerWallet,
      false,
      tokenProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    const [balance, ataInfo] = await Promise.all([
      connection.getBalance(params.buyerWallet, commitment),
      connection.getAccountInfo(userAta, commitment),
    ]);
    const nativeBalance = BigInt(balance);
    const reserve = parseReserveLamports();
    const maxWrap = nativeBalance > reserve ? nativeBalance - reserve : 0n;

    const ataOk =
      ataInfo !== null &&
      ataInfo.owner.equals(tokenProgram) &&
      ataInfo.data.length >= 165;
    const wsolBefore = readTokenAccountAmountOrZero(
      userAta,
      ataOk ? ataInfo : null,
      tokenProgram
    );

    let wrapLamports: bigint;

    if (params.wrapLamports !== undefined) {
      if (params.wrapLamports <= 0n) {
        throw new HttpError(400, "wrapLamports debe ser > 0", "WRAP_LAMPORTS_INVALID");
      }
      wrapLamports = params.wrapLamports;
    } else if (params.needAtLeastWsolLamports !== undefined) {
      if (params.needAtLeastWsolLamports <= 0n) {
        throw new HttpError(
          400,
          "needAtLeastWsolLamports debe ser > 0",
          "WRAP_NEED_AT_LEAST_INVALID"
        );
      }
      if (wsolBefore >= params.needAtLeastWsolLamports) {
        return {
          wrapNeeded: false,
          wrapLamports: "0",
          nativeBalanceLamports: nativeBalance.toString(),
          nativeReserveLamports: reserve.toString(),
          wsolAta: userAta.toBase58(),
          wsolBalanceBeforeLamports: wsolBefore.toString(),
          itemMintAddress: params.wsolMint.toBase58(),
          message:
            "El ATA ya tiene suficiente WSOL para el mínimo solicitado; no hace falta firmar una transacción.",
        };
      }
      const deficit = params.needAtLeastWsolLamports - wsolBefore;
      if (deficit > maxWrap) {
        throw new HttpError(
          422,
          `Hacen falta ${deficit.toString()} lamports más en WSOL pero solo puedes envolver hasta ${maxWrap.toString()} desde SOL nativo (reserva ${reserve.toString()} lamports).`,
          "WRAP_NATIVE_CANNOT_COVER_DEFICIT"
        );
      }
      wrapLamports = deficit;
    } else {
      wrapLamports = maxWrap;
      if (wrapLamports <= 0n) {
        throw new HttpError(
          422,
          `No hay lamports nativos para envolver tras la reserva (${reserve.toString()} lamports). Configura WRAP_SOL_NATIVE_RESERVE_LAMPORTS o deposita SOL nativo.`,
          "WRAP_NO_NATIVE_AVAILABLE"
        );
      }
    }

    if (params.wrapLamports !== undefined && wrapLamports > maxWrap) {
      throw new HttpError(
        422,
        `Saldo nativo insuficiente para wrap: solicitado ${wrapLamports.toString()} lamports; disponible aprox. ${maxWrap.toString()} tras reserva (${reserve.toString()}).`,
        "WRAP_INSUFFICIENT_NATIVE_SOL"
      );
    }

    if (wrapLamports > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new HttpError(
        422,
        "Importe demasiado grande para SystemProgram.transfer en esta ruta.",
        "WRAP_AMOUNT_TOO_LARGE"
      );
    }

    const ixs: TransactionInstruction[] = [];
    if (!ataOk) {
      ixs.push(
        createAssociatedTokenAccountIdempotentInstruction(
          relayer.publicKey,
          userAta,
          params.buyerWallet,
          params.wsolMint,
          tokenProgram,
          ASSOCIATED_TOKEN_PROGRAM_ID
        )
      );
    }

    ixs.push(
      SystemProgram.transfer({
        fromPubkey: params.buyerWallet,
        toPubkey: userAta,
        lamports: Number(wrapLamports),
      }),
      createSyncNativeInstruction(userAta, tokenProgram)
    );

    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash(
      commitment
    );

    const tx = new Transaction();
    tx.feePayer = relayer.publicKey;
    tx.recentBlockhash = blockhash;
    tx.add(...ixs);
    tx.partialSign(relayer);

    const serialized = tx.serialize({
      requireAllSignatures: false,
      verifySignatures: false,
    });

    return {
      wrapNeeded: true,
      transactionBase64: Buffer.from(serialized).toString("base64"),
      blockhash,
      lastValidBlockHeight,
      wrapLamports: wrapLamports.toString(),
      nativeBalanceLamports: nativeBalance.toString(),
      nativeReserveLamports: reserve.toString(),
      wsolAta: userAta.toBase58(),
      wsolBalanceBeforeLamports: wsolBefore.toString(),
      itemMintAddress: params.wsolMint.toBase58(),
      message:
        "Firma con la wallet del campo userAddress y envía la transacción. El fee payer es el relayer de la API; solo autorizas el traspaso de SOL nativo a tu ATA WSOL.",
    };
  }
}

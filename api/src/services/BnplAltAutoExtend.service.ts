import {
  AddressLookupTableProgram,
  type Commitment,
  Connection,
  Keypair,
  PublicKey,
  Transaction,
} from "@solana/web3.js";
import { getConnection, getCommitment } from "../config/solana";
import { HttpError } from "../middleware/errorHandler";
import { tryLoadBnplAltAuthorityKeypair } from "../utils/keypair-loader";
import { logger } from "../utils/logger";
import { PurchaseFlow } from "../utils/purchase-flow-log";

const EXTEND_CHUNK = 30;

/** Límite on-chain de `AddressLookupTab1e…`: no caben más filas por cuenta ALT. */
const ADDRESS_LOOKUP_TABLE_MAX_ENTRIES = 256;

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

/** Una cola por ALT para no enviar dos extends concurrentes sobre la misma tabla. */
const extendQueues = new Map<string, Promise<void>>();

function runSerialized(altBase58: string, task: () => Promise<void>): Promise<void> {
  const prev = extendQueues.get(altBase58) ?? Promise.resolve();
  const next = prev.then(
    () => task(),
    () => task()
  );
  extendQueues.set(
    altBase58,
    next.then(
      () => undefined,
      () => undefined
    )
  );
  return next;
}

export function isBnplAltAutoExtendEnabled(): boolean {
  const v = process.env.BNPL_ALT_AUTO_EXTEND?.trim().toLowerCase() ?? "";
  return v === "1" || v === "true" || v === "yes";
}

async function assertAuthorityOwnsAlt(
  connection: Connection,
  altAddress: PublicKey,
  authority: PublicKey,
  commitment: Commitment
): Promise<number> {
  const res = await connection.getAddressLookupTable(altAddress, { commitment });
  const metaAuth = res.value?.state.authority;
  if (!metaAuth) {
    throw new HttpError(
      422,
      "La ALT no tiene autoridad on-chain; no se puede extender automáticamente.",
      "BNPL_ALT_NO_AUTHORITY"
    );
  }
  if (!metaAuth.equals(authority)) {
    throw new HttpError(
      503,
      `La keypair de BNPL_ALT_AUTHORITY_* no es la autoridad de esta ALT (on-chain ${metaAuth.toBase58()}).`,
      "BNPL_ALT_AUTHORITY_MISMATCH"
    );
  }
  return res.value!.state.addresses.length;
}

async function sendExtendChunk(params: {
  connection: Connection;
  commitment: Commitment;
  altAddress: PublicKey;
  authority: Keypair;
  addresses: PublicKey[];
}): Promise<string> {
  const { connection, commitment, altAddress, authority, addresses } = params;
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash(
    commitment
  );
  const extendIx = AddressLookupTableProgram.extendLookupTable({
    payer: authority.publicKey,
    authority: authority.publicKey,
    lookupTable: altAddress,
    addresses,
  });
  const tx = new Transaction({
    feePayer: authority.publicKey,
    recentBlockhash: blockhash,
  }).add(extendIx);
  tx.sign(authority);
  const sig = await connection.sendRawTransaction(tx.serialize(), {
    skipPreflight: false,
    maxRetries: 3,
  });
  // `finalized` reduce desfase entre nodos: el cliente que simula/envía debe ver la misma ALT.
  await connection.confirmTransaction(
    { signature: sig, blockhash, lastValidBlockHeight },
    "finalized"
  );
  return sig;
}

export class BnplAltAutoExtendService {
  /**
   * Extiende la ALT on-chain con las direcciones indicadas (autoridad debe coincidir).
   * Usado tras comprobar cuentas faltantes para el flujo v0 BNPL.
   */
  static async extendWithAddresses(params: {
    altAddress: PublicKey;
    authority: Keypair;
    addresses: PublicKey[];
  }): Promise<void> {
    const { altAddress, authority, addresses } = params;
    if (addresses.length === 0) return;

    const connection = getConnection();
    const commitment = getCommitment();
    const entriesUsed = await assertAuthorityOwnsAlt(
      connection,
      altAddress,
      authority.publicKey,
      commitment
    );
    if (entriesUsed + addresses.length > ADDRESS_LOOKUP_TABLE_MAX_ENTRIES) {
      throw new HttpError(
        503,
        `La ALT ${altAddress.toBase58()} está llena (${entriesUsed}/${ADDRESS_LOOKUP_TABLE_MAX_ENTRIES} direcciones). ` +
          `No se pueden añadir ${addresses.length} más (máximo ${ADDRESS_LOOKUP_TABLE_MAX_ENTRIES} por tabla en Solana). ` +
          `Crea una ALT nueva con espacio libre, precárgala con todas las direcciones del flujo BNPL ` +
          `(p. ej. npm run bnpl:rwa:alt-extend-flow -- <nueva_pubkey>), actualiza BNPL_PURCHASE_ALT_ADDRESS en Heroku ` +
          `y desactiva BNPL_ALT_AUTO_EXTEND cuando la tabla ya esté completa.`,
        "BNPL_ALT_FULL"
      );
    }

    const chunks = chunk(addresses, EXTEND_CHUNK);
    logger.info("BNPL ALT auto-extend: inicio", {
      event_type: "bnpl_alt_auto_extend_start",
      purchase_flow: PurchaseFlow.BNPL,
      flow_step: "alt_auto_extend_start",
      alt: altAddress.toBase58(),
      num_addresses: addresses.length,
      chunks: chunks.length,
    });

    try {
      for (let i = 0; i < chunks.length; i++) {
        const sig = await sendExtendChunk({
          connection,
          commitment,
          altAddress,
          authority,
          addresses: chunks[i]!,
        });
        logger.info("BNPL ALT auto-extend: chunk confirmado", {
          event_type: "bnpl_alt_auto_extend_chunk",
          purchase_flow: PurchaseFlow.BNPL,
          flow_step: "alt_auto_extend_chunk",
          chunk: i + 1,
          total_chunks: chunks.length,
          signature: sig.slice(0, 20),
        });
        // Dar margen a la RPC para servir el estado actualizado de la ALT (evita índices v0 inválidos).
        await new Promise((r) => setTimeout(r, i < chunks.length - 1 ? 500 : 450));
      }
    } catch (e) {
      if (e instanceof HttpError) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      const lower = msg.toLowerCase();
      if (
        lower.includes("lookup table is full") ||
        lower.includes("cannot contain more addresses")
      ) {
        throw new HttpError(
          503,
          `La ALT ${altAddress.toBase58()} está llena (programa AddressLookupTable on-chain). ` +
            `Misma condición que BNPL_ALT_FULL: usa rotación automática o una ALT nueva.`,
          "BNPL_ALT_FULL"
        );
      }
      logger.error("BNPL ALT auto-extend falló", e instanceof Error ? e : undefined, {
        alt: altAddress.toBase58(),
      });
      throw new HttpError(
        502,
        `No se pudo extender la ALT en cadena: ${msg}`,
        "BNPL_ALT_EXTEND_FAILED"
      );
    }
  }

  /**
   * Si hay direcciones faltantes, las añade en serie (cola por ALT).
   * Requiere `BNPL_ALT_AUTHORITY_KEYPAIR_PATH` o `_BASE64` con la autoridad on-chain de la tabla.
   */
  static async ensureAddressesOnAlt(params: {
    altAddress: PublicKey;
    missing: PublicKey[];
  }): Promise<void> {
    const altBase58 = params.altAddress.toBase58();
    await runSerialized(altBase58, async () => {
      const kp = tryLoadBnplAltAuthorityKeypair();
      if (!kp) {
        throw new HttpError(
          503,
          "BNPL_ALT_AUTO_EXTEND está activo: define BNPL_ALT_AUTHORITY_KEYPAIR_PATH o BNPL_ALT_AUTHORITY_KEYPAIR_BASE64 (autoridad de la ALT).",
          "BNPL_ALT_AUTHORITY_NOT_CONFIGURED"
        );
      }
      await BnplAltAutoExtendService.extendWithAddresses({
        altAddress: params.altAddress,
        authority: kp,
        addresses: params.missing,
      });
    });
  }
}

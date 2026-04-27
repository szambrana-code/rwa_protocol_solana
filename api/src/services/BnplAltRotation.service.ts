import {
  AddressLookupTableProgram,
  Keypair,
  PublicKey,
  Transaction,
} from "@solana/web3.js";
import { getCommitment, getConnection } from "../config/solana";
import { upsertBnplAltPointer } from "../models/bnpl-alt-pointer.model";
import {
  loadRelayerKeypair,
  tryLoadBnplAltAuthorityKeypair,
} from "../utils/keypair-loader";
import { logger } from "../utils/logger";
import { dedupePubkeys } from "../utils/purchase-address-lookup-table";
import { PurchaseFlow } from "../utils/purchase-flow-log";
import { HttpError } from "../middleware/errorHandler";
import {
  BnplAltAutoExtendService,
  isBnplAltAutoExtendEnabled,
} from "./BnplAltAutoExtend.service";

/** Cola por red: una rotación activa evita dos cuentas ALT nuevas concurrentes. */
const rotateQueues = new Map<number, Promise<void>>();

export function isBnplAltAutoRotateEnabled(): boolean {
  const v = process.env.BNPL_ALT_AUTO_ROTATE?.trim().toLowerCase() ?? "";
  if (v === "0" || v === "false" || v === "no") return false;
  if (v === "1" || v === "true" || v === "yes") return true;
  return isBnplAltAutoExtendEnabled();
}

function runSerialized(
  networkId: number,
  task: () => Promise<PublicKey>
): Promise<PublicKey> {
  const prev = rotateQueues.get(networkId) ?? Promise.resolve();
  const next = prev.then(
    () => task(),
    () => task()
  );
  rotateQueues.set(
    networkId,
    next.then(
      () => undefined,
      () => undefined
    )
  );
  return next;
}

async function createEmptyAlt(params: {
  authority: Keypair;
  payer: Keypair;
}): Promise<PublicKey> {
  const connection = getConnection();
  const commitment = getCommitment();
  const slot = await connection.getSlot("finalized");
  const [createIx, lookupTableAddress] = AddressLookupTableProgram.createLookupTable({
    authority: params.authority.publicKey,
    payer: params.payer.publicKey,
    recentSlot: slot,
  });
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash(
    commitment
  );
  const tx = new Transaction({
    feePayer: params.payer.publicKey,
    recentBlockhash: blockhash,
  }).add(createIx);
  tx.partialSign(params.payer);
  if (!params.payer.publicKey.equals(params.authority.publicKey)) {
    tx.partialSign(params.authority);
  }
  const sig = await connection.sendRawTransaction(tx.serialize(), {
    skipPreflight: false,
    maxRetries: 3,
  });
  await connection.confirmTransaction(
    { signature: sig, blockhash, lastValidBlockHeight },
    "finalized"
  );
  return lookupTableAddress;
}

export class BnplAltRotationService {
  /**
   * Crea una ALT nueva vacía, la extiende con todas las claves del flujo actual,
   * persiste `network_id → alt_pubkey` y devuelve la nueva pubkey.
   */
  static rotateBnplAlt(params: {
    networkId: number;
    keysRequiredInAlt: PublicKey[];
  }): Promise<PublicKey> {
    return runSerialized(params.networkId, () =>
      BnplAltRotationService.rotateBnplAltInner(params)
    );
  }

  private static async rotateBnplAltInner(params: {
    networkId: number;
    keysRequiredInAlt: PublicKey[];
  }): Promise<PublicKey> {
    const { networkId, keysRequiredInAlt } = params;
    const authority = tryLoadBnplAltAuthorityKeypair();
    if (!authority) {
      throw new HttpError(
        503,
        "Rotación ALT: falta BNPL_ALT_AUTHORITY_KEYPAIR_PATH o BNPL_ALT_AUTHORITY_KEYPAIR_BASE64.",
        "BNPL_ALT_ROTATE_AUTHORITY_MISSING"
      );
    }
    let payer: Keypair;
    try {
      payer = loadRelayerKeypair();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new HttpError(
        503,
        `Rotación ALT: relayer no configurado (${msg}).`,
        "BNPL_ALT_ROTATE_RELAYER_MISSING"
      );
    }

    const toFill = dedupePubkeys(keysRequiredInAlt);
    if (toFill.length > 256) {
      throw new HttpError(
        422,
        `Rotación ALT: el flujo requiere más de 256 direcciones distintas (${toFill.length}); revisa cuentas de la compra.`,
        "BNPL_ALT_ROTATE_TOO_MANY_KEYS"
      );
    }

    logger.info("[RWA API][BnplAltRotation] Creando nueva ALT (tabla anterior llena)", {
      event_type: "bnpl_alt_rotate_create",
      purchase_flow: PurchaseFlow.BNPL,
      flow_step: "alt_rotate_create",
      network_id: networkId,
    });

    const newAlt = await createEmptyAlt({ authority, payer });

    logger.info("[RWA API][BnplAltRotation] Extendiendo nueva ALT", {
      event_type: "bnpl_alt_rotate_extend",
      purchase_flow: PurchaseFlow.BNPL,
      flow_step: "alt_rotate_extend",
      alt: newAlt.toBase58(),
      num_addresses: toFill.length,
    });

    await BnplAltAutoExtendService.extendWithAddresses({
      altAddress: newAlt,
      authority,
      addresses: toFill,
    });

    await upsertBnplAltPointer(networkId, newAlt.toBase58());

    logger.info("[RWA API][BnplAltRotation] Puntero guardado en BD", {
      event_type: "bnpl_alt_rotate_persisted",
      purchase_flow: PurchaseFlow.BNPL,
      flow_step: "alt_rotate_db",
      network_id: networkId,
      alt: newAlt.toBase58(),
    });

    return newAlt;
  }
}

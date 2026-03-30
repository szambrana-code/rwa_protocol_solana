/**
 * Crea una Address Lookup Table (ALT) y la extiende con direcciones del flujo de compra BNPL
 * (verify + open + deposit/withdraw + forward).
 *
 * Uso:
 *   npx ts-node scripts/test/merso_bnpl_rwa/create-extend-alt-purchase-flow.ts
 *     (sin args = crear ALT y extender con claves estaticas)
 *   npx ts-node scripts/test/merso_bnpl_rwa/create-extend-alt-purchase-flow.ts create [pubkey_extra ...]
 *   npx ts-node scripts/test/merso_bnpl_rwa/create-extend-alt-purchase-flow.ts <pubkey_extra ...>
 *     (atajo: igual que create con esas pubkeys)
 *   npx ts-node scripts/test/merso_bnpl_rwa/create-extend-alt-purchase-flow.ts extend <alt_pubkey> [pubkey_extra ...]
 *
 * - `create`: crea la ALT y extiende con claves estaticas (programas, System, SPL, PDAs master/roles/pool/bnpl)
 *   mas opcionales que pases al final (mint, customer, user, etc.).
 * - `extend`: anade a una ALT existente solo las claves que falten (no duplica las ya presentes).
 *   Si no pasas extras, anade el conjunto estatico (omitendo duplicados ya en la tabla).
 *
 * Requiere .env con MERSO_*_PROGRAM_ID alineados al despliegue. Payer: ANCHOR_WALLET.
 */
import {
  AddressLookupTableProgram,
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import * as anchor from "@coral-xyz/anchor";
import type { AnchorProvider } from "@coral-xyz/anchor";
import { getProvider } from "../utils/provider";
import {
  bnplStatePda,
  masterStatePda,
  poolStatePda,
  rolesStatePda,
} from "../utils/pdas";

const EXTEND_CHUNK = 30;

function mustEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Falta variable de entorno ${name}`);
  return value;
}

function dedupeAddresses(keys: PublicKey[]): PublicKey[] {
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

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

function buildStaticAddresses(): PublicKey[] {
  const masterPid = new PublicKey(mustEnv("MERSO_MASTER_RWA_PROGRAM_ID"));
  const authPid = new PublicKey(mustEnv("MERSO_AUTHORIZATION_RWA_PROGRAM_ID"));
  const limitsPid = new PublicKey(mustEnv("MERSO_LIMITS_RWA_PROGRAM_ID"));
  const poolPid = new PublicKey(mustEnv("MERSO_POOL_RWA_PROGRAM_ID"));
  const bnplPid = new PublicKey(mustEnv("MERSO_BNPL_RWA_PROGRAM_ID"));

  return dedupeAddresses([
    SystemProgram.programId,
    TOKEN_PROGRAM_ID,
    TOKEN_2022_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
    masterPid,
    authPid,
    limitsPid,
    poolPid,
    bnplPid,
    masterStatePda(masterPid),
    rolesStatePda(masterPid),
    poolStatePda(poolPid),
    bnplStatePda(bnplPid),
  ]);
}

async function filterNotInLookupTable(
  connection: Connection,
  lookupTableAddress: PublicKey,
  candidates: PublicKey[]
): Promise<PublicKey[]> {
  const res = await connection.getAddressLookupTable(lookupTableAddress, {
    commitment: "confirmed",
  });
  if (!res.value) {
    throw new Error(`ALT no encontrada: ${lookupTableAddress.toBase58()}`);
  }
  const existing = new Set(res.value.state.addresses.map((a) => a.toBase58()));
  return candidates.filter((k) => !existing.has(k.toBase58()));
}

function usage(): void {
  console.error(
    "Uso:\n" +
      '  create-extend-alt-purchase-flow.ts              (crear ALT + estaticas; mismo que "create")\n' +
      "  create-extend-alt-purchase-flow.ts create [pubkey_extra ...]\n" +
      "  create-extend-alt-purchase-flow.ts <pubkey_extra ...>   (atajo de create)\n" +
      "  create-extend-alt-purchase-flow.ts extend <alt_pubkey> [pubkey_extra ...]\n"
  );
}

async function main(): Promise<void> {
  const raw = process.argv.slice(2);

  let mode: "create" | "extend";
  let createExtraStrs: string[] = [];
  let extendAltStr: string | undefined;
  let extendExtraStrs: string[] = [];

  if (raw.length === 0) {
    mode = "create";
  } else if (raw[0] === "create") {
    mode = "create";
    createExtraStrs = raw.slice(1);
  } else if (raw[0] === "extend") {
    mode = "extend";
    extendAltStr = raw[1];
    extendExtraStrs = raw.slice(2);
  } else {
    mode = "create";
    createExtraStrs = raw;
  }

  const parsePubkeys = (strs: string[]): PublicKey[] => {
    const out: PublicKey[] = [];
    for (const s of strs) {
      try {
        out.push(new PublicKey(s));
      } catch {
        throw new Error(`PublicKey invalido: ${s}`);
      }
    }
    return out;
  };

  const provider = (await getProvider()) as AnchorProvider;
  const payer = (provider.wallet as anchor.Wallet).payer;
  if (!payer) {
    throw new Error(
      "Wallet sin keypair payer (usa ANCHOR_WALLET con secret key)."
    );
  }
  const connection = provider.connection;

  const staticKeys = buildStaticAddresses();

  if (mode === "create") {
    const extraKeys = parsePubkeys(createExtraStrs);
    const toExtend = dedupeAddresses([...staticKeys, ...extraKeys]);

    const slot = await connection.getSlot("finalized");
    const [createIx, lookupTableAddress] =
      AddressLookupTableProgram.createLookupTable({
        authority: payer.publicKey,
        payer: payer.publicKey,
        recentSlot: slot,
      });

    const txCreate = new Transaction().add(createIx);
    const sigCreate = await provider.sendAndConfirm(txCreate);
    console.log("✅ ALT creada");
    console.log("   direccion:", lookupTableAddress.toBase58());
    console.log("   tx create:", sigCreate);

    await extendTable(
      provider,
      connection,
      payer.publicKey,
      lookupTableAddress,
      toExtend
    );

    console.log(
      "\nUsa esta direccion como primer argumento de purchase-and-delegate-one-tx-v0.ts"
    );
    return;
  }

  if (mode === "extend") {
    if (!extendAltStr) {
      usage();
      process.exit(1);
    }
    const lookupTableAddress = new PublicKey(extendAltStr);
    const extraKeys = parsePubkeys(extendExtraStrs);
    const candidate =
      extraKeys.length > 0
        ? dedupeAddresses(extraKeys)
        : dedupeAddresses(staticKeys);

    const toAdd = await filterNotInLookupTable(
      connection,
      lookupTableAddress,
      candidate
    );

    if (toAdd.length === 0) {
      console.log(
        "Nada que anadir: todas las direcciones candidatas ya estan en la ALT."
      );
      return;
    }

    console.log(
      `Anadiendo ${toAdd.length} direccion(es) nuevas a la ALT (omitidas duplicadas).`
    );
    await extendTable(
      provider,
      connection,
      payer.publicKey,
      lookupTableAddress,
      toAdd
    );
    console.log(
      "\n✅ extend completado para ALT:",
      lookupTableAddress.toBase58()
    );
    return;
  }
}

async function extendTable(
  provider: AnchorProvider,
  connection: Connection,
  authority: PublicKey,
  lookupTableAddress: PublicKey,
  addresses: PublicKey[]
): Promise<void> {
  if (addresses.length === 0) {
    return;
  }

  const chunks = chunk(addresses, EXTEND_CHUNK);
  console.log(
    `   extend: ${addresses.length} direcciones en ${chunks.length} instruccion(es)`
  );

  for (let i = 0; i < chunks.length; i++) {
    const extendIx = AddressLookupTableProgram.extendLookupTable({
      payer: authority,
      authority,
      lookupTable: lookupTableAddress,
      addresses: chunks[i],
    });
    const tx = new Transaction().add(extendIx);
    const sig = await provider.sendAndConfirm(tx);
    console.log(`   chunk ${i + 1}/${chunks.length} ok, tx:`, sig);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

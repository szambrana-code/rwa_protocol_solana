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
 *   npx ts-node scripts/test/merso_bnpl_rwa/create-extend-alt-purchase-flow.ts extend flow <alt_pubkey>
 *   npm run bnpl:rwa:alt-extend-flow -- <alt_pubkey>   (equivalente; raíz del monorepo)
 *   npx ts-node scripts/test/merso_bnpl_rwa/create-extend-alt-purchase-flow.ts alt-authority <alt_pubkey>
 *
 * - `create`: crea la ALT y extiende con claves estaticas (programas, System, SPL, PDAs master/roles/pool/bnpl/upfront_state)
 *   mas opcionales que pases al final (mint, customer, user, etc.).
 * - `extend`: anade a una ALT existente solo las claves que falten (no duplica las ya presentes).
 *   Si no pasas extras, anade el conjunto estatico (omitendo duplicados ya en la tabla).
 *
 * - `extend flow <alt_pubkey>`: anade cuentas del flujo compra BNPL v0 (salvo used_digest).
 *   .env: PURCHASE_ALT_CUSTOMER, PURCHASE_ALT_BUYER, PURCHASE_ALT_MINT; opcional PURCHASE_ALT_ITEM_ID,
 *   PURCHASE_ALT_TOKEN_PROGRAM; executor: PURCHASE_ALT_EXECUTOR_PUBKEY o RWA_EXECUTOR_WALLET.
 *
 * Extender una ALT existente exige firmar como su **autoridad** (quien la creó). Si no es ANCHOR_WALLET,
 * define `ATL_V0_KEYPAIR_PATH`, `ALT_EXTEND_KEYPAIR_PATH` o `SIGNER_WALLET` apuntando a esa keypair.
 *
 * Requiere .env con MERSO_*_PROGRAM_ID alineados al despliegue. Crear ALT nueva: ANCHOR_WALLET.
 */
import * as fs from "fs";
import {
  AddressLookupTableProgram,
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import * as anchor from "@coral-xyz/anchor";
import type { AnchorProvider } from "@coral-xyz/anchor";
import {
  ensureSignerFundedIfLocal,
  expandWalletPath,
  getConnection,
  getProvider,
  getProviderForKeypair,
  loadKeypairFromFile,
} from "../utils/provider";
import { ensureAnchorEnvDefaults, loadEnvFileOptional } from "../utils/env";
import {
  allowedBuyerPda,
  bnplCustomerRelationPda,
  bnplStatePda,
  customerAllowedMintPda,
  customerConfigPda,
  loanPda,
  masterStatePda,
  poolStatePda,
  rolesStatePda,
  upfrontStatePda,
  userCustomerConfigPda,
} from "../utils/pdas";
const EXTEND_CHUNK = 30;

/** Autoridad de la ALT suele ser ATL_V0_KEYPAIR, no el owner del protocolo. */
async function getProviderForLookupTableExtend(): Promise<AnchorProvider> {
  const pathEnv =
    process.env.ALT_EXTEND_KEYPAIR_PATH?.trim() ||
    process.env.ATL_V0_KEYPAIR_PATH?.trim() ||
    process.env.SIGNER_WALLET?.trim();
  if (pathEnv) {
    const connection = await getConnection();
    const kp = loadKeypairFromFile(expandWalletPath(pathEnv));
    console.log("Wallet (extend ALT):", kp.publicKey.toBase58());
    await ensureSignerFundedIfLocal(connection, kp.publicKey);
    return getProviderForKeypair(kp, connection);
  }
  return (await getProvider()) as AnchorProvider;
}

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
  const upfrontPid = new PublicKey(mustEnv("MERSO_UPFRONT_RWA_PROGRAM_ID"));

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
    upfrontPid,
    masterStatePda(masterPid),
    rolesStatePda(masterPid),
    poolStatePda(poolPid),
    bnplStatePda(bnplPid),
    upfrontStatePda(upfrontPid),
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
      "  create-extend-alt-purchase-flow.ts extend <alt_pubkey> [pubkey_extra ...]\n" +
      "  create-extend-alt-purchase-flow.ts extend flow <alt_pubkey>   (flujo BNPL; PURCHASE_ALT_* en .env)\n" +
      "  create-extend-alt-purchase-flow.ts alt-authority <alt_pubkey>   (pubkey que debe firmar extend)\n"
  );
}

async function printAltAuthority(altStr: string): Promise<void> {
  loadEnvFileOptional();
  ensureAnchorEnvDefaults();
  const c = await getConnection();
  const alt = new PublicKey(altStr);
  const r = await c.getAddressLookupTable(alt, { commitment: "confirmed" });
  const auth = r.value?.state.authority;
  console.log("ALT:", alt.toBase58());
  console.log(
    "Autoridad on-chain:",
    auth ? auth.toBase58() : "(null — cuenta ausente o ALT desactivada)"
  );
  if (auth) {
    console.log(
      "Para extend: ALT_EXTEND_KEYPAIR_PATH o SIGNER_WALLET = keypair cuya pubkey coincide arriba."
    );
  }
}

function mustEnvFlow(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) {
    throw new Error(`Para extend flow define ${name} en .env`);
  }
  return v;
}

function loadExecutorPubkeyForAlt(): PublicKey {
  const pk = process.env.PURCHASE_ALT_EXECUTOR_PUBKEY?.trim();
  if (pk) {
    return new PublicKey(pk);
  }
  const paths = [
    process.env.RWA_EXECUTOR_WALLET,
    process.env.BNPL_EXECUTOR_KEYPAIR_PATH,
  ].filter(Boolean) as string[];
  for (const p of paths) {
    const full = expandWalletPath(p);
    if (fs.existsSync(full)) {
      return loadKeypairFromFile(p).publicKey;
    }
  }
  throw new Error(
    "Define PURCHASE_ALT_EXECUTOR_PUBKEY o RWA_EXECUTOR_WALLET / BNPL_EXECUTOR_KEYPAIR_PATH (keypair del executor de autorizacion)"
  );
}

/** Cuentas que la API exige en la ALT (excepto used_digest, unico por compra). */
function buildPurchaseFlowAltKeysFromEnv(): PublicKey[] {
  const masterPid = new PublicKey(mustEnv("MERSO_MASTER_RWA_PROGRAM_ID"));
  const limitsPid = new PublicKey(mustEnv("MERSO_LIMITS_RWA_PROGRAM_ID"));
  const poolPid = new PublicKey(mustEnv("MERSO_POOL_RWA_PROGRAM_ID"));
  const bnplPid = new PublicKey(mustEnv("MERSO_BNPL_RWA_PROGRAM_ID"));

  const customer = new PublicKey(mustEnvFlow("PURCHASE_ALT_CUSTOMER"));
  const buyer = new PublicKey(mustEnvFlow("PURCHASE_ALT_BUYER"));
  const itemMint = new PublicKey(mustEnvFlow("PURCHASE_ALT_MINT"));
  const itemId = BigInt(process.env.PURCHASE_ALT_ITEM_ID?.trim() || "1000");
  const tokenProgram = new PublicKey(
    process.env.PURCHASE_ALT_TOKEN_PROGRAM?.trim() ||
      TOKEN_PROGRAM_ID.toBase58()
  );

  const bnplState = bnplStatePda(bnplPid);
  const poolState = poolStatePda(poolPid);
  const masterState = masterStatePda(masterPid);
  const rolesState = rolesStatePda(masterPid);
  const executorPk = loadExecutorPubkeyForAlt();

  const customerAllowedMint = customerAllowedMintPda(
    bnplPid,
    customer,
    itemMint
  );
  const loan = loanPda(bnplPid, customer, buyer, itemId);
  const customerConfigBnpl = customerConfigPda(bnplPid, customer);
  const customerConfigLimits = customerConfigPda(limitsPid, customer);
  const userCustomerConfig = userCustomerConfigPda(limitsPid, customer, buyer);
  const bnplCustomerRelation = bnplCustomerRelationPda(
    limitsPid,
    bnplState,
    customer
  );
  const allowedBuyer = allowedBuyerPda(poolPid, poolState, bnplState);

  const userTokenAccount = getAssociatedTokenAddressSync(
    itemMint,
    buyer,
    false,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const poolTokenAccount = getAssociatedTokenAddressSync(
    itemMint,
    poolState,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const bnplTokenAccount = getAssociatedTokenAddressSync(
    itemMint,
    bnplState,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const customerTokenAccount = getAssociatedTokenAddressSync(
    itemMint,
    customer,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  return dedupeAddresses([
    masterState,
    rolesState,
    poolState,
    bnplState,
    customerAllowedMint,
    loan,
    customerConfigBnpl,
    customerConfigLimits,
    userCustomerConfig,
    bnplCustomerRelation,
    allowedBuyer,
    itemMint,
    executorPk,
    userTokenAccount,
    poolTokenAccount,
    bnplTokenAccount,
    customerTokenAccount,
    customer,
  ]);
}

async function main(): Promise<void> {
  const raw = process.argv.slice(2);

  if (raw[0] === "alt-authority") {
    const pk = raw[1];
    if (!pk) {
      console.error(
        "Uso: npx ts-node .../create-extend-alt-purchase-flow.ts alt-authority <alt_pubkey>"
      );
      process.exit(1);
    }
    await printAltAuthority(pk);
    return;
  }

  let mode: "create" | "extend" | "extend_flow";
  let createExtraStrs: string[] = [];
  let extendAltStr: string | undefined;
  let extendExtraStrs: string[] = [];

  if (raw.length === 0) {
    mode = "create";
  } else if (raw[0] === "create") {
    mode = "create";
    createExtraStrs = raw.slice(1);
  } else if (raw[0] === "extend") {
    if (raw[1] === "flow") {
      mode = "extend_flow";
      extendAltStr = raw[2];
    } else {
      mode = "extend";
      extendAltStr = raw[1];
      extendExtraStrs = raw.slice(2);
    }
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

  const staticKeys = buildStaticAddresses();

  const provider =
    mode === "create"
      ? ((await getProvider()) as AnchorProvider)
      : await getProviderForLookupTableExtend();
  const payer = (provider.wallet as anchor.Wallet).payer;
  if (!payer) {
    throw new Error(
      "Wallet sin keypair payer (ANCHOR_WALLET o ATL_V0_KEYPAIR_PATH / SIGNER_WALLET para extend)."
    );
  }
  const connection = provider.connection;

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

  if (mode === "extend_flow") {
    if (!extendAltStr) {
      usage();
      process.exit(1);
    }
    const lookupTableAddress = new PublicKey(extendAltStr);
    const flowKeys = buildPurchaseFlowAltKeysFromEnv();
    const candidate = dedupeAddresses([...staticKeys, ...flowKeys]);
    const toAdd = await filterNotInLookupTable(
      connection,
      lookupTableAddress,
      candidate
    );
    if (toAdd.length === 0) {
      console.log(
        "extend flow: la ALT ya contiene las cuentas estaticas + flujo (PURCHASE_ALT_*)."
      );
      return;
    }
    console.log(
      `extend flow: anadiendo ${toAdd.length} direccion(es) (flujo BNPL + estaticas faltantes).`
    );
    await extendTable(
      provider,
      connection,
      payer.publicKey,
      lookupTableAddress,
      toAdd
    );
    console.log("\n✅ extend flow OK:", lookupTableAddress.toBase58());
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

import * as anchor from "@coral-xyz/anchor";
import {
  AddressLookupTableAccount,
  AddressLookupTableProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAccount,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import * as fs from "fs";
import * as path from "path";

import {
  authorizationMessageDigestRwa,
  signAuthorizationDigestRwa,
} from "../utils/rwa-authorization-message";
import { getProvider, loadKeypairFromFile } from "../utils/provider";
import {
  getMersoAuthorizationRwaProgram,
  getMersoBnplRwaProgram,
  getMersoLimitsRwaProgram,
  getMersoMasterRwaProgram,
  getMersoPoolRwaProgram,
} from "../utils/program";
import {
  allowedBuyerPda,
  customerAllowedMintPda,
  authorizationUsedDigestPda,
  bnplCustomerRelationPda,
  bnplStatePda,
  customerConfigPda,
  loanPda,
  masterStatePda,
  poolStatePda,
  rolesStatePda,
  userCustomerConfigPda,
} from "../utils/pdas";

function parseU64(label: string, value: string): bigint {
  const v = value.trim();
  if (!/^\d+$/.test(v)) {
    throw new Error(
      `${label}: se esperaba entero decimal u64, recibido: ${value}`
    );
  }
  return BigInt(v);
}

function mustEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Falta variable de entorno ${name}`);
  return value;
}

const DEFAULT_EXECUTOR_WALLET = path.join(
  "wallets",
  "localnet",
  "roles",
  "executor.json"
);

/**
 * Keypair cuya **pubkey** debe figurar en `roles_state.executors` del master.
 * El digest se firma off-chain con esta clave; no tiene que ser el relayer (`ANCHOR_WALLET`).
 */
function loadExecutorKeypair(relayerKp: Keypair): Keypair {
  const fromEnv =
    process.env.EXECUTOR_KEYPAIR_PATH?.trim() ||
    process.env.RWA_EXECUTOR_WALLET?.trim();
  const tryPath = fromEnv || DEFAULT_EXECUTOR_WALLET;
  const abs = path.isAbsolute(tryPath)
    ? tryPath
    : path.join(process.cwd(), tryPath);
  if (fs.existsSync(abs)) {
    if (!fromEnv) {
      console.log(
        "   (executor: usando",
        tryPath,
        "— define EXECUTOR_KEYPAIR_PATH o RWA_EXECUTOR_WALLET para otra ruta)"
      );
    }
    const raw = JSON.parse(fs.readFileSync(abs, "utf-8"));
    return Keypair.fromSecretKey(new Uint8Array(raw));
  }
  if (fromEnv) {
    throw new Error(`Keypair executor no encontrada: ${abs}`);
  }
  console.warn(
    "⚠️  No hay EXECUTOR_KEYPAIR_PATH / RWA_EXECUTOR_WALLET y no existe",
    DEFAULT_EXECUTOR_WALLET + ".",
    "Se usa ANCHOR_WALLET para firmar el digest; fallará on-chain con SignerNotExecutor si el relayer no es executor."
  );
  return relayerKp;
}

const ALT_EXTEND_CHUNK = 30;

function dedupePubkeys(keys: PublicKey[]): PublicKey[] {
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

function chunkPubkeys(keys: PublicKey[], size: number): PublicKey[][] {
  const out: PublicKey[][] = [];
  for (let i = 0; i < keys.length; i += size) {
    out.push(keys.slice(i, i + size));
  }
  return out;
}

async function fetchLookupTable(
  connection: anchor.web3.Connection,
  altAddress: PublicKey,
  commitment: "processed" | "confirmed" | "finalized" = "confirmed"
): Promise<AddressLookupTableAccount> {
  const maybeAlt = await connection.getAddressLookupTable(altAddress, {
    commitment,
  });
  if (!maybeAlt.value) {
    throw new Error(`ALT no encontrada: ${altAddress.toBase58()}`);
  }
  return maybeAlt.value;
}

/**
 * Tras `extendLookupTable`, el preflight de la siguiente tx puede leer la ALT antigua
 * → "invalid index". Esperamos a que el RPC vea al menos N filas (idealmente finalized).
 */
/**
 * Tx legacy con blockhash reciente + confirmación por `{ blockhash, lastValidBlockHeight }`.
 * Mitiga `Blockhash not found` en RPCs lentos / réplicas desalineadas (p. ej. al extender ALT).
 */
async function sendLegacyTxWithBlockhashRetry(
  connection: anchor.web3.Connection,
  signer: Keypair,
  instructions: TransactionInstruction[],
  label: string
): Promise<string> {
  const maxAttempts = Math.max(
    1,
    Number(process.env.BNPL_ALT_EXTEND_SEND_ATTEMPTS ?? "5")
  );
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const { blockhash, lastValidBlockHeight } =
      await connection.getLatestBlockhash("confirmed");
    const tx = new Transaction();
    tx.feePayer = signer.publicKey;
    tx.recentBlockhash = blockhash;
    for (const ix of instructions) {
      tx.add(ix);
    }
    tx.sign(signer);
    const raw = tx.serialize();
    try {
      const signature = await connection.sendRawTransaction(raw, {
        skipPreflight: false,
        preflightCommitment: "confirmed",
        maxRetries: 3,
      });
      await connection.confirmTransaction(
        { signature, blockhash, lastValidBlockHeight },
        "confirmed"
      );
      return signature;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      const retryable =
        /blockhash not found|block height exceeded|transaction expired|timed out waiting/i.test(
          msg
        );
      if (retryable && attempt < maxAttempts - 1) {
        console.warn(
          `   ${label}: reintento ${attempt + 2}/${maxAttempts} (${msg.slice(
            0,
            100
          )})`
        );
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      throw e;
    }
  }
  throw new Error(`${label}: agotados reintentos`);
}

async function waitUntilAltHasMinAddresses(
  connection: anchor.web3.Connection,
  altAddress: PublicKey,
  minCount: number
): Promise<void> {
  const deadline = Date.now() + 45_000;
  let last = 0;
  while (Date.now() < deadline) {
    const res = await connection.getAddressLookupTable(altAddress, {
      commitment: "finalized",
    });
    if (!res.value) {
      throw new Error(`ALT no encontrada: ${altAddress.toBase58()}`);
    }
    last = res.value.state.addresses.length;
    if (last >= minCount) {
      return;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(
    `Timeout esperando ALT ${altAddress.toBase58()}: tiene ${last} direcciones, se requerían ≥ ${minCount}.`
  );
}

/**
 * Cuentas del flujo que cambian por compra; sin ellas en la ALT el mensaje v0 supera ~1232 bytes.
 * La autoridad de la ALT debe ser ANCHOR_WALLET (mismo que create-extend-alt-purchase-flow).
 */
async function ensureAltContainsPurchaseKeys(
  connection: anchor.web3.Connection,
  altAddress: PublicKey,
  authority: Keypair,
  candidates: PublicKey[]
): Promise<void> {
  if (process.env.SKIP_ALT_AUTO_EXTEND === "1") {
    return;
  }
  const uniq = dedupePubkeys(candidates);
  const altAcc = await fetchLookupTable(connection, altAddress);
  const initialAddressCount = altAcc.state.addresses.length;
  const existing = new Set(altAcc.state.addresses.map((a) => a.toBase58()));
  const toAdd = uniq.filter((k) => !existing.has(k.toBase58()));
  if (toAdd.length === 0) {
    return;
  }
  console.log(
    "   Extendiendo ALT con",
    toAdd.length,
    "cuenta(s) específicas de esta compra (auto)…"
  );
  const chunks = chunkPubkeys(toAdd, ALT_EXTEND_CHUNK);
  for (let i = 0; i < chunks.length; i++) {
    const extendIx = AddressLookupTableProgram.extendLookupTable({
      payer: authority.publicKey,
      authority: authority.publicKey,
      lookupTable: altAddress,
      addresses: chunks[i],
    });
    const sig = await sendLegacyTxWithBlockhashRetry(
      connection,
      authority,
      [extendIx],
      `ALT extend chunk ${i + 1}/${chunks.length}`
    );
    console.log(
      "   ALT extend chunk",
      `${i + 1}/${chunks.length} ok, tx:`,
      sig
    );
  }
  const expectedLen = initialAddressCount + toAdd.length;
  console.log(
    "   Esperando visibilidad on-chain de la ALT (≥",
    expectedLen,
    "direcciones)…"
  );
  await waitUntilAltHasMinAddresses(connection, altAddress, expectedLen);
}

function usage(): void {
  console.error(
    "Uso: purchase-and-delegate-one-tx-v0.ts <alt_address> <user_keypair_path> <customer_wallet> <item_id> <item_token_mint> <item_price> <nonce> [token_program]\n" +
      "  v0+ALT (por defecto): <alt_address> debe ser una pubkey válida.\n" +
      "  Legacy (BNPL_PURCHASE_USE_LEGACY_THREE_TX=1): la ALT no se usa. Opciones:\n" +
      "    - Misma lista que v0 (primer arg puede ser pubkey real o placeholder tipo dummy).\n" +
      "    - Sin primer arg: <user_keypair> <customer> <item_id> <mint> <price> <nonce> [token_program] (6–7 args)."
  );
}

/** Dummy ALT en modo legacy cuando el 1.er token no es pubkey (p.ej. \"dummy\"). */
const LEGACY_ALT_PLACEHOLDER = SystemProgram.programId;

function parsePurchaseCliArgs(
  args: string[],
  useLegacyThreeTx: boolean
): {
  altAddress: PublicKey;
  userKeypairPath: string;
  customerWalletStr: string;
  itemIdStr: string;
  itemTokenMintStr: string;
  itemPriceStr: string;
  nonceStr: string;
  tokenProgramStr: string | undefined;
} {
  if (!useLegacyThreeTx) {
    if (args.length < 7) {
      usage();
      process.exit(1);
    }
    return {
      altAddress: new PublicKey(args[0].trim()),
      userKeypairPath: args[1],
      customerWalletStr: args[2],
      itemIdStr: args[3],
      itemTokenMintStr: args[4],
      itemPriceStr: args[5],
      nonceStr: args[6],
      tokenProgramStr: args[7],
    };
  }

  try {
    const alt = new PublicKey(args[0].trim());
    if (args.length < 7) {
      console.error(
        "Legacy con ALT como primer arg: hacen falta ≥7 argumentos (alt + resto igual que v0)."
      );
      usage();
      process.exit(1);
    }
    return {
      altAddress: alt,
      userKeypairPath: args[1],
      customerWalletStr: args[2],
      itemIdStr: args[3],
      itemTokenMintStr: args[4],
      itemPriceStr: args[5],
      nonceStr: args[6],
      tokenProgramStr: args[7],
    };
  } catch {
    if (args.length >= 7) {
      return {
        altAddress: LEGACY_ALT_PLACEHOLDER,
        userKeypairPath: args[1],
        customerWalletStr: args[2],
        itemIdStr: args[3],
        itemTokenMintStr: args[4],
        itemPriceStr: args[5],
        nonceStr: args[6],
        tokenProgramStr: args[7],
      };
    }
    if (args.length >= 6) {
      return {
        altAddress: LEGACY_ALT_PLACEHOLDER,
        userKeypairPath: args[0],
        customerWalletStr: args[1],
        itemIdStr: args[2],
        itemTokenMintStr: args[3],
        itemPriceStr: args[4],
        nonceStr: args[5],
        tokenProgramStr: args[6],
      };
    }
    console.error(
      "Legacy: pasar 7+ args con placeholder (dummy) + resto, o 6 args sin ALT (user customer item_id mint price nonce [token])."
    );
    usage();
    process.exit(1);
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Actualiza o añade claves en `.env` (raíz del repo) con el used_digest de esta compra.
 * Desactivar: `SKIP_WRITE_USED_DIGEST_ENV=1`. Ruta alternativa: `DOTENV_WRITE_PATH=./.env`.
 */
function writeUsedDigestEnvSnapshot(params: {
  usedDigestPda: string;
  digestHex: string;
  purchaseTxSignature: string;
  customer: string;
  user: string;
  itemId: string;
  itemMint: string;
  itemPrice: string;
  nonce: string;
}): void {
  if (process.env.SKIP_WRITE_USED_DIGEST_ENV === "1") {
    return;
  }
  const rel = process.env.DOTENV_WRITE_PATH?.trim() || ".env";
  const envPath = path.isAbsolute(rel) ? rel : path.join(process.cwd(), rel);
  let text = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf-8") : "";
  const pairs: Record<string, string> = {
    RWA_AUTHORIZATION_LAST_USED_DIGEST_PDA: params.usedDigestPda,
    RWA_AUTHORIZATION_LAST_DIGEST_HEX: params.digestHex,
    RWA_AUTHORIZATION_LAST_PURCHASE_V0_TX: params.purchaseTxSignature,
    RWA_AUTHORIZATION_LAST_V0_CUSTOMER: params.customer,
    RWA_AUTHORIZATION_LAST_V0_USER: params.user,
    RWA_AUTHORIZATION_LAST_V0_ITEM_ID: params.itemId,
    RWA_AUTHORIZATION_LAST_V0_ITEM_MINT: params.itemMint,
    RWA_AUTHORIZATION_LAST_V0_ITEM_PRICE: params.itemPrice,
    RWA_AUTHORIZATION_LAST_V0_NONCE: params.nonce,
  };
  for (const [key, value] of Object.entries(pairs)) {
    const line = `${key}=${value}`;
    const re = new RegExp(`^${escapeRegExp(key)}=.*$`, "m");
    if (re.test(text)) {
      text = text.replace(re, line);
    } else {
      if (text.length > 0 && !text.endsWith("\n")) {
        text += "\n";
      }
      text += `${line}\n`;
    }
  }
  fs.writeFileSync(envPath, text, "utf-8");
  console.log("   .env actualizado:", envPath, "(used_digest + parámetros v0)");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const useLegacyThreeTx =
    process.env.BNPL_PURCHASE_USE_LEGACY_THREE_TX === "1";

  const parsed = parsePurchaseCliArgs(args, useLegacyThreeTx);
  const {
    altAddress,
    userKeypairPath,
    customerWalletStr,
    itemIdStr,
    itemTokenMintStr,
    itemPriceStr,
    nonceStr,
    tokenProgramStr,
  } = parsed;

  const userKp = loadKeypairFromFile(userKeypairPath);
  const customerWallet = new PublicKey(customerWalletStr);
  const itemId = parseU64("item_id", itemIdStr);
  const itemTokenMint = new PublicKey(itemTokenMintStr);
  const itemPrice = parseU64("item_price", itemPriceStr);
  const nonce = parseU64("nonce", nonceStr);
  const tokenProgram = new PublicKey(
    tokenProgramStr?.trim() || TOKEN_PROGRAM_ID.toBase58()
  );

  const provider = await getProvider();
  const relayer = (provider.wallet as anchor.Wallet).payer;
  const connection = provider.connection;

  const master = getMersoMasterRwaProgram(provider);
  const auth = getMersoAuthorizationRwaProgram(provider);
  const bnpl = getMersoBnplRwaProgram(provider);
  const limits = getMersoLimitsRwaProgram(provider);
  const pool = getMersoPoolRwaProgram(provider);

  const masterProgramId = new PublicKey(mustEnv("MERSO_MASTER_RWA_PROGRAM_ID"));
  const limitsProgramId = new PublicKey(mustEnv("MERSO_LIMITS_RWA_PROGRAM_ID"));
  const poolProgramId = new PublicKey(mustEnv("MERSO_POOL_RWA_PROGRAM_ID"));

  if (!master.programId.equals(masterProgramId)) {
    throw new Error("El IDL/env de merso_master_rwa no coincide");
  }
  if (!limits.programId.equals(limitsProgramId)) {
    throw new Error("El IDL/env de merso_limits_rwa no coincide");
  }
  if (!pool.programId.equals(poolProgramId)) {
    throw new Error("El IDL/env de merso_pool_rwa no coincide");
  }
  const bnplProgramId = new PublicKey(mustEnv("MERSO_BNPL_RWA_PROGRAM_ID"));
  if (!bnpl.programId.equals(bnplProgramId)) {
    throw new Error("El IDL/env de merso_bnpl_rwa no coincide");
  }

  const bnplState = bnplStatePda(bnpl.programId);
  const poolState = poolStatePda(pool.programId);
  const masterState = masterStatePda(master.programId);
  const rolesState = rolesStatePda(master.programId);
  const customerAllowedMint = customerAllowedMintPda(
    bnpl.programId,
    customerWallet,
    itemTokenMint
  );
  const loan = loanPda(
    bnpl.programId,
    customerWallet,
    userKp.publicKey,
    itemId
  );
  const bnplCustomerRelation = bnplCustomerRelationPda(
    limits.programId,
    bnplState,
    customerWallet
  );
  const customerConfigLimits = customerConfigPda(
    limits.programId,
    customerWallet
  );
  const userCustomerConfig = userCustomerConfigPda(
    limits.programId,
    customerWallet,
    userKp.publicKey
  );
  const customerConfigBnpl = customerConfigPda(bnpl.programId, customerWallet);
  const allowedBuyer = allowedBuyerPda(pool.programId, poolState, bnplState);

  const relationInfo = await connection.getAccountInfo(
    bnplCustomerRelation,
    "confirmed"
  );
  if (!relationInfo) {
    throw new Error(
      `No existe la PDA bnpl_customer_relation (${bnplCustomerRelation.toBase58()}). ` +
        "Registra el cliente con add-new-customer o add-customer-to-bnpl; el segundo seed debe ser el PDA bnpl_state (no solo el program id), salvo que uses el script actualizado."
    );
  }
  if (!relationInfo.owner.equals(limits.programId)) {
    throw new Error(
      `bnpl_customer_relation (${bnplCustomerRelation.toBase58()}) tiene owner ${relationInfo.owner.toBase58()}; ` +
        `se esperaba merso_limits_rwa (${limits.programId.toBase58()}). Revisa despliegue/.env y que la relación se creó bajo el mismo limits program id.`
    );
  }

  const userTokenAccount = getAssociatedTokenAddressSync(
    itemTokenMint,
    userKp.publicKey,
    false,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const poolTokenAccount = getAssociatedTokenAddressSync(
    itemTokenMint,
    poolState,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const bnplTokenAccount = getAssociatedTokenAddressSync(
    itemTokenMint,
    bnplState,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const customerTokenAccount = getAssociatedTokenAddressSync(
    itemTokenMint,
    customerWallet,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const executorKp = loadExecutorKeypair(relayer);
  const digest = authorizationMessageDigestRwa(
    customerWallet,
    itemId,
    itemTokenMint,
    itemPrice,
    userKp.publicKey,
    nonce
  );
  const signature = signAuthorizationDigestRwa(executorKp, digest);
  const usedDigest = authorizationUsedDigestPda(auth.programId, digest);

  const usedDigestInfo = await connection.getAccountInfo(
    usedDigest,
    "confirmed"
  );
  if (usedDigestInfo !== null && usedDigestInfo.data.length > 0) {
    console.error(
      "❌ La PDA `used_digest` ya existe on-chain para este mensaje (customer, item_id, mint, item_price, user, nonce)."
    );
    console.error("   PDA:", usedDigest.toBase58());
    console.error("   digest (hex):", digest.toString("hex"));
    console.error(
      "   `verify_authorization` solo puede consumirse una vez por digest → DigestAlreadyUsed (anti-replay)."
    );
    console.error(
      "   Solución: incrementa <nonce> (p. ej. NONCE=2) u otra tupla válida, y vuelve a ejecutar. Si ya abriste compra con este item_id, usa otro item_id o otro flujo."
    );
    process.exit(1);
  }

  const ixVerify = await (auth.methods as any)
    .verifyAuthorization(
      customerWallet,
      new anchor.BN(itemId.toString()),
      itemTokenMint,
      new anchor.BN(itemPrice.toString()),
      userKp.publicKey,
      new anchor.BN(nonce.toString()),
      Array.from(signature)
    )
    .accounts({
      payer: relayer.publicKey,
      mersoMasterProgram: master.programId,
      masterState,
      authoritySigner: executorKp.publicKey,
      rolesState,
      usedDigest,
      systemProgram: SystemProgram.programId,
    })
    .instruction();

  const ixEnsureUserCustomerConfig = await (limits.methods as any)
    .ensureUserCustomerConfig(customerWallet, userKp.publicKey)
    .accounts({
      feePayer: relayer.publicKey,
      userSigner: userKp.publicKey,
      userCustomerConfig,
      systemProgram: SystemProgram.programId,
    })
    .instruction();

  const ixOpen = await (bnpl.methods as any)
    .openBnplPurchase(
      customerWallet,
      new anchor.BN(itemId.toString()),
      itemTokenMint,
      new anchor.BN(itemPrice.toString()),
      userKp.publicKey,
      new anchor.BN(nonce.toString())
    )
    .accounts({
      user: userKp.publicKey,
      feePayer: relayer.publicKey,
      mersoMasterProgram: master.programId,
      masterState,
      rolesState,
      bnplState,
      customerAllowedMint,
      bnplCustomerConfig: customerConfigBnpl,
      itemMint: itemTokenMint,
      loan,
      usedDigest,
      limitsProgram: limits.programId,
      bnplCustomerRelation,
      customerConfig: customerConfigLimits,
      userCustomerConfig,
      systemProgram: SystemProgram.programId,
    })
    .instruction();

  const ixDepositWithdraw = await (bnpl.methods as any)
    .depositAndWithdrawPoolForBnpl(
      customerWallet,
      new anchor.BN(itemId.toString())
    )
    .accounts({
      bnpl: {
        user: userKp.publicKey,
        feePayer: relayer.publicKey,
        loan,
        mersoMasterProgram: master.programId,
        masterState,
        rolesState,
        bnplState,
        customerConfig: customerConfigBnpl,
      },
      pool: {
        feePayer: relayer.publicKey,
        bnplState,
        poolProgram: pool.programId,
        poolState,
        allowedBuyer,
        tokenMint: itemTokenMint,
        tokenProgram,
        userTokenAccount,
        poolTokenAccount,
        bnplTokenAccount,
        systemProgram: SystemProgram.programId,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      },
    })
    .instruction();

  const ixForward = await (bnpl.methods as any)
    .forwardBnplPoolPayoutToMerchant(
      customerWallet,
      new anchor.BN(itemId.toString())
    )
    .accounts({
      user: userKp.publicKey,
      feePayer: relayer.publicKey,
      loan,
      customer: customerWallet,
      bnplState,
      customerConfig: customerConfigBnpl,
      delegate: bnplState,
      tokenMint: itemTokenMint,
      tokenProgram,
      bnplTokenAccount,
      userTokenAccount,
      customerTokenAccount,
      systemProgram: SystemProgram.programId,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .instruction();

  const instructions: TransactionInstruction[] = [
    ixVerify,
    ixEnsureUserCustomerConfig,
    ixOpen,
    ixDepositWithdraw,
    ixForward,
  ];

  if (useLegacyThreeTx) {
    const assertTxFits = (tx: Transaction, label: string): void => {
      const len = tx.serialize({
        requireAllSignatures: true,
        verifySignatures: false,
      }).length;
      if (len > 1232) {
        throw new Error(
          `${label}: transacción legacy ${len} bytes > 1232; acorta cuentas o usa v0+ALT.`
        );
      }
    };

    console.log(
      "   Modo BNPL_PURCHASE_USE_LEGACY_THREE_TX=1: 3 txs legacy (sin ALT/v0)."
    );

    const { blockhash: bh1 } = await connection.getLatestBlockhash("confirmed");
    const tx1 = new Transaction();
    tx1.feePayer = relayer.publicKey;
    tx1.recentBlockhash = bh1;
    tx1.add(ixVerify, ixEnsureUserCustomerConfig);
    tx1.sign(relayer, userKp);
    assertTxFits(tx1, "tx1 verify+ensure");
    const sig1 = await connection.sendRawTransaction(tx1.serialize(), {
      skipPreflight: false,
      preflightCommitment: "confirmed",
      maxRetries: 3,
    });
    await connection.confirmTransaction(sig1, "confirmed");

    const { blockhash: bh2 } = await connection.getLatestBlockhash("confirmed");
    const tx2 = new Transaction();
    tx2.feePayer = relayer.publicKey;
    tx2.recentBlockhash = bh2;
    tx2.add(ixOpen);
    tx2.sign(relayer, userKp);
    assertTxFits(tx2, "tx2 open_bnpl_purchase");
    const sig2 = await connection.sendRawTransaction(tx2.serialize(), {
      skipPreflight: false,
      preflightCommitment: "confirmed",
      maxRetries: 3,
    });
    await connection.confirmTransaction(sig2, "confirmed");

    const { blockhash: bh3 } = await connection.getLatestBlockhash("confirmed");
    const tx3 = new Transaction();
    tx3.feePayer = relayer.publicKey;
    tx3.recentBlockhash = bh3;
    tx3.add(ixDepositWithdraw, ixForward);
    tx3.sign(relayer, userKp);
    assertTxFits(tx3, "tx3 deposit_withdraw+forward");
    const sig3 = await connection.sendRawTransaction(tx3.serialize(), {
      skipPreflight: false,
      preflightCommitment: "confirmed",
      maxRetries: 3,
    });
    await connection.confirmTransaction(sig3, "confirmed");

    const loanData = await (bnpl.account as any).bnplLoan.fetch(loan);
    if (!loanData.poolLegComplete) {
      throw new Error("pool_leg_complete no quedó en true tras la última tx");
    }
    const userToken = await getAccount(
      connection,
      userTokenAccount,
      "confirmed",
      tokenProgram
    );
    if (!userToken.delegate || !userToken.delegate.equals(bnplState)) {
      throw new Error("La delegación SPL al PDA BNPL no quedó activa");
    }

    console.log("✅ Compra + delegación (3 txs legacy, sin ALT)");
    console.log("   tx1 verify+ensure:", sig1);
    console.log("   tx2 open:", sig2);
    console.log("   tx3 pool leg:", sig3);
    console.log("   user:", userKp.publicKey.toBase58());
    console.log("   relayer fee payer:", relayer.publicKey.toBase58());

    writeUsedDigestEnvSnapshot({
      usedDigestPda: usedDigest.toBase58(),
      digestHex: digest.toString("hex"),
      purchaseTxSignature: sig3,
      customer: customerWallet.toBase58(),
      user: userKp.publicKey.toBase58(),
      itemId: itemId.toString(),
      itemMint: itemTokenMint.toBase58(),
      itemPrice: itemPrice.toString(),
      nonce: nonce.toString(),
    });
    return;
  }

  const purchaseAltKeys = dedupePubkeys([
    SystemProgram.programId,
    master.programId,
    auth.programId,
    limits.programId,
    pool.programId,
    bnpl.programId,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID,
    masterState,
    rolesState,
    poolState,
    bnplState,
    customerAllowedMint,
    loan,
    usedDigest,
    customerConfigBnpl,
    customerConfigLimits,
    userCustomerConfig,
    bnplCustomerRelation,
    allowedBuyer,
    itemTokenMint,
    executorKp.publicKey,
    userTokenAccount,
    poolTokenAccount,
    bnplTokenAccount,
    customerTokenAccount,
    customerWallet,
  ]);

  await ensureAltContainsPurchaseKeys(
    connection,
    altAddress,
    relayer,
    purchaseAltKeys
  );

  const alt = await fetchLookupTable(connection, altAddress, "finalized");

  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const msg = new TransactionMessage({
    payerKey: relayer.publicKey,
    recentBlockhash: blockhash,
    instructions,
  }).compileToV0Message([alt]);

  const resolvedKeys = msg.getAccountKeys({
    addressLookupTableAccounts: [alt],
  });
  const openCompiled = msg.compiledInstructions[2];
  if (!openCompiled) {
    throw new Error(
      "compileToV0Message: faltaba la instrucción índice 2 (open_bnpl_purchase)"
    );
  }
  if (!resolvedKeys.get(openCompiled.programIdIndex)?.equals(bnpl.programId)) {
    throw new Error(
      "compileToV0Message: la instrucción 2 no invoca merso_bnpl_rwa; revisa el orden verify → ensure → open."
    );
  }
  const relAt = resolvedKeys.get(openCompiled.accountKeyIndexes[12]);
  if (!relAt || !relAt.equals(bnplCustomerRelation)) {
    throw new Error(
      "Tras compilar el mensaje v0, la cuenta en el slot 12 de open_bnpl_purchase no coincide con bnpl_customer_relation. " +
        `esperado ${bnplCustomerRelation.toBase58()}, resuelto ${
          relAt?.toBase58() ?? "(undefined)"
        }. ` +
        "Suele indicar una ALT desactualizada o corrupta: vuelve a crear/extender la ALT (create-extend-alt-purchase-flow) o borra entradas inconsistentes."
    );
  }
  const limitsProgAt = resolvedKeys.get(openCompiled.accountKeyIndexes[11]);
  if (!limitsProgAt || !limitsProgAt.equals(limits.programId)) {
    throw new Error(
      "Tras compilar el mensaje v0, limits_program (slot 11) no coincide con MERSO_LIMITS_RWA_PROGRAM_ID. " +
        `esperado ${limits.programId.toBase58()}, resuelto ${
          limitsProgAt?.toBase58() ?? "(undefined)"
        }.`
    );
  }

  const tx = new VersionedTransaction(msg);
  tx.sign([relayer, userKp]);

  let signatureTx: string;
  try {
    signatureTx = await connection.sendTransaction(tx, {
      skipPreflight: false,
      preflightCommitment: "confirmed",
      maxRetries: 3,
    });
  } catch (e: unknown) {
    const err = e as {
      transactionLogs?: string[];
      message?: string;
    };
    const hay = `${err?.message ?? ""} ${(err?.transactionLogs ?? []).join(
      " "
    )}`;
    if (
      hay.includes("AccountOwnedByWrongProgram") &&
      hay.includes("bnpl_customer_relation")
    ) {
      console.error(
        "\n---\n" +
          "v0+ALT: AddNewLoan ve `bnpl_customer_relation` con owner del master en lugar de limits.\n" +
          "Prueba en este orden:\n" +
          "  A) npm run bnpl:rwa:purchase-legacy-3tx -- <cualquier_alt> ...mismos argumentos...\n" +
          "     (sin ALT; si A funciona, el problema es la tabla de direcciones)\n" +
          "  B) Recrear/extender ALT: npx ts-node scripts/test/merso_bnpl_rwa/create-extend-alt-purchase-flow.ts\n" +
          "  C) Si A también falla: anchor build && anchor deploy (merso_bnpl_rwa y merso_limits_rwa)\n" +
          `  PDA bnpl_customer_relation: ${bnplCustomerRelation.toBase58()}\n---\n`
      );
    }
    throw e;
  }
  await connection.confirmTransaction(signatureTx, "confirmed");

  const loanData = await (bnpl.account as any).bnplLoan.fetch(loan);
  if (!loanData.poolLegComplete) {
    throw new Error("pool_leg_complete no quedó en true tras la tx única");
  }
  const userToken = await getAccount(
    connection,
    userTokenAccount,
    "confirmed",
    tokenProgram
  );
  if (!userToken.delegate || !userToken.delegate.equals(bnplState)) {
    throw new Error("La delegación SPL al PDA BNPL no quedó activa");
  }
  if (msg.header.numRequiredSignatures !== 2) {
    throw new Error(
      `Se esperaban 2 firmas (user+relayer), recibido: ${msg.header.numRequiredSignatures}`
    );
  }

  console.log("✅ Compra + delegación en 1 tx v0");
  console.log("   tx:", signatureTx);
  console.log(
    "   firmas requeridas:",
    msg.header.numRequiredSignatures.toString()
  );
  console.log("   user:", userKp.publicKey.toBase58());
  console.log("   relayer fee payer:", relayer.publicKey.toBase58());
  console.log("   ALT:", altAddress.toBase58());
  console.log("   used_digest PDA:", usedDigest.toBase58());
  console.log("   digest (hex):", digest.toString("hex"));

  writeUsedDigestEnvSnapshot({
    usedDigestPda: usedDigest.toBase58(),
    digestHex: digest.toString("hex"),
    purchaseTxSignature: signatureTx,
    customer: customerWallet.toBase58(),
    user: userKp.publicKey.toBase58(),
    itemId: itemId.toString(),
    itemMint: itemTokenMint.toBase58(),
    itemPrice: itemPrice.toString(),
    nonce: nonce.toString(),
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Verifica una compra upfront confirmada: saldos SPL del mint implicado
 * **antes** y **después** según `meta.preTokenBalances` / `postTokenBalances` de la transacción.
 *
 * El contrato upfront no usa vault de pool BNPL: el flujo es usuario → tesorería Merso (fee) + usuario → payout comercio.
 * La fila "pool" se muestra como no aplicable.
 *
 * Uso (raíz del repo, con .env cargado):
 *   npx ts-node scripts/test/merso_upfront_rwa/verify-upfront-purchase-balances.ts --signature <TX_SIG> \\
 *     [--mint <MINT>] [--buyer <PUBKEY>] [--customer-wallet <COMERCIO_PUBKEY>]
 *
 * RPC: ANCHOR_PROVIDER_URL | SOLANA_RPC_URL | HELIUS_RPC_URL
 * Programas: MERSO_UPFRONT_RWA_PROGRAM_ID, MERSO_MASTER_RWA_PROGRAM_ID (para leer payout y tesorería si pasas --customer-wallet)
 *
 * Ejemplo:
 *   npx ts-node scripts/test/merso_upfront_rwa/verify-upfront-purchase-balances.ts \\
 *     --signature 5KpZ... --mint So11... --buyer 9c3R... --customer-wallet 5Qcm...
 */
import * as anchor from "@coral-xyz/anchor";
import {
  AddressLookupTableAccount,
  Connection,
  Keypair,
  PublicKey,
  VersionedTransactionResponse,
} from "@solana/web3.js";
import { loadEnvFileOptional, resolveAnchorProviderUrl } from "../utils/env";
import { upfrontStatePda, upfrontCustomerPda } from "../utils/pdas";
import { getMersoUpfrontRwaProgram } from "../utils/program";

loadEnvFileOptional();

type ParsedArgs = {
  signature: string;
  mint?: PublicKey;
  buyer?: PublicKey;
  customerWallet?: PublicKey;
};

function parseArgs(argv: string[]): ParsedArgs {
  let signature = "";
  let mint: PublicKey | undefined;
  let buyer: PublicKey | undefined;
  let customerWallet: PublicKey | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--signature" && argv[i + 1]) {
      signature = argv[++i]!.trim();
    } else if (a === "--mint" && argv[i + 1]) {
      mint = new PublicKey(argv[++i]!.trim());
    } else if (a === "--buyer" && argv[i + 1]) {
      buyer = new PublicKey(argv[++i]!.trim());
    } else if (a === "--customer-wallet" && argv[i + 1]) {
      customerWallet = new PublicKey(argv[++i]!.trim());
    }
  }
  if (!signature) {
    throw new Error(
      "Falta --signature <TX_SIG> (firma de la transacción que incluye buy_item_from / verify_authorization)."
    );
  }
  return { signature, mint, buyer, customerWallet };
}

function formatUi(amount: bigint, decimals: number): string {
  if (decimals <= 0) return amount.toString();
  const neg = amount < 0n;
  const a = neg ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = a / base;
  const frac = a % base;
  const fracStr = frac.toString().padStart(decimals, "0").replace(/0+$/, "");
  const s = fracStr ? `${whole}.${fracStr}` : `${whole}`;
  return neg ? `-${s}` : s;
}

type TokenBal = {
  accountIndex: number;
  mint: string;
  amount: bigint;
  decimals: number;
  owner?: string;
};

function collectBalances(
  raw: readonly {
    accountIndex: number;
    mint: string;
    uiTokenAmount?: {
      amount: string;
      decimals: number;
      uiAmountString?: string;
    };
    owner?: string;
  }[]
): Map<string, TokenBal> {
  const m = new Map<string, TokenBal>();
  for (const b of raw) {
    const key = `${b.accountIndex}|${b.mint}`;
    const amt = BigInt(b.uiTokenAmount?.amount ?? "0");
    const dec = b.uiTokenAmount?.decimals ?? 0;
    m.set(key, {
      accountIndex: b.accountIndex,
      mint: b.mint,
      amount: amt,
      decimals: dec,
      owner: b.owner,
    });
  }
  return m;
}

async function resolveTransactionAccountKeys(
  connection: Connection,
  tx: VersionedTransactionResponse
): Promise<PublicKey[]> {
  const msg = tx.transaction.message;
  if (msg.version === 0) {
    const tables: AddressLookupTableAccount[] = [];
    for (const lut of msg.addressTableLookups) {
      const res = await connection.getAddressLookupTable(lut.accountKey);
      if (res.value) tables.push(res.value);
    }
    const keys = msg.getAccountKeys({ addressLookupTableAccounts: tables });
    const out: PublicKey[] = [];
    for (let i = 0; i < keys.length; i++) {
      const k = keys.get(i);
      if (!k)
        throw new Error(
          `Cuenta índice ${i} no resuelta (ALT incompleta o RPC).`
        );
      out.push(k);
    }
    return out;
  }
  const keys = msg.getAccountKeys();
  const out: PublicKey[] = [];
  for (let i = 0; i < keys.length; i++) {
    const k = keys.get(i);
    if (!k) throw new Error(`Cuenta índice ${i} no resuelta.`);
    out.push(k);
  }
  return out;
}

function roleLabel(
  ownerB58: string | undefined,
  buyer: PublicKey | undefined,
  payout: PublicKey | undefined,
  treasury: PublicKey | undefined
): string {
  if (!ownerB58) return "(sin owner en meta)";
  if (buyer && ownerB58 === buyer.toBase58()) return "usuario (comprador)";
  if (payout && ownerB58 === payout.toBase58()) return "comercio (payout)";
  if (treasury && ownerB58 === treasury.toBase58())
    return "protocolo (tesorería Merso)";
  return `otro (${ownerB58.slice(0, 6)}…${ownerB58.slice(-4)})`;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const rpc = resolveAnchorProviderUrl();
  const connection = new Connection(rpc, "confirmed");

  const tx = await connection.getTransaction(args.signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  if (!tx) {
    throw new Error(
      `Transacción no encontrada o no confirmada: ${args.signature}`
    );
  }
  if (!tx.meta) {
    throw new Error(
      "La transacción no tiene meta (¿tx fallida o RPC incompleto?)."
    );
  }

  const accountKeys = await resolveTransactionAccountKeys(connection, tx);
  const preMap = collectBalances(tx.meta.preTokenBalances ?? []);
  const postMap = collectBalances(tx.meta.postTokenBalances ?? []);

  const keySet = new Set<string>();
  for (const k of preMap.keys()) keySet.add(k);
  for (const k of postMap.keys()) keySet.add(k);

  let payoutPk: PublicKey | undefined;
  let treasuryPk: PublicKey | undefined;
  if (args.customerWallet) {
    if (!process.env.MERSO_UPFRONT_RWA_PROGRAM_ID?.trim()) {
      throw new Error(
        "Para resolver payout/tesorería define MERSO_UPFRONT_RWA_PROGRAM_ID en .env."
      );
    }
    const wallet = new anchor.Wallet(Keypair.generate());
    const provider = new anchor.AnchorProvider(connection, wallet, {
      commitment: "confirmed",
    });
    const upfrontProg = getMersoUpfrontRwaProgram(provider);
    const upfrontPid = new PublicKey(
      process.env.MERSO_UPFRONT_RWA_PROGRAM_ID!.trim()
    );
    const us = upfrontStatePda(upfrontPid);
    const st = await (upfrontProg.account as any).upfrontState.fetch(us);
    treasuryPk = st.mersoTreasury as PublicKey;
    const cp = upfrontCustomerPda(upfrontPid, args.customerWallet);
    const cust = await (upfrontProg.account as any).upfrontCustomer.fetch(cp);
    payoutPk = cust.payoutWallet as PublicKey;
  }

  const buyerPk =
    args.buyer ??
    (process.env.TEST_USER_ADDRESS?.trim()
      ? new PublicKey(process.env.TEST_USER_ADDRESS.trim())
      : undefined);

  console.log("\n── Verificación compra upfront ──");
  console.log("RPC:", rpc.split("?")[0] + (rpc.includes("?") ? "?…" : ""));
  console.log("Signature:", args.signature);
  console.log(
    "Mint filtro:",
    args.mint?.toBase58() ?? "(todos los mints con cambio en la tx)"
  );
  console.log("");

  const rows: {
    rol: string;
    ata: string;
    mint: string;
    antes: bigint;
    despues: bigint;
    decimals: number;
  }[] = [];

  for (const composite of keySet) {
    const [idxStr, mintStr] = composite.split("|");
    if (!idxStr || !mintStr) continue;
    if (args.mint && mintStr !== args.mint.toBase58()) continue;

    const pre = preMap.get(composite);
    const post = postMap.get(composite);
    const antes = pre?.amount ?? 0n;
    const despues = post?.amount ?? 0n;
    if (antes === despues) continue;

    const idx = Number(idxStr);
    const ataPk = accountKeys[idx];
    if (!ataPk) continue;
    const owner = post?.owner ?? pre?.owner;
    const decimals = post?.decimals ?? pre?.decimals ?? 0;
    const rol = roleLabel(owner, buyerPk, payoutPk, treasuryPk);

    rows.push({
      rol,
      ata: ataPk.toBase58(),
      mint: mintStr,
      antes,
      despues,
      decimals,
    });
  }

  rows.sort((a, b) => a.rol.localeCompare(b.rol));

  console.log(
    "| rol                          | ATA (primeros 8…) | antes (ui)     | después (ui)   | delta (ui)     |"
  );
  console.log(
    "|------------------------------|--------------------|----------------|----------------|----------------|"
  );
  for (const r of rows) {
    const delta = r.despues - r.antes;
    console.log(
      `| ${r.rol.padEnd(28).slice(0, 28)} | ${r.ata.slice(0, 8)}… | ${formatUi(
        r.antes,
        r.decimals
      ).padStart(14)} | ${formatUi(r.despues, r.decimals).padStart(
        14
      )} | ${formatUi(delta, r.decimals).padStart(14)} |`
    );
  }

  console.log(
    "| pool (vault BNPL)            | —                  | —              | —              | no aplica upfront |"
  );

  if (!args.customerWallet) {
    console.log(
      "\nℹ️  Pasa --customer-wallet <pubkey del comercio> para etiquetar comercio/protocolo leyendo payout y tesorería on-chain."
    );
  }
  if (!buyerPk) {
    console.log(
      "ℹ️  Pasa --buyer <pubkey> o define TEST_USER_ADDRESS para etiquetar la fila del usuario."
    );
  }

  if (rows.length === 0) {
    console.log(
      "\n(no hay entradas con saldo SPL distinto antes/después para ese mint; ¿firma incorrecta o mint distinto?)"
    );
  }
  console.log("");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

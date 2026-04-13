/**
 * §4.1 guía: mintea al comercio, usuario y ATA del protocolo BNPL, y transfiere al vault del pool
 * cantidades derivadas del precio de ítem y del fee del comercio (fee_bps_1000), alineado con
 * `deposit_and_withdraw_pool_for_bnpl` (~mitad del precio desde el user al pool; retiro al BNPL
 * ≈ precio × (1000 − fee) / 1000). Ver tests/test/merso_bnpl_rwa.ts.
 *
 * Mint authority: MINT_AUTHORITY_WALLET o SIGNER_WALLET o ANCHOR_WALLET (típ. owner.json).
 * Transfer al pool: firma el comercio (merchant wallet) — owner del ATA de origen y fee payer.
 *   En devnet, si el comercio no tiene SOL, el script intenta `requestAirdrop` (ver `ensureWalletSolMinDevnet`).
 *
 * Env (.env raíz), p. ej. PC COMPONENTES:
 *   RWA_MERCHANT_PC_COMPONENTES_ITEM_MINT_SPL_LEGACY
 *   RWA_MERCHANT_PC_COMPONENTES_WALLET
 *   TEST_USER_ADDRESS
 *   MERSO_POOL_RWA_PROGRAM_ID, MERSO_BNPL_RWA_BNPL_STATE_PDA (o se derivan)
 *
 * Uso:
 *   npx ts-node scripts/test/merso_bnpl_rwa/fund-bnpl-purchase-liquidity.ts [opciones]
 *
 * Opciones:
 *   --dry-run              Solo imprime cantidades y cuentas
 *   --item-price-um <u64>  Precio del ítem en unidades mínimas (default: 1e9 = 1 token con 9 dec)
 *   --num-purchases <n>    Compras a cubrir (default: 5)
 *   --fee-bps-1000 <n>     Fee comercio como en add-new-customer (default: 50)
 *   --mint <pubkey>        Mint SPL legacy (default: env PC COMPONENTES o RWA_MERCHANT_*_LEGACY)
 *   --merchant-wallet <path>
 *   --user <pubkey>        Default: TEST_USER_ADDRESS
 *   --mint-authority <path> Keypair mint authority
 *   --pool-margin-pct <n>  Margen extra sobre liquidez pool calculada (default: 10)
 *   --skip-mint            No mintear; solo transferir al pool lo ya calculado (falla si no hay saldo)
 */
import { PublicKey, SystemProgram } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import { BN } from "@coral-xyz/anchor";
import { loadEnvFileOptional } from "../utils/env";
import {
  ensureWalletSolMinDevnet,
  expandWalletPath,
  getConnection,
  getProviderForKeypair,
  loadKeypairFromFile,
} from "../utils/provider";
import { getMersoPoolRwaProgram } from "../utils/program";
import { bnplStatePda, poolStatePda } from "../utils/pdas";

loadEnvFileOptional();

type Args = {
  dryRun: boolean;
  skipMint: boolean;
  itemPriceUm: bigint;
  numPurchases: bigint;
  feeBps1000: bigint;
  poolMarginPct: bigint;
  mintStr?: string;
  merchantWallet?: string;
  userStr?: string;
  mintAuthorityPath?: string;
};

function parseArgs(argv: string[]): Args {
  const out: Args = {
    dryRun: false,
    skipMint: false,
    itemPriceUm: 1_000_000_000n,
    numPurchases: 5n,
    feeBps1000: 50n,
    poolMarginPct: 10n,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`Falta valor tras ${a}`);
      return v;
    };
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--skip-mint") out.skipMint = true;
    else if (a === "--item-price-um") out.itemPriceUm = BigInt(next());
    else if (a === "--num-purchases") out.numPurchases = BigInt(next());
    else if (a === "--fee-bps-1000") out.feeBps1000 = BigInt(next());
    else if (a === "--pool-margin-pct") out.poolMarginPct = BigInt(next());
    else if (a === "--mint") out.mintStr = next();
    else if (a === "--merchant-wallet") out.merchantWallet = next();
    else if (a === "--user") out.userStr = next();
    else if (a === "--mint-authority") out.mintAuthorityPath = next();
    else if (a.startsWith("-")) throw new Error(`Flag desconocido: ${a}`);
  }
  if (out.feeBps1000 > 1000n) throw new Error("fee-bps-1000 debe ser ≤ 1000");
  if (out.itemPriceUm <= 0n) throw new Error("item-price-um debe ser > 0");
  if (out.numPurchases <= 0n) throw new Error("num-purchases debe ser > 0");
  return out;
}

/** Liquidez neta que el pool debe aportar por compra tras el depósito ~P/2 del usuario. */
function poolTopupPerPurchase(priceUm: bigint, feeBps1000: bigint): bigint {
  const withdrawToBnpl = (priceUm * (1000n - feeBps1000)) / 1000n;
  const userDepositApprox = priceUm / 2n;
  return withdrawToBnpl > userDepositApprox
    ? withdrawToBnpl - userDepositApprox
    : 0n;
}

function envMint(): string | undefined {
  return (
    process.env.RWA_MERCHANT_PC_COMPONENTES_ITEM_MINT_SPL_LEGACY?.trim() ||
    process.env.RWA_MERCHANT_ITEM_MINT_SPL_LEGACY?.trim()
  );
}

function envMerchantWallet(): string | undefined {
  return (
    process.env.RWA_MERCHANT_PC_COMPONENTES_WALLET?.trim() ||
    process.env.RWA_MERCHANT_IKEA_WALLET?.trim()
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  const mintPk = new PublicKey(args.mintStr ?? envMint() ?? "");
  if (!args.mintStr && !envMint()) {
    throw new Error(
      "Pasa --mint o define RWA_MERCHANT_PC_COMPONENTES_ITEM_MINT_SPL_LEGACY en .env"
    );
  }

  const merchantPath = expandWalletPath(
    args.merchantWallet ?? envMerchantWallet() ?? ""
  );
  if (!args.merchantWallet && !envMerchantWallet()) {
    throw new Error(
      "Pasa --merchant-wallet o define RWA_MERCHANT_PC_COMPONENTES_WALLET en .env"
    );
  }

  const userPk = new PublicKey(
    args.userStr?.trim() ||
      process.env.TEST_USER_ADDRESS?.trim() ||
      process.env.TEST_CUSTOMER_ADDRESS?.trim() ||
      ""
  );
  if (!userPk || userPk.equals(PublicKey.default)) {
    throw new Error("Pasa --user o define TEST_USER_ADDRESS en .env");
  }

  const authPath = expandWalletPath(
    args.mintAuthorityPath?.trim() ||
      process.env.MINT_AUTHORITY_WALLET?.trim() ||
      process.env.SIGNER_WALLET?.trim() ||
      process.env.ANCHOR_WALLET?.trim() ||
      "wallets/devnet/roles/owner.json"
  );
  const authorityKp = loadKeypairFromFile(authPath);
  const merchantKp = loadKeypairFromFile(merchantPath);

  const connection = await getConnection();
  const tokenProgram = TOKEN_PROGRAM_ID;

  const mintInfo = await getMint(connection, mintPk, "confirmed", tokenProgram);
  const decimals = mintInfo.decimals;
  if (!mintInfo.mintAuthority) {
    throw new Error("El mint no tiene mint authority (¿revocada?)");
  }
  if (!mintInfo.mintAuthority.equals(authorityKp.publicKey)) {
    throw new Error(
      `Mint authority on-chain es ${mintInfo.mintAuthority.toBase58()}; ` +
        `la keypair ${authPath} es ${authorityKp.publicKey.toBase58()}`
    );
  }

  const P = args.itemPriceUm;
  const n = args.numPurchases;
  const fee = args.feeBps1000;

  const perPool = poolTopupPerPurchase(P, fee);
  let poolTotal = perPool * n;
  poolTotal += (poolTotal * args.poolMarginPct) / 100n;

  /** Stock de ítem en el comercio: n × precio (unidades del token ítem). */
  const merchantMintUm = P * n;

  /** Usuario: en cada compra deposita ~P/2 en el leg pool; redondeo hacia arriba. */
  const userHalfPer = (P + 1n) / 2n;
  const userMintUm = userHalfPer * n;

  /** ATA protocolo (bnpl_state): buffer para CPIs / fees de redondeo (conservador). */
  const bnplMintUm = (P / 100n > 1_000_000n ? P / 100n : 1_000_000n) * n;

  const poolProgramIdStr = process.env.MERSO_POOL_RWA_PROGRAM_ID?.trim();
  const bnplProgramIdStr = process.env.MERSO_BNPL_RWA_PROGRAM_ID?.trim();
  if (!poolProgramIdStr || !bnplProgramIdStr) {
    throw new Error(
      "Define MERSO_POOL_RWA_PROGRAM_ID y MERSO_BNPL_RWA_PROGRAM_ID en .env"
    );
  }
  const poolState = poolStatePda(new PublicKey(poolProgramIdStr));
  const bnplState = bnplStatePda(new PublicKey(bnplProgramIdStr));

  const merchantAta = getAssociatedTokenAddressSync(
    mintPk,
    merchantKp.publicKey,
    false,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const userAta = getAssociatedTokenAddressSync(
    mintPk,
    userPk,
    false,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const bnplAta = getAssociatedTokenAddressSync(
    mintPk,
    bnplState,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const poolVaultAta = getAssociatedTokenAddressSync(
    mintPk,
    poolState,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  console.log("\n── fund-bnpl-purchase-liquidity ──");
  console.log(
    "RPC:",
    process.env.ANCHOR_PROVIDER_URL ?? process.env.SOLANA_RPC_URL
  );
  console.log("Mint:", mintPk.toBase58(), "decimals:", decimals);
  console.log("Merchant:", merchantKp.publicKey.toBase58());
  console.log("User:", userPk.toBase58());
  console.log("Mint authority:", authorityKp.publicKey.toBase58());
  console.log("");
  console.log(
    "Parámetros: item_price_um =",
    P.toString(),
    "| num_purchases =",
    n.toString()
  );
  console.log(
    "fee_bps_1000 =",
    fee.toString(),
    "| pool_margin_pct =",
    args.poolMarginPct.toString()
  );
  console.log("");
  console.log(
    "Cálculo pool/compra: retiro_bnpl ≈ P×(1000−fee)/1000 ; user_deposit ≈ P/2"
  );
  console.log("  pool_topup_per_purchase =", perPool.toString(), "u.m.");
  console.log("");
  console.log("Cantidades a mintear (u.m.):");
  console.log("  comercio (stock):     ", merchantMintUm.toString());
  console.log("  user (~P/2 × n):      ", userMintUm.toString());
  console.log("  protocolo (bnpl ATA): ", bnplMintUm.toString());
  console.log("Transferir comercio → pool:", poolTotal.toString());
  console.log("");
  console.log("ATAs:");
  console.log("  merchant:", merchantAta.toBase58());
  console.log("  user:    ", userAta.toBase58());
  console.log("  bnpl:    ", bnplAta.toBase58());
  console.log("  pool:    ", poolVaultAta.toBase58());

  if (args.dryRun) {
    console.log("\n(dry-run, sin transacciones)\n");
    return;
  }

  if (!args.skipMint) {
    console.log("\n→ Mint (mint authority)…");
    const { address: mAta, ...mCreate } =
      await getOrCreateAssociatedTokenAccount(
        connection,
        authorityKp,
        mintPk,
        merchantKp.publicKey,
        false,
        "confirmed",
        undefined,
        tokenProgram
      );
    if (mCreate) console.log("  ATA comercio creada o ya existía");

    const { address: uAta, ...uCreate } =
      await getOrCreateAssociatedTokenAccount(
        connection,
        authorityKp,
        mintPk,
        userPk,
        false,
        "confirmed",
        undefined,
        tokenProgram
      );
    if (uCreate) console.log("  ATA user creada o ya existía");

    const { address: bAta, ...bCreate } =
      await getOrCreateAssociatedTokenAccount(
        connection,
        authorityKp,
        mintPk,
        bnplState,
        true,
        "confirmed",
        undefined,
        tokenProgram
      );
    if (bCreate) console.log("  ATA bnpl_state creada o ya existía");

    if (merchantMintUm > 0n) {
      const s = await mintTo(
        connection,
        authorityKp,
        mintPk,
        mAta,
        authorityKp,
        merchantMintUm,
        [],
        undefined,
        tokenProgram
      );
      console.log("  mint → comercio tx:", s);
    }
    if (userMintUm > 0n) {
      const s = await mintTo(
        connection,
        authorityKp,
        mintPk,
        uAta,
        authorityKp,
        userMintUm,
        [],
        undefined,
        tokenProgram
      );
      console.log("  mint → user tx:", s);
    }
    if (bnplMintUm > 0n) {
      const s = await mintTo(
        connection,
        authorityKp,
        mintPk,
        bAta,
        authorityKp,
        bnplMintUm,
        [],
        undefined,
        tokenProgram
      );
      console.log("  mint → bnpl tx:", s);
    }
  }

  let merchantBal = 0n;
  try {
    const acc = await getAccount(
      connection,
      merchantAta,
      "confirmed",
      tokenProgram
    );
    merchantBal = acc.amount;
  } catch {
    merchantBal = 0n;
  }
  if (merchantBal < poolTotal) {
    throw new Error(
      `Saldo comercio insuficiente para pool: tiene ${merchantBal}, hace falta ${poolTotal}. ` +
        `Quita --skip-mint o mintea antes.`
    );
  }

  await ensureWalletSolMinDevnet(connection, merchantKp.publicKey);

  console.log("\n→ transfer_tokens_to_pool (firma comercio)…");
  const merchantProvider = getProviderForKeypair(merchantKp, connection);
  const pool = getMersoPoolRwaProgram(merchantProvider);
  const poolStateLocal = poolStatePda(pool.programId);
  const poolTokenAccount = getAssociatedTokenAddressSync(
    mintPk,
    poolStateLocal,
    true,
    tokenProgram,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const tx = await (pool.methods as any)
    .transferTokensToPool(mintPk, new BN(poolTotal.toString()))
    .accounts({
      sender: merchantKp.publicKey,
      poolState: poolStateLocal,
      tokenMint: mintPk,
      tokenProgram,
      senderTokenAccount: merchantAta,
      poolTokenAccount,
      systemProgram: SystemProgram.programId,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .rpc();

  console.log("✅ transfer_tokens_to_pool OK:", tx);
  console.log("Monto pool (u.m.):", poolTotal.toString(), "\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

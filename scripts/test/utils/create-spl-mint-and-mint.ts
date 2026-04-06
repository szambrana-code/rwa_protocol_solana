/**
 * Crea un mint SPL (Token clásico o Token-2022), crea ATAs y mintea saldos para:
 * - Wallets (usuario, customer, …): misma cantidad base a cada una.
 * - Vault del pool (PDA `pool_state`): opcional `--pool-amount` (liquidez previa para el retiro ~“pago al comercio” en `deposit_and_withdraw_pool_for_bnpl`).
 * - ATA del BNPL (PDA `bnpl_state`): opcional `--bnpl-amount` (protocolo; suele bastar 0 si el flujo llena el ATA vía CPI).
 *
 * Payer / mint authority: SIGNER_WALLET o ANCHOR_WALLET.
 * PDAs pool/BNPL: `MERSO_POOL_RWA_POOL_STATE_PDA` / `MERSO_BNPL_RWA_BNPL_STATE_PDA`
 *   o Program IDs `MERSO_POOL_RWA_PROGRAM_ID` / `MERSO_BNPL_RWA_PROGRAM_ID` para derivar.
 *
 * Uso:
 *   npx ts-node scripts/test/utils/create-spl-mint-and-mint.ts \
 *     <legacy|token2022> <decimals> <amount_por_wallet> \
 *     [owner1 owner2 ...] \
 *     [--pool-amount <u64>] [--bnpl-amount <u64>]
 *
 * Los flags pueden ir en cualquier posición. Si no pasas owners, al menos uno de
 * --pool-amount / --bnpl-amount debe ser > 0.
 *
 * Ejemplo (user + customer + liquidez en vault del pool):
 *   SIGNER_WALLET=wallets/localnet/roles/owner.json \
 *   npx ts-node scripts/test/utils/create-spl-mint-and-mint.ts \
 *     legacy 6 100000000 \
 *     wallets/localnet/test-limits/user.json \
 *     wallets/localnet/test-limits/customer.json \
 *     --pool-amount 50000000 \
 *     --bnpl-amount 0
 */
import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";

import { loadEnvFileOptional } from "./env";
import { loadKeypairFromFile, getScriptProvider } from "./provider";
import { bnplStatePda, poolStatePda } from "./pdas";

loadEnvFileOptional();

type ParsedFlags = {
  poolAmount: bigint | null;
  bnplAmount: bigint | null;
  positional: string[];
};

function stripFlags(argv: string[]): ParsedFlags {
  let poolAmount: bigint | null = null;
  let bnplAmount: bigint | null = null;
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--pool-amount") {
      const v = argv[++i];
      if (v === undefined)
        throw new Error("--pool-amount requiere un valor u64");
      poolAmount = parseU64("pool-amount", v);
    } else if (a === "--bnpl-amount") {
      const v = argv[++i];
      if (v === undefined)
        throw new Error("--bnpl-amount requiere un valor u64");
      bnplAmount = parseU64("bnpl-amount", v);
    } else {
      positional.push(a);
    }
  }
  return { poolAmount, bnplAmount, positional };
}

function usage(): void {
  console.error(
    "Uso: npx ts-node scripts/test/utils/create-spl-mint-and-mint.ts \\"
  );
  console.error(
    "       <legacy|token2022> <decimals> <amount_por_wallet> [owner1 owner2 ...] \\"
  );
  console.error("       [--pool-amount <u64>] [--bnpl-amount <u64>]");
  console.error("");
  console.error(
    "  owner: ruta a .json o pubkey. Cada uno recibe amount_por_wallet."
  );
  console.error(
    "  --pool-amount: mintea al vault SPL del pool (PDA pool_state); requiere .env con PDAs/program pool."
  );
  console.error(
    "  --bnpl-amount: mintea al ATA del PDA bnpl_state (protocolo BNPL)."
  );
}

function parseU64(label: string, s: string): bigint {
  const t = s.trim();
  if (!/^\d+$/.test(t)) {
    throw new Error(`${label}: se esperaba entero decimal u64, recibido: ${s}`);
  }
  return BigInt(t);
}

function resolveOwner(spec: string): PublicKey {
  const s = spec.trim();
  if (s.endsWith(".json")) {
    return loadKeypairFromFile(s).publicKey;
  }
  return new PublicKey(s);
}

function tokenProgramFromKind(kind: string): PublicKey {
  const k = kind.toLowerCase();
  if (k === "legacy" || k === "spl" || k === "token") {
    return TOKEN_PROGRAM_ID;
  }
  if (k === "token2022" || k === "2022" || k === "spl-2022") {
    return TOKEN_2022_PROGRAM_ID;
  }
  throw new Error(
    `Tipo de token desconocido: ${kind}. Usa legacy o token2022.`
  );
}

function poolStatePubkey(): PublicKey {
  const pda = process.env.MERSO_POOL_RWA_POOL_STATE_PDA?.trim();
  if (pda) return new PublicKey(pda);
  const pid = process.env.MERSO_POOL_RWA_PROGRAM_ID?.trim();
  if (!pid) {
    throw new Error(
      "Para --pool-amount define MERSO_POOL_RWA_POOL_STATE_PDA o MERSO_POOL_RWA_PROGRAM_ID en .env"
    );
  }
  return poolStatePda(new PublicKey(pid));
}

function bnplStatePubkey(): PublicKey {
  const pda = process.env.MERSO_BNPL_RWA_BNPL_STATE_PDA?.trim();
  if (pda) return new PublicKey(pda);
  const pid = process.env.MERSO_BNPL_RWA_PROGRAM_ID?.trim();
  if (!pid) {
    throw new Error(
      "Para --bnpl-amount define MERSO_BNPL_RWA_BNPL_STATE_PDA o MERSO_BNPL_RWA_PROGRAM_ID en .env"
    );
  }
  return bnplStatePda(new PublicKey(pid));
}

async function mintToOwnerAta(params: {
  connection: Connection;
  payer: Keypair;
  mint: PublicKey;
  tokenProgram: PublicKey;
  label: string;
  owner: PublicKey;
  allowOwnerOffCurve: boolean;
  amount: bigint;
}): Promise<void> {
  const {
    connection,
    payer,
    mint,
    tokenProgram,
    label,
    owner,
    allowOwnerOffCurve,
    amount,
  } = params;
  if (amount === 0n) {
    console.log(`\n   (${label}) omitido: cantidad 0`);
    return;
  }
  const { address: ata } = await getOrCreateAssociatedTokenAccount(
    connection,
    payer,
    mint,
    owner,
    allowOwnerOffCurve,
    "confirmed",
    undefined,
    tokenProgram
  );
  const sig = await mintTo(
    connection,
    payer,
    mint,
    ata,
    payer,
    amount,
    [],
    undefined,
    tokenProgram
  );
  console.log(`\n   [${label}] owner:`, owner.toBase58());
  console.log("   ATA:  ", ata.toBase58());
  console.log("   minted (unidades mínimas):", amount.toString());
  console.log("   tx:   ", sig);
}

async function main(): Promise<void> {
  const { poolAmount, bnplAmount, positional } = stripFlags(
    process.argv.slice(2)
  );

  if (positional.length < 3) {
    usage();
    process.exit(1);
  }

  const [kindStr, decStr, amountStr, ...ownerSpecs] = positional;
  const tokenProgram = tokenProgramFromKind(kindStr);
  const decimals = Number(decStr);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 9) {
    throw new Error(`decimals inválido: ${decStr}`);
  }
  const walletAmount = parseU64("amount (wallets)", amountStr);

  const hasPool = poolAmount !== null && poolAmount > 0n;
  const hasBnpl = bnplAmount !== null && bnplAmount > 0n;
  const hasWallets = ownerSpecs.length > 0;

  if (!hasWallets && !hasPool && !hasBnpl) {
    throw new Error(
      "Pasa al menos un owner o --pool-amount > 0 o --bnpl-amount > 0"
    );
  }

  const provider = await getScriptProvider();
  const payer = (provider.wallet as anchor.Wallet).payer;
  const connection = provider.connection;

  const mint = await createMint(
    connection,
    payer,
    payer.publicKey,
    null,
    decimals,
    undefined,
    undefined,
    tokenProgram
  );

  console.log("\n✅ Mint creado");
  console.log("   mint:", mint.toBase58());
  console.log(
    "   token program:",
    tokenProgram.equals(TOKEN_2022_PROGRAM_ID) ? "Token-2022" : "SPL Token",
    `(${tokenProgram.toBase58()})`
  );
  console.log("   decimals:", decimals.toString());
  console.log("   mint authority:", payer.publicKey.toBase58());

  for (const spec of ownerSpecs) {
    const owner = resolveOwner(spec);
    await mintToOwnerAta({
      connection,
      payer,
      mint,
      tokenProgram,
      label: "wallet",
      owner,
      allowOwnerOffCurve: false,
      amount: walletAmount,
    });
  }

  if (poolAmount !== null) {
    const poolPk = poolStatePubkey();
    await mintToOwnerAta({
      connection,
      payer,
      mint,
      tokenProgram,
      label: "pool vault (pool_state PDA)",
      owner: poolPk,
      allowOwnerOffCurve: true,
      amount: poolAmount,
    });
  }

  if (bnplAmount !== null) {
    const bnplPk = bnplStatePubkey();
    await mintToOwnerAta({
      connection,
      payer,
      mint,
      tokenProgram,
      label: "BNPL ATA (bnpl_state PDA)",
      owner: bnplPk,
      allowOwnerOffCurve: true,
      amount: bnplAmount,
    });
  }

  const mint58 = mint.toBase58();
  console.log("\n── Export sugerido (scripts BNPL / .env de prueba) ──");
  if (tokenProgram.equals(TOKEN_2022_PROGRAM_ID)) {
    console.log("export MINT_2022=" + mint58);
    console.log("export RWA_TEST_MINT_TOKEN_2022=" + mint58);
    console.log(
      "export SPL_TOKEN_2022_PROGRAM_ID=" + TOKEN_2022_PROGRAM_ID.toBase58()
    );
  } else {
    console.log("export MINT=" + mint58);
    console.log("export RWA_TEST_MINT_SPL_LEGACY=" + mint58);
  }
  console.log(
    "\n(spl-token balance … requiere -u <misma URL que localnet>, p. ej. -u http://127.0.0.1:8899;"
  );
  console.log(
    "  mint Token-2022 además: --program-id TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb)"
  );
  console.log("\n── Liquidez pool (recordatorio) ──");
  console.log(
    "En deposit_and_withdraw_pool_for_bnpl el usuario ingresa ~50% del precio al vault;"
  );
  console.log(
    "el retiro al ATA BNPL usa (precio × (1000 − fee_bps_1000) / 1000). Si ese retiro"
  );
  console.log(
    "supera lo depositado en la misma tx, necesitas --pool-amount previo ≥ (retiro − floor(precio/2))."
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

#!/usr/bin/env ts-node
/**
 * Demo: fondear USDC para probar pagos SPL.
 *
 * En **devnet**, no hay swap fiable “SOL → mint USDC de Circle” vía agregadores
 * públicos (Jupiter cotiza liquidez de mainnet). La opción práctica es el
 * **faucet de Circle** (USDC de prueba) + crear la ATA del destinatario si falta
 * (la rent la paga una wallet con SOL, típ. `ANCHOR_WALLET`).
 *
 * En **mainnet**, con `--strategy jupiter` se intercambia SOL→USDC real vía
 * Jupiter v6 (entrada WSOL; `wrapAndUnwrapSol` en el swap).
 *
 * Uso (desde la raíz del monorepo):
 *   npx ts-node scripts/utils/demo-sol-to-usdc.ts
 *   npx ts-node scripts/utils/demo-sol-to-usdc.ts --to 9c3RRRo14wsG8JUx4PxYLG5UpptJhqdq6uYQYJXNdLRk
 *   npx ts-node scripts/utils/demo-sol-to-usdc.ts --payer wallets/devnet/roles/owner.json
 *   npx ts-node scripts/utils/demo-sol-to-usdc.ts --strategy jupiter --sol 0.05
 *
 * Variables opcionales:
 *   RWA_DEMO_USDC_MINT — mint USDC (default devnet Circle / mainnet USDC)
 *   JUPITER_QUOTE_HOST — base sin barra final (default https://quote-api.jup.ag)
 */

import * as dotenv from "dotenv";
import * as fs from "fs";
import * as path from "path";
import {
  Connection,
  Keypair,
  PublicKey,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  getAccount,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
} from "@solana/spl-token";

import {
  loadEnvFileOptional,
  ensureAnchorEnvDefaults,
} from "../test/utils/env";
import { expandWalletPath, loadKeypairFromFile } from "../test/utils/provider";

const ROOT = path.join(__dirname, "..", "..");

loadEnvFileOptional();
ensureAnchorEnvDefaults();
dotenv.config({ path: path.join(ROOT, "api", ".env") });
dotenv.config({ path: path.join(ROOT, ".env") });

const WSOL_MINT = new PublicKey("So11111111111111111111111111111111111111112");
const USDC_DEVNET_MINT = new PublicKey(
  "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"
);
const USDC_MAINNET_MINT = new PublicKey(
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
);

type Strategy = "auto" | "faucet" | "jupiter";

function rpcLooksDevnet(rpcUrl: string): boolean {
  return /devnet/i.test(rpcUrl);
}

function rpcLooksLocal(rpcUrl: string): boolean {
  try {
    const h = new URL(rpcUrl).hostname.toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "::1";
  } catch {
    return /localhost|127\.0\.0\.1/i.test(rpcUrl);
  }
}

/** Mainnet-beta (excluye devnet y validador local). */
function rpcLooksMainnet(rpcUrl: string): boolean {
  if (/devnet/i.test(rpcUrl)) return false;
  if (rpcLooksLocal(rpcUrl)) return false;
  return /mainnet|api\.solana\.com/i.test(rpcUrl);
}

function defaultUsdcMint(rpcUrl: string): PublicKey {
  const env = process.env.RWA_DEMO_USDC_MINT?.trim();
  if (env) {
    return new PublicKey(env);
  }
  return rpcLooksDevnet(rpcUrl) ? USDC_DEVNET_MINT : USDC_MAINNET_MINT;
}

function parseArgs(argv: string[]): {
  to?: string;
  payerPath?: string;
  strategy: Strategy;
  solHuman: number;
} {
  let to: string | undefined;
  let payerPath: string | undefined;
  let strategy: Strategy = "auto";
  let solHuman = 0.05;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--to" && argv[i + 1]) {
      to = argv[++i];
    } else if (a === "--payer" && argv[i + 1]) {
      payerPath = argv[++i];
    } else if (a === "--strategy" && argv[i + 1]) {
      const v = argv[++i] as Strategy;
      if (v !== "auto" && v !== "faucet" && v !== "jupiter") {
        throw new Error(
          `--strategy debe ser auto|faucet|jupiter (recibido: ${v})`
        );
      }
      strategy = v;
    } else if (a === "--sol" && argv[i + 1]) {
      solHuman = Number(argv[++i]);
      if (!Number.isFinite(solHuman) || solHuman <= 0) {
        throw new Error("--sol debe ser un número > 0");
      }
    } else if (a === "--help" || a === "-h") {
      console.log(`Uso:
  npx ts-node scripts/utils/demo-sol-to-usdc.ts [--to <pubkey|keypair.json>] \\
    [--payer <keypair.json>] [--strategy auto|faucet|jupiter] [--sol <número>]

En devnet, auto = faucet Circle + ATA. En mainnet, auto = jupiter si --strategy no fuerza faucet.
`);
      process.exit(0);
    }
  }
  return { to, payerPath, strategy, solHuman };
}

function resolvePubkeyOrKeypairPath(s: string): PublicKey {
  const trimmed = s.trim();
  if (fs.existsSync(expandWalletPath(trimmed))) {
    return loadKeypairFromFile(trimmed).publicKey;
  }
  return new PublicKey(trimmed);
}

async function requestCircleUsdcDevnet(destination: string): Promise<void> {
  const url = "https://faucet.circle.com/api/graphql";
  const bodies: object[] = [
    {
      query: `mutation RequestToken($input: RequestTokenInput!) {
        requestToken(input: $input) { hash __typename }
      }`,
      variables: {
        input: {
          destinationAddress: destination,
          blockchain: "SOL-DEVNET",
          token: "USDC",
        },
      },
    },
    {
      query: `mutation RequestToken($input: RequestTokenInput!) {
        requestToken(input: $input) { hash __typename }
      }`,
      variables: {
        input: {
          destinationAddress: destination,
          blockchain: "SOL-DEVNET",
          currency: "USD",
        },
      },
    },
  ];

  let lastErr: string | undefined;
  for (const body of bodies) {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json: { errors?: { message?: string }[]; data?: unknown };
    try {
      json = JSON.parse(text) as typeof json;
    } catch {
      lastErr = `HTTP ${res.status}: ${text.slice(0, 400)}`;
      continue;
    }
    if (json.errors?.length) {
      lastErr = json.errors.map((e) => e.message ?? String(e)).join("; ");
      continue;
    }
    if (!res.ok) {
      lastErr = `HTTP ${res.status}: ${text.slice(0, 400)}`;
      continue;
    }
    console.log("Faucet Circle: solicitud enviada (GraphQL OK).");
    return;
  }
  throw new Error(
    `Faucet Circle no disponible o rechazó la petición. Último error: ${
      lastErr ?? "desconocido"
    }. ` +
      `Prueba desde https://faucet.circle.com o la consola de Circle (límite diario por IP/cuenta).`
  );
}

async function readUsdcAmount(
  connection: Connection,
  usdcMint: PublicKey,
  owner: PublicKey
): Promise<bigint> {
  const { fetchTokenProgramForMint } = await import(
    "../test/merso_upfront_rwa/common"
  );
  const tokenProgram = await fetchTokenProgramForMint(connection, usdcMint);
  const ata = getAssociatedTokenAddressSync(
    usdcMint,
    owner,
    false,
    tokenProgram
  );
  try {
    const acc = await getAccount(connection, ata, undefined, tokenProgram);
    return acc.amount;
  } catch {
    return 0n;
  }
}

async function waitForUsdc(
  connection: Connection,
  usdcMint: PublicKey,
  owner: PublicKey,
  prev: bigint,
  opts: { timeoutMs: number; label: string }
): Promise<bigint> {
  const deadline = Date.now() + opts.timeoutMs;
  while (Date.now() < deadline) {
    const now = await readUsdcAmount(connection, usdcMint, owner);
    if (now > prev) {
      console.log(
        `${opts.label} saldo USDC (unidades mínimas):`,
        now.toString()
      );
      return now;
    }
    await new Promise((r) => setTimeout(r, 2500));
  }
  const final = await readUsdcAmount(connection, usdcMint, owner);
  console.warn(
    `Timeout esperando USDC on-chain (${
      opts.timeoutMs
    } ms). Saldo actual (mínimas): ${final.toString()}`
  );
  return final;
}

async function jupiterSwapSolToUsdc(params: {
  connection: Connection;
  signer: Keypair;
  outputMint: PublicKey;
  /** Cantidad de lamports a intercambiar (lado WSOL). */
  lamportsIn: bigint;
}): Promise<string> {
  const host = (
    process.env.JUPITER_QUOTE_HOST?.trim() || "https://quote-api.jup.ag"
  ).replace(/\/+$/, "");
  const amountStr = params.lamportsIn.toString();
  const quoteUrl = `${host}/v6/quote?inputMint=${WSOL_MINT.toBase58()}&outputMint=${params.outputMint.toBase58()}&amount=${amountStr}&slippageBps=100`;
  const quoteRes = await fetch(quoteUrl);
  if (!quoteRes.ok) {
    const t = await quoteRes.text();
    throw new Error(
      `Jupiter quote HTTP ${quoteRes.status}: ${t.slice(0, 500)}`
    );
  }
  const quoteResponse: unknown = await quoteRes.json();
  const swapUrl = `${host}/v6/swap`;
  const swapRes = await fetch(swapUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      quoteResponse,
      userPublicKey: params.signer.publicKey.toBase58(),
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: "auto",
    }),
  });
  if (!swapRes.ok) {
    const t = await swapRes.text();
    throw new Error(`Jupiter swap HTTP ${swapRes.status}: ${t.slice(0, 500)}`);
  }
  const swapJson = (await swapRes.json()) as { swapTransaction?: string };
  if (!swapJson.swapTransaction) {
    throw new Error("Jupiter swap: respuesta sin swapTransaction");
  }
  const raw = Buffer.from(swapJson.swapTransaction, "base64");
  const vtx = VersionedTransaction.deserialize(raw);
  vtx.sign([params.signer]);
  const { blockhash, lastValidBlockHeight } =
    await params.connection.getLatestBlockhash("confirmed");
  const sig = await params.connection.sendRawTransaction(vtx.serialize(), {
    skipPreflight: false,
    maxRetries: 3,
  });
  await params.connection.confirmTransaction(
    { signature: sig, blockhash, lastValidBlockHeight },
    "confirmed"
  );
  return sig;
}

async function main(): Promise<void> {
  const rpc = process.env.ANCHOR_PROVIDER_URL?.trim();
  if (!rpc) {
    throw new Error("Define ANCHOR_PROVIDER_URL en .env");
  }

  const { to, payerPath, strategy, solHuman } = parseArgs(
    process.argv.slice(2)
  );

  const payerWalletPath =
    payerPath?.trim() ||
    process.env.SIGNER_WALLET?.trim() ||
    process.env.ANCHOR_WALLET?.trim() ||
    "";
  if (!payerWalletPath) {
    throw new Error("Falta --payer o ANCHOR_WALLET / SIGNER_WALLET en .env");
  }

  const payer = loadKeypairFromFile(expandWalletPath(payerWalletPath));
  const destPk = to ? resolvePubkeyOrKeypairPath(to) : payer.publicKey;

  const connection = new Connection(rpc, "confirmed");
  const usdcMint = defaultUsdcMint(rpc);
  const isDev = rpcLooksDevnet(rpc);
  const isMain = rpcLooksMainnet(rpc);

  console.log("RPC:", rpc);
  console.log("Payer (rent + firma Jupiter):", payer.publicKey.toBase58());
  console.log("Destino USDC:", destPk.toBase58());
  console.log("Mint USDC:", usdcMint.toBase58());

  const { fetchTokenProgramForMint } = await import(
    "../test/merso_upfront_rwa/common"
  );
  const tokenProgram = await fetchTokenProgramForMint(connection, usdcMint);

  const before = await readUsdcAmount(connection, usdcMint, destPk);

  let effective: "faucet" | "jupiter";
  if (strategy === "faucet") {
    effective = "faucet";
  } else if (strategy === "jupiter") {
    effective = "jupiter";
  } else if (isDev) {
    effective = "faucet";
  } else if (isMain) {
    effective = "jupiter";
  } else {
    throw new Error(
      "Cluster no reconocido para --strategy auto. En devnet usa la RPC con «devnet» en la URL; " +
        "en mainnet, una URL con «mainnet» o api.solana.com. También puedes forzar: --strategy faucet|jupiter."
    );
  }

  if (effective === "faucet") {
    if (!isDev) {
      throw new Error(
        "Estrategia faucet solo tiene sentido en devnet (RPC no parece devnet)."
      );
    }
    await requestCircleUsdcDevnet(destPk.toBase58());
    await getOrCreateAssociatedTokenAccount(
      connection,
      payer,
      usdcMint,
      destPk,
      false,
      "confirmed",
      undefined,
      tokenProgram
    );
    console.log("ATA USDC asegurada (idempotente).");
    await waitForUsdc(connection, usdcMint, destPk, before, {
      timeoutMs: 120_000,
      label: "Destino",
    });
    return;
  }

  if (!isMain) {
    throw new Error(
      "Jupiter swap está pensado para mainnet-beta. En devnet usa la estrategia por defecto (faucet): " +
        "`npx ts-node scripts/utils/demo-sol-to-usdc.ts` sin `--strategy jupiter`."
    );
  }

  const lamportsIn = BigInt(Math.floor(solHuman * 1e9));
  if (lamportsIn <= 0n) {
    throw new Error("Importe en SOL demasiado pequeño");
  }
  const bal = BigInt(await connection.getBalance(payer.publicKey, "confirmed"));
  const reserve = BigInt(Math.ceil(0.01 * 1e9));
  if (bal < lamportsIn + reserve) {
    throw new Error(
      `Saldo SOL insuficiente: tienes ${bal}, necesitas ~${
        lamportsIn + reserve
      } (swap + reserva fees).`
    );
  }

  const sig = await jupiterSwapSolToUsdc({
    connection,
    signer: payer,
    outputMint: usdcMint,
    lamportsIn,
  });
  console.log("Swap Jupiter confirmado. Tx:", sig);
  const after = await readUsdcAmount(connection, usdcMint, destPk);
  console.log(
    "USDC destino (unidades mínimas) antes → después:",
    before.toString(),
    "→",
    after.toString()
  );
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

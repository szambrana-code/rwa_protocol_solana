/**
 * Cliente E2E: receptor HTTP local + webhooks Web2 firmados + compra real on-chain.
 *
 * Requiere: `MERCHANT_WEBHOOK_W2_ENABLED=true`, migración 015, comercio on-chain registrado,
 * keypair del comprador con saldo del mint de la compañía.
 *
 * Uso (desde api/):
 *   npm run script:test-merchant-webhook-w2
 *
 * Modo de pago: `TEST_PAYMENT_MODE=UPFRONT` (default) o `TEST_PAYMENT_MODE=PNPL`
 *
 * Keypair comprador (una de):
 *   TEST_USER_KEYPAIR_PATH=wallets/devnet/test-user-keypair.json
 *   USER_KEYPAIR_PATH (relativa a la raíz del monorepo: …/wallets/devnet/…)
 * Debe coincidir con `TEST_USER_ADDRESS`.
 *
 * Flags:
 *   --simulate-failure     — flujo antiguo: confirm falsa → item.released → segundo buy (sin tx real)
 *   --skip-set-webhook
 *   --no-double-buy
 *   --receiver-port 8787
 *
 * Precio: `itemPrice` en unidades mínimas del token (raw u64), no en euros/UI.
 * PNPL exige múltiplo de 100 (p. ej. USDC 6 dec: `1000000` = 1 USDC). Default script: PNPL→1000000, UPFRONT→800.
 */

import * as fs from "fs";
import * as path from "path";
import * as http from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";
import dotenv from "dotenv";
import {
  getKeypairFromFile,
  makeResilientConnection,
  maybePrefundWsolAfterBuy422,
  sendTransactionBase64,
} from "../../scripts/client/common-rwa";

const repoRoot = path.resolve(__dirname, "../..");
const walletsRoot = path.join(repoRoot, "wallets");

/** Rutas bajo `<monorepo>/wallets/` (no usar `../wallets` con repoRoot: sale del repo). */
function resolveWalletPath(relOrAbs: string): string {
  const trimmed = relOrAbs.trim();
  if (path.isAbsolute(trimmed)) return trimmed;
  const norm = trimmed.replace(/\\/g, "/");
  if (norm.startsWith("wallets/")) {
    return path.join(repoRoot, norm);
  }
  if (norm.startsWith("../wallets/")) {
    return path.join(repoRoot, norm.slice(3));
  }
  return path.resolve(path.join(repoRoot, "api"), trimmed);
}

dotenv.config({ path: path.join(repoRoot, ".env") });
dotenv.config({
  path: path.join(path.resolve(__dirname, ".."), ".env"),
  override: true,
});

type W2Body = Record<string, unknown>;

type BuyOk = {
  success?: boolean;
  paymentMode?: string;
  loanId?: string;
  itemSaleId?: string;
  transactionBase64?: string;
  recommendedSkipPreflight?: boolean;
  blockhash?: string;
  lastValidBlockHeight?: number;
  error?: string;
  code?: string;
  detail?: string;
};

function parseReceiverPort(): number {
  const idx = process.argv.indexOf("--receiver-port");
  if (idx >= 0 && process.argv[idx + 1]) {
    const n = Number(process.argv[idx + 1]);
    if (Number.isFinite(n) && n > 0 && n < 65536) return Math.floor(n);
  }
  const fromEnv = process.env.RECEIVER_PORT?.trim();
  if (fromEnv) {
    const n = Number(fromEnv);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 8787;
}

const skipSetWebhook = process.argv.includes("--skip-set-webhook");
const noDoubleBuy = process.argv.includes("--no-double-buy");
const simulateFailure = process.argv.includes("--simulate-failure");

function parsePaymentMode(): "UPFRONT" | "PNPL" {
  const raw =
    process.argv.find((a) => a.startsWith("--payment-mode="))?.split("=")[1] ||
    process.env.TEST_PAYMENT_MODE?.trim() ||
    "UPFRONT";
  return raw.toUpperCase() === "PNPL" ? "PNPL" : "UPFRONT";
}

/** PNPL on-chain: múltiplo de 8, 2 y 100 (LCM efectivo 400 para cuotas/pool). */
function isValidBnplItemPriceRaw(itemPrice: string): boolean {
  try {
    const p = BigInt(itemPrice);
    return p > 0n && p % 8n === 0n && p % 2n === 0n && p % 100n === 0n;
  } catch {
    return false;
  }
}

function resolveTestItemPrice(paymentMode: "UPFRONT" | "PNPL"): string {
  const fromEnv = process.env.TEST_ITEM_PRICE?.trim();
  if (fromEnv) return fromEnv;
  return paymentMode === "PNPL" ? "1000000" : "800";
}

function assertTestItemPriceForMode(
  itemPrice: string,
  paymentMode: "UPFRONT" | "PNPL"
): void {
  if (paymentMode !== "PNPL" || isValidBnplItemPriceRaw(itemPrice)) return;
  throw new Error(
    `TEST_ITEM_PRICE=${itemPrice} no válido para PNPL (debe ser entero u64 múltiplo de 100, p. ej. 1000000 = 1 USDC con 6 decimales). ` +
      "No uses el itemId como precio."
  );
}

function findUserKeypairRelPath(address: string): string | null {
  const devnetDir = path.join(walletsRoot, "devnet");
  if (!fs.existsSync(devnetDir)) return null;
  const files = fs
    .readdirSync(devnetDir)
    .filter((f) => f.endsWith(".json") && f.includes("test-user"))
    .sort();
  for (const file of files) {
    const p = path.join(devnetDir, file);
    try {
      const kp = getKeypairFromFile(p);
      if (kp.publicKey.toBase58() === address) {
        return path.join("wallets", "devnet", file);
      }
    } catch {
      /* skip */
    }
  }
  return null;
}

function loadBuyerKeypair(): {
  keypair: import("@solana/web3.js").Keypair;
  address: string;
} {
  const address = process.env.TEST_USER_ADDRESS?.trim();
  if (!address) {
    throw new Error("Define TEST_USER_ADDRESS (pubkey comprador Base58)");
  }
  const rel =
    process.env.TEST_USER_KEYPAIR_PATH?.trim() || process.env.USER_KEYPAIR_PATH?.trim();
  if (rel) {
    const p = resolveWalletPath(rel);
    const kp = getKeypairFromFile(p);
    if (kp.publicKey.toBase58() !== address) {
      const hint = findUserKeypairRelPath(address);
      throw new Error(
        `Keypair en ${rel} → ${kp.publicKey.toBase58()} no coincide con TEST_USER_ADDRESS (${address}).` +
          (hint
            ? ` Usa TEST_USER_KEYPAIR_PATH=${hint}`
            : " Revisa wallets/devnet/test-user*.json")
      );
    }
    return { keypair: kp, address };
  }
  const hinted = findUserKeypairRelPath(address);
  const candidates = [
    ...(hinted ? [hinted] : []),
    "wallets/devnet/test-user-keypair.json",
    "wallets/devnet/test-user-1.json",
    "wallets/devnet/test-user-2.json",
    "wallets/devnet/test-user-3.json",
    "wallets/devnet/test-user-4.json",
  ];
  for (const relPath of candidates) {
    const p = path.join(repoRoot, relPath);
    if (!fs.existsSync(p)) continue;
    const kp = getKeypairFromFile(p);
    if (kp.publicKey.toBase58() === address) {
      return { keypair: kp, address };
    }
  }
  throw new Error(
    `No se encontró keypair para TEST_USER_ADDRESS=${address} en ${walletsRoot}. ` +
      "Define TEST_USER_KEYPAIR_PATH=wallets/devnet/<archivo>.json"
  );
}

function verifyMersoW2Signature(
  secret: string,
  rawBody: string,
  sigHeader: string | undefined
): boolean {
  if (!secret) return true;
  if (!sigHeader) return false;
  const comma = sigHeader.indexOf(",");
  if (comma < 1) return false;
  const t = sigHeader.slice(0, comma);
  const sig = sigHeader.slice(comma + 1);
  const signedPayload = `${t}.${rawBody}`;
  const expected = createHmac("sha256", secret)
    .update(signedPayload, "utf8")
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(sig, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function randomBase58Like(len: number): string {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let s = "";
  for (let i = 0; i < len; i++) {
    s += alphabet[Math.floor(Math.random() * alphabet.length)]!;
  }
  return s;
}

async function readRequestBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const ch of req) {
    chunks.push(ch as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

type Captured = {
  rawBody: string;
  json: W2Body;
  verified: boolean;
  sigHeader: string | undefined;
};

function startReceiver(
  port: number,
  getSecret: () => string
): Promise<{
  baseUrl: string;
  getCaptured: () => Captured[];
  close: () => Promise<void>;
}> {
  const captured: Captured[] = [];
  const server = http.createServer((req, res) => {
    void (async () => {
      if (req.method !== "POST" || req.url !== "/w2") {
        res.writeHead(404);
        res.end();
        return;
      }
      const rawBody = await readRequestBody(req);
      let json: W2Body = {};
      try {
        json = JSON.parse(rawBody) as W2Body;
      } catch {
        /* vacío */
      }
      const sigRaw = req.headers["x-webhook-signature"];
      const sigHeaderRaw =
        typeof sigRaw === "string"
          ? sigRaw
          : Array.isArray(sigRaw)
          ? sigRaw[0]
          : undefined;
      const sigHeader = sigHeaderRaw?.trim() || undefined;
      const secret = getSecret();
      const verified = verifyMersoW2Signature(secret, rawBody, sigHeader);
      captured.push({ rawBody, json, verified, sigHeader });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ received: true, verified }));
    })().catch(() => {
      res.writeHead(500);
      res.end();
    });
  });

  return new Promise((resolve, reject) => {
    server.listen(port, "127.0.0.1", () => {
      resolve({
        baseUrl: `http://127.0.0.1:${port}/w2`,
        getCaptured: () => captured,
        close: () =>
          new Promise<void>((res, rej) => {
            server.close((err) => (err ? rej(err) : res()));
          }),
      });
    });
    server.on("error", reject);
  });
}

async function waitForEvent(
  getCaptured: () => Captured[],
  predicate: (j: W2Body) => boolean,
  label: string,
  timeoutMs: number,
  startIndex: number
): Promise<{ cap: Captured; endIndex: number }> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const all = getCaptured();
    for (let i = startIndex; i < all.length; i++) {
      if (predicate(all[i]!.json)) {
        return { cap: all[i]!, endIndex: i + 1 };
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timeout esperando webhook: ${label}`);
}

async function auth(base: string, companyId: string, apiKey: string): Promise<string> {
  const res = await fetch(`${base}/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ company_id: companyId, api_key: apiKey }),
  });
  const j = (await res.json()) as { authResult?: { token: string }; error?: string };
  const token = j.authResult?.token;
  if (!token) {
    throw new Error(`Auth fallida: ${res.status} ${JSON.stringify(j)}`);
  }
  return token;
}

async function setWebhookUrl(
  base: string,
  token: string,
  webhookUrl: string
): Promise<string | null> {
  const res = await fetch(`${base}/set-webhook-url`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ webhookUrl }),
  });
  const j = (await res.json()) as {
    success?: boolean;
    webhookSecret?: string | null;
    error?: string;
    code?: string;
  };
  if (!res.ok) {
    throw new Error(`set-webhook-url: ${res.status} ${JSON.stringify(j)}`);
  }
  return j.webhookSecret ?? null;
}

async function mersoBuyItem(
  base: string,
  token: string,
  opts: {
    itemId: string;
    itemPrice: string;
    userAddress: string;
    paymentMode: "UPFRONT" | "PNPL";
  }
): Promise<{ status: number; body: BuyOk }> {
  const res = await fetch(`${base}/merso-buy-item`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      itemId: opts.itemId,
      itemPrice: opts.itemPrice,
      userAddress: opts.userAddress,
      paymentMode: opts.paymentMode,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as BuyOk;
  return { status: res.status, body };
}

async function mersoBuyItemWithPrefundRetry(params: {
  base: string;
  token: string;
  itemId: string;
  itemPrice: string;
  userAddress: string;
  paymentMode: "UPFRONT" | "PNPL";
  keypair: import("@solana/web3.js").Keypair;
  connection: import("@solana/web3.js").Connection;
}): Promise<{ status: number; body: BuyOk }> {
  let buy = await mersoBuyItem(params.base, params.token, {
    itemId: params.itemId,
    itemPrice: params.itemPrice,
    userAddress: params.userAddress,
    paymentMode: params.paymentMode,
  });
  if (buy.status === 200 && buy.body.transactionBase64) {
    return buy;
  }
  const prefunded = await maybePrefundWsolAfterBuy422(
    {
      ok: buy.status === 200,
      status: buy.status,
      data: buy.body,
    },
    {
      apiUrl: params.base,
      token: params.token,
      userAddress: params.userAddress,
      itemPrice: params.itemPrice,
      connection: params.connection,
      signer: params.keypair,
    }
  );
  if (prefunded) {
    console.log("[merso-buy-item] prefund WSOL aplicado; reintentando…");
    buy = await mersoBuyItem(params.base, params.token, {
      itemId: params.itemId,
      itemPrice: params.itemPrice,
      userAddress: params.userAddress,
      paymentMode: params.paymentMode,
    });
  }
  return buy;
}

async function mersoUpfrontConfirm(
  base: string,
  token: string,
  itemSaleId: string,
  signature: string
): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${base}/merso-upfront-confirm`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ itemSaleId, signature }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function mersoBnplConfirm(
  base: string,
  token: string,
  loanId: string,
  signature: string
): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${base}/merso-bnpl-confirm`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ loanId, signature }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function signSendAndConfirmApi(params: {
  base: string;
  token: string;
  paymentMode: "UPFRONT" | "PNPL";
  buyBody: BuyOk;
  keypair: import("@solana/web3.js").Keypair;
  connection: import("@solana/web3.js").Connection;
}): Promise<string> {
  const txB64 = params.buyBody.transactionBase64;
  if (!txB64) {
    throw new Error("Respuesta buy-item sin transactionBase64");
  }
  console.log("[on-chain] Firmando y enviando tx…", {
    skipPreflight: Boolean(params.buyBody.recommendedSkipPreflight),
  });
  const signature = await sendTransactionBase64(
    params.connection,
    params.keypair,
    txB64,
    { preferSkipPreflight: Boolean(params.buyBody.recommendedSkipPreflight) }
  );
  console.log("[on-chain] Signature:", signature);
  const bh = params.buyBody.blockhash?.trim();
  const lvb =
    params.buyBody.lastValidBlockHeight != null
      ? Number(params.buyBody.lastValidBlockHeight)
      : NaN;
  if (bh && Number.isFinite(lvb)) {
    await params.connection.confirmTransaction(
      { signature, blockhash: bh, lastValidBlockHeight: lvb },
      "confirmed"
    );
  } else {
    await params.connection.confirmTransaction(signature, "confirmed");
  }
  console.log("[on-chain] Confirmada en la red.");

  const mode = (params.buyBody.paymentMode || params.paymentMode).toUpperCase();
  if (mode === "PNPL") {
    const loanId = params.buyBody.loanId;
    if (!loanId) throw new Error("BNPL: respuesta sin loanId");
    const conf = await mersoBnplConfirm(params.base, params.token, loanId, signature);
    if (conf.status !== 200) {
      throw new Error(
        `merso-bnpl-confirm falló: ${conf.status} ${JSON.stringify(conf.body)}`
      );
    }
    console.log("[merso-bnpl-confirm] OK", JSON.stringify(conf.body));
  } else {
    const itemSaleId = params.buyBody.itemSaleId;
    if (!itemSaleId) throw new Error("UPFRONT: respuesta sin itemSaleId");
    const conf = await mersoUpfrontConfirm(
      params.base,
      params.token,
      itemSaleId,
      signature
    );
    if (conf.status !== 200) {
      throw new Error(
        `merso-upfront-confirm falló: ${conf.status} ${JSON.stringify(conf.body)}`
      );
    }
    console.log("[merso-upfront-confirm] OK", JSON.stringify(conf.body));
  }
  return signature;
}

async function runSimulateFailureFlow(params: {
  base: string;
  token: string;
  itemId: string;
  itemPrice: string;
  userAddress: string;
  paymentMode: "UPFRONT" | "PNPL";
  receiver: { getCaptured: () => Captured[]; baseUrl: string };
  scan: number;
}): Promise<number> {
  if (params.paymentMode !== "UPFRONT") {
    console.warn(
      "[simulate-failure] Solo UPFRONT soporta confirm falsa automática; en PNPL usa timeout del worker."
    );
    return params.scan;
  }
  const buy1 = await mersoBuyItem(params.base, params.token, {
    itemId: params.itemId,
    itemPrice: params.itemPrice,
    userAddress: params.userAddress,
    paymentMode: params.paymentMode,
  });
  if (buy1.status !== 200 || !buy1.body.itemSaleId) {
    throw new Error(`buy #1 falló: ${buy1.status} ${JSON.stringify(buy1.body)}`);
  }
  const itemSaleId = buy1.body.itemSaleId;
  console.log("[merso-buy-item #1] OK itemSaleId=", itemSaleId);

  let scan = params.scan;
  const r1 = await waitForEvent(
    params.receiver.getCaptured,
    (j) => j.event === "item.reserved",
    "item.reserved",
    15_000,
    scan
  );
  scan = r1.endIndex;
  if (!r1.cap.verified) throw new Error("[webhook] item.reserved firma inválida");
  console.log("[webhook] item.reserved:", JSON.stringify(r1.cap.json, null, 2));

  if (!noDoubleBuy) {
    const buy2 = await mersoBuyItem(params.base, params.token, {
      itemId: params.itemId,
      itemPrice: params.itemPrice,
      userAddress: params.userAddress,
      paymentMode: params.paymentMode,
    });
    if (buy2.status !== 422) {
      throw new Error(`buy #2 esperaba 422, obtuvo ${buy2.status}`);
    }
    console.log("[merso-buy-item #2] OK 422 ITEM_ID_RESERVED");
  }

  const conf = await mersoUpfrontConfirm(
    params.base,
    params.token,
    itemSaleId,
    randomBase58Like(87)
  );
  console.log(
    "[merso-upfront-confirm] tx inválida →",
    conf.status,
    JSON.stringify(conf.body)
  );

  const r2 = await waitForEvent(
    params.receiver.getCaptured,
    (j) => j.event === "item.released",
    "item.released",
    15_000,
    scan
  );
  scan = r2.endIndex;
  if (!r2.cap.verified) throw new Error("[webhook] item.released firma inválida");
  console.log("[webhook] item.released:", JSON.stringify(r2.cap.json, null, 2));

  const buy3 = await mersoBuyItem(params.base, params.token, {
    itemId: params.itemId,
    itemPrice: params.itemPrice,
    userAddress: params.userAddress,
    paymentMode: params.paymentMode,
  });
  if (buy3.status !== 200) {
    throw new Error(`buy #3 falló: ${buy3.status}`);
  }
  console.log("[merso-buy-item #3] OK tras released");
  const r3 = await waitForEvent(
    params.receiver.getCaptured,
    (j) => j.event === "item.reserved",
    "item.reserved (2ª)",
    15_000,
    scan
  );
  if (!r3.cap.verified) throw new Error("[webhook] 2º item.reserved firma inválida");
  console.log("[webhook] 2º item.reserved:", JSON.stringify(r3.cap.json, null, 2));

  const id3 = buy3.body.itemSaleId;
  if (id3) {
    await mersoUpfrontConfirm(params.base, params.token, id3, randomBase58Like(87));
    console.log("[cleanup] confirm falsa buy #3 (libera reserva en BD)");
  }
  return r3.endIndex;
}

async function runRealPurchaseFlow(params: {
  base: string;
  token: string;
  itemId: string;
  itemPrice: string;
  userAddress: string;
  paymentMode: "UPFRONT" | "PNPL";
  keypair: import("@solana/web3.js").Keypair;
  connection: import("@solana/web3.js").Connection;
  receiver: { getCaptured: () => Captured[] };
  scan: number;
}): Promise<void> {
  const buy1 = await mersoBuyItemWithPrefundRetry({
    base: params.base,
    token: params.token,
    itemId: params.itemId,
    itemPrice: params.itemPrice,
    userAddress: params.userAddress,
    paymentMode: params.paymentMode,
    keypair: params.keypair,
    connection: params.connection,
  });
  if (buy1.status !== 200 || !buy1.body.success || !buy1.body.transactionBase64) {
    console.error("[merso-buy-item] fallo", buy1.status, buy1.body);
    process.exit(1);
  }
  console.log("[merso-buy-item] OK", {
    paymentMode: buy1.body.paymentMode || params.paymentMode,
    itemSaleId: buy1.body.itemSaleId,
    loanId: buy1.body.loanId,
  });

  let scan = params.scan;
  const r1 = await waitForEvent(
    params.receiver.getCaptured,
    (j) => j.event === "item.reserved",
    "item.reserved",
    20_000,
    scan
  );
  scan = r1.endIndex;
  if (!r1.cap.verified) {
    console.error("[webhook] item.reserved firma inválida");
    process.exit(1);
  }
  console.log("[webhook] item.reserved:", JSON.stringify(r1.cap.json, null, 2));

  if (!noDoubleBuy) {
    const buy2 = await mersoBuyItem(params.base, params.token, {
      itemId: params.itemId,
      itemPrice: params.itemPrice,
      userAddress: params.userAddress,
      paymentMode: params.paymentMode,
    });
    if (buy2.status !== 422) {
      console.error(
        "[merso-buy-item #2] se esperaba 422 ITEM_ID_RESERVED, obtuve",
        buy2.status,
        buy2.body
      );
      process.exit(1);
    }
    const code = (buy2.body as { code?: string }).code;
    console.log("[merso-buy-item #2] OK 422", code ?? buy2.body);
  }

  await signSendAndConfirmApi({
    base: params.base,
    token: params.token,
    paymentMode: params.paymentMode,
    buyBody: buy1.body,
    keypair: params.keypair,
    connection: params.connection,
  });

  const rPurchased = await waitForEvent(
    params.receiver.getCaptured,
    (j) => j.event === "item.purchased",
    "item.purchased",
    25_000,
    scan
  );
  if (!rPurchased.cap.verified) {
    console.error("[webhook] item.purchased firma inválida");
    process.exit(1);
  }
  console.log(
    "[webhook] item.purchased:",
    JSON.stringify(rPurchased.cap.json, null, 2)
  );
}

async function main(): Promise<void> {
  const base = process.env.API_URL?.trim() || "http://127.0.0.1:3000";
  const companyId = process.env.TEST_COMPANY_ID?.trim();
  const apiKey = process.env.TEST_API_KEY?.trim();
  const paymentMode = parsePaymentMode();
  const itemId =
    process.env.TEST_ITEM_ID?.trim() ||
    String(900_000 + Math.floor(Math.random() * 99_000));
  const itemPrice = resolveTestItemPrice(paymentMode);
  assertTestItemPriceForMode(itemPrice, paymentMode);

  if (!companyId || !apiKey) {
    console.error("Faltan TEST_COMPANY_ID y/o TEST_API_KEY");
    process.exit(1);
  }

  const { keypair, address: userAddress } = loadBuyerKeypair();
  const connection = await makeResilientConnection();

  console.log(
    `[info] Modo: ${
      simulateFailure ? "simulate-failure (sin tx real)" : "compra real on-chain"
    } | payment=${paymentMode}`
  );
  console.log(
    `[info] Comprador: ${userAddress} | itemId=${itemId} | itemPrice=${itemPrice}`
  );
  console.log(
    "[info] Requiere MERCHANT_WEBHOOK_W2_ENABLED=true y migración 015 en la API."
  );

  const port = parseReceiverPort();
  const secretRef = { s: "" };

  if (skipSetWebhook) {
    const v = process.env.MERCHANT_WEBHOOK_VERIFY_SECRET?.trim() ?? "";
    if (!v) {
      console.error("Con --skip-set-webhook define MERCHANT_WEBHOOK_VERIFY_SECRET");
      process.exit(1);
    }
    secretRef.s = v;
  }

  const receiver = await startReceiver(port, () => secretRef.s);
  console.log(`[receptor] POST ${receiver.baseUrl}`);

  try {
    const token = await auth(base, companyId, apiKey);
    console.log("[auth] OK");

    if (!skipSetWebhook) {
      const secret = await setWebhookUrl(base, token, receiver.baseUrl);
      if (!secret) throw new Error("set-webhook-url no devolvió webhookSecret");
      secretRef.s = secret;
      console.log("[set-webhook-url] OK");
    } else {
      console.log("[set-webhook-url] omitido");
    }

    if (simulateFailure) {
      await runSimulateFailureFlow({
        base,
        token,
        itemId,
        itemPrice,
        userAddress,
        paymentMode,
        receiver,
        scan: 0,
      });
    } else {
      await runRealPurchaseFlow({
        base,
        token,
        itemId,
        itemPrice,
        userAddress,
        paymentMode,
        keypair,
        connection,
        receiver,
        scan: 0,
      });
    }

    console.log(
      `\n[ok] Flujo Web2 completado (${
        simulateFailure ? "simulación fallo confirm" : "compra real + item.purchased"
      }).`
    );
  } finally {
    await receiver.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

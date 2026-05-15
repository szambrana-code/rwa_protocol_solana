/**
 * Cliente de prueba end-to-end: receptor HTTP local + flujo reserva Web2 + webhooks firmados.
 *
 * Requiere en la API: `MERCHANT_WEBHOOK_W2_ENABLED=true`, migración 015, despliegue válido para la red de la compañía.
 *
 * Uso (desde api/):
 *   npx ts-node scripts/test-merchant-webhook-w2-client.ts
 *
 * Variables (.env en api/ o entorno):
 *   API_URL                    (default http://127.0.0.1:3000)
 *   TEST_COMPANY_ID, TEST_API_KEY
 *   TEST_USER_ADDRESS          (wallet comprador Base58)
 *   TEST_ITEM_ID, TEST_ITEM_PRICE
 *
 * Opcional:
 *   RECEIVER_PORT              (default 8787)
 *   --skip-set-webhook         — no llama POST /set-webhook-url (webhook_url en BD ya debe apuntar a http://127.0.0.1:<puerto>/w2)
 *   MERCHANT_WEBHOOK_VERIFY_SECRET — obligatorio con --skip-set-webhook
 *   --receiver-port 8787
 *   --no-double-buy            — no prueba el segundo merso-buy-item (422 ITEM_ID_RESERVED)
 *   TEST_PAYMENT_MODE=PNPL     — solo compra/reserva; no confirma con firma falsa (ver mensaje en log)
 */

import "dotenv/config";
import * as http from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";

type W2Body = Record<string, unknown>;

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
): Promise<{ status: number; body: unknown }> {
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
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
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

async function main(): Promise<void> {
  const base = process.env.API_URL?.trim() || "http://127.0.0.1:3000";
  const companyId = process.env.TEST_COMPANY_ID?.trim();
  const apiKey = process.env.TEST_API_KEY?.trim();
  const user = process.env.TEST_USER_ADDRESS?.trim();
  const itemId = process.env.TEST_ITEM_ID?.trim() || "424242";
  const itemPrice = process.env.TEST_ITEM_PRICE?.trim() || "800";
  const paymentMode =
    process.env.TEST_PAYMENT_MODE?.trim().toUpperCase() === "PNPL" ? "PNPL" : "UPFRONT";

  if (!companyId || !apiKey || !user) {
    console.error(
      "Faltan TEST_COMPANY_ID, TEST_API_KEY y/o TEST_USER_ADDRESS en el entorno o .env"
    );
    process.exit(1);
  }

  console.log(
    "[info] API con MERCHANT_WEBHOOK_W2_ENABLED=true y migración 015 (item_id_reservations + webhook en companies)."
  );

  const port = parseReceiverPort();
  const secretRef = { s: "" };

  if (skipSetWebhook) {
    const v = process.env.MERCHANT_WEBHOOK_VERIFY_SECRET?.trim() ?? "";
    if (!v) {
      console.error(
        "Con --skip-set-webhook define MERCHANT_WEBHOOK_VERIFY_SECRET (plano, igual que companies.webhook_secret)"
      );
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
      if (!secret) {
        throw new Error("set-webhook-url no devolvió webhookSecret");
      }
      secretRef.s = secret;
      console.log(
        "[set-webhook-url] OK. Secreto mostrado solo aquí: guárdalo si lo necesitas fuera de este script."
      );
    } else {
      console.log("[set-webhook-url] omitido (--skip-set-webhook)");
    }

    const buy1 = await mersoBuyItem(base, token, {
      itemId,
      itemPrice,
      userAddress: user,
      paymentMode,
    });
    if (buy1.status !== 200) {
      console.error("[merso-buy-item #1] fallo", buy1.status, buy1.body);
      process.exit(1);
    }
    const b1 = buy1.body as { itemSaleId?: string };
    const itemSaleId = b1.itemSaleId;
    if (!itemSaleId || typeof itemSaleId !== "string") {
      console.error("[merso-buy-item] respuesta sin itemSaleId", buy1.body);
      process.exit(1);
    }
    console.log("[merso-buy-item #1] OK itemSaleId=", itemSaleId);

    let scan = 0;
    const r1 = await waitForEvent(
      receiver.getCaptured,
      (j) => j.event === "item.reserved",
      "item.reserved",
      15_000,
      scan
    );
    scan = r1.endIndex;
    const ev1 = r1.cap;
    if (!ev1.verified) {
      console.error("[webhook] firma no verificada", ev1.sigHeader?.slice(0, 48));
      process.exit(1);
    }
    console.log(
      "[webhook] item.reserved verificado:",
      JSON.stringify(ev1.json, null, 2)
    );

    if (!noDoubleBuy) {
      const buy2 = await mersoBuyItem(base, token, {
        itemId,
        itemPrice,
        userAddress: user,
        paymentMode,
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
      if (code === "ITEM_ID_RESERVED") {
        console.log("[merso-buy-item #2] OK 422 ITEM_ID_RESERVED");
      } else {
        console.warn("[merso-buy-item #2] 422 con code:", code, buy2.body);
      }
    }

    if (paymentMode === "UPFRONT") {
      const fakeSig = randomBase58Like(87);
      const conf = await mersoUpfrontConfirm(base, token, itemSaleId, fakeSig);
      console.log(
        "[merso-upfront-confirm] tx inválida esperada →",
        conf.status,
        JSON.stringify(conf.body)
      );

      const r2 = await waitForEvent(
        receiver.getCaptured,
        (j) => j.event === "item.released",
        "item.released",
        15_000,
        scan
      );
      scan = r2.endIndex;
      const ev2 = r2.cap;
      if (!ev2.verified) {
        console.error("[webhook] item.released sin firma válida");
        process.exit(1);
      }
      console.log(
        "[webhook] item.released verificado:",
        JSON.stringify(ev2.json, null, 2)
      );

      const buy3 = await mersoBuyItem(base, token, {
        itemId,
        itemPrice,
        userAddress: user,
        paymentMode,
      });
      if (buy3.status !== 200) {
        console.error("[merso-buy-item #3 tras liberar] fallo", buy3.status, buy3.body);
        process.exit(1);
      }
      console.log("[merso-buy-item #3] OK (mismo itemId tras released)");
      const r3 = await waitForEvent(
        receiver.getCaptured,
        (j) => j.event === "item.reserved",
        "item.reserved (2ª compra)",
        15_000,
        scan
      );
      const ev3 = r3.cap;
      if (!ev3.verified) {
        console.error("[webhook] segundo item.reserved: firma inválida");
        process.exit(1);
      }
      console.log(
        "[webhook] segundo item.reserved verificado:",
        JSON.stringify(ev3.json, null, 2)
      );
    } else {
      console.log(
        "[fin] modo PNPL: no se ejecuta confirm con firma falsa. Para item.released usa timeout del worker o confirma on-chain."
      );
    }

    console.log("\n[ok] Flujo de prueba Web2 + reserva item_id completado.");
  } finally {
    await receiver.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

#!/usr/bin/env ts-node
/**
 * Estrés: múltiples compras RWA vía /merso-buy-item (PNPL o UPFRONT), firma, envío y confirm API.
 *
 * Variables principales:
 *   API_URL, API_TOKEN (o TEST_COMPANY_ID + TEST_API_KEY para obtener token al inicio)
 *   TEST_ITEM_PRICE, USER_ADDRESS + keypair
 *   STRESS_TOTAL_PURCHASES (default 5), STRESS_CONCURRENCY (default 1)
 *   STRESS_ITEM_ID_START (default 1), STRESS_ITEM_ID_STEP (default 1)
 *   PAYMENT_MODE / TEST_PAYMENT_MODE: PNPL | UPFRONT
 *   STRESS_SKIP_CONFIRM: 1 para solo medir build+chain sin POST confirm
 *
 * Nota: concurrencia > 1 puede competir por blockhash/nonce; en devnet suele ir bien con itemIds únicos.
 */

import {
  Connection,
  Transaction,
  VersionedTransaction,
  Keypair,
} from "@solana/web3.js";
import {
  loadRootEnv,
  getApiUrl,
  getRpcUrl,
  getUserWallet,
  makeConnection,
  apiJson,
} from "./common-rwa";

loadRootEnv();

interface BuyOk {
  success: boolean;
  paymentMode?: string;
  loanId?: string;
  itemSaleId?: string;
  transactionBase64?: string;
  error?: string;
}

interface AuthBody {
  success?: boolean;
  authResult?: { token: string };
  error?: string;
}

async function resolveToken(apiUrl: string): Promise<string> {
  const existing = process.env.API_TOKEN?.trim();
  if (existing && existing.split(".").length === 3) {
    return existing;
  }
  const companyId =
    process.env.TEST_COMPANY_ID?.trim() || process.env.COMPANY_ID?.trim() || "";
  const apiKey =
    process.env.TEST_API_KEY?.trim() || process.env.API_KEY?.trim() || "";
  if (!companyId || !apiKey) {
    throw new Error(
      "API_TOKEN o bien TEST_COMPANY_ID + TEST_API_KEY requeridos para estrés"
    );
  }
  const { ok, status, data, text } = await apiJson<AuthBody>(`${apiUrl}/auth`, {
    method: "POST",
    body: JSON.stringify({ company_id: companyId, api_key: apiKey }),
  });
  if (!ok || !data?.authResult?.token) {
    throw new Error(`/auth falló ${status}: ${data?.error || text}`);
  }
  return data.authResult.token;
}

async function sendTx(
  connection: Connection,
  keypair: Keypair,
  transactionBase64: string
): Promise<string> {
  const buf = Buffer.from(transactionBase64, "base64");
  try {
    const vtx = VersionedTransaction.deserialize(buf);
    vtx.sign([keypair]);
    return await connection.sendTransaction(vtx, {
      skipPreflight: false,
      maxRetries: 3,
    });
  } catch {
    const tx = Transaction.from(buf);
    tx.sign(keypair);
    return await connection.sendRawTransaction(tx.serialize(), {
      skipPreflight: false,
      maxRetries: 3,
    });
  }
}

type StressResult = {
  index: number;
  itemId: string;
  ok: boolean;
  signature?: string;
  loanId?: string;
  itemSaleId?: string;
  msApi?: number;
  msChain?: number;
  msConfirmApi?: number;
  error?: string;
};

async function onePurchase(
  apiUrl: string,
  token: string,
  connection: Connection,
  keypair: Keypair,
  userAddress: string,
  itemId: string,
  itemPrice: string,
  paymentMode: "PNPL" | "UPFRONT",
  skipConfirm: boolean,
  nonce: bigint,
  runIndex: number
): Promise<StressResult> {
  try {
    const t0 = Date.now();
    const body: Record<string, unknown> = {
      itemId,
      itemPrice,
      userAddress,
      paymentMode,
      nonce: nonce.toString(),
    };
    const tokenAddr = process.env.TOKEN_ADDRESS?.trim();
    if (tokenAddr) body.tokenAddress = tokenAddr;

    const buy = await apiJson<BuyOk>(`${apiUrl}/merso-buy-item`, {
      method: "POST",
      token,
      body: JSON.stringify(body),
    });
    const msApi = Date.now() - t0;

    if (!buy.ok || !buy.data?.success || !buy.data.transactionBase64) {
      return {
        index: runIndex,
        itemId,
        ok: false,
        msApi,
        error: buy.data?.error || buy.text || `HTTP ${buy.status}`,
      };
    }

    const data = buy.data;
    const txB64 = data.transactionBase64 as string;
    const mode = (data.paymentMode || paymentMode).toUpperCase() as
      | "PNPL"
      | "UPFRONT";

    const t1 = Date.now();
    const signature = await sendTx(connection, keypair, txB64);
    await connection.confirmTransaction(signature, "confirmed");
    const msChain = Date.now() - t1;

    let msConfirmApi: number | undefined;
    if (!skipConfirm) {
      const t2 = Date.now();
      if (mode === "PNPL" && data.loanId) {
        const c = await apiJson<unknown>(`${apiUrl}/merso-bnpl-confirm`, {
          method: "POST",
          token,
          body: JSON.stringify({ loanId: data.loanId, signature }),
        });
        if (!c.ok) {
          return {
            index: runIndex,
            itemId,
            ok: false,
            signature,
            loanId: data.loanId,
            msApi,
            msChain,
            error: `bnpl-confirm ${c.status}: ${c.text}`,
          };
        }
      } else if (mode === "UPFRONT" && data.itemSaleId) {
        const c = await apiJson<unknown>(`${apiUrl}/merso-upfront-confirm`, {
          method: "POST",
          token,
          body: JSON.stringify({ itemSaleId: data.itemSaleId, signature }),
        });
        if (!c.ok) {
          return {
            index: runIndex,
            itemId,
            ok: false,
            signature,
            itemSaleId: data.itemSaleId,
            msApi,
            msChain,
            error: `upfront-confirm ${c.status}: ${c.text}`,
          };
        }
      }
      msConfirmApi = Date.now() - t2;
    }

    return {
      index: runIndex,
      itemId,
      ok: true,
      signature,
      loanId: data.loanId,
      itemSaleId: data.itemSaleId,
      msApi,
      msChain,
      msConfirmApi,
    };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return { index: runIndex, itemId, ok: false, error: msg };
  }
}

async function mapPool<T>(
  items: T[],
  concurrency: number,
  fn: (item: T, i: number) => Promise<void>
): Promise<void> {
  let next = 0;
  const workers = Math.min(concurrency, items.length);
  const run = async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: workers }, () => run()));
}

async function main(): Promise<void> {
  const apiUrl = getApiUrl();
  const token = await resolveToken(apiUrl);

  const itemPrice =
    process.env.TEST_ITEM_PRICE?.trim() || process.env.ITEM_PRICE?.trim() || "";
  if (!itemPrice) {
    throw new Error("TEST_ITEM_PRICE o ITEM_PRICE requerido");
  }

  const total = Math.max(
    1,
    parseInt(process.env.STRESS_TOTAL_PURCHASES || "5", 10)
  );
  const concurrency = Math.max(
    1,
    parseInt(process.env.STRESS_CONCURRENCY || "1", 10)
  );
  const startId = BigInt(process.env.STRESS_ITEM_ID_START || "1");
  const step = BigInt(process.env.STRESS_ITEM_ID_STEP || "1");
  const skipConfirm =
    process.env.STRESS_SKIP_CONFIRM === "1" ||
    process.env.STRESS_SKIP_CONFIRM === "true";

  const modeRaw = (
    process.env.PAYMENT_MODE ||
    process.env.TEST_PAYMENT_MODE ||
    "PNPL"
  )
    .trim()
    .toUpperCase();
  const paymentMode: "PNPL" | "UPFRONT" =
    modeRaw === "UPFRONT" ? "UPFRONT" : "PNPL";

  const { keypair, address } = getUserWallet();
  const connection = makeConnection();

  console.log("=== Stress RWA compras ===");
  console.log("API:", apiUrl);
  console.log("RPC:", getRpcUrl());
  console.log("Usuario:", address);
  console.log("Modo pago:", paymentMode);
  console.log("Compras:", total, "concurrencia:", concurrency);
  console.log("itemId: start", startId.toString(), "step", step.toString());
  console.log("Precio item:", itemPrice);
  console.log("Skip confirm API:", skipConfirm);

  const baseNonce = BigInt(Date.now()) * 100000n;

  const results: StressResult[] = new Array(total);
  const indices = Array.from({ length: total }, (_, i) => i);

  const tAll = Date.now();

  await mapPool(indices, concurrency, async (_, i) => {
    const itemId = (startId + step * BigInt(i)).toString();
    const nonce = baseNonce + BigInt(i);
    results[i] = await onePurchase(
      apiUrl,
      token,
      connection,
      keypair,
      address,
      itemId,
      itemPrice,
      paymentMode,
      skipConfirm,
      nonce,
      i
    );
  });

  const elapsed = Date.now() - tAll;
  const okCount = results.filter((r) => r.ok).length;

  console.log("\n=== Resultados ===");
  for (const r of results) {
    const line = r.ok
      ? `OK  #${r.index} itemId=${r.itemId} sig=${r.signature?.slice(
          0,
          16
        )}… api=${r.msApi}ms chain=${r.msChain}ms`
      : `ERR #${r.index} itemId=${r.itemId} ${r.error}`;
    console.log(line);
  }

  console.log(
    `\nÉxitos ${okCount}/${total} en ${elapsed}ms (~${(
      (total / elapsed) *
      1000
    ).toFixed(2)} compras/s)`
  );

  if (okCount < total) {
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

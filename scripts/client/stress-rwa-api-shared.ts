/**
 * Núcleo compartido para stress de compras vía API (/merso-buy-item + firma + confirm).
 */

import { Connection, Keypair } from "@solana/web3.js";
import {
  loadRootEnv,
  getApiUrl,
  getUserWallet,
  makeResilientConnection,
  apiJson,
  sendTransactionBase64,
  confirmSignatureRobust,
  maybePrefundWsolAfterBuy422,
} from "./common-rwa";

function maskRpcUrl(u: string): string {
  return u.includes("api-key=")
    ? `${u.split("?")[0]}?api-key=***`
    : u.length > 72
    ? `${u.slice(0, 72)}…`
    : u;
}

export interface BuyOk {
  success: boolean;
  paymentMode?: string;
  loanId?: string;
  itemSaleId?: string;
  transactionBase64?: string;
  /** Si true, la API extendió la ALT en este build: enviar v0 con skipPreflight (automático). */
  recommendedSkipPreflight?: boolean;
  itemMintAddress?: string;
  itemPriceRaw?: string;
  itemTokenDecimals?: number;
  itemTokenSymbolHint?: string;
  itemPriceFormatted?: string;
  itemPriceUiLabel?: string;
  upfrontPaymentSummaryUiLabel?: string;
  bnplPaymentPlanUiLabel?: string;
  bnplDownPaymentFormatted?: string;
  bnplDeferredEachFormatted?: string;
  /** Devueltos por la API; el stress confirma por polling HTTP (no usa blockhash en cliente). */
  blockhash?: string;
  lastValidBlockHeight?: number;
  error?: string;
  code?: string;
}

interface AuthBody {
  success?: boolean;
  authResult?: { token: string };
  error?: string;
}

export type StressResult = {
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

export async function resolveToken(apiUrl: string): Promise<string> {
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

export async function sendTx(
  connection: Connection,
  keypair: Keypair,
  transactionBase64: string,
  opts?: { preferSkipPreflight?: boolean }
): Promise<string> {
  return sendTransactionBase64(connection, keypair, transactionBase64, opts);
}

export async function mapPool<T>(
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

export async function onePurchase(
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
  runIndex: number,
  opts?: { requireUpfrontIds?: boolean }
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

    let buy = await apiJson<BuyOk>(`${apiUrl}/merso-buy-item`, {
      method: "POST",
      token,
      body: JSON.stringify(body),
    });

    if (!buy.ok || !buy.data?.success || !buy.data.transactionBase64) {
      try {
        const prefunded = await maybePrefundWsolAfterBuy422(buy, {
          apiUrl,
          token,
          userAddress,
          itemPrice,
          tokenAddress: tokenAddr,
          connection,
          signer: keypair,
        });
        if (prefunded) {
          buy = await apiJson<BuyOk>(`${apiUrl}/merso-buy-item`, {
            method: "POST",
            token,
            body: JSON.stringify(body),
          });
        }
      } catch (e) {
        return {
          index: runIndex,
          itemId,
          ok: false,
          msApi: Date.now() - t0,
          error: e instanceof Error ? e.message : String(e),
        };
      }
    }

    if (!buy.ok || !buy.data?.success || !buy.data.transactionBase64) {
      return {
        index: runIndex,
        itemId,
        ok: false,
        msApi: Date.now() - t0,
        error: buy.data?.error || buy.text || `HTTP ${buy.status}`,
      };
    }

    const msApi = Date.now() - t0;
    const data = buy.data;
    if (paymentMode === "UPFRONT" && opts?.requireUpfrontIds) {
      if (!data.itemSaleId?.trim()) {
        return {
          index: runIndex,
          itemId,
          ok: false,
          msApi,
          error: "UPFRONT: respuesta sin itemSaleId",
        };
      }
    }

    const txB64 = data.transactionBase64 as string;
    const mode = (data.paymentMode || paymentMode).toUpperCase() as
      | "PNPL"
      | "UPFRONT";

    const t1 = Date.now();
    const signature = await sendTx(connection, keypair, txB64, {
      preferSkipPreflight: Boolean(data.recommendedSkipPreflight),
    });
    const useBlockhashConfirm =
      process.env.RWA_CLIENT_STRESS_CONFIRM_BLOCKHASH === "1" ||
      process.env.RWA_CLIENT_STRESS_CONFIRM_BLOCKHASH === "true";
    if (useBlockhashConfirm) {
      const bh = data.blockhash?.trim();
      const lvb =
        data.lastValidBlockHeight != null
          ? Number(data.lastValidBlockHeight)
          : NaN;
      if (bh && Number.isFinite(lvb)) {
        await connection.confirmTransaction(
          { signature, blockhash: bh, lastValidBlockHeight: lvb },
          "confirmed"
        );
      } else {
        await connection.confirmTransaction(signature, "confirmed");
      }
    } else {
      await confirmSignatureRobust(connection, signature);
    }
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
      } else {
        return {
          index: runIndex,
          itemId,
          ok: false,
          signature,
          msApi,
          msChain,
          error:
            mode === "UPFRONT"
              ? "Falta itemSaleId para confirmar upfront"
              : "Falta loanId para confirmar BNPL",
        };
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

export type RunStressOptions = {
  paymentMode: "PNPL" | "UPFRONT";
  bannerTitle: string;
  requireUpfrontIds?: boolean;
};

export async function runStressPurchases(
  opts: RunStressOptions
): Promise<void> {
  loadRootEnv();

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

  const { keypair, address } = getUserWallet();
  const connection = await makeResilientConnection();

  console.log(`=== ${opts.bannerTitle} ===`);
  console.log("API:", apiUrl);
  console.log("RPC (activo):", maskRpcUrl(connection.rpcEndpoint));
  console.log("Usuario:", address);
  console.log("Modo pago:", opts.paymentMode);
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
      opts.paymentMode,
      skipConfirm,
      nonce,
      i,
      { requireUpfrontIds: opts.requireUpfrontIds }
    );
  });

  const elapsed = Date.now() - tAll;
  const okCount = results.filter((r) => r.ok).length;

  console.log("\n=== Resultados ===");
  for (const r of results) {
    const extra =
      opts.paymentMode === "UPFRONT" && r.itemSaleId
        ? ` itemSaleId=${r.itemSaleId.slice(0, 8)}…`
        : r.loanId
        ? ` loanId=${r.loanId.slice(0, 8)}…`
        : "";
    const line = r.ok
      ? `OK  #${r.index} itemId=${r.itemId}${extra} sig=${r.signature?.slice(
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

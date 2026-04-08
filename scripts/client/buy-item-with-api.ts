#!/usr/bin/env ts-node
/**
 * Flujo completo RWA: POST /merso-buy-item → firma → envío on-chain → POST confirm.
 *
 * Variables: API_URL, API_TOKEN (JWT compañía), TEST_ITEM_PRICE (o ITEM_PRICE),
 *   TEST_USER_ADDRESS / USER_ADDRESS + keypair (ver common-rwa).
 * Opcional: PAYMENT_MODE=PNPL|UPFRONT, TOKEN_ADDRESS, SKIP_CONFIRM=1
 *
 * Uso: npx ts-node scripts/client/buy-item-with-api.ts [itemId] [itemPrice] [PNPL|UPFRONT]
 */

import { Connection, Transaction, VersionedTransaction } from "@solana/web3.js";
import {
  loadRootEnv,
  getApiUrl,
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
  message?: string;
  error?: string;
}

async function sendTx(
  connection: Connection,
  keypair: ReturnType<typeof getUserWallet>["keypair"],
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

async function main(): Promise<void> {
  const itemId =
    process.argv[2]?.trim() ||
    process.env.TEST_ITEM_ID?.trim() ||
    process.env.ITEM_ID?.trim() ||
    "";
  const itemPrice =
    process.argv[3]?.trim() ||
    process.env.TEST_ITEM_PRICE?.trim() ||
    process.env.ITEM_PRICE?.trim() ||
    "";
  const modeArg = (process.argv[4] || "").trim().toUpperCase();
  const paymentMode =
    (modeArg === "UPFRONT" || modeArg === "PNPL"
      ? modeArg
      : (process.env.PAYMENT_MODE || process.env.TEST_PAYMENT_MODE || "PNPL")
          .trim()
          .toUpperCase()) === "UPFRONT"
      ? "UPFRONT"
      : "PNPL";

  if (!itemId || !itemPrice) {
    console.error(
      "Uso: npx ts-node scripts/client/buy-item-with-api.ts <itemId> <itemPrice> [PNPL|UPFRONT]\n" +
        "O define TEST_ITEM_ID y TEST_ITEM_PRICE en .env"
    );
    process.exit(1);
  }

  const token = process.env.API_TOKEN?.trim() || "";
  if (!token) {
    console.error("API_TOKEN no configurado (JWT compañía).");
    process.exit(1);
  }

  const { keypair, address } = getUserWallet();
  const apiUrl = getApiUrl();
  const connection = makeConnection();

  const body: Record<string, unknown> = {
    itemId,
    itemPrice,
    userAddress: address,
    paymentMode,
  };
  const tokenAddr = process.env.TOKEN_ADDRESS?.trim();
  if (tokenAddr) body.tokenAddress = tokenAddr;

  console.log("POST /merso-buy-item", {
    itemId,
    itemPrice,
    userAddress: address,
    paymentMode,
  });

  const buy = await apiJson<BuyOk>(`${apiUrl}/merso-buy-item`, {
    method: "POST",
    token,
    body: JSON.stringify(body),
  });

  if (!buy.ok || !buy.data?.success || !buy.data.transactionBase64) {
    console.error(
      `Error build: HTTP ${buy.status}`,
      buy.data?.error || buy.text
    );
    process.exit(1);
  }

  const data = buy.data;
  const txB64 = data.transactionBase64 as string;
  const mode = (data.paymentMode || paymentMode).toUpperCase();

  console.log("Firmando y enviando tx…");
  const signature = await sendTx(connection, keypair, txB64);
  console.log("Signature:", signature);

  await connection.confirmTransaction(signature, "confirmed");
  console.log("Confirmada on-chain.");

  if (process.env.SKIP_CONFIRM === "1" || process.env.SKIP_CONFIRM === "true") {
    console.log("SKIP_CONFIRM: no se llama al endpoint de confirmación API.");
    return;
  }

  if (mode === "PNPL" && data.loanId) {
    const c = await apiJson<{ error?: string }>(
      `${apiUrl}/merso-bnpl-confirm`,
      {
        method: "POST",
        token,
        body: JSON.stringify({ loanId: data.loanId, signature }),
      }
    );
    if (!c.ok) {
      console.error(
        "merso-bnpl-confirm falló:",
        c.status,
        c.data?.error || c.text
      );
      process.exit(1);
    }
    console.log("merso-bnpl-confirm OK", JSON.stringify(c.data));
  } else if (mode === "UPFRONT" && data.itemSaleId) {
    const c = await apiJson<{ error?: string }>(
      `${apiUrl}/merso-upfront-confirm`,
      {
        method: "POST",
        token,
        body: JSON.stringify({ itemSaleId: data.itemSaleId, signature }),
      }
    );
    if (!c.ok) {
      console.error(
        "merso-upfront-confirm falló:",
        c.status,
        c.data?.error || c.text
      );
      process.exit(1);
    }
    console.log("merso-upfront-confirm OK", JSON.stringify(c.data));
  } else {
    console.warn(
      "No se pudo confirmar en API (falta loanId o itemSaleId según modo)."
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

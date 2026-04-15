#!/usr/bin/env ts-node
/**
 * POST /helius-webhook — reconciliación de firmas (misma lógica que Helius).
 * Cabecera: Authorization o x-webhook-secret = HELIUS_WEBHOOK_SECRET si está
 * definido en la API; si la API no tiene secret, cualquier cabecera vale.
 *
 * Uso:
 *   npx ts-node scripts/client/post-helius-webhook.ts <txSignatureBase58>
 *   BODY='{"signature":"..."}' npx ts-node scripts/client/post-helius-webhook.ts
 *
 * Variables: API_URL, HELIUS_WEBHOOK_SECRET (opcional, debe coincidir con api/.env)
 */

import { loadRootEnv, getApiUrl } from "./common-rwa";

loadRootEnv();

async function main(): Promise<void> {
  const apiUrl = getApiUrl();
  const secret = process.env.HELIUS_WEBHOOK_SECRET?.trim() || "";

  let body: unknown;
  const rawBody = process.env.BODY?.trim();
  const sigArg = process.argv[2]?.trim();

  if (rawBody) {
    try {
      body = JSON.parse(rawBody);
    } catch {
      console.error("BODY debe ser JSON válido.");
      process.exit(1);
    }
  } else if (sigArg) {
    body = [{ signature: sigArg }];
  } else {
    console.error(
      'Pasa la firma de la transacción como argumento o BODY=\'{"signature":"..."}\''
    );
    process.exit(1);
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (secret) {
    headers.Authorization = secret;
  }

  const res = await fetch(`${apiUrl}/helius-webhook`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    console.error(`HTTP ${res.status}:`, data);
    process.exit(1);
  }

  console.log(JSON.stringify(data, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

#!/usr/bin/env ts-node
/**
 * Estrés: compras UPFRONT vía API (build → firma → cadena → POST /merso-upfront-confirm).
 *
 * Fuerza paymentMode=UPFRONT (ignora PAYMENT_MODE salvo que quieras usar el script BNPL genérico).
 *
 * Variables (mismas que stress BNPL):
 *   API_URL, API_TOKEN o TEST_COMPANY_ID + TEST_API_KEY
 *   TEST_ITEM_PRICE, wallet usuario (common-rwa)
 *   STRESS_TOTAL_PURCHASES, STRESS_CONCURRENCY, STRESS_ITEM_ID_START, STRESS_ITEM_ID_STEP
 *   STRESS_SKIP_CONFIRM, TOKEN_ADDRESS opcional
 *
 * Uso: npx ts-node scripts/client/stress-buy-upfront-rwa-with-api.ts
 *      npm run client:rwa:stress-upfront
 */

import { runStressPurchases } from "./stress-rwa-api-shared";

runStressPurchases({
  paymentMode: "UPFRONT",
  bannerTitle: "Stress RWA compras UPFRONT",
  requireUpfrontIds: true,
}).catch((e) => {
  console.error(e);
  process.exit(1);
});

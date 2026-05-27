#!/usr/bin/env ts-node
/**
 * Estrés compras BNPL (PNPL por defecto). Ver stress-rwa-api-shared.ts.
 *
 * PAYMENT_MODE / TEST_PAYMENT_MODE: PNPL (default) | UPFRONT
 * Resto de env: igual que stress-buy-upfront-rwa-with-api.ts
 */

import { loadRootEnv } from "./common-rwa";
import { runStressPurchases } from "./stress-rwa-api-shared";

loadRootEnv();

const modeRaw = (
  process.env.PAYMENT_MODE ||
  process.env.TEST_PAYMENT_MODE ||
  "PNPL"
)
  .trim()
  .toUpperCase();
const paymentMode: "PNPL" | "UPFRONT" =
  modeRaw === "UPFRONT" ? "UPFRONT" : "PNPL";

runStressPurchases({
  paymentMode,
  bannerTitle: "Stress RWA compras (BNPL / modo configurable)",
  requireUpfrontIds: paymentMode === "UPFRONT",
}).catch((e) => {
  console.error(e);
  process.exit(1);
});

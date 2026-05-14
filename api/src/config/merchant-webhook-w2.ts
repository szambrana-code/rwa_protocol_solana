/**
 * Webhooks salientes Web2 al comercio (modelo tipo Stripe).
 * Activación explícita para no cambiar comportamiento por defecto.
 */
export function isMerchantWebhookW2Enabled(): boolean {
  return process.env.MERCHANT_WEBHOOK_W2_ENABLED === "true";
}

export function merchantReservationTtlMs(): number {
  const raw = process.env.MERCHANT_RESERVATION_TTL_MS;
  const n = raw !== undefined ? Number(raw) : 120_000;
  return Number.isFinite(n) && n >= 10_000 && n <= 3_600_000 ? n : 120_000;
}

export function merchantReservationSweepIntervalMs(): number {
  const raw = process.env.MERCHANT_RESERVATION_SWEEP_INTERVAL_MS;
  const n = raw !== undefined ? Number(raw) : 45_000;
  return Number.isFinite(n) && n >= 5000 ? n : 45_000;
}

export function merchantWebhookRequestTimeoutMs(): number {
  const raw = process.env.MERCHANT_WEBHOOK_REQUEST_TIMEOUT_MS;
  const n = raw !== undefined ? Number(raw) : 10_000;
  return Number.isFinite(n) && n >= 1000 ? n : 10_000;
}

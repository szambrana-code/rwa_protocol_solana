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

/**
 * `item.reserved` hacia webhook localhost suele disparar correos duplicados en la demo/modal.
 * Por defecto no se envía si la URL es 127.0.0.1/localhost; override con MERCHANT_W2_SKIP_RESERVED_WEBHOOK.
 */
export function shouldDeliverItemReservedWebhook(webhookUrl: string): boolean {
  const flag = process.env.MERCHANT_W2_SKIP_RESERVED_WEBHOOK?.trim().toLowerCase();
  if (flag === "true") {
    return false;
  }
  if (flag === "false") {
    return true;
  }
  try {
    const host = new URL(webhookUrl).hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1") {
      return false;
    }
  } catch {
    /* URL inválida: no bloquear por hostname */
  }
  return true;
}

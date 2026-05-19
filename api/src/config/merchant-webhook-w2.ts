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

function isLocalhostWebhookHost(webhookUrl: string): boolean {
  try {
    const host = new URL(webhookUrl).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
}

/**
 * Webhooks salientes al comercio. Por defecto no se envían a localhost/127.0.0.1
 * (la demo/modal iframe suele registrar esa URL y enviar correos ES propios).
 * Forzar envío local: MERCHANT_W2_DELIVER_LOCALHOST_WEBHOOKS=true
 */
export function shouldDeliverMerchantWebhook(webhookUrl: string): boolean {
  const deliverLocal =
    process.env.MERCHANT_W2_DELIVER_LOCALHOST_WEBHOOKS?.trim().toLowerCase() === "true";
  if (deliverLocal) {
    return true;
  }
  if (isLocalhostWebhookHost(webhookUrl)) {
    return false;
  }
  return true;
}

/** @deprecated alias — usar {@link shouldDeliverMerchantWebhook} */
export function shouldDeliverItemReservedWebhook(webhookUrl: string): boolean {
  const onlyReserved =
    process.env.MERCHANT_W2_SKIP_RESERVED_WEBHOOK?.trim().toLowerCase();
  if (onlyReserved === "true") {
    return false;
  }
  if (onlyReserved === "false") {
    return true;
  }
  return shouldDeliverMerchantWebhook(webhookUrl);
}

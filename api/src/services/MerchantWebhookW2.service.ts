import { getCompanyById } from "../models/company.model";
import { merchantWebhookRequestTimeoutMs } from "../config/merchant-webhook-w2";
import { logger } from "../utils/logger";
import { generateWebhookSignature } from "../utils/webhook-signature";

const LOG = "[merchant-w2-webhook]";

export type MerchantW2Payload = Record<string, unknown>;

/**
 * POST JSON a la URL del comercio. Con secreto: cabecera `X-Merso-Signature` = salida de
 * {@link generateWebhookSignature} (`timestamp,signature`, mismo criterio que Stripe / repo hermano).
 */
export async function deliverMerchantW2Webhook(params: {
  webhookUrl: string;
  webhookSecret: string | null | undefined;
  payload: MerchantW2Payload;
}): Promise<void> {
  const { webhookUrl, webhookSecret, payload } = params;
  const rawBody = JSON.stringify(payload);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "MersoRwaApi/Web2Webhook",
  };
  const secret = webhookSecret?.trim();
  if (secret) {
    headers["X-Webhook-Signature"] = generateWebhookSignature(rawBody, secret);
  } else {
    logger.warn(
      `${LOG} Entrega sin webhook_secret (solo TLS); conviene configurar secreto`,
      {
        event_type: "merchant_w2_webhook_no_secret",
      }
    );
  }
  //TODO: validate the webhook URL
  const timeoutMs = merchantWebhookRequestTimeoutMs();
  const attempt = async (): Promise<Response> => {
    return fetch(webhookUrl, {
      method: "POST",
      headers,
      body: rawBody,
      signal: AbortSignal.timeout(timeoutMs),
    });
  };

  let res = await attempt();
  if (!res.ok && res.status >= 500) {
    await new Promise((r) => setTimeout(r, 500));
    res = await attempt();
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Webhook Web2 HTTP ${String(res.status)} ${res.statusText} body=${text.slice(
        0,
        500
      )}`
    );
  }
}

export async function postMerchantW2EventForCompany(
  companyId: string,
  payload: MerchantW2Payload
): Promise<void> {
  const company = await getCompanyById(companyId);
  const url = company?.webhook_url?.trim();
  if (!company || !url) {
    return;
  }
  await deliverMerchantW2Webhook({
    webhookUrl: url,
    webhookSecret: company.webhook_secret,
    payload,
  });
}

export function fireAndForgetMerchantW2(
  companyId: string,
  payload: MerchantW2Payload,
  logContext: Record<string, unknown>
): void {
  void postMerchantW2EventForCompany(companyId, payload).catch((e) =>
    logger.error(
      `${LOG} Fallo entrega`,
      e instanceof Error ? e : new Error(String(e)),
      {
        event_type: "merchant_w2_webhook_delivery_error",
        company_id: companyId,
        ...logContext,
      }
    )
  );
}

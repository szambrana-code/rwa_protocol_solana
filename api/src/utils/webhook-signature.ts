import { createHmac, randomBytes } from "node:crypto";
import { logger } from "./logger";

/**
 * Generates a webhook signature for outgoing webhooks
 * Similar to Stripe's webhook signature mechanism
 *
 * @param payload - The webhook payload (as string)
 * @param secret - The webhook secret
 * @param timestamp - Optional timestamp (defaults to current time)
 * @returns The signature string in format: timestamp,signature
 */
export function generateWebhookSignature(
  payload: string,
  secret: string,
  timestamp?: number
): string {
  const timestampValue = timestamp ?? Math.floor(Date.now() / 1000);
  const signedPayload = `${timestampValue}.${payload}`;
  const signature = createHmac("sha256", secret)
    .update(signedPayload, "utf8")
    .digest("hex");

  logger.debug("Webhook signature generated", {
    event_type: "webhook_signature",
    timestamp: timestampValue,
    hasPayload: Boolean(payload),
    signature,
    signedPayload,
    payload,
  });

  return `${timestampValue},${signature}`;
}

/**
 * Generates a secure random webhook secret
 * @returns A random 32-byte hex string
 */
export function generateWebhookSecret(): string {
  return randomBytes(32).toString("hex");
}

import { PurchaseReconciliationService } from "./PurchaseReconciliation.service";
import { logger } from "../utils/logger";

function verifyHeliusSecret(signatureHeader: string | undefined): boolean {
  const secret = process.env.HELIUS_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return true;
  }
  if (!signatureHeader) {
    logger.debug("[Helius] Sin cabecera de firma; se acepta (modo desarrollo).");
    return true;
  }
  return signatureHeader === secret || signatureHeader.includes(secret);
}

function collectSignatures(value: unknown, out: Set<string>): void {
  if (value === null || value === undefined) {
    return;
  }
  if (typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(value)) {
    out.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value) {
      collectSignatures(v, out);
    }
    return;
  }
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (typeof o.signature === "string") {
      collectSignatures(o.signature, out);
    }
    if (typeof o.transactionSignature === "string") {
      collectSignatures(o.transactionSignature, out);
    }
    for (const k of Object.keys(o)) {
      collectSignatures(o[k], out);
    }
  }
}

export class HeliusWebhookService {
  static verifyRequest(authHeader: string | undefined): boolean {
    return verifyHeliusSecret(authHeader);
  }

  static async processPayload(body: unknown): Promise<{ reconciled: number }> {
    const sigs = new Set<string>();
    collectSignatures(body, sigs);
    let reconciled = 0;
    for (const sig of sigs) {
      const ok = await PurchaseReconciliationService.reconcileTransactionSignature(sig);
      if (ok) {
        reconciled += 1;
      }
    }
    return { reconciled };
  }
}

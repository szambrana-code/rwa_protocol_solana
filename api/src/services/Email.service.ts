import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import {
  getEmailFromAddress,
  getSmtpTransportOptions,
  isEmailSendingEnabled,
} from "../config/email";
import { logger } from "../utils/logger";
import type { EmailTemplate } from "../utils/email-templates";
import {
  installmentPaymentReceivedTemplate,
  operationalAlertTemplate,
  welcomeUserTemplate,
} from "../utils/email-templates";

const PLACEHOLDER_DOMAIN = "@rwa-api.placeholder";

/**
 * Plantillas legacy en español (`utils/email-templates.ts`).
 * Compras (prepare sign, purchase opened, upfront): **nunca** — solo `utils/emails.ts` (EN) vía confirm HTTP.
 * Cuotas legacy opcionales: EMAIL_LEGACY_SERVICE_ENABLED=true
 */
function isLegacyUserEmailEnabled(): boolean {
  return process.env.EMAIL_LEGACY_SERVICE_ENABLED === "true";
}

/** Compras / bienvenida: no usar plantillas ES aunque EMAIL_LEGACY_SERVICE_ENABLED=true */
function isLegacyPurchaseEmailEnabled(): boolean {
  return false;
}

function skipLegacyUserEmail(method: string, template?: string): void {
  logger.debug(
    `${method} omitido (EmailService legacy desactivado; usar utils/emails.ts)`,
    {
      event_type: "email_legacy_service_disabled",
      method,
      ...(template ? { template } : {}),
    }
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryMaxAttempts(): number {
  const n = Number(process.env.EMAIL_RETRY_MAX ?? 3);
  return Number.isFinite(n) && n >= 1 ? Math.min(10, Math.floor(n)) : 3;
}

function retryBaseDelayMs(): number {
  const n = Number(process.env.EMAIL_RETRY_BASE_MS ?? 500);
  return Number.isFinite(n) && n >= 100 ? Math.min(30_000, Math.floor(n)) : 500;
}

let cachedTransport: Transporter | null | undefined;

function getTransport(): Transporter | null {
  if (!isEmailSendingEnabled()) {
    return null;
  }
  if (cachedTransport === undefined) {
    try {
      cachedTransport = nodemailer.createTransport(getSmtpTransportOptions());
    } catch (e) {
      logger.error(
        "Email transport init failed",
        e instanceof Error ? e : new Error(String(e)),
        { event_type: "email_transport_init_error" }
      );
      cachedTransport = null;
    }
  }
  return cachedTransport;
}

async function sendMailWithRetry(to: string, template: EmailTemplate): Promise<void> {
  const transport = getTransport();
  if (!transport) {
    logger.debug("Email omitido (SMTP deshabilitado o no configurado)", {
      event_type: "email_skipped_no_smtp",
      to,
      subject: template.subject,
    });
    return;
  }

  const from = getEmailFromAddress();
  const max = retryMaxAttempts();
  const baseMs = retryBaseDelayMs();
  let lastErr: Error | undefined;

  for (let attempt = 1; attempt <= max; attempt += 1) {
    try {
      const info = await transport.sendMail({
        from,
        to,
        subject: template.subject,
        text: template.text,
        html: template.html,
      });
      logger.info("Email enviado", {
        event_type: "email_send_success",
        to,
        subject: template.subject,
        attempt,
        response:
          typeof info.response === "string" ? info.response.slice(0, 200) : undefined,
      });
      return;
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      logger.warn("Email fallo, reintento posible", {
        event_type: "email_send_retry",
        to,
        subject: template.subject,
        attempt,
        max_attempts: max,
        error: lastErr.message,
      });
      if (attempt < max) {
        const delay = baseMs * 2 ** (attempt - 1);
        await sleep(delay);
      }
    }
  }

  logger.error("Email agotó reintentos", lastErr, {
    event_type: "email_send_exhausted",
    to,
    subject: template.subject,
    max_attempts: max,
  });
}

function isNotifiableUserEmail(email: string | null | undefined): email is string {
  if (!email || !email.includes("@")) {
    return false;
  }
  if (email.includes(PLACEHOLDER_DOMAIN)) {
    return false;
  }
  return true;
}

function adminRecipients(): string[] {
  const raw = process.env.ADMIN_NOTIFY_EMAIL?.trim();
  if (!raw) {
    return [];
  }
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Servicio legacy de correo (plantillas ES en `email-templates.ts`).
 * **Desactivado por defecto** — no envía a usuarios salvo EMAIL_LEGACY_SERVICE_ENABLED=true.
 * Correos de producto: `utils/emails.ts` vía {@link BlockchainEventEmailService}.
 * Alertas internas: {@link sendOperationalAlert} (admins, sigue activo).
 */
export class EmailService {
  static async sendWelcome(toEmail: string, displayName: string): Promise<void> {
    if (!isLegacyPurchaseEmailEnabled() || !isLegacyUserEmailEnabled()) {
      skipLegacyUserEmail("sendWelcome", "welcome");
      return;
    }
    if (!isNotifiableUserEmail(toEmail)) {
      return;
    }
    const t = welcomeUserTemplate(displayName);
    await sendMailWithRetry(toEmail, t);
  }

  static async sendBnplPrepareSign(_params: {
    toEmail: string;
    companyName: string;
    loanPda: string;
    loanId: string;
    itemId: string;
  }): Promise<void> {
    skipLegacyUserEmail("sendBnplPrepareSign", "bnpl_prepare_sign");
    return;
  }

  static async sendBnplPurchaseOpened(_params: {
    toEmail: string;
    companyName: string;
    loanPda: string;
    loanId: string;
    itemId: string;
    signature: string;
  }): Promise<void> {
    skipLegacyUserEmail("sendBnplPurchaseOpened", "bnpl_purchase_opened");
    return;
  }

  static async sendUpfrontPrepareSign(_params: {
    toEmail: string;
    companyName: string;
    itemSaleId: string;
    itemId: string;
  }): Promise<void> {
    skipLegacyUserEmail("sendUpfrontPrepareSign", "upfront_prepare_sign");
    return;
  }

  static async sendUpfrontCompleted(_params: {
    toEmail: string;
    companyName: string;
    itemSaleId: string;
    itemId: string;
    signature: string;
  }): Promise<void> {
    skipLegacyUserEmail("sendUpfrontCompleted", "upfront_completed");
    return;
  }

  static async sendInstallmentPaymentReceived(params: {
    toEmail: string;
    companyName: string;
    itemId: string;
    paymentLabel: string;
    remainingNote: string;
  }): Promise<void> {
    if (!isLegacyUserEmailEnabled()) {
      skipLegacyUserEmail("sendInstallmentPaymentReceived", "installment");
      return;
    }
    if (!isNotifiableUserEmail(params.toEmail)) {
      return;
    }
    const t = installmentPaymentReceivedTemplate(params);
    await sendMailWithRetry(params.toEmail, t);
  }

  /** Alertas operativas a ADMIN_NOTIFY_EMAIL (no usa plantillas de compra legacy). */
  static async sendOperationalAlert(params: {
    title: string;
    detail: string;
  }): Promise<void> {
    const recipients = adminRecipients();
    if (recipients.length === 0) {
      logger.debug("Alerta operativa sin destinatarios ADMIN_NOTIFY_EMAIL", {
        event_type: "email_operational_skipped",
        title: params.title,
      });
      return;
    }
    const t = operationalAlertTemplate(params);
    for (const to of recipients) {
      await sendMailWithRetry(to, t);
    }
  }
}

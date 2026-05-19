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

export class EmailService {
  /** Bienvenida (opcional §8). */
  static async sendWelcome(toEmail: string, displayName: string): Promise<void> {
    if (!isNotifiableUserEmail(toEmail)) {
      return;
    }
    const t = welcomeUserTemplate(displayName);
    await sendMailWithRetry(toEmail, t);
  }

  /**
   * Confirmación / preparación de compra: desactivado aquí.
   * Usar `BlockchainEventEmailService` + plantillas en `utils/emails.ts` (inglés).
   */
  static async sendBnplPrepareSign(_params: {
    toEmail: string;
    companyName: string;
    loanPda: string;
    loanId: string;
    itemId: string;
  }): Promise<void> {
    logger.debug(
      "sendBnplPrepareSign omitido (correo de compra vía eventos on-chain)",
      {
        event_type: "email_purchase_legacy_skipped",
        template: "bnpl_prepare_sign",
      }
    );
  }

  static async sendBnplPurchaseOpened(_params: {
    toEmail: string;
    companyName: string;
    loanPda: string;
    loanId: string;
    itemId: string;
    signature: string;
  }): Promise<void> {
    logger.debug(
      "sendBnplPurchaseOpened omitido (correo de compra vía eventos on-chain)",
      {
        event_type: "email_purchase_legacy_skipped",
        template: "bnpl_purchase_opened",
      }
    );
  }

  static async sendUpfrontPrepareSign(_params: {
    toEmail: string;
    companyName: string;
    itemSaleId: string;
    itemId: string;
  }): Promise<void> {
    logger.debug(
      "sendUpfrontPrepareSign omitido (correo de compra vía eventos on-chain)",
      {
        event_type: "email_purchase_legacy_skipped",
        template: "upfront_prepare_sign",
      }
    );
  }

  static async sendUpfrontCompleted(_params: {
    toEmail: string;
    companyName: string;
    itemSaleId: string;
    itemId: string;
    signature: string;
  }): Promise<void> {
    logger.debug(
      "sendUpfrontCompleted omitido (correo de compra vía eventos on-chain)",
      {
        event_type: "email_purchase_legacy_skipped",
        template: "upfront_completed",
      }
    );
  }

  /**
   * Pago de cuota (§8). Llamar desde webhook/worker cuando exista reconciliación de pagos parciales.
   */
  static async sendInstallmentPaymentReceived(params: {
    toEmail: string;
    companyName: string;
    itemId: string;
    paymentLabel: string;
    remainingNote: string;
  }): Promise<void> {
    if (!isNotifiableUserEmail(params.toEmail)) {
      return;
    }
    const t = installmentPaymentReceivedTemplate(params);
    await sendMailWithRetry(params.toEmail, t);
  }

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

/**
 * SMTP opcional: si falta configuración, el servicio de email no envía (no-op + log).
 * Variables alineadas con §8 de la guía API RWA Solana.
 */
export function isSmtpConfigured(): boolean {
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  return Boolean(user && pass);
}

export function isEmailSendingEnabled(): boolean {
  if (process.env.EMAIL_ENABLED === 'false') {
    return false;
  }
  return isSmtpConfigured();
}

export function getSmtpTransportOptions(): {
  host: string;
  port: number;
  secure: boolean;
  auth: { user: string; pass: string };
} {
  const user = process.env.SMTP_USER!.trim();
  const pass = process.env.SMTP_PASS!.trim();
  const port = Number(process.env.SMTP_PORT ?? 587);
  const secure =
    process.env.SMTP_SECURE === 'true' || port === 465;
  return {
    host: process.env.SMTP_HOST?.trim() || 'smtp.gmail.com',
    port,
    secure,
    auth: { user, pass },
  };
}

export function getEmailFromAddress(): string {
  const from = process.env.EMAIL_FROM?.trim();
  if (from) {
    return from;
  }
  return process.env.SMTP_USER!.trim();
}

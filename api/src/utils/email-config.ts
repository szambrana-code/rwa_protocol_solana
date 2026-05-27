import nodemailer from "nodemailer";
import {
  getEmailFromAddress,
  getSmtpTransportOptions,
  isEmailSendingEnabled,
} from "../config/email";
import { logger } from "./logger";

export async function sendEmail(
  to: string,
  subject: string,
  text: string,
  html?: string
): Promise<void> {
  if (!isEmailSendingEnabled()) {
    logger.debug("Email omitido (SMTP deshabilitado o no configurado)", {
      event_type: "email_skipped_no_smtp",
      to,
      subject,
    });
    return;
  }

  const transporter = nodemailer.createTransport(getSmtpTransportOptions());
  const from = getEmailFromAddress();

  const mailOptions: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html?: string;
  } = {
    from,
    to,
    subject,
    text,
  };

  if (html) {
    mailOptions.html = html;
  }

  try {
    const info = await transporter.sendMail(mailOptions);
    logger.info("Email sent successfully", {
      event_type: "email_send_success",
      to,
      subject,
      response:
        typeof info.response === "string" ? info.response.slice(0, 200) : undefined,
    });
  } catch (err) {
    logger.error("Error sending email", err as Error, {
      event_type: "email_send_error",
      to,
      subject,
    });
    throw err;
  }
}

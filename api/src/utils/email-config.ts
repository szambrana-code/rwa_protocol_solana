import dotenv from "dotenv";
import nodemailer from "nodemailer";
import { logger } from "../logger_system/logging-helper.js";

dotenv.config();

const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;

if (!SMTP_USER || !SMTP_PASS) {
  throw new Error("SMTP_USER or SMTP_PASS is not set");
}

export async function sendEmail(
  to: string,
  subject: string,
  text: string,
  html?: string
) {
  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS,
    },
  });

  const mailOptions: any = {
    from: SMTP_USER,
    to,
    subject,
    text,
  };

  // Add HTML if provided
  if (html) {
    mailOptions.html = html;
  }

  try {
    const info = await transporter.sendMail(mailOptions);
    logger.info("Email sent successfully", {
      event_type: "email_send_success",
      to,
      subject,
      response: info.response,
    });
    return info;
  } catch (err) {
    logger.error("Error sending email", err as Error, {
      event_type: "email_send_error",
      to,
      subject,
    });
    throw err;
  }
}
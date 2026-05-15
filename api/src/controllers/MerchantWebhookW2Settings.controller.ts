import type { Request, Response } from "express";
import { HttpError } from "../middleware/errorHandler";
import {
  getCompanyById,
  updateCompanyMerchantWebhookSettings,
} from "../models/company.model";
import { generateWebhookSecret } from "../utils/webhook-signature";

const MAX_WEBHOOK_URL_LEN = 2048;

/**
 * `webhookUrl` vacío o solo espacios → desactiva webhook (NULL URL y NULL secreto).
 * URL no vacía → valida http(s), guarda URL y **nuevo** secreto (el anterior deja de valer).
 */
function parseWebhookUrlBody(body: Record<string, unknown>): string | null {
  const raw = body.webhookUrl ?? body.webhook_url;
  if (raw === undefined) {
    throw new HttpError(
      400,
      "Falta webhookUrl (string). Usa cadena vacía para quitar URL y secreto.",
      "WEBHOOK_URL_REQUIRED"
    );
  }
  if (raw === null) {
    throw new HttpError(
      400,
      "webhookUrl no puede ser null; usa cadena vacía para desactivar.",
      "WEBHOOK_URL_INVALID"
    );
  }
  if (typeof raw !== "string") {
    throw new HttpError(400, "webhookUrl debe ser un string", "WEBHOOK_URL_INVALID");
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return null;
  }
  if (trimmed.length > MAX_WEBHOOK_URL_LEN) {
    throw new HttpError(
      400,
      `webhookUrl demasiado largo (máx. ${MAX_WEBHOOK_URL_LEN})`,
      "WEBHOOK_URL_TOO_LONG"
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HttpError(400, "webhookUrl no es una URL válida", "WEBHOOK_URL_INVALID");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HttpError(
      400,
      "webhookUrl debe usar esquema http o https",
      "WEBHOOK_URL_INVALID"
    );
  }
  return trimmed;
}

export class MerchantWebhookW2SettingsController {
  /**
   * POST /set-webhook-url — JWT compañía. Actualiza `webhook_url` y sustituye `webhook_secret`
   * por uno nuevo (hex) cuando la URL no está vacía; si la URL es vacía, pone ambos a NULL.
   */
  static async setWebhookUrl(req: Request, res: Response): Promise<void> {
    const companyId = req.companyId;
    if (!companyId) {
      res.status(403).json({ error: "Se requiere token de compañía" });
      return;
    }

    try {
      const company = await getCompanyById(companyId);
      if (!company) {
        throw new HttpError(404, "Compañía no encontrada", "COMPANY_NOT_FOUND");
      }

      const body = req.body as Record<string, unknown>;
      const webhookUrl = parseWebhookUrlBody(body);
      const webhookSecret = webhookUrl === null ? null : generateWebhookSecret();

      await updateCompanyMerchantWebhookSettings(companyId, {
        webhookUrl,
        webhookSecret,
      });

      const updated = await getCompanyById(companyId);
      if (webhookUrl !== null && updated?.webhook_url?.trim() !== webhookUrl) {
        throw new HttpError(
          503,
          "No se pudo persistir webhook_url en companies; revisa migración 015 (npm run migrate).",
          "WEBHOOK_URL_PERSIST_FAILED"
        );
      }

      res.json({
        success: true,
        webhookUrl: updated?.webhook_url ?? webhookUrl,
        webhookSecret,
      });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.statusCode).json({
          error: err.message,
          ...(err.code ? { code: err.code } : {}),
        });
        return;
      }
      throw err;
    }
  }
}

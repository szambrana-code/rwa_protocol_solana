import type { NextFunction, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { logger } from "../utils/logger";

function windowMs(): number {
  const n = Number(process.env.RATE_LIMIT_WINDOW_MS ?? 900_000);
  return Number.isFinite(n) && n >= 10_000 ? Math.min(n, 86_400_000) : 900_000;
}

function globalMax(): number {
  const n = Number(process.env.RATE_LIMIT_MAX ?? 300);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 100_000) : 300;
}

function authMax(): number {
  const n = Number(process.env.RATE_LIMIT_AUTH_MAX ?? 30);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 10_000) : 30;
}

const globalLimiter = rateLimit({
  windowMs: windowMs(),
  max: globalMax(),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req: Request, res: Response) => {
    logger.warn("Rate limit global", {
      event_type: "rate_limit_global",
      path: req.path,
      ip: req.ip,
    });
    res.status(429).json({
      success: false,
      message: "Demasiadas solicitudes; inténtalo más tarde.",
      code: "RATE_LIMIT",
    });
  },
});

const authLimiter = rateLimit({
  windowMs: windowMs(),
  max: authMax(),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req: Request, res: Response) => {
    logger.warn("Rate limit auth", {
      event_type: "rate_limit_auth",
      path: req.path,
      ip: req.ip,
    });
    res.status(429).json({
      success: false,
      message: "Demasiados intentos de autenticación; inténtalo más tarde.",
      code: "RATE_LIMIT_AUTH",
    });
  },
});

function skipRateLimitPath(path: string): boolean {
  if (path === "/health" || path === "/ping" || path === "/api-docs.json") {
    return true;
  }
  if (path === "/helius-webhook") {
    return true;
  }
  if (path.startsWith("/api-docs")) {
    return true;
  }
  return false;
}

/**
 * Rate limiting opcional: activar con `RATE_LIMIT_ENABLED=true`.
 * POST /auth usa límites más estrictos (RATE_LIMIT_AUTH_MAX).
 */
export function optionalRateLimit(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (process.env.RATE_LIMIT_ENABLED !== "true") {
    next();
    return;
  }
  if (skipRateLimitPath(req.path)) {
    next();
    return;
  }
  if (req.method === "POST" && req.path === "/auth") {
    authLimiter(req, res, next);
    return;
  }
  globalLimiter(req, res, next);
}

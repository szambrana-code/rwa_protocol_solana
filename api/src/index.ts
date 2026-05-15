import "./utils/suppress-url-deprecation";

import path from "path";
import compression from "compression";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import morgan from "morgan";
import dotenv from "dotenv";
import { connectDatabase } from "./config/database";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { optionalRateLimit } from "./middleware/rateLimit.middleware";
import adminRoutes from "./routes/admin.routes";
import authRoutes from "./routes/auth.routes";
import bnplRoutes from "./routes/bnpl.routes";
import merchantWebhookW2Routes from "./routes/merchant-webhook-w2.routes";
import loanRoutes from "./routes/loan.routes";
import heliusWebhookRoutes from "./routes/helius-webhook.routes";
import healthRoutes from "./routes/health.routes";
import swaggerRoutes from "./routes/swagger.routes";
import { PurchaseMonitorWorker } from "./workers/PurchaseMonitor.worker";
import { PaymentMonitorWorker } from "./workers/PaymentMonitor.worker";
import { MerchantReservationSweepWorker } from "./workers/MerchantReservationSweep.worker";
import { BlockchainEventService } from "./services/BlockchainEvent.service";
import { logger } from "./utils/logger";
import {
  merchantReservationTtlMs,
  merchantWebhookRequestTimeoutMs,
} from "./config/merchant-webhook-w2";
import { logStartupDiagnostics } from "./utils/startup-diagnostics";
import { primeRpcConnectionFromChain } from "./config/solana";

// Monorepo: .env raíz primero; api/.env gana (MERCHANT_WEBHOOK_W2_*, DATABASE_URL local, etc.)
const apiEnvPath = path.resolve(__dirname, "../.env");
const repoEnvPath = path.resolve(__dirname, "../../.env");
dotenv.config({ path: repoEnvPath });
dotenv.config({ path: apiEnvPath, override: true });

const app = express();
const port = Number(process.env.PORT) || 3000;
const swaggerOn = process.env.SWAGGER_ENABLED !== "false";

if (process.env.TRUST_PROXY === "true") {
  app.set("trust proxy", 1);
}

app.use(
  swaggerOn
    ? helmet({
        contentSecurityPolicy: {
          directives: {
            ...helmet.contentSecurityPolicy.getDefaultDirectives(),
            "style-src": ["'self'", "'unsafe-inline'"],
            "script-src": ["'self'", "'unsafe-inline'"],
            "img-src": ["'self'", "data:", "https:"],
          },
        },
      })
    : helmet()
);
app.use(
  cors({
    origin: process.env.CORS_ORIGIN?.trim() || "*",
    credentials: true,
  })
);
app.use(compression());

if (process.env.DISABLE_HTTP_LOG === "true") {
  logger.info("[RWA API] Log HTTP (morgan) deshabilitado (DISABLE_HTTP_LOG=true)");
} else {
  app.use(
    morgan("combined", {
      stream: {
        write: (message: string) => {
          logger.info(message.trim(), { event_type: "http_access" });
        },
      },
    })
  );
}

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

const allowedHosts =
  process.env.ALLOWED_HOSTS?.split(",")
    .map((h) => h.trim())
    .filter((h) => h.length > 0) ?? [];

if (allowedHosts.length > 0) {
  app.use((req, res, next) => {
    const hostname = req.hostname;
    if (!allowedHosts.includes(hostname)) {
      logger.warn(
        `[RWA API] Intento de acceso con Host no permitido: "${hostname}" desde ${req.ip} — ${req.method} ${req.path}`,
        { event_type: "host_filter_reject", hostname, ip: req.ip }
      );
      res.status(403).send("Forbidden");
      return;
    }
    next();
  });
  logger.info(
    `[RWA API] Filtrado por Host activo. Permitidos: ${allowedHosts.join(", ")}`
  );
} else if (process.env.NODE_ENV === "production") {
  logger.warn(
    "[RWA API] ALLOWED_HOSTS vacío — sin filtro por Host (revisar en producción detrás de proxy/CDN)"
  );
}

app.get("/", (_req, res) => {
  res.json({
    success: true,
    message: "Merso RWA API",
    version: "0.1.0",
    endpoints: {
      health: "/health",
      ping: "/ping",
      auth: "/auth",
      mersoBuyItem: "/merso-buy-item",
      mersoPrepareWsolWrap: "/merso-prepare-wsol-wrap",
      mersoPrepareWsolPurchase: "/merso-prepare-wsol-purchase",
      mersoBnplConfirm: "/merso-bnpl-confirm",
      mersoUpfrontConfirm: "/merso-upfront-confirm",
      setWebhookUrl: "/set-webhook-url (JWT compañía; Webhooks Web2)",
      getMasterStatus: "/get-master-status",
      userLoans: "/user-loans",
      loanById: "/loan/:id",
      heliusWebhook: "/helius-webhook (según configuración)",
      apiDocs: "/api-docs",
      apiDocsJson: "/api-docs.json",
    },
  });
});

app.use(optionalRateLimit);

app.use(healthRoutes);
app.use(heliusWebhookRoutes);
app.use(authRoutes);
app.use(bnplRoutes);
app.use(merchantWebhookW2Routes);
app.use(loanRoutes);
app.use(adminRoutes);

if (swaggerOn) {
  app.use(swaggerRoutes);
}

app.use(notFoundHandler);
app.use(errorHandler);

async function start(): Promise<void> {
  try {
    await connectDatabase();
    logger.info("[RWA API] Base de datos lista");

    await primeRpcConnectionFromChain();

    const enableBlockchainEvents = process.env.ENABLE_BLOCKCHAIN_EVENTS !== "false";
    let blockchainListening = false;
    if (enableBlockchainEvents) {
      try {
        blockchainListening = await BlockchainEventService.startListening();
        if (blockchainListening) {
          logger.info(
            "[RWA API] BlockchainEventService iniciado — eventos merso_bnpl_rwa (cuotas / impagos / compra)"
          );
        } else {
          logger.info(
            "[RWA API] BlockchainEventService sin suscripción — tabla deployments vacía o sin fila para tu red; ver api/README.md § deployments o migración 002. (ENABLE_BLOCKCHAIN_EVENTS solo intenta suscribirse si hay filas.)"
          );
        }
      } catch (err) {
        logger.error(
          "[RWA API] BlockchainEventService no pudo iniciarse (IDL, RPC u otro error); la API sigue sin listeners on-chain",
          err instanceof Error ? err : new Error(String(err))
        );
      }
    } else {
      logger.info(
        "[RWA API] BlockchainEventService desactivado (ENABLE_BLOCKCHAIN_EVENTS=false)"
      );
    }

    const enablePaymentMonitor = process.env.ENABLE_PAYMENT_MONITOR !== "false";
    const paymentMonitorPassive = enableBlockchainEvents;
    const paymentDefaultInterval = paymentMonitorPassive ? 300_000 : 15_000;
    const paymentRaw = process.env.PAYMENT_MONITOR_INTERVAL_MS;
    const paymentParsed =
      paymentRaw !== undefined ? Number(paymentRaw) : paymentDefaultInterval;
    const paymentMonitorIntervalMs =
      Number.isFinite(paymentParsed) && paymentParsed > 0
        ? paymentParsed
        : paymentDefaultInterval;
    if (enablePaymentMonitor) {
      new PaymentMonitorWorker(paymentMonitorIntervalMs, {
        passive: paymentMonitorPassive,
      }).start();
      logger.info(
        `[RWA API] PaymentMonitorWorker iniciado (intervalo ${paymentMonitorIntervalMs}ms, modo ${
          paymentMonitorPassive ? "passive" : "active"
        }) — sync BnplLoan`
      );
    } else {
      logger.info(
        "[RWA API] PaymentMonitorWorker desactivado (ENABLE_PAYMENT_MONITOR=false)"
      );
    }

    const enablePurchaseMonitor = process.env.ENABLE_PURCHASE_MONITOR === "true";
    const purchaseParsed = Number(process.env.PURCHASE_MONITOR_INTERVAL_MS ?? "60000");
    const purchaseMonitorIntervalMs = Number.isFinite(purchaseParsed)
      ? purchaseParsed
      : 60_000;
    if (enablePurchaseMonitor) {
      new PurchaseMonitorWorker(purchaseMonitorIntervalMs).start();
      logger.info(
        `[RWA API] PurchaseMonitorWorker iniciado (intervalo ${purchaseMonitorIntervalMs}ms) — reconciliación fallback préstamos pendientes`
      );
    } else {
      logger.info(
        "[RWA API] PurchaseMonitorWorker desactivado (ENABLE_PURCHASE_MONITOR distinto de true)"
      );
    }

    const enableMerchantW2 = process.env.MERCHANT_WEBHOOK_W2_ENABLED === "true";
    const merchantSweepParsed = Number(
      process.env.MERCHANT_RESERVATION_SWEEP_INTERVAL_MS ?? "45000"
    );
    const merchantReservationSweepMs =
      Number.isFinite(merchantSweepParsed) && merchantSweepParsed >= 5000
        ? merchantSweepParsed
        : 45_000;
    if (enableMerchantW2) {
      new MerchantReservationSweepWorker(merchantReservationSweepMs).start();
      logger.info(
        `[RWA API] MerchantReservationSweepWorker iniciado (intervalo ${merchantReservationSweepMs}ms) — TTL reservas item_id + webhooks Web2`
      );
    } else {
      logger.info(
        "[RWA API] MerchantReservationSweepWorker desactivado (MERCHANT_WEBHOOK_W2_ENABLED distinto de true)"
      );
    }

    await logStartupDiagnostics({
      databaseConnected: true,
      enableBlockchainEvents,
      blockchainListening,
      enablePaymentMonitor,
      paymentMonitorIntervalMs,
      paymentMonitorPassive,
      enablePurchaseMonitor,
      purchaseMonitorIntervalMs,
      enableMerchantWebhookW2: enableMerchantW2,
      merchantReservationTtlMs: merchantReservationTtlMs(),
      merchantReservationSweepIntervalMs: merchantReservationSweepMs,
      merchantWebhookRequestTimeoutMs: merchantWebhookRequestTimeoutMs(),
    });

    const baseUrl = process.env.PUBLIC_URL?.trim() || `http://localhost:${port}`;
    app.listen(port, () => {
      logger.info(`[RWA API] Servidor en puerto ${port}`);
      if (swaggerOn) {
        logger.info(`[RWA API] OpenAPI UI: ${baseUrl}/api-docs`);
        logger.info(`[RWA API] OpenAPI JSON: ${baseUrl}/api-docs.json`);
      }
      logger.info(`[RWA API] Health: ${baseUrl}/health`);
    });
  } catch (err) {
    logger.error(
      "[RWA API] Fallo al arrancar",
      err instanceof Error ? err : new Error(String(err))
    );
    process.exit(1);
  }
}

process.on("unhandledRejection", (reason, promise) => {
  const err =
    reason instanceof Error
      ? reason
      : new Error(typeof reason === "string" ? reason : JSON.stringify(reason));
  logger.error("[RWA API] Unhandled Rejection", err, {
    event_type: "unhandled_rejection",
    promise: String(promise),
  });
});

process.on("uncaughtException", (error) => {
  logger.error("[RWA API] Uncaught Exception", error, {
    event_type: "uncaught_exception",
  });
  process.exit(1);
});

void start();

export default app;

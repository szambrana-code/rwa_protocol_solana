import "dotenv/config";
import compression from "compression";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { connectDatabase } from "./config/database";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { optionalRateLimit } from "./middleware/rateLimit.middleware";
import adminRoutes from "./routes/admin.routes";
import authRoutes from "./routes/auth.routes";
import bnplRoutes from "./routes/bnpl.routes";
import loanRoutes from "./routes/loan.routes";
import heliusWebhookRoutes from "./routes/helius-webhook.routes";
import healthRoutes from "./routes/health.routes";
import swaggerRoutes from "./routes/swagger.routes";
import { PurchaseMonitorWorker } from "./workers/PurchaseMonitor.worker";
import { logger } from "./utils/logger";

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
app.use(cors());
app.use(compression());
app.use(express.json({ limit: "1mb" }));
app.use(optionalRateLimit);

app.use(healthRoutes);
app.use(heliusWebhookRoutes);
app.use(authRoutes);
app.use(bnplRoutes);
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
    if (process.env.ENABLE_PURCHASE_MONITOR === "true") {
      const interval = Number(process.env.PURCHASE_MONITOR_INTERVAL_MS ?? "60000");
      new PurchaseMonitorWorker(Number.isFinite(interval) ? interval : 60_000).start();
    }
    app.listen(port, () => {
      logger.info(`Servidor escuchando en http://localhost:${port}`);
    });
  } catch (err) {
    logger.error(
      "Fallo al arrancar",
      err instanceof Error ? err : new Error(String(err))
    );
    process.exit(1);
  }
}

void start();

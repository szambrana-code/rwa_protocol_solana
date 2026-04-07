import 'dotenv/config';
import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { connectDatabase } from './config/database';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import adminRoutes from './routes/admin.routes';
import authRoutes from './routes/auth.routes';
import bnplRoutes from './routes/bnpl.routes';
import heliusWebhookRoutes from './routes/helius-webhook.routes';
import healthRoutes from './routes/health.routes';
import { PurchaseMonitorWorker } from './workers/PurchaseMonitor.worker';
import { logger } from './utils/logger';

const app = express();
const port = Number(process.env.PORT) || 3000;

app.use(helmet());
app.use(cors());
app.use(compression());
app.use(express.json({ limit: '1mb' }));

app.use(healthRoutes);
app.use(heliusWebhookRoutes);
app.use(authRoutes);
app.use(bnplRoutes);
app.use(adminRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

async function start(): Promise<void> {
  try {
    await connectDatabase();
    if (process.env.ENABLE_PURCHASE_MONITOR === 'true') {
      const interval = Number(process.env.PURCHASE_MONITOR_INTERVAL_MS ?? '60000');
      new PurchaseMonitorWorker(Number.isFinite(interval) ? interval : 60_000).start();
    }
    app.listen(port, () => {
      logger.info(`Servidor escuchando en http://localhost:${port}`);
    });
  } catch (err) {
    logger.error('Fallo al arrancar', err instanceof Error ? err : new Error(String(err)));
    process.exit(1);
  }
}

void start();

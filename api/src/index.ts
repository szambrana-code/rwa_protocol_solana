/**
 * Punto de entrada — fase 0 (sin servidor HTTP).
 * Fase 1: Express, health, DB.
 */
import "dotenv/config";

import { logger } from "./utils/logger";

logger.info("rwa-protocol-api: fase 0 — esqueleto OK", {
  node_env: process.env.NODE_ENV ?? "development",
});

import { PurchaseMonitorService } from "../services/PurchaseMonitor.service";
import { logger } from "../utils/logger";

/**
 * Fallback de reconciliación cuando `ENABLE_BLOCKCHAIN_EVENTS=false` (sin webhook fiable).
 */
export class PurchaseMonitorWorker {
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(private readonly intervalMs: number) {}

  start(): void {
    if (this.running) {
      logger.warn(
        "[RWA API][PurchaseMonitor] Worker ya en ejecución; se ignora start() duplicado"
      );
      return;
    }
    this.running = true;
    logger.info(
      `[RWA API][PurchaseMonitor] Iniciando worker (intervalo ${this.intervalMs}ms = ${
        this.intervalMs / 1000
      }s) — reconciliación préstamos pendientes / webhook`
    );

    void PurchaseMonitorService.runOnce().catch((e) =>
      logger.error(
        "[RWA API][PurchaseMonitor] Error en primera pasada",
        e instanceof Error ? e : new Error(String(e))
      )
    );

    this.intervalId = setInterval(() => {
      void PurchaseMonitorService.runOnce().catch((e) =>
        logger.error(
          "[RWA API][PurchaseMonitor] Error en tick periódico",
          e instanceof Error ? e : new Error(String(e))
        )
      );
    }, this.intervalMs);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    logger.info("[RWA API][PurchaseMonitor] Worker detenido");
  }
}

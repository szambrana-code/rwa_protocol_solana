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
      return;
    }
    this.running = true;
    logger.info(`[PurchaseMonitorWorker] intervalo ${this.intervalMs}ms`);

    void PurchaseMonitorService.runOnce().catch((e) =>
      logger.error(
        "PurchaseMonitor inicial",
        e instanceof Error ? e : new Error(String(e))
      )
    );

    this.intervalId = setInterval(() => {
      void PurchaseMonitorService.runOnce().catch((e) =>
        logger.error(
          "PurchaseMonitor tick",
          e instanceof Error ? e : new Error(String(e))
        )
      );
    }, this.intervalMs);
  }

  stop(): void {
    this.running = false;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }
}

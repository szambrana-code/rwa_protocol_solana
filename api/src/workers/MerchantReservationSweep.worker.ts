import { MerchantReservationW2Service } from "../services/MerchantReservationW2.service";
import { logger } from "../utils/logger";

const LOG = "[RWA API][MerchantReservationSweep]";

export class MerchantReservationSweepWorker {
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(private readonly intervalMs: number) {}

  start(): void {
    if (this.running) {
      logger.warn(`${LOG} Worker ya en ejecución; se ignora start() duplicado`);
      return;
    }
    this.running = true;
    logger.info(
      `${LOG} Iniciando (intervalo ${this.intervalMs}ms) — caducidad reservas item_id + webhook item.released`
    );

    void MerchantReservationW2Service.sweepExpiredOnce().catch((e) =>
      logger.error(
        `${LOG} Error en primera pasada`,
        e instanceof Error ? e : new Error(String(e))
      )
    );

    this.intervalId = setInterval(() => {
      void MerchantReservationW2Service.sweepExpiredOnce().catch((e) =>
        logger.error(
          `${LOG} Error en tick`,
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
    logger.info(`${LOG} Worker detenido`);
  }
}

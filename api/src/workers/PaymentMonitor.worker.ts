import { PaymentMonitorService } from "../services/PaymentMonitor.service";
import { logger } from "../utils/logger";

const LOG = "[RWA API][PaymentMonitor]";

export type PaymentMonitorWorkerOptions = {
  /** Con eventos on-chain activos, intervalos largos (auditoría). */
  passive: boolean;
};

/**
 * Worker de cuotas RWA: lee `BnplLoan` vía RPC y alinea BD (sin NFT/wrap).
 */
export class PaymentMonitorWorker {
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly intervalMs: number,
    private readonly opts: PaymentMonitorWorkerOptions
  ) {}

  start(): void {
    if (this.running) {
      logger.warn(`${LOG} Worker ya en ejecución; se ignora start() duplicado`);
      return;
    }
    this.running = true;
    const mode = this.opts.passive ? "passive" : "active";
    logger.info(
      `${LOG} Iniciando worker (intervalo ${this.intervalMs}ms, modo ${mode}) — sync BnplLoan ↔ BD`
    );

    void PaymentMonitorService.runOnce({ mode }).catch((e) =>
      logger.error(
        `${LOG} Error en primera pasada`,
        e instanceof Error ? e : new Error(String(e))
      )
    );

    this.intervalId = setInterval(() => {
      void PaymentMonitorService.runOnce({ mode }).catch((e) =>
        logger.error(
          `${LOG} Error en tick periódico`,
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

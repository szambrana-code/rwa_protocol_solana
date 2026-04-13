/**
 * Logs estructurados para seguir compras BNPL, upfront y pagos fraccionados (cuotas).
 * Filtra en combined.log / consola por `purchase_flow` y `flow_step`.
 *
 * `RWA_PURCHASE_FLOW_VERBOSE=1`: añade detalles extra (PDAs, program ids) en nivel debug.
 */
import { logger } from "./logger";

export const PurchaseFlow = {
  BNPL: "BNPL",
  UPFRONT: "UPFRONT",
  /** Evento on-chain rwaPortionPaid / sync cuotas en worker */
  BNPL_PORTION: "BNPL_PORTION",
} as const;

export type PurchaseFlowTag = (typeof PurchaseFlow)[keyof typeof PurchaseFlow];

const PREFIX = "[RWA API][PurchaseFlow]";

function verbose(): boolean {
  const v = process.env.RWA_PURCHASE_FLOW_VERBOSE?.trim().toLowerCase() ?? "";
  return v === "1" || v === "true" || v === "yes";
}

export function purchaseFlowInfo(
  message: string,
  flow: PurchaseFlowTag,
  flowStep: string,
  meta?: Record<string, unknown>
): void {
  logger.info(`${PREFIX} ${message}`, {
    purchase_flow: flow,
    flow_step: flowStep,
    ...meta,
  });
}

export function purchaseFlowDebug(
  message: string,
  flow: PurchaseFlowTag,
  flowStep: string,
  meta?: Record<string, unknown>
): void {
  if (!verbose()) {
    return;
  }
  logger.debug(`${PREFIX} ${message}`, {
    purchase_flow: flow,
    flow_step: flowStep,
    ...meta,
  });
}

export function purchaseFlowWarn(
  message: string,
  flow: PurchaseFlowTag,
  flowStep: string,
  meta?: Record<string, unknown>
): void {
  logger.warn(`${PREFIX} ${message}`, {
    purchase_flow: flow,
    flow_step: flowStep,
    ...meta,
  });
}

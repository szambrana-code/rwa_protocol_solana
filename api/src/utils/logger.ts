/**
 * Logger mínimo (consola JSON). Fase posterior: Winston / ficheros (guía §5).
 */
const service = "rwa-protocol-api";

export const logger = {
  info(message: string, context?: Record<string, unknown>): void {
    console.log(
      JSON.stringify({
        level: "info",
        service,
        msg: message,
        ts: new Date().toISOString(),
        ...context,
      })
    );
  },
  warn(message: string, context?: Record<string, unknown>): void {
    console.warn(
      JSON.stringify({
        level: "warn",
        service,
        msg: message,
        ts: new Date().toISOString(),
        ...context,
      })
    );
  },
  error(
    message: string,
    err?: Error,
    context?: Record<string, unknown>
  ): void {
    console.error(
      JSON.stringify({
        level: "error",
        service,
        msg: message,
        err: err?.message,
        stack: err?.stack,
        ts: new Date().toISOString(),
        ...context,
      })
    );
  },
};

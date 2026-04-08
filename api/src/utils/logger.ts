import fs from "fs";
import path from "path";
import winston from "winston";

const isProd = process.env.NODE_ENV === "production";
const logLevel = process.env.LOG_LEVEL ?? (isProd ? "info" : "debug");

const logsDir = path.join(__dirname, "../../logs");
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

/** Paridad con BNPL API: JSON a fichero + consola legible en desarrollo. */
const baseFormat = winston.format.combine(
  winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
  winston.format.errors({ stack: true }),
  winston.format.splat(),
  winston.format.json()
);

const winstonLogger = winston.createLogger({
  level: logLevel,
  defaultMeta: { service: "merso-rwa-api" },
  format: baseFormat,
  transports: [
    new winston.transports.File({
      filename: path.join(logsDir, "error.log"),
      level: "error",
    }),
    new winston.transports.File({
      filename: path.join(logsDir, "combined.log"),
    }),
  ],
});

if (!isProd) {
  winstonLogger.add(
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
        winston.format.printf(({ level, message, service, timestamp, ...rest }) => {
          const meta = Object.keys(rest).length ? ` ${JSON.stringify(rest)}` : "";
          return `${String(timestamp)} [${String(service)}] ${level}: ${String(
            message
          )}${meta}`;
        })
      ),
    })
  );
}

export const logger = {
  info(message: string, meta?: Record<string, unknown>): void {
    winstonLogger.info(message, meta);
  },
  warn(message: string, meta?: Record<string, unknown>): void {
    winstonLogger.warn(message, meta);
  },
  debug(message: string, meta?: Record<string, unknown>): void {
    winstonLogger.debug(message, meta);
  },
  error(message: string, err?: Error, meta?: Record<string, unknown>): void {
    winstonLogger.error(message, {
      ...meta,
      error: err?.message,
      stack: err?.stack,
    });
  },
};

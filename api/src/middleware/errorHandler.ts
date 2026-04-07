import type { NextFunction, Request, Response } from 'express';
import { logger } from '../utils/logger';

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code?: string;

  constructor(statusCode: number, message: string, code?: string) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({
    success: false,
    message: 'Recurso no encontrado',
    code: 'NOT_FOUND',
  });
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const status =
    err instanceof HttpError
      ? err.statusCode
      : 500;
  const message =
    err instanceof Error ? err.message : 'Error interno del servidor';
  const code = err instanceof HttpError ? err.code : undefined;

  logger.error('Error HTTP', err instanceof Error ? err : new Error(String(err)), {
    path: req.path,
    method: req.method,
    statusCode: status,
    event_type: 'http_error',
  });

  if (status === 500 && process.env.EMAIL_ERROR_NOTIFY !== 'false') {
    const detailLines = [
      `${req.method} ${req.path}`,
      `status: ${String(status)}`,
      err instanceof Error ? err.stack ?? err.message : String(err),
    ];
    void import('../services/Email.service')
      .then(({ EmailService }) =>
        EmailService.sendOperationalAlert({
          title: `Error 500 ${req.method} ${req.path}`,
          detail: detailLines.join('\n\n'),
        })
      )
      .catch(() => {
        /* evitar bucle si el módulo de email falla al cargar */
      });
  }

  const body: { success: false; message: string; code?: string } = {
    success: false,
    message: status === 500 ? 'Error interno del servidor' : message,
  };
  if (code) {
    body.code = code;
  }

  res.status(status).json(body);
}

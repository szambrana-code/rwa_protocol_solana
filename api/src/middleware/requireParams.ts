import type { NextFunction, Request, Response } from 'express';

/**
 * Exige campos en `req.body` (mismo patrón que `requireParams` en Ethereum).
 */
export function requireBodyParams(...params: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    for (const param of params) {
      if (req.body[param] === undefined) {
        res.status(400).json({ message: `Field ${param} is required` });
        return;
      }
    }
    next();
  };
}

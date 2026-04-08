import type { NextFunction, Request, Response } from "express";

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

/**
 * GET: query; resto: body (paridad BNPL / compatibilidad Solidity en admin).
 */
export function requireParams(...params: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const source = req.method === "GET" ? req.query : req.body;
    const missing: string[] = [];
    for (const param of params) {
      if (source[param] === undefined || source[param] === null) {
        missing.push(param);
      }
    }
    if (missing.length > 0) {
      res.status(400).json({ message: `Field ${missing[0]} is required` });
      return;
    }
    next();
  };
}

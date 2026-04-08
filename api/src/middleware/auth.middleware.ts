import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { getCompanySecretByCompanyId } from "../models/company.model";

const JWT_MERSO_SECRET = process.env.JWT_MERSO_SECRET;

/**
 * Bearer JWT: `type: "company"` se verifica con `companies.jwt_secret`;
 * `type: "admin"` con `JWT_MERSO_SECRET` (paridad `rwa_protocol-ethereum/src/api/middleware.ts`).
 */
export async function verifyJWT(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      res.status(401).json({ error: "No token provided" });
      return;
    }
    const token = authHeader.split(" ")[1];
    if (!token) {
      res.status(401).json({ error: "Malformed token" });
      return;
    }

    let decoded: jwt.JwtPayload | string | null;
    try {
      decoded = jwt.decode(token);
    } catch {
      res.status(403).json({ error: "Invalid token" });
      return;
    }

    if (!decoded || typeof decoded === "string") {
      res.status(403).json({ error: "Invalid token" });
      return;
    }

    let secret: string | undefined;

    if (decoded.type === "admin") {
      if (!JWT_MERSO_SECRET) {
        res.status(500).json({ error: "Server misconfiguration" });
        return;
      }
      secret = JWT_MERSO_SECRET;
    } else if (decoded.type === "company" && typeof decoded.company_id === "string") {
      const result = await getCompanySecretByCompanyId(decoded.company_id);
      if (!result) {
        res.status(403).json({ error: "Invalid company" });
        return;
      }
      secret = result;
    } else {
      res.status(403).json({ error: "Invalid token payload" });
      return;
    }

    jwt.verify(token, secret, (err, verified) => {
      if (err) {
        res.status(401).json({ error: "Expired token" });
        return;
      }
      req.user = verified as jwt.JwtPayload;
      const cid =
        typeof (verified as jwt.JwtPayload).company_id === "string"
          ? ((verified as jwt.JwtPayload).company_id as string)
          : typeof decoded.company_id === "string"
          ? decoded.company_id
          : undefined;
      if (decoded.type === "company" && cid) {
        req.companyId = cid;
      }
      next();
    });
  } catch (err) {
    next(err);
  }
}

/** Solo JWT `type: "company"` con `company_id` (p. ej. compra BNPL). */
export function requireCompany(req: Request, res: Response, next: NextFunction): void {
  const u = req.user;
  if (u?.type !== "company" || !req.companyId) {
    res.status(403).json({ error: "Company token required" });
    return;
  }
  next();
}

/** Lectura de préstamos: JWT `type: company` o `type: admin`. */
export function requireCompanyOrAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const u = req.user;
  if (u?.type === "admin") {
    next();
    return;
  }
  if (u?.type === "company" && req.companyId) {
    next();
    return;
  }
  res.status(403).json({ error: "Company or admin token required" });
}

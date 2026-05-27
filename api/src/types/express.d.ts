import type { JwtPayload } from "jsonwebtoken";

declare global {
  namespace Express {
    interface Request {
      /** Payload JWT verificado (`jwt.verify`). */
      user?: JwtPayload;
      /** `company_id` del token tipo company (undefined para admin). */
      companyId?: string;
    }
  }
}

export {};

import type { Request, Response } from "express";
import { PublicKey } from "@solana/web3.js";
import {
  getLoanByIdAny,
  getLoanByIdForCompany,
  listLoanTransactionsForLoan,
  listLoansByCompanyAndBuyer,
} from "../models/loan.model";
import { logger } from "../utils/logger";

function paramString(v: string | string[] | undefined): string {
  if (typeof v === "string") {
    return v;
  }
  if (Array.isArray(v) && typeof v[0] === "string") {
    return v[0];
  }
  return "";
}

function resolveCompanyIdForUserLoans(req: Request): string | null {
  if (req.user?.type === "company" && req.companyId) {
    return req.companyId;
  }
  const q = req.query.company_id;
  if (req.user?.type === "admin" && typeof q === "string" && q.trim() !== "") {
    return q.trim();
  }
  return null;
}

/**
 * Paridad con bnpl_protocol_solana: consultas de préstamos por compañía RWA (no NFT/colecciones).
 */
export class LoanController {
  /**
   * GET /user-loans?userAddress=&page=&limit=
   * Con JWT admin, obligatorio `company_id` en query para acotar la compañía.
   */
  static async getUserLoans(req: Request, res: Response): Promise<void> {
    const companyId = resolveCompanyIdForUserLoans(req);
    const userAddress =
      typeof req.query.userAddress === "string" ? req.query.userAddress.trim() : "";
    if (!companyId) {
      res.status(400).json({
        error: "For admin JWT, pass company_id as query param; or use a company JWT.",
      });
      return;
    }
    if (!userAddress) {
      res.status(400).json({ error: "userAddress query parameter is required" });
      return;
    }
    try {
      new PublicKey(userAddress);
    } catch {
      res.status(400).json({ error: "Invalid userAddress" });
      return;
    }
    const pageRaw = parseInt(String(req.query.page ?? "1"), 10);
    const limitRaw = parseInt(String(req.query.limit ?? "20"), 10);
    const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? pageRaw : 1;
    const limit =
      Number.isFinite(limitRaw) && limitRaw >= 1 ? Math.min(100, limitRaw) : 20;
    const offset = (page - 1) * limit;
    try {
      const { rows, total } = await listLoansByCompanyAndBuyer(companyId, userAddress, {
        limit,
        offset,
      });
      res.json({
        success: true,
        loans: rows,
        page,
        limit,
        total,
      });
    } catch (e) {
      logger.error("getUserLoans", e instanceof Error ? e : new Error(String(e)), {
        company_id: companyId,
      });
      res.status(500).json({ error: "Failed to list loans" });
    }
  }

  /** GET /loan/:id */
  static async getLoanById(req: Request, res: Response): Promise<void> {
    const id = paramString(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Loan id required" });
      return;
    }
    try {
      let loan;
      if (req.user?.type === "admin") {
        loan = await getLoanByIdAny(id);
      } else if (req.companyId) {
        loan = await getLoanByIdForCompany(id, req.companyId);
      } else {
        res.status(403).json({ error: "Unauthorized" });
        return;
      }
      if (!loan) {
        res.status(404).json({ error: "Loan not found" });
        return;
      }
      res.json({ success: true, data: loan });
    } catch (e) {
      logger.error("getLoanById", e instanceof Error ? e : new Error(String(e)), {
        id,
      });
      res.status(500).json({ error: "Failed to get loan" });
    }
  }

  /** GET /loan/:loanId/transactions */
  static async getLoanTransactions(req: Request, res: Response): Promise<void> {
    const loanId = paramString(req.params.loanId);
    if (!loanId) {
      res.status(400).json({ error: "loanId required" });
      return;
    }
    try {
      const loan = await getLoanByIdAny(loanId);
      if (!loan) {
        res.status(404).json({ error: "Loan not found" });
        return;
      }
      if (req.user?.type === "company") {
        if (!req.companyId || loan.company_id !== req.companyId) {
          res.status(403).json({ error: "This loan does not belong to your company" });
          return;
        }
        const txs = await listLoanTransactionsForLoan(loanId, req.companyId);
        res.json({ success: true, data: txs });
        return;
      }
      if (req.user?.type === "admin") {
        const txs = await listLoanTransactionsForLoan(loanId, null);
        res.json({ success: true, data: txs });
        return;
      }
      res.status(403).json({ error: "Unauthorized" });
    } catch (e) {
      logger.error(
        "getLoanTransactions",
        e instanceof Error ? e : new Error(String(e)),
        { loanId }
      );
      res.status(500).json({ error: "Failed to list transactions" });
    }
  }
}

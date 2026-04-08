import { Router } from "express";
import { LoanController } from "../controllers/Loan.controller";
import { requireCompanyOrAdmin, verifyJWT } from "../middleware/auth.middleware";

const router = Router();

router.get("/user-loans", verifyJWT, requireCompanyOrAdmin, (req, res, next) => {
  void LoanController.getUserLoans(req, res).catch(next);
});

/** Debe ir antes de GET /loan/:id para no capturar "transactions" como id. */
router.get(
  "/loan/:loanId/transactions",
  verifyJWT,
  requireCompanyOrAdmin,
  (req, res, next) => {
    void LoanController.getLoanTransactions(req, res).catch(next);
  }
);

router.get("/loan/:id", verifyJWT, requireCompanyOrAdmin, (req, res, next) => {
  void LoanController.getLoanById(req, res).catch(next);
});

export default router;

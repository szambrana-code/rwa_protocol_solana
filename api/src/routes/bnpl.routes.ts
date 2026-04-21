import { Router } from "express";
import { verifyJWT, requireCompany } from "../middleware/auth.middleware";
import { requireBodyParams } from "../middleware/requireParams";
import { BnplController } from "../controllers/Bnpl.controller";

const router = Router();

router.post(
  "/merso-buy-item",
  verifyJWT,
  requireCompany,
  requireBodyParams("itemId", "itemPrice", "userAddress"),
  (req, res, next) => {
    void BnplController.mersoBuyItem(req, res).catch(next);
  }
);

router.post(
  "/merso-bnpl-prefund-wsol-wrap",
  verifyJWT,
  requireCompany,
  requireBodyParams("itemPrice", "userAddress"),
  (req, res, next) => {
    void BnplController.mersoBnplPrefundWsolWrap(req, res).catch(next);
  }
);

router.post(
  "/merso-bnpl-confirm",
  verifyJWT,
  requireCompany,
  requireBodyParams("loanId", "signature"),
  (req, res, next) => {
    void BnplController.mersoBnplConfirm(req, res).catch(next);
  }
);

router.post(
  "/merso-upfront-confirm",
  verifyJWT,
  requireCompany,
  requireBodyParams("itemSaleId", "signature"),
  (req, res, next) => {
    void BnplController.mersoUpfrontConfirm(req, res).catch(next);
  }
);

export default router;

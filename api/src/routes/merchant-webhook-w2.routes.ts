import { Router } from "express";
import { verifyJWT, requireCompany } from "../middleware/auth.middleware";
import { MerchantWebhookW2SettingsController } from "../controllers/MerchantWebhookW2Settings.controller";

const router = Router();

router.post("/set-webhook-url", verifyJWT, requireCompany, (req, res, next) => {
  void MerchantWebhookW2SettingsController.setWebhookUrl(req, res).catch(next);
});

export default router;

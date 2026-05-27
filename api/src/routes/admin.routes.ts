import { Router } from "express";
import { verifyJWT } from "../middleware/auth.middleware";
import { AdminController } from "../controllers/Admin.controller";

const router = Router();

router.use(verifyJWT);

router.get("/get-master-status", (req, res, next) => {
  void AdminController.getMasterStatus(req, res).catch(next);
});

export default router;

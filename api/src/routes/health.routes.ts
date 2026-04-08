import { Router } from "express";

const router = Router();

const healthPayload = {
  success: true,
  message: "Merso RWA API is running",
  service: "rwa-protocol-api",
} as const;

router.get("/health", (_req, res) => {
  res.status(200).json(healthPayload);
});

router.get("/ping", (_req, res) => {
  res.status(200).json({ success: true, message: "pong", service: "rwa-protocol-api" });
});

export default router;

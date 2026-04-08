import { Router } from "express";

const router = Router();

const healthPayload = {
  success: true,
  message: "Merso RWA API is running",
  service: "merso-rwa-api",
} as const;

router.get("/health", (_req, res) => {
  res.status(200).json(healthPayload);
});

router.get("/ping", (_req, res) => {
  res.status(200).json({ success: true, message: "pong", service: "merso-rwa-api" });
});

export default router;

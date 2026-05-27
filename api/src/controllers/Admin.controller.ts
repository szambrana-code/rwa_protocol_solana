import type { Request, Response } from "express";
import { SolanaService } from "../services/Solana.service";
import { logger } from "../utils/logger";

export class AdminController {
  /** GET /get-master-status — lectura on-chain; la red es la del RPC (`ANCHOR_PROVIDER_URL`). */
  static async getMasterStatus(_req: Request, res: Response): Promise<void> {
    try {
      const masterState = await SolanaService.getMasterState();
      res.json({
        success: true,
        status: masterState.isActive,
        data: {
          status: masterState.isActive,
          authority: masterState.authority,
          upgradeAuthority: masterState.upgradeAuthority,
          version: masterState.version,
          ...(masterState.rolesState != null && { rolesState: masterState.rolesState }),
          ...(masterState.owner != null && { owner: masterState.owner }),
        },
      });
    } catch (error: unknown) {
      logger.error(
        "Error in getMasterStatus",
        error instanceof Error ? error : new Error(String(error))
      );
      res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : "Failed to get master status",
      });
    }
  }
}

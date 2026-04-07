import { Router } from 'express';
import { HeliusWebhookService } from '../services/HeliusWebhook.service';
import { logger } from '../utils/logger';

const router = Router();

router.post('/helius-webhook', (req, res, next) => {
  void (async () => {
    const auth = req.get('authorization') ?? req.get('x-webhook-secret');
    if (!HeliusWebhookService.verifyRequest(auth ?? undefined)) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    try {
      const { reconciled } = await HeliusWebhookService.processPayload(req.body);
      res.json({ success: true, reconciled });
    } catch (e) {
      logger.error('helius-webhook', e instanceof Error ? e : new Error(String(e)));
      next(e);
    }
  })();
});

export default router;

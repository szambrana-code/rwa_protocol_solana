import { Router } from 'express';
import { HttpError } from '../middleware/errorHandler';
import { requireBodyParams } from '../middleware/requireParams';
import { authCompany } from '../utils/auth';
import { logger } from '../utils/logger';

const router = Router();

router.post('/auth', requireBodyParams('company_id', 'api_key'), async (req, res) => {
  const { company_id, api_key } = req.body as { company_id: string; api_key: string };
  try {
    const authResult = await authCompany({ company_id, api_key });
    res.json({ success: true, authResult });
  } catch (err) {
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({ error: 'Failed to authenticate company.' });
      return;
    }
    logger.error(
      'Error authenticating company',
      err instanceof Error ? err : new Error(String(err)),
      {
        event_type: 'auth_error',
        company_id,
      }
    );
    res.status(401).json({ error: 'Failed to authenticate company.' });
  }
});

export default router;

import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  getEmailStatus,
  connectEmailAccount,
  disconnectEmailAccount,
  sendEmailMessage
} from '../services/emailService.js';

const router = Router();

router.use(requireAuth);

router.get('/status', (_req, res) => {
  res.json(getEmailStatus());
});

router.post('/connect', async (req, res) => {
  try {
    const status = await connectEmailAccount(req.body || {});
    res.json(status);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Failed to connect email.' });
  }
});

router.post('/disconnect', (_req, res) => {
  res.json(disconnectEmailAccount());
});

router.post('/send', async (req, res) => {
  try {
    const result = await sendEmailMessage(req.body || {});
    res.json(result);
  } catch (err) {
    const msg = err.message || 'Failed to send email.';
    const code = /not connected/i.test(msg) ? 409 : 400;
    res.status(code).json({ error: msg });
  }
});

export default router;

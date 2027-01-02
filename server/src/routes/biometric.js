import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  fetchBiometricDeviceLogs,
  fetchBiometricDeviceUsers,
  getBiometricSdkStatus,
  pushBiometricLogsToVps,
  testBiometricDevice
} from '../services/biometricService.js';

const router = Router();

router.get('/sdk-status', requireAuth, (_req, res) => {
  res.json(getBiometricSdkStatus());
});

router.post('/test', requireAuth, async (req, res) => {
  try {
    const result = await testBiometricDevice(req.body || {});
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ ok: false, error: err.message });
  }
});

router.post('/sync-logs', requireAuth, async (req, res) => {
  try {
    const result = await fetchBiometricDeviceLogs(req.body || {});
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ ok: false, error: err.message });
  }
});

router.post('/users', requireAuth, async (req, res) => {
  try {
    const result = await fetchBiometricDeviceUsers(req.body || {});
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ ok: false, error: err.message });
  }
});

router.post('/push-logs', requireAuth, async (req, res) => {
  try {
    const result = await pushBiometricLogsToVps(req.body || {});
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ ok: false, error: err.message });
  }
});

export default router;

import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  fetchBiometricDeviceLogs,
  fetchBiometricDeviceUsers,
  getBiometricDashboardStats,
  getBiometricErrorLogs,
  getBiometricSdkStatus,
  pushBiometricLogsToVps,
  queueHistoricalSync,
  restartBiometricBackgroundWorker,
  testBiometricDevice
} from '../services/biometricService.js';

const router = Router();

router.get('/sdk-status', requireAuth, (_req, res) => {
  res.json(getBiometricSdkStatus());
});

router.get('/dashboard', requireAuth, async (_req, res) => {
  try {
    res.json(await getBiometricDashboardStats());
  } catch (err) {
    res.status(err.statusCode || 500).json({ ok: false, error: err.message });
  }
});

router.get('/error-logs', requireAuth, async (_req, res) => {
  try {
    res.json(await getBiometricErrorLogs());
  } catch (err) {
    res.status(err.statusCode || 500).json({ ok: false, error: err.message });
  }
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

router.post('/historical-sync', requireAuth, async (req, res) => {
  try {
    res.json(await queueHistoricalSync(req.body || {}));
  } catch (err) {
    res.status(err.statusCode || 500).json({ ok: false, error: err.message });
  }
});

router.post('/restart-worker', requireAuth, (req, res) => {
  if (req.user?.role !== 'Admin') {
    return res.status(403).json({ ok: false, error: 'Only Administrators can restart the biometric integration service.' });
  }
  const worker = restartBiometricBackgroundWorker(req.body?.intervalSeconds || 60);
  res.json({ ok: true, worker });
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

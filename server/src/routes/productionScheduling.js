import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { pool } from '../db/pool.js';
import {
  confirmManualReschedule,
  createOrUpdatePlan,
  getDashboardSummary,
  getMachineSchedules,
  hasProductionPermission,
  previewReschedule,
  prioritizeLotRemaining,
  processBprEvent,
  recalculateMachine,
  withMachineTransaction
} from '../services/productionSchedulingService.js';
import { mergeSchedulingSettings } from '../../../src/utils/schedulingEngine.js';

const router = Router();

const requirePerm = (action) => (req, res, next) => {
  if (!hasProductionPermission(req.user, action)) {
    return res.status(403).json({ error: `Permission denied for action: ${action}` });
  }
  return next();
};

const handleErr = (res, err) => {
  const status = err?.statusCode || 500;
  return res.status(status).json({
    error: err?.message || 'Internal scheduling error.',
    conflicts: err?.conflicts || undefined
  });
};

router.get('/dashboard', requireAuth, requirePerm('view'), async (_req, res) => {
  try {
    res.json(await getDashboardSummary());
  } catch (err) {
    handleErr(res, err);
  }
});

router.get('/schedules', requireAuth, requirePerm('view'), async (req, res) => {
  try {
    res.json(await getMachineSchedules(req.query.machineId || ''));
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/plans', requireAuth, requirePerm('create'), async (req, res) => {
  try {
    res.status(201).json(await createOrUpdatePlan({ payload: req.body || {}, user: req.user }));
  } catch (err) {
    handleErr(res, err);
  }
});

router.put('/plans/:id', requireAuth, requirePerm('edit'), async (req, res) => {
  try {
    res.json(await createOrUpdatePlan({ id: req.params.id, payload: req.body || {}, user: req.user }));
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/preview', requireAuth, requirePerm('reschedule'), async (req, res) => {
  try {
    res.json(await previewReschedule(req.body || {}));
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/reschedule', requireAuth, requirePerm('reschedule'), async (req, res) => {
  try {
    res.json(await confirmManualReschedule({ ...(req.body || {}), user: req.user }));
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/recalculate', requireAuth, requirePerm('reschedule'), async (req, res) => {
  try {
    const { machineId } = req.body || {};
    if (!machineId) return res.status(400).json({ error: 'machineId is required.' });
    res.json(await recalculateMachine({ machineId, user: req.user }));
  } catch (err) {
    handleErr(res, err);
  }
});

router.patch('/plans/:id/priority', requireAuth, requirePerm('priority'), async (req, res) => {
  try {
    const { priorityLevel, reason } = req.body || {};
    res.json(await confirmManualReschedule({
      planId: req.params.id,
      patch: { priorityLevel },
      reason: reason || `Priority changed to ${priorityLevel}`,
      user: req.user
    }));
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/plans/:id/prioritize-lot', requireAuth, requirePerm('priority'), async (req, res) => {
  try {
    res.json(await prioritizeLotRemaining({
      planId: req.params.id,
      ...(req.body || {}),
      user: req.user
    }));
  } catch (err) {
    handleErr(res, err);
  }
});

router.patch('/plans/:id/lock', requireAuth, requirePerm('lock'), async (req, res) => {
  try {
    const { isLocked, lockReason } = req.body || {};
    res.json(await createOrUpdatePlan({
      id: req.params.id,
      payload: {
        isLocked: Boolean(isLocked),
        lockReason: lockReason || '',
        lockedBy: isLocked ? (req.user?.username || 'User') : null,
        lockedAt: isLocked ? new Date().toISOString() : null
      },
      user: req.user
    }));
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/bpr-event', requireAuth, async (req, res) => {
  try {
    res.json(await processBprEvent({ ...(req.body || {}), user: req.user }));
  } catch (err) {
    handleErr(res, err);
  }
});

router.get('/history', requireAuth, requirePerm('history'), async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT data FROM erp_state WHERE id = 1');
    const history = rows[0]?.data?.productionReschedulingHistory || [];
    const planId = req.query.planId;
    res.json(planId ? history.filter((h) => h.planId === planId) : history);
  } catch (err) {
    handleErr(res, err);
  }
});

router.get('/machines', requireAuth, requirePerm('view'), async (_req, res) => {
  try {
    const { rows } = await pool.query('SELECT data FROM erp_state WHERE id = 1');
    const data = rows[0]?.data || {};
    res.json({ machines: data.machines || [], downtimes: data.machineDowntimes || [] });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/machines', requireAuth, requirePerm('settings'), async (req, res) => {
  try {
    const result = await withMachineTransaction([], async (client) => {
      const { rows } = await client.query('SELECT data FROM erp_state WHERE id = 1 FOR UPDATE');
      const state = rows[0]?.data || {};
      const machine = {
        id: req.body?.id || `mach-${Date.now()}`,
        code: req.body?.code || `M-${String((state.machines || []).length + 1).padStart(2, '0')}`,
        name: req.body?.name || 'New Machine',
        status: req.body?.status || 'Available',
        cleaningMinutes: Number(req.body?.cleaningMinutes) || 0,
        setupMinutes: Number(req.body?.setupMinutes) || 0,
        changeoverMinutes: Number(req.body?.changeoverMinutes) || 0,
        supportedProducts: Array.isArray(req.body?.supportedProducts) ? req.body.supportedProducts : [],
        active: req.body?.active !== false,
        notes: req.body?.notes || ''
      };
      const machines = [...(state.machines || []).filter((m) => m.id !== machine.id), machine];
      const next = { ...state, machines };
      await client.query('UPDATE erp_state SET data = $1, updated_at = NOW() WHERE id = 1', [JSON.stringify(next)]);
      return machine;
    });
    res.status(201).json(result);
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/downtimes', requireAuth, requirePerm('settings'), async (req, res) => {
  try {
    const { machineId } = req.body || {};
    if (!machineId) return res.status(400).json({ error: 'machineId is required.' });
    const dt = await withMachineTransaction([machineId], async (client) => {
      const { rows } = await client.query('SELECT data FROM erp_state WHERE id = 1 FOR UPDATE');
      const state = rows[0]?.data || {};
      const entry = {
        id: `dt-${Date.now()}`,
        machineId,
        kind: req.body?.kind || 'maintenance',
        startAt: req.body?.startAt,
        endAt: req.body?.endAt,
        reason: req.body?.reason || 'Scheduled maintenance',
        active: true,
        createdBy: req.user?.username || 'User',
        createdAt: new Date().toISOString()
      };
      const machineDowntimes = [entry, ...(state.machineDowntimes || [])];
      const next = { ...state, machineDowntimes };
      await client.query('UPDATE erp_state SET data = $1, updated_at = NOW() WHERE id = 1', [JSON.stringify(next)]);
      return entry;
    });
    res.status(201).json(dt);
  } catch (err) {
    handleErr(res, err);
  }
});

router.get('/notifications', requireAuth, requirePerm('view'), async (_req, res) => {
  try {
    const { rows } = await pool.query('SELECT data FROM erp_state WHERE id = 1');
    res.json(rows[0]?.data?.productionNotifications || []);
  } catch (err) {
    handleErr(res, err);
  }
});

router.patch('/notifications/:id/read', requireAuth, async (req, res) => {
  try {
    await withMachineTransaction([], async (client) => {
      const { rows } = await client.query('SELECT data FROM erp_state WHERE id = 1 FOR UPDATE');
      const state = rows[0]?.data || {};
      const notifications = (state.productionNotifications || []).map((n) =>
        n.id === req.params.id ? { ...n, isRead: true } : n
      );
      await client.query('UPDATE erp_state SET data = $1, updated_at = NOW() WHERE id = 1', [
        JSON.stringify({ ...state, productionNotifications: notifications })
      ]);
    });
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err);
  }
});

router.get('/settings', requireAuth, requirePerm('view'), async (_req, res) => {
  try {
    const { rows } = await pool.query('SELECT data FROM erp_state WHERE id = 1');
    res.json(mergeSchedulingSettings(rows[0]?.data?.settings?.productionScheduling));
  } catch (err) {
    handleErr(res, err);
  }
});

router.put('/settings', requireAuth, requirePerm('settings'), async (req, res) => {
  try {
    const updated = await withMachineTransaction([], async (client) => {
      const { rows } = await client.query('SELECT data FROM erp_state WHERE id = 1 FOR UPDATE');
      const state = rows[0]?.data || {};
      const nextCfg = mergeSchedulingSettings({ ...(state.settings?.productionScheduling || {}), ...(req.body || {}) });
      const nextState = {
        ...state,
        settings: { ...(state.settings || {}), productionScheduling: nextCfg }
      };
      await client.query('UPDATE erp_state SET data = $1, updated_at = NOW() WHERE id = 1', [JSON.stringify(nextState)]);
      return nextCfg;
    });
    res.json(updated);
  } catch (err) {
    handleErr(res, err);
  }
});

export default router;

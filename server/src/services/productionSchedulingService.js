import crypto from 'crypto';
import { pool } from '../db/pool.js';
import {
  DEFAULT_SCHEDULING_SETTINGS,
  DEFAULT_TIMEZONE,
  computeDashboardStats,
  computePlanDelaysAndVariances,
  durationFromHoursMinutes,
  isValidStatusTransition,
  mergeNotifications,
  mergeSchedulingSettings,
  normalizePlanForEngine,
  normalizePlanStatus,
  normalizePriority,
  parseDateTimeInTz,
  previewManualPlanChange,
  prioritizeLotRemainingBatches,
  processBprLifecycleEvent,
  recalculateMachineQueue,
  syncLegacyTimingFields,
  toIsoInTz,
  validateMachineCompatibility
} from '../../../src/utils/schedulingEngine.js';

export const PRODUCTION_PERMISSION_KEYS = [
  'pp:view',
  'pp:create',
  'pp:edit',
  'pp:priority',
  'pp:reschedule',
  'pp:lock',
  'pp:bprCorrection',
  'pp:history',
  'pp:settings',
  'pp:export'
];

export function hasProductionPermission(user, action) {
  if (!user) return false;
  if (user.role === 'Admin') return true;
  const perms = Array.isArray(user.permissions) ? user.permissions : [];
  if (!perms.includes('/production-planning')) return false;
  const fine = Array.isArray(user.productionPermissions) ? user.productionPermissions : null;
  if (!fine || fine.length === 0) {
    // Legacy Staff with module access: allow view/export/history, restrict Admin-only mutations unless granted
    return action === 'view' || action === 'export' || action === 'history';
  }
  return fine.includes(`pp:${action}`);
}

function lockKeyFromMachineId(machineId) {
  const hash = crypto.createHash('sha256').update(`pp_machine:${machineId || 'global'}`).digest();
  // Read signed 32-bit int for pg_advisory_xact_lock(int, int)
  return [hash.readInt32BE(0), hash.readInt32BE(4)];
}

/**
 * Execute a callback inside a PostgreSQL transaction with deterministic machine-wise advisory locks
 * and automatic retry on transient deadlock/serialization errors.
 */
export async function withMachineTransaction(machineIds = [], fn, { maxRetries = 3 } = {}) {
  const sortedIds = [...new Set((machineIds || []).filter(Boolean).map(String))].sort();
  if (sortedIds.length === 0) sortedIds.push('global');

  let attempt = 0;
  while (true) {
    attempt += 1;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const mId of sortedIds) {
        const [k1, k2] = lockKeyFromMachineId(mId);
        await client.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);
      }
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      const transient = err?.code === '40001' || err?.code === '40P01';
      if (transient && attempt < maxRetries) {
        continue;
      }
      throw err;
    } finally {
      client.release();
    }
  }
}

async function loadStateInTx(client) {
  const { rows } = await client.query('SELECT data FROM erp_state WHERE id = 1 FOR UPDATE');
  return rows[0]?.data || {};
}

async function saveStateInTx(client, state) {
  await client.query(
    `INSERT INTO erp_state (id, data, updated_at)
     VALUES (1, $1, NOW())
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
    [JSON.stringify(state)]
  );
}

async function appendHistoryInTx(client, entries = []) {
  for (const h of entries) {
    await client.query(
      `INSERT INTO production_rescheduling_history (
         history_id, event_id, plan_id, batch_no, machine_id,
         original_start_at, original_end_at, previous_revised_start_at, previous_revised_end_at,
         new_revised_start_at, new_revised_end_at, previous_duration_minutes, new_duration_minutes,
         previous_sequence, new_sequence, delay_minutes, reason, triggering_event,
         bpr_id, bpr_no, affected_plan_ids, updated_by_type, user_id, username, created_at
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25
       ) ON CONFLICT (history_id) DO NOTHING`,
      [
        h.historyId, h.eventId, h.planId, h.batchNo || '', h.machineId || null,
        h.originalStartAt || null, h.originalEndAt || null,
        h.previousRevisedStartAt || null, h.previousRevisedEndAt || null,
        h.newRevisedStartAt || null, h.newRevisedEndAt || null,
        h.previousDurationMinutes ?? null, h.newDurationMinutes ?? null,
        h.previousSequence ?? null, h.newSequence ?? null,
        h.delayMinutes ?? null, h.reason || '', h.triggeringEvent || 'MANUAL',
        h.bprId || null, h.bprNo || null, JSON.stringify(h.affectedPlanIds || []),
        h.updatedByType || 'System', h.userId ? String(h.userId) : null, h.username || 'System',
        h.createdAt || new Date().toISOString()
      ]
    );
  }
}

async function persistNotificationsInTx(client, notifications = []) {
  for (const n of notifications) {
    await client.query(
      `INSERT INTO production_notifications (
         id, event_key, type, severity, title, message, plan_id, machine_id, bpr_id, bpr_no, is_read, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (event_key) DO NOTHING`,
      [
        n.id, n.eventKey, n.type, n.severity || 'info', n.title, n.message,
        n.planId || null, n.machineId || null, n.bprId || null, n.bprNo || null,
        Boolean(n.isRead), n.createdAt || new Date().toISOString()
      ]
    );
  }
}

export async function getDashboardSummary() {
  const { rows } = await pool.query('SELECT data FROM erp_state WHERE id = 1');
  const state = rows[0]?.data || {};
  return computeDashboardStats({
    plans: state.productionPlans || [],
    machines: state.machines || [],
    machineDowntimes: state.machineDowntimes || [],
    settings: state.settings?.productionScheduling || DEFAULT_SCHEDULING_SETTINGS
  });
}

export async function getMachineSchedules(machineId = '') {
  const { rows } = await pool.query('SELECT data FROM erp_state WHERE id = 1');
  const state = rows[0]?.data || {};
  const settings = mergeSchedulingSettings(state.settings?.productionScheduling);
  const machines = state.machines || [];
  const plans = (state.productionPlans || [])
    .filter((p) => !p.isDeleted && (!machineId || p.machineId === machineId))
    .map((p) => normalizePlanForEngine(p, machines, settings));

  return { machines, plans, downtimes: state.machineDowntimes || [], settings };
}

export async function createOrUpdatePlan({ id = null, payload = {}, user = null }) {
  const targetMachineId = payload.machineId || null;
  const result = await withMachineTransaction([targetMachineId], async (client) => {
    const state = await loadStateInTx(client);
    const settings = mergeSchedulingSettings(state.settings?.productionScheduling);
    const tz = settings.timezone || DEFAULT_TIMEZONE;
    const machines = state.machines || [];
    const downtimes = state.machineDowntimes || [];
    const allPlans = [...(state.productionPlans || [])];
    const nowIso = toIsoInTz(Date.now(), tz) || new Date().toISOString();

    const existingIdx = id ? allPlans.findIndex((p) => p.id === id) : -1;
    const existing = existingIdx >= 0 ? allPlans[existingIdx] : null;

    if (id && !existing) {
      const err = new Error('Production plan not found.');
      err.statusCode = 404;
      throw err;
    }

    if (existing && payload.expectedVersion != null && Number(payload.expectedVersion) !== Number(existing.schedulingVersion || 1)) {
      const err = new Error('Schedule was modified by another user. Please refresh and try again.');
      err.statusCode = 409;
      throw err;
    }

    if (existing && payload.status && !isValidStatusTransition(existing.status, payload.status)) {
      const err = new Error(`Invalid status transition from ${existing.status} to ${payload.status}.`);
      err.statusCode = 400;
      throw err;
    }

    const machine = machines.find((m) => m.id === (payload.machineId ?? existing?.machineId));
    const compat = validateMachineCompatibility({ ...existing, ...payload }, machine);
    if (!compat.ok) {
      const err = new Error(compat.reason);
      err.statusCode = 409;
      throw err;
    }

    const durMin = payload.revisedDurationMinutes != null
      ? Math.max(0, Math.round(Number(payload.revisedDurationMinutes) || 0))
      : durationFromHoursMinutes(payload.estimatedHours ?? existing?.estimatedHours, payload.estimatedMinutes ?? existing?.estimatedMinutes);

    const startMs = parseDateTimeInTz(payload.revisedStartAt || payload.startDate || existing?.startDate, payload.startTime ?? existing?.startTime, tz);
    const endMs = startMs != null && durMin > 0 ? startMs + durMin * 60000 : parseDateTimeInTz(payload.revisedEndAt || payload.endDate || existing?.endDate, payload.endTime ?? existing?.endTime, tz);

    const isNew = !existing;
    const planNo = existing?.planNo || payload.planNo || `PP-${String(state.settings?.serials?.PP || (allPlans.length + 1)).padStart(4, '0')}`;
    const hasInitialTimings = startMs != null && endMs != null;

    let saved = syncLegacyTimingFields({
      ...(existing || {}),
      ...payload,
      id: existing?.id || payload.id || Date.now().toString(),
      planNo,
      machineId: machine?.id || payload.machineId || existing?.machineId || '',
      machineName: machine?.name || payload.machineName || existing?.machineName || '',
      priorityLevel: normalizePriority(payload.priorityLevel ?? existing?.priorityLevel),
      revisedStartAt: startMs != null ? toIsoInTz(startMs, tz) : existing?.revisedStartAt || null,
      revisedEndAt: endMs != null ? toIsoInTz(endMs, tz) : existing?.revisedEndAt || null,
      revisedDurationMinutes: durMin,
      originalStartAt: existing?.originalStartAt || (isNew && hasInitialTimings ? toIsoInTz(startMs, tz) : null),
      originalEndAt: existing?.originalEndAt || (isNew && hasInitialTimings ? toIsoInTz(endMs, tz) : null),
      originalDurationMinutes: existing?.originalDurationMinutes ?? (isNew && hasInitialTimings ? durMin : null),
      originalMachineId: existing?.originalMachineId || (isNew && machine?.id ? machine.id : null),
      baselineStatus: existing?.baselineStatus || (hasInitialTimings ? 'valid' : 'unavailable'),
      schedulingVersion: (Number(existing?.schedulingVersion) || 1) + 1,
      createdAt: existing?.createdAt || nowIso,
      createdBy: existing?.createdBy || user?.username || 'System',
      updatedAt: nowIso,
      updatedBy: user?.username || 'System'
    }, tz);
    saved = { ...saved, ...computePlanDelaysAndVariances(saved, tz) };

    let nextPlans = existingIdx >= 0
      ? allPlans.map((p, idx) => (idx === existingIdx ? saved : p))
      : [...allPlans, saved];

    let historyEntries = [];
    let notifications = [];

    if (saved.machineId && settings.autoRescheduleEnabled !== false) {
      const recalc = recalculateMachineQueue({
        machineId: saved.machineId,
        plans: nextPlans,
        machines,
        machineDowntimes: downtimes,
        settings,
        triggeringEvent: isNew ? 'PLAN_CREATED' : 'PLAN_UPDATED',
        reason: payload.reschedulingReason || (isNew ? 'Initial automatic scheduling' : 'Pending plan updated'),
        updatedByType: 'User',
        userId: user?.userId,
        username: user?.username || 'User',
        anchorPlanId: saved.id
      });
      nextPlans = recalc.plans;
      historyEntries = recalc.historyEntries;
      notifications = recalc.notifications;
    }

    const nextSerials = isNew
      ? { ...(state.settings?.serials || {}), PP: (Number(state.settings?.serials?.PP) || 1) + 1 }
      : (state.settings?.serials || {});

    const nextState = {
      ...state,
      productionPlans: nextPlans,
      productionReschedulingHistory: [...historyEntries, ...(state.productionReschedulingHistory || [])].slice(0, 2000),
      productionNotifications: mergeNotifications(state.productionNotifications, notifications),
      settings: { ...(state.settings || {}), serials: nextSerials }
    };

    await saveStateInTx(client, nextState);
    await appendHistoryInTx(client, historyEntries);
    await persistNotificationsInTx(client, notifications);

    return {
      plan: nextPlans.find((p) => p.id === saved.id) || saved,
      plans: nextPlans,
      historyEntries,
      notifications
    };
  });

  return result;
}

export async function previewReschedule({ planId, patch }) {
  const { rows } = await pool.query('SELECT data FROM erp_state WHERE id = 1');
  const state = rows[0]?.data || {};
  return previewManualPlanChange({
    planId,
    patch,
    plans: state.productionPlans || [],
    machines: state.machines || [],
    machineDowntimes: state.machineDowntimes || [],
    settings: state.settings?.productionScheduling || DEFAULT_SCHEDULING_SETTINGS
  });
}

export async function confirmManualReschedule({ planId, patch, reason, user }) {
  if (!String(reason || '').trim()) {
    const err = new Error('A rescheduling reason is required for manual schedule changes.');
    err.statusCode = 400;
    throw err;
  }

  const { rows: preRows } = await pool.query('SELECT data FROM erp_state WHERE id = 1');
  const preState = preRows[0]?.data || {};
  const existingPlan = (preState.productionPlans || []).find((p) => p.id === planId);
  const lockMachines = [existingPlan?.machineId, patch?.machineId].filter(Boolean);

  return withMachineTransaction(lockMachines, async (client) => {
    const state = await loadStateInTx(client);
    const settings = mergeSchedulingSettings(state.settings?.productionScheduling);
    const preview = previewManualPlanChange({
      planId,
      patch: { ...patch, reason },
      plans: state.productionPlans || [],
      machines: state.machines || [],
      machineDowntimes: state.machineDowntimes || [],
      settings
    });

    if (!preview.valid) {
      const err = new Error(preview.conflicts?.[0]?.reason || 'Scheduling conflict detected.');
      err.statusCode = 409;
      err.conflicts = preview.conflicts;
      throw err;
    }

    const tz = settings.timezone || DEFAULT_TIMEZONE;
    const nowIso = toIsoInTz(Date.now(), tz) || new Date().toISOString();
    const prevPlan = (state.productionPlans || []).find((p) => p.id === planId);
    const nextPlan = preview.previewPlans.find((p) => p.id === planId);
    const eventId = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const historyEntry = {
      historyId: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      eventId,
      planId,
      batchNo: nextPlan?.batchNo || '',
      machineId: nextPlan?.machineId || null,
      originalStartAt: nextPlan?.originalStartAt || null,
      originalEndAt: nextPlan?.originalEndAt || null,
      previousRevisedStartAt: prevPlan?.revisedStartAt || null,
      previousRevisedEndAt: prevPlan?.revisedEndAt || null,
      newRevisedStartAt: nextPlan?.revisedStartAt || null,
      newRevisedEndAt: nextPlan?.revisedEndAt || null,
      previousDurationMinutes: prevPlan?.revisedDurationMinutes ?? null,
      newDurationMinutes: nextPlan?.revisedDurationMinutes ?? null,
      previousSequence: prevPlan?.revisedSequence ?? null,
      newSequence: nextPlan?.revisedSequence ?? null,
      delayMinutes: nextPlan?.pendingStartVarianceMinutes ?? 0,
      reason: String(reason).trim(),
      triggeringEvent: 'MANUAL_RESCHEDULE',
      bprId: nextPlan?.bprId || null,
      bprNo: nextPlan?.bprNo || null,
      affectedPlanIds: [planId, ...preview.affectedPlans.map((a) => a.planId)],
      updatedByType: 'User',
      userId: user?.userId || null,
      username: user?.username || 'User',
      createdAt: nowIso
    };

    const nextState = {
      ...state,
      productionPlans: preview.previewPlans,
      productionReschedulingHistory: [historyEntry, ...(state.productionReschedulingHistory || [])].slice(0, 2000)
    };

    await saveStateInTx(client, nextState);
    await appendHistoryInTx(client, [historyEntry]);

    return {
      plan: nextPlan,
      plans: preview.previewPlans,
      affectedPlans: preview.affectedPlans,
      historyEntry
    };
  });
}

export async function processBprEvent({ eventType, eventKey, bpr, user }) {
  const { rows: preRows } = await pool.query('SELECT data FROM erp_state WHERE id = 1');
  const preState = preRows[0]?.data || {};
  const linked = (preState.productionPlans || []).find(
    (p) => !p.isDeleted && ((bpr?.productionPlanId && p.id === bpr.productionPlanId) || (bpr?.id && p.bprId === bpr.id))
  );

  return withMachineTransaction([linked?.machineId], async (client) => {
    const state = await loadStateInTx(client);
    const result = processBprLifecycleEvent({
      eventType,
      eventKey,
      bpr,
      plans: state.productionPlans || [],
      machines: state.machines || [],
      machineDowntimes: state.machineDowntimes || [],
      materialReceipts: state.materialReceipts || [],
      parties: state.parties || [],
      processedBprEvents: state.processedBprEvents || [],
      settings: state.settings?.productionScheduling || DEFAULT_SCHEDULING_SETTINGS,
      username: user?.username || 'System',
      userId: user?.userId || null
    });

    if (result.duplicate) {
      return { duplicate: true, plans: state.productionPlans || [] };
    }

    const nextState = {
      ...state,
      productionPlans: result.plans,
      productionReschedulingHistory: [...result.historyEntries, ...(state.productionReschedulingHistory || [])].slice(0, 2000),
      productionNotifications: mergeNotifications(state.productionNotifications, result.notifications),
      processedBprEvents: result.processedBprEvents
    };

    await saveStateInTx(client, nextState);
    await appendHistoryInTx(client, result.historyEntries);
    await persistNotificationsInTx(client, result.notifications);
    await client.query(
      `INSERT INTO bpr_event_log (event_key, bpr_id, bpr_no, event_type, payload)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (event_key) DO NOTHING`,
      [eventKey || `${bpr?.id}:${eventType}`, String(bpr?.id || ''), bpr?.bprNo || '', eventType, JSON.stringify(bpr || {})]
    );

    return {
      duplicate: false,
      plans: result.plans,
      historyEntries: result.historyEntries,
      notifications: result.notifications
    };
  });
}

export async function recalculateMachine({ machineId, user }) {
  return withMachineTransaction([machineId], async (client) => {
    const state = await loadStateInTx(client);
    const res = recalculateMachineQueue({
      machineId,
      plans: state.productionPlans || [],
      machines: state.machines || [],
      machineDowntimes: state.machineDowntimes || [],
      settings: state.settings?.productionScheduling || DEFAULT_SCHEDULING_SETTINGS,
      triggeringEvent: 'MANUAL_RECALCULATE',
      reason: 'Manual schedule recalculation',
      updatedByType: 'User',
      userId: user?.userId || null,
      username: user?.username || 'User'
    });

    const nextState = {
      ...state,
      productionPlans: res.plans,
      productionReschedulingHistory: [...res.historyEntries, ...(state.productionReschedulingHistory || [])].slice(0, 2000),
      productionNotifications: mergeNotifications(state.productionNotifications, res.notifications)
    };

    await saveStateInTx(client, nextState);
    await appendHistoryInTx(client, res.historyEntries);
    await persistNotificationsInTx(client, res.notifications);
    return res;
  });
}

export async function prioritizeLotRemaining({ planId, receiptId, lotNo, productName, partyId, customer, user }) {
  return withMachineTransaction([], async (client) => {
    const state = await loadStateInTx(client);
    const res = prioritizeLotRemainingBatches({
      planId,
      receiptId,
      lotNo,
      productName,
      partyId,
      customer,
      plans: state.productionPlans || [],
      machines: state.machines || [],
      machineDowntimes: state.machineDowntimes || [],
      settings: state.settings?.productionScheduling || DEFAULT_SCHEDULING_SETTINGS,
      username: user?.username || 'User',
      userId: user?.userId || null
    });

    const nextState = {
      ...state,
      productionPlans: res.plans,
      productionReschedulingHistory: [...res.historyEntries, ...(state.productionReschedulingHistory || [])].slice(0, 2000),
      productionNotifications: mergeNotifications(state.productionNotifications, res.notifications)
    };

    await saveStateInTx(client, nextState);
    await appendHistoryInTx(client, res.historyEntries);
    await persistNotificationsInTx(client, res.notifications);
    return res;
  });
}

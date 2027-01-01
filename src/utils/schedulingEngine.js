/**
 * Centralized 24-Hour Machine-Wise Production Scheduling Engine
 * Pure ES module shared by backend (Node.js) and frontend (React/Vite).
 *
 * Handles:
 * - Continuous 24-hour datetime arithmetic in configured IANA timezone (default Asia/Kolkata)
 * - Midnight, month-end, year-end, financial-year, and leap-year crossovers
 * - Machine-wise independent queues with overlap prevention
 * - Running, completed, and locked slot protection
 * - Machine downtime (breakdown / maintenance / unavailability) & changeover/cleaning/setup
 * - Priority-based deterministic sequencing (Urgent > High > Normal > Low)
 * - Original, Revised, and Actual planning separation
 * - Independent delay & variance calculations (no repeated delay accumulation)
 * - Idempotent BPR lifecycle & out-of-sequence execution handling
 * - Append-only rescheduling audit history & deduplicated smart notifications
 */

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export const PRIORITY_ORDER = {
  Urgent: 1,
  'Super Urgent': 1,
  High: 2,
  Normal: 3,
  Low: 4
};

export const CANONICAL_STATUSES = [
  'Pending',
  'Scheduled',
  'BPR Generated',
  'In Process',
  'On Hold',
  'Completed',
  'Cancelled'
];

export const VALID_STATUS_TRANSITIONS = {
  Pending: ['Pending', 'Scheduled', 'BPR Generated', 'In Process', 'On Hold', 'Completed', 'Cancelled'],
  Scheduled: ['Scheduled', 'Pending', 'BPR Generated', 'In Process', 'On Hold', 'Completed', 'Cancelled'],
  'BPR Generated': ['BPR Generated', 'Pending', 'Scheduled', 'In Process', 'On Hold', 'Completed', 'Cancelled'],
  'In Process': ['In Process', 'On Hold', 'Completed'],
  'On Hold': ['On Hold', 'Pending', 'Scheduled', 'BPR Generated', 'In Process', 'Cancelled'],
  Completed: ['Completed'],
  Cancelled: ['Cancelled', 'Pending']
};

export const DEFAULT_SCHEDULING_SETTINGS = {
  autoRescheduleEnabled: true,
  continuous24h: true,
  priorityScheduling: true,
  earlyCompletionAdjustment: true,
  lockedSlotProtection: true,
  bprGenerationStartsProduction: false,
  respectMachineAvailability: true,
  defaultCleaningMinutes: 0,
  defaultSetupMinutes: 0,
  defaultChangeoverMinutes: 0,
  timezone: DEFAULT_TIMEZONE,
  notificationThresholds: {
    startDelayMinutes: 15,
    completionDelayMinutes: 15,
    upcomingStartMinutes: 30,
    significantRescheduleMinutes: 30
  }
};

const pad2 = (n) => String(n).padStart(2, '0');

export const normalizePriority = (priority) => {
  const p = String(priority || '').trim();
  if (!p) return 'Normal';
  if (p.toLowerCase() === 'super urgent' || p.toLowerCase() === 'urgent') return 'Urgent';
  if (p.toLowerCase() === 'high') return 'High';
  if (p.toLowerCase() === 'low') return 'Low';
  if (p.toLowerCase() === 'normal') return 'Normal';
  return 'Normal';
};

export const priorityRank = (priority) => PRIORITY_ORDER[normalizePriority(priority)] ?? 3;

export const normalizePlanStatus = (status) => {
  const s = String(status || '').trim();
  if (!s) return 'Pending';
  const low = s.toLowerCase();
  if (low === 'done' || low === 'completed') return 'Completed';
  if (low === 'in progress' || low === 'in process') return 'In Process';
  if (low === 'cancel' || low === 'cancelled' || low === 'canceled') return 'Cancelled';
  if (low === 'on hold' || low === 'hold') return 'On Hold';
  if (low === 'bpr generated') return 'BPR Generated';
  if (low === 'scheduled') return 'Scheduled';
  if (low === 'pending') return 'Pending';
  return s;
};

export const isValidStatusTransition = (fromStatus, toStatus) => {
  const from = normalizePlanStatus(fromStatus);
  const to = normalizePlanStatus(toStatus);
  const allowed = VALID_STATUS_TRANSITIONS[from];
  if (!allowed) return true;
  return allowed.includes(to);
};

export const isProtectedExecutionStatus = (status) => {
  const s = normalizePlanStatus(status);
  return s === 'In Process' || s === 'Completed';
};

export const isTerminalOrInactiveStatus = (status) => {
  const s = normalizePlanStatus(status);
  return s === 'Completed' || s === 'Cancelled';
};

export const isEligibleForQueue = (plan) => {
  if (!plan || plan.isDeleted) return false;
  const s = normalizePlanStatus(plan.status);
  return s === 'Pending' || s === 'Scheduled' || s === 'BPR Generated';
};

export const normalizeDatePart = (dateStr) => {
  if (dateStr == null || String(dateStr).trim() === '') return '';
  const str = String(dateStr).trim();
  const iso = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = str.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (dmy) return `${dmy[3]}-${pad2(dmy[2])}-${pad2(dmy[1])}`;
  return '';
};

export const normalizeTimePart = (timeStr) => {
  if (timeStr == null || String(timeStr).trim() === '') return '';
  const str = String(timeStr).trim();
  const m = str.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
  if (!m) return '';
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const ap = (m[3] || '').toUpperCase();
  if (!Number.isFinite(h) || !Number.isFinite(min)) return '';
  if (ap === 'AM') h = h % 12;
  else if (ap === 'PM') h = (h % 12) + 12;
  if (h < 0 || h > 23 || min < 0 || min > 59) return '';
  return `${pad2(h)}:${pad2(min)}`;
};

/**
 * Get timezone offset in minutes for an IANA timezone at a given UTC epoch ms.
 * Positive means ahead of UTC (e.g. Asia/Kolkata = +330).
 */
export const getTimeZoneOffsetMinutes = (epochMs, timeZone = DEFAULT_TIMEZONE) => {
  if (timeZone === 'Asia/Kolkata' || timeZone === 'IST') return 330;
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    const parts = dtf.formatToParts(new Date(epochMs));
    const map = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = parseInt(p.value, 10);
    }
    const hour = map.hour === 24 ? 0 : map.hour;
    const asUtc = Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, map.second);
    return Math.round((asUtc - epochMs) / 60000);
  } catch {
    return 330;
  }
};

/**
 * Parse a local date/time in the given IANA timezone (default Asia/Kolkata) into UTC epoch ms.
 * Also accepts full ISO strings with offset or Z.
 */
export const parseDateTimeInTz = (dateOrIso, timeStr = '', timeZone = DEFAULT_TIMEZONE) => {
  if (dateOrIso == null || dateOrIso === '') return null;
  if (typeof dateOrIso === 'number' && Number.isFinite(dateOrIso)) return dateOrIso;
  if (dateOrIso instanceof Date) {
    return Number.isNaN(dateOrIso.getTime()) ? null : dateOrIso.getTime();
  }
  const str = String(dateOrIso).trim();
  if (!str) return null;

  // Full ISO timestamp with Z or explicit offset
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(str)) {
    const ms = Date.parse(str);
    return Number.isNaN(ms) ? null : ms;
  }

  // ISO without offset: YYYY-MM-DDTHH:mm(:ss)?
  const isoLocal = str.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  let y, mo, da, hh, mm;
  if (isoLocal) {
    y = parseInt(isoLocal[1], 10);
    mo = parseInt(isoLocal[2], 10);
    da = parseInt(isoLocal[3], 10);
    hh = parseInt(isoLocal[4], 10);
    mm = parseInt(isoLocal[5], 10);
  } else {
    const dPart = normalizeDatePart(str);
    if (!dPart) return null;
    [y, mo, da] = dPart.split('-').map((x) => parseInt(x, 10));
    const tPart = normalizeTimePart(timeStr || '00:00') || '00:00';
    [hh, mm] = tPart.split(':').map((x) => parseInt(x, 10));
  }

  // Validate calendar date (e.g. reject Feb 29 on non-leap year)
  const utcCheck = new Date(Date.UTC(y, mo - 1, da, hh, mm, 0, 0));
  if (
    Number.isNaN(utcCheck.getTime())
    || utcCheck.getUTCFullYear() !== y
    || utcCheck.getUTCMonth() !== mo - 1
    || utcCheck.getUTCDate() !== da
  ) {
    return null;
  }

  const approxUtc = utcCheck.getTime();
  const offset1 = getTimeZoneOffsetMinutes(approxUtc, timeZone);
  const candidate = approxUtc - offset1 * 60000;
  const offset2 = getTimeZoneOffsetMinutes(candidate, timeZone);
  return offset1 === offset2 ? candidate : approxUtc - offset2 * 60000;
};

export const formatPartsInTz = (epochMs, timeZone = DEFAULT_TIMEZONE) => {
  if (epochMs == null || !Number.isFinite(epochMs)) {
    return { date: '', time: '', iso: '', display: '' };
  }
  const offsetMin = getTimeZoneOffsetMinutes(epochMs, timeZone);
  const shifted = new Date(epochMs + offsetMin * 60000);
  const y = shifted.getUTCFullYear();
  const mo = pad2(shifted.getUTCMonth() + 1);
  const da = pad2(shifted.getUTCDate());
  const hh = pad2(shifted.getUTCHours());
  const mm = pad2(shifted.getUTCMinutes());
  const sign = offsetMin >= 0 ? '+' : '-';
  const absOff = Math.abs(offsetMin);
  const offStr = `${sign}${pad2(Math.floor(absOff / 60))}:${pad2(absOff % 60)}`;
  const h12 = shifted.getUTCHours() % 12 || 12;
  const ampm = shifted.getUTCHours() >= 12 ? 'PM' : 'AM';
  return {
    date: `${y}-${mo}-${da}`,
    time: `${hh}:${mm}`,
    iso: `${y}-${mo}-${da}T${hh}:${mm}:00${offStr}`,
    display: `${da}/${mo}/${y} ${pad2(h12)}:${mm} ${ampm}`
  };
};

export const toIsoInTz = (epochMs, timeZone = DEFAULT_TIMEZONE) =>
  epochMs != null && Number.isFinite(epochMs) ? formatPartsInTz(epochMs, timeZone).iso : null;

export const diffMinutes = (endMs, startMs) => {
  if (endMs == null || startMs == null || !Number.isFinite(endMs) || !Number.isFinite(startMs)) return null;
  return Math.round((endMs - startMs) / 60000);
};

export const durationFromHoursMinutes = (hours, minutes) => {
  const h = Math.max(0, parseInt(hours, 10) || 0);
  const m = Math.max(0, parseInt(minutes, 10) || 0);
  return h * 60 + m;
};

export const splitDurationMinutes = (totalMinutes) => {
  const total = Math.max(0, Math.round(Number(totalMinutes) || 0));
  return {
    hours: Math.floor(total / 60),
    minutes: total % 60
  };
};

export const formatSignedDuration = (minutes) => {
  if (minutes == null || !Number.isFinite(Number(minutes))) return '—';
  const m = Math.round(Number(minutes));
  if (m === 0) return '0m (On Time)';
  const sign = m > 0 ? '+' : '-';
  const abs = Math.abs(m);
  const h = Math.floor(abs / 60);
  const rem = abs % 60;
  if (h === 0) return `${sign}${rem}m`;
  if (rem === 0) return `${sign}${h}h`;
  return `${sign}${h}h ${pad2(rem)}m`;
};

export const formatDurationCompact = (minutes) => {
  if (minutes == null || !Number.isFinite(Number(minutes))) return '—';
  const abs = Math.max(0, Math.round(Number(minutes)));
  const h = Math.floor(abs / 60);
  const rem = abs % 60;
  if (h === 0) return `${rem}m`;
  return `${h}h ${pad2(rem)}m`;
};

export const mergeSchedulingSettings = (raw = {}) => ({
  ...DEFAULT_SCHEDULING_SETTINGS,
  ...(raw || {}),
  notificationThresholds: {
    ...DEFAULT_SCHEDULING_SETTINGS.notificationThresholds,
    ...(raw?.notificationThresholds || {})
  }
});

/**
 * Resolve a plan's duration in minutes from explicit fields or start/end timestamps.
 */
export const resolveDurationMinutes = (plan, timeZone = DEFAULT_TIMEZONE) => {
  if (!plan) return 0;
  const rev = Number(plan.revisedDurationMinutes);
  if (Number.isFinite(rev) && rev > 0) return Math.round(rev);

  const estH = parseInt(plan.estimatedHours, 10);
  const estM = parseInt(plan.estimatedMinutes, 10);
  if (Number.isFinite(estH) || Number.isFinite(estM)) {
    const d = durationFromHoursMinutes(estH || 0, estM || 0);
    if (d > 0) return d;
  }

  const startMs = parseDateTimeInTz(plan.revisedStartAt || plan.startDate, plan.startTime, timeZone);
  const endMs = parseDateTimeInTz(plan.revisedEndAt || plan.endDate, plan.endTime, timeZone);
  if (startMs != null && endMs != null && endMs > startMs) {
    return Math.round((endMs - startMs) / 60000);
  }

  const hrs = parseFloat(plan.hours);
  if (Number.isFinite(hrs) && hrs > 0) return Math.round(hrs * 60);

  return 0;
};

/**
 * Compute all independent delay & variance fields from authoritative timestamps.
 * Never accumulates prior delays.
 */
export const computePlanDelaysAndVariances = (plan, timeZone = DEFAULT_TIMEZONE) => {
  const origStart = parseDateTimeInTz(plan.originalStartAt, '', timeZone);
  const origEnd = parseDateTimeInTz(plan.originalEndAt, '', timeZone);
  const revStart = parseDateTimeInTz(plan.revisedStartAt || plan.startDate, plan.startTime, timeZone);
  const revEnd = parseDateTimeInTz(plan.revisedEndAt || plan.endDate, plan.endTime, timeZone);
  const actStart = parseDateTimeInTz(plan.actualStartAt, '', timeZone);
  const actEnd = parseDateTimeInTz(plan.actualEndAt, '', timeZone);

  const startDelayMinutes = (actStart != null && origStart != null) ? diffMinutes(actStart, origStart) : null;
  const completionDelayMinutes = (actEnd != null && origEnd != null) ? diffMinutes(actEnd, origEnd) : null;
  const pendingStartVarianceMinutes = (revStart != null && origStart != null) ? diffMinutes(revStart, origStart) : null;
  const pendingCompletionVarianceMinutes = (revEnd != null && origEnd != null) ? diffMinutes(revEnd, origEnd) : null;
  const actualDurationMinutes = (actStart != null && actEnd != null && actEnd >= actStart)
    ? diffMinutes(actEnd, actStart)
    : null;

  return {
    startDelayMinutes,
    completionDelayMinutes,
    pendingStartVarianceMinutes,
    pendingCompletionVarianceMinutes,
    actualDurationMinutes
  };
};

/**
 * Compute derived indicators (never conflicting lifecycle statuses).
 */
export const computeDerivedIndicators = (plan, { nowMs = Date.now(), timeZone = DEFAULT_TIMEZONE, machineOverdueMap = new Map() } = {}) => {
  const status = normalizePlanStatus(plan?.status);
  const delays = computePlanDelaysAndVariances(plan || {}, timeZone);
  const revEnd = parseDateTimeInTz(plan?.revisedEndAt || plan?.endDate, plan?.endTime, timeZone);
  const hasManualDelay = Boolean(String(plan?.delayReason || '').trim())
    || (Array.isArray(plan?.delayHistory) && plan.delayHistory.some((r) => Number(r?.durationMinutes) > 0 || String(r?.reason || '').trim()));

  const delayed = (delays.startDelayMinutes != null && delays.startDelayMinutes > 0)
    || (delays.completionDelayMinutes != null && delays.completionDelayMinutes > 0)
    || (delays.pendingStartVarianceMinutes != null && delays.pendingStartVarianceMinutes > 0)
    || (delays.pendingCompletionVarianceMinutes != null && delays.pendingCompletionVarianceMinutes > 0)
    || hasManualDelay;

  const earlyCompletion = delays.completionDelayMinutes != null && delays.completionDelayMinutes < 0;
  const overdue = status === 'In Process' && revEnd != null && nowMs > revEnd;
  const machineOverdue = plan?.machineId ? machineOverdueMap.get(plan.machineId) : null;
  const atRisk = isEligibleForQueue(plan) && Boolean(machineOverdue?.withoutEstimate);
  const rescheduled = (Number(plan?.reschedulingCount) || 0) > 0
    || (delays.pendingStartVarianceMinutes != null && delays.pendingStartVarianceMinutes !== 0);
  const locked = Boolean(plan?.isLocked);
  const schedulingConflict = Boolean(plan?.schedulingConflict);

  return {
    delayed,
    earlyCompletion,
    overdue,
    atRisk,
    rescheduled,
    locked,
    schedulingConflict
  };
};

/**
 * Synchronize legacy startDate/startTime/endDate/endTime/hours fields with revised timestamps
 * so all existing ERP components, reports, and exports stay 100% compatible.
 */
export const syncLegacyTimingFields = (plan, timeZone = DEFAULT_TIMEZONE) => {
  const revStartMs = parseDateTimeInTz(plan.revisedStartAt || plan.startDate, plan.startTime, timeZone);
  const revEndMs = parseDateTimeInTz(plan.revisedEndAt || plan.endDate, plan.endTime, timeZone);
  const durMin = resolveDurationMinutes(plan, timeZone);
  const startParts = revStartMs != null ? formatPartsInTz(revStartMs, timeZone) : { date: '', time: '', iso: '' };
  const endParts = revEndMs != null ? formatPartsInTz(revEndMs, timeZone) : { date: '', time: '', iso: '' };
  const { hours: estH, minutes: estM } = splitDurationMinutes(durMin);

  return {
    ...plan,
    status: normalizePlanStatus(plan.status),
    priorityLevel: plan.priorityLevel ? normalizePriority(plan.priorityLevel) : 'Normal',
    startDate: startParts.date || plan.startDate || '',
    startTime: startParts.time || plan.startTime || '',
    endDate: endParts.date || plan.endDate || '',
    endTime: endParts.time || plan.endTime || '',
    hours: durMin > 0 ? (durMin / 60).toFixed(2) : (plan.hours || ''),
    estimatedHours: plan.estimatedHours !== undefined && plan.estimatedHours !== '' ? plan.estimatedHours : (durMin > 0 ? String(estH) : ''),
    estimatedMinutes: plan.estimatedMinutes !== undefined && plan.estimatedMinutes !== '' ? plan.estimatedMinutes : (durMin > 0 ? String(estM) : ''),
    revisedStartAt: startParts.iso || plan.revisedStartAt || null,
    revisedEndAt: endParts.iso || plan.revisedEndAt || null,
    revisedDurationMinutes: durMin || plan.revisedDurationMinutes || 0
  };
};

/**
 * Normalize a plan record while preserving historical data and never fabricating original timings.
 */
export const normalizePlanForEngine = (rawPlan, machines = [], settings = DEFAULT_SCHEDULING_SETTINGS) => {
  const tz = settings?.timezone || DEFAULT_TIMEZONE;
  const machine = (machines || []).find((m) => m.id === rawPlan.machineId)
    || (machines || []).find((m) => rawPlan.machineName && m.name === rawPlan.machineName);
  const durMin = resolveDurationMinutes(rawPlan, tz);
  const revStartMs = parseDateTimeInTz(rawPlan.revisedStartAt || rawPlan.startDate, rawPlan.startTime, tz);
  const revEndMs = parseDateTimeInTz(rawPlan.revisedEndAt || rawPlan.endDate, rawPlan.endTime, tz)
    ?? (revStartMs != null && durMin > 0 ? revStartMs + durMin * 60000 : null);

  let baselineStatus = rawPlan.baselineStatus || 'valid';
  if (!rawPlan.originalStartAt) {
    baselineStatus = (rawPlan.startDate && rawPlan.startTime) ? 'migrated' : 'unavailable';
  }

  const normalized = syncLegacyTimingFields({
    ...rawPlan,
    machineId: machine?.id || rawPlan.machineId || '',
    machineName: machine?.name || rawPlan.machineName || '',
    baselineStatus,
    revisedStartAt: revStartMs != null ? toIsoInTz(revStartMs, tz) : null,
    revisedEndAt: revEndMs != null ? toIsoInTz(revEndMs, tz) : null,
    revisedDurationMinutes: durMin,
    isLocked: Boolean(rawPlan.isLocked),
    reschedulingCount: Number(rawPlan.reschedulingCount) || 0,
    schedulingVersion: Number(rawPlan.schedulingVersion) || 1
  }, tz);

  return {
    ...normalized,
    ...computePlanDelaysAndVariances(normalized, tz)
  };
};

/**
 * Check machine-product compatibility when machine.supportedProducts is configured.
 */
export const validateMachineCompatibility = (plan, machine) => {
  if (!machine) return { ok: true };
  if (machine.active === false) {
    return { ok: false, reason: `Machine ${machine.name} is inactive.` };
  }
  const supported = Array.isArray(machine.supportedProducts) ? machine.supportedProducts.filter(Boolean) : [];
  if (supported.length > 0 && plan?.productName) {
    const pNorm = String(plan.productName).trim().toLowerCase();
    const match = supported.some((sp) => String(sp).trim().toLowerCase() === pNorm);
    if (!match) {
      return {
        ok: false,
        reason: `Machine ${machine.name} does not support product "${plan.productName}".`
      };
    }
  }
  return { ok: true };
};

const intervalsOverlap = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

/**
 * Find the earliest non-overlapping slot [startMs, startMs + durationMs] >= candidateStartMs
 * avoiding all blocked intervals (running/completed/locked/downtime).
 */
const findNextAvailableSlot = (candidateStartMs, durationMs, blockedIntervals = []) => {
  let startMs = candidateStartMs;
  if (durationMs <= 0) return { startMs, endMs: startMs };
  const sorted = [...blockedIntervals]
    .filter((b) => b.startMs != null && b.endMs != null && b.endMs > b.startMs)
    .sort((a, b) => a.startMs - b.startMs);

  let changed = true;
  while (changed) {
    changed = false;
    const endMs = startMs + durationMs;
    for (const block of sorted) {
      if (intervalsOverlap(startMs, endMs, block.startMs, block.endMs)) {
        startMs = block.endMs;
        changed = true;
        break;
      }
    }
  }
  return { startMs, endMs: startMs + durationMs };
};

/**
 * Build blocked intervals for a machine from downtimes and protected/locked plans.
 */
const buildBlockedIntervals = (
  machineId,
  machinePlans,
  downtimes,
  settings,
  tz,
  nowMs,
  { excludePlanId = null, includeRunning = true, includeLocked = true } = {}
) => {
  const blocked = [];

  if (settings.respectMachineAvailability !== false) {
    (downtimes || [])
      .filter((d) => d && d.active !== false && d.machineId === machineId)
      .forEach((d) => {
        const s = parseDateTimeInTz(d.startAt, '', tz);
        const e = parseDateTimeInTz(d.endAt, '', tz);
        if (s != null && e != null && e > s) {
          blocked.push({ startMs: s, endMs: e, kind: d.kind || 'maintenance', refId: d.id, reason: d.reason || 'Machine downtime' });
        }
      });
  }

  for (const p of machinePlans) {
    if (excludePlanId && p.id === excludePlanId) continue;
    const status = normalizePlanStatus(p.status);

    if (includeRunning && status === 'In Process') {
      const s = parseDateTimeInTz(p.actualStartAt || p.revisedStartAt || p.startDate, p.startTime, tz);
      const dur = resolveDurationMinutes(p, tz) * 60000;
      const revEnd = parseDateTimeInTz(p.revisedEndAt || p.endDate, p.endTime, tz);
      let e = revEnd ?? (s != null && dur > 0 ? s + dur : null);
      if (e != null && nowMs > e) {
        // Running batch is overdue — protect at least up to nowMs
        e = nowMs;
      }
      if (s != null && e != null && e > s) {
        blocked.push({ startMs: s, endMs: e, kind: 'running', refId: p.id, reason: `Running batch ${p.batchNo || p.id}` });
      }
    } else if (includeLocked && p.isLocked && settings.lockedSlotProtection !== false && isEligibleForQueue(p)) {
      const s = parseDateTimeInTz(p.revisedStartAt || p.startDate, p.startTime, tz);
      const e = parseDateTimeInTz(p.revisedEndAt || p.endDate, p.endTime, tz);
      if (s != null && e != null && e > s) {
        blocked.push({ startMs: s, endMs: e, kind: 'locked', refId: p.id, reason: `Locked slot ${p.batchNo || p.id}` });
      }
    }
  }

  return blocked;
};

const createNotification = ({ eventKey, type, severity = 'info', title, message, planId = null, machineId = null, bprId = null, bprNo = null, nowIso }) => ({
  id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  eventKey,
  type,
  severity,
  title,
  message,
  planId,
  machineId,
  bprId,
  bprNo,
  isRead: false,
  createdAt: nowIso
});

/**
 * Append deduplicated notifications by eventKey.
 */
export const mergeNotifications = (existing = [], incoming = []) => {
  const seen = new Set((existing || []).map((n) => n.eventKey).filter(Boolean));
  const added = [];
  for (const n of incoming || []) {
    if (n.eventKey && seen.has(n.eventKey)) continue;
    if (n.eventKey) seen.add(n.eventKey);
    added.push(n);
  }
  return [...added, ...(existing || [])].slice(0, 200);
};

/**
 * Recalculate ONLY the specified machine's queue (leaving all other machines untouched).
 * Returns { plans, historyEntries, notifications, conflicts }.
 */
export const recalculateMachineQueue = ({
  machineId,
  plans = [],
  machines = [],
  machineDowntimes = [],
  settings: rawSettings = {},
  triggeringEvent = 'AUTO_RECALCULATE',
  reason = 'Automatic schedule recalculation',
  updatedByType = 'System',
  userId = null,
  username = 'System',
  bprId = null,
  bprNo = null,
  eventId = `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  nowMs = Date.now(),
  anchorPlanId = null,
  anchorFloorMs = null
}) => {
  const settings = mergeSchedulingSettings(rawSettings);
  const tz = settings.timezone || DEFAULT_TIMEZONE;
  const nowIso = toIsoInTz(nowMs, tz) || new Date(nowMs).toISOString();

  if (!machineId) {
    return { plans, historyEntries: [], notifications: [], conflicts: [] };
  }

  const machine = (machines || []).find((m) => m.id === machineId);
  const machinePlans = (plans || [])
    .filter((p) => !p.isDeleted && p.machineId === machineId)
    .map((p) => normalizePlanForEngine(p, machines, settings));

  const runningPlans = machinePlans.filter((p) => normalizePlanStatus(p.status) === 'In Process');
  const completedPlans = machinePlans.filter((p) => normalizePlanStatus(p.status) === 'Completed');
  const lockedPendingPlans = machinePlans.filter(
    (p) => isEligibleForQueue(p) && p.isLocked && settings.lockedSlotProtection !== false
  );
  const flexiblePendingPlans = machinePlans.filter(
    (p) => isEligibleForQueue(p) && !(p.isLocked && settings.lockedSlotProtection !== false)
  );

  // Deterministic sort for eligible flexible pending plans
  flexiblePendingPlans.sort((a, b) => {
    if (settings.priorityScheduling !== false) {
      const pa = priorityRank(a.priorityLevel);
      const pb = priorityRank(b.priorityLevel);
      if (pa !== pb) return pa - pb;
    }
    const sa = parseDateTimeInTz(a.revisedStartAt || a.startDate, a.startTime, tz);
    const sb = parseDateTimeInTz(b.revisedStartAt || b.startDate, b.startTime, tz);
    if (sa != null && sb != null && sa !== sb) return sa - sb;
    if (sa != null && sb == null) return -1;
    if (sa == null && sb != null) return 1;
    const seqA = Number(a.revisedSequence) || Number.MAX_SAFE_INTEGER;
    const seqB = Number(b.revisedSequence) || Number.MAX_SAFE_INTEGER;
    if (seqA !== seqB) return seqA - seqB;
    return String(a.createdAt || a.id).localeCompare(String(b.createdAt || b.id));
  });

  // Determine initial cursor from running batch, or latest completed batch if anchorFloorMs is provided
  let cursorMs = anchorFloorMs ?? null;
  let lastProduct = '';

  if (runningPlans.length > 0) {
    for (const rp of runningPlans) {
      const rpEnd = parseDateTimeInTz(rp.revisedEndAt || rp.endDate, rp.endTime, tz)
        ?? (() => {
          const s = parseDateTimeInTz(rp.actualStartAt || rp.revisedStartAt || rp.startDate, rp.startTime, tz);
          const d = resolveDurationMinutes(rp, tz) * 60000;
          return s != null && d > 0 ? s + d : null;
        })();
      const effectiveEnd = rpEnd != null ? Math.max(rpEnd, nowMs) : nowMs;
      if (cursorMs == null || effectiveEnd > cursorMs) {
        cursorMs = effectiveEnd;
        lastProduct = rp.productName || '';
      }
    }
  } else if (completedPlans.length > 0 && settings.earlyCompletionAdjustment !== false) {
    const latestCompleted = [...completedPlans]
      .map((cp) => ({
        cp,
        endMs: parseDateTimeInTz(cp.actualEndAt || cp.revisedEndAt || cp.endDate, cp.endTime, tz)
      }))
      .filter((x) => x.endMs != null)
      .sort((a, b) => b.endMs - a.endMs)[0];
    if (latestCompleted && (cursorMs == null || latestCompleted.endMs > cursorMs)) {
      // Only pull cursor earlier when a completed batch actually ended before/near upcoming plans
      if (anchorPlanId && latestCompleted.cp.id === anchorPlanId) {
        cursorMs = latestCompleted.endMs;
      }
      lastProduct = latestCompleted.cp.productName || '';
    }
  }

  const blocked = buildBlockedIntervals(machineId, machinePlans, machineDowntimes, settings, tz, nowMs, {
    includeRunning: true,
    includeLocked: true
  });

  const cleaningMin = Number(machine?.cleaningMinutes ?? settings.defaultCleaningMinutes) || 0;
  const setupMin = Number(machine?.setupMinutes ?? settings.defaultSetupMinutes) || 0;
  const changeoverMin = Number(machine?.changeoverMinutes ?? settings.defaultChangeoverMinutes) || 0;

  const updatedMap = new Map();
  const historyEntries = [];
  const notifications = [];
  const conflicts = [];

  // Assign sequence numbers across active machine queue
  let seqCounter = completedPlans.length + runningPlans.length;

  // Validate locked slots against running/downtime
  for (const lp of lockedPendingPlans) {
    const ls = parseDateTimeInTz(lp.revisedStartAt || lp.startDate, lp.startTime, tz);
    const le = parseDateTimeInTz(lp.revisedEndAt || lp.endDate, lp.endTime, tz);
    const lpBlocked = buildBlockedIntervals(machineId, machinePlans, machineDowntimes, settings, tz, nowMs, {
      excludePlanId: lp.id,
      includeRunning: true,
      includeLocked: true
    });
    const hit = (ls != null && le != null)
      ? lpBlocked.find((b) => intervalsOverlap(ls, le, b.startMs, b.endMs))
      : null;
    if (hit) {
      const msg = `Locked slot ${lp.batchNo || lp.id} conflicts with ${hit.reason}`;
      conflicts.push({ planId: lp.id, reason: msg });
      updatedMap.set(lp.id, {
        ...lp,
        schedulingConflict: true,
        schedulingConflictReason: msg
      });
      notifications.push(createNotification({
        eventKey: `locked-conflict:${lp.id}:${hit.refId}:${ls}`,
        type: 'LOCKED_SLOT_CONFLICT',
        severity: 'error',
        title: 'Locked Slot Conflict',
        message: msg,
        planId: lp.id,
        machineId,
        nowIso
      }));
    } else if (lp.schedulingConflict) {
      updatedMap.set(lp.id, { ...lp, schedulingConflict: false, schedulingConflictReason: '' });
    }
  }

  for (const plan of flexiblePendingPlans) {
    seqCounter += 1;
    const durMin = resolveDurationMinutes(plan, tz);
    const durMs = durMin * 60000;
    const prevStartMs = parseDateTimeInTz(plan.revisedStartAt || plan.startDate, plan.startTime, tz);
    const prevEndMs = parseDateTimeInTz(plan.revisedEndAt || plan.endDate, plan.endTime, tz);
    const prevSeq = plan.revisedSequence ?? null;

    if (durMin <= 0 && prevStartMs == null) {
      // Unscheduled plan with no duration or start time yet — keep as Pending
      continue;
    }

    const gapMin = cleaningMin + setupMin + (lastProduct && plan.productName && lastProduct !== plan.productName ? changeoverMin : 0);
    let candidateStart = cursorMs != null
      ? cursorMs + gapMin * 60000
      : (prevStartMs ?? nowMs);

    // If this plan was explicitly anchored or has a requested start later than cursor, honor it unless early completion pull-forward applies
    if (prevStartMs != null && cursorMs == null) {
      candidateStart = prevStartMs;
    } else if (prevStartMs != null && prevStartMs > candidateStart && !anchorPlanId) {
      candidateStart = prevStartMs;
    }

    const { startMs: newStartMs, endMs: newEndMs } = findNextAvailableSlot(candidateStart, durMs, blocked);
    cursorMs = newEndMs;
    lastProduct = plan.productName || lastProduct;

    const newStartIso = toIsoInTz(newStartMs, tz);
    const newEndIso = toIsoInTz(newEndMs, tz);
    const prevStartIso = prevStartMs != null ? toIsoInTz(prevStartMs, tz) : null;
    const prevEndIso = prevEndMs != null ? toIsoInTz(prevEndMs, tz) : null;

    const timingChanged = prevStartMs !== newStartMs || prevEndMs !== newEndMs;
    const seqChanged = prevSeq !== seqCounter;

    const nextStatus = normalizePlanStatus(plan.status) === 'Pending' && newStartMs != null && newEndMs != null
      ? 'Scheduled'
      : normalizePlanStatus(plan.status);

    let updated = syncLegacyTimingFields({
      ...plan,
      status: nextStatus,
      revisedStartAt: newStartIso,
      revisedEndAt: newEndIso,
      revisedDurationMinutes: durMin,
      revisedSequence: seqCounter,
      schedulingConflict: false,
      schedulingConflictReason: '',
      schedulingVersion: (Number(plan.schedulingVersion) || 1) + (timingChanged || seqChanged ? 1 : 0),
      reschedulingCount: (Number(plan.reschedulingCount) || 0) + (timingChanged ? 1 : 0),
      latestReschedulingReason: timingChanged ? reason : plan.latestReschedulingReason,
      latestReschedulingAt: timingChanged ? nowIso : plan.latestReschedulingAt
    }, tz);

    updated = { ...updated, ...computePlanDelaysAndVariances(updated, tz) };
    updatedMap.set(plan.id, updated);

    if (timingChanged || seqChanged) {
      const deltaMin = prevStartMs != null ? diffMinutes(newStartMs, prevStartMs) : 0;
      historyEntries.push({
        historyId: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        eventId,
        planId: plan.id,
        batchNo: plan.batchNo || '',
        machineId,
        originalStartAt: plan.originalStartAt || null,
        originalEndAt: plan.originalEndAt || null,
        previousRevisedStartAt: prevStartIso,
        previousRevisedEndAt: prevEndIso,
        newRevisedStartAt: newStartIso,
        newRevisedEndAt: newEndIso,
        previousDurationMinutes: plan.revisedDurationMinutes ?? durMin,
        newDurationMinutes: durMin,
        previousSequence: prevSeq,
        newSequence: seqCounter,
        delayMinutes: deltaMin,
        reason,
        triggeringEvent,
        bprId,
        bprNo,
        affectedPlanIds: [],
        updatedByType,
        userId,
        username,
        createdAt: nowIso
      });

      const sigThreshold = Number(settings.notificationThresholds?.significantRescheduleMinutes) || 30;
      if (Math.abs(deltaMin || 0) >= sigThreshold) {
        notifications.push(createNotification({
          eventKey: `sig-resched:${eventId}:${plan.id}`,
          type: 'SIGNIFICANT_RESCHEDULING',
          severity: deltaMin > 0 ? 'warning' : 'info',
          title: 'Significant Schedule Shift',
          message: `Batch ${plan.batchNo || plan.productName || plan.id} shifted by ${formatSignedDuration(deltaMin)} (${reason}).`,
          planId: plan.id,
          machineId,
          bprId,
          bprNo,
          nowIso
        }));
      }
    }
  }

  // Populate affectedPlanIds on history entries for this event
  const affectedIds = historyEntries.map((h) => h.planId);
  historyEntries.forEach((h) => {
    h.affectedPlanIds = affectedIds;
  });

  const nextPlans = (plans || []).map((p) => updatedMap.get(p.id) || p);
  return { plans: nextPlans, historyEntries, notifications, conflicts };
};

/**
 * Preview a manual change (edit, drag-drop, priority, machine reassignment) without mutating state.
 */
export const previewManualPlanChange = ({
  planId,
  patch = {},
  plans = [],
  machines = [],
  machineDowntimes = [],
  settings: rawSettings = {},
  nowMs = Date.now()
}) => {
  const settings = mergeSchedulingSettings(rawSettings);
  const tz = settings.timezone || DEFAULT_TIMEZONE;
  const existing = (plans || []).find((p) => p.id === planId);
  if (!existing) {
    return { valid: false, conflicts: [{ reason: 'Production plan not found.' }], affectedPlans: [], previewPlans: plans };
  }

  const currentStatus = normalizePlanStatus(existing.status);
  if (isProtectedExecutionStatus(currentStatus) && (patch.startDate || patch.startTime || patch.revisedStartAt || patch.machineId)) {
    return {
      valid: false,
      conflicts: [{ planId, reason: `Cannot reschedule a ${currentStatus} batch.` }],
      affectedPlans: [],
      previewPlans: plans
    };
  }

  if (existing.isLocked && settings.lockedSlotProtection !== false && patch.isLocked !== false && (patch.startDate || patch.startTime || patch.revisedStartAt || patch.machineId)) {
    return {
      valid: false,
      conflicts: [{ planId, reason: 'This production slot is locked. Unlock it before moving.' }],
      affectedPlans: [],
      previewPlans: plans
    };
  }

  if (patch.status && !isValidStatusTransition(currentStatus, patch.status)) {
    return {
      valid: false,
      conflicts: [{ planId, reason: `Invalid status transition from ${currentStatus} to ${patch.status}.` }],
      affectedPlans: [],
      previewPlans: plans
    };
  }

  const targetMachineId = patch.machineId !== undefined ? patch.machineId : existing.machineId;
  const targetMachine = (machines || []).find((m) => m.id === targetMachineId);
  const compat = validateMachineCompatibility({ ...existing, ...patch }, targetMachine);
  if (!compat.ok) {
    return { valid: false, conflicts: [{ planId, reason: compat.reason }], affectedPlans: [], previewPlans: plans };
  }

  const durMin = patch.revisedDurationMinutes !== undefined
    ? Math.max(0, Math.round(Number(patch.revisedDurationMinutes) || 0))
    : (patch.estimatedHours !== undefined || patch.estimatedMinutes !== undefined)
      ? durationFromHoursMinutes(patch.estimatedHours ?? existing.estimatedHours, patch.estimatedMinutes ?? existing.estimatedMinutes)
      : resolveDurationMinutes(existing, tz);

  const reqStartMs = parseDateTimeInTz(
    patch.revisedStartAt ?? patch.startDate ?? existing.revisedStartAt ?? existing.startDate,
    patch.startTime ?? existing.startTime,
    tz
  );
  const reqEndMs = reqStartMs != null && durMin > 0
    ? reqStartMs + durMin * 60000
    : parseDateTimeInTz(patch.revisedEndAt ?? patch.endDate ?? existing.revisedEndAt ?? existing.endDate, patch.endTime ?? existing.endTime, tz);

  const conflicts = [];
  if (targetMachineId && reqStartMs != null && reqEndMs != null) {
    const machinePlans = (plans || []).filter((p) => !p.isDeleted && p.machineId === targetMachineId);
    const blocked = buildBlockedIntervals(targetMachineId, machinePlans, machineDowntimes, settings, tz, nowMs, {
      excludePlanId: planId,
      includeRunning: true,
      includeLocked: true
    });
    const hit = blocked.find((b) => intervalsOverlap(reqStartMs, reqEndMs, b.startMs, b.endMs));
    if (hit) {
      conflicts.push({ planId, reason: `Requested slot overlaps with ${hit.reason}` });
    }
  }

  if (conflicts.length > 0) {
    return { valid: false, conflicts, affectedPlans: [], previewPlans: plans };
  }

  const updatedCandidate = syncLegacyTimingFields({
    ...existing,
    ...patch,
    machineId: targetMachineId,
    machineName: targetMachine?.name || patch.machineName || existing.machineName || '',
    revisedStartAt: reqStartMs != null ? toIsoInTz(reqStartMs, tz) : existing.revisedStartAt,
    revisedEndAt: reqEndMs != null ? toIsoInTz(reqEndMs, tz) : existing.revisedEndAt,
    revisedDurationMinutes: durMin
  }, tz);

  let nextPlans = (plans || []).map((p) => (p.id === planId ? updatedCandidate : p));
  const affectedHistory = [];

  if (settings.autoRescheduleEnabled !== false) {
    if (targetMachineId) {
      const res = recalculateMachineQueue({
        machineId: targetMachineId,
        plans: nextPlans,
        machines,
        machineDowntimes,
        settings,
        nowMs,
        anchorPlanId: planId,
        reason: patch.reason || 'Manual schedule preview'
      });
      nextPlans = res.plans;
      affectedHistory.push(...res.historyEntries);
    }
    if (existing.machineId && existing.machineId !== targetMachineId) {
      const resOld = recalculateMachineQueue({
        machineId: existing.machineId,
        plans: nextPlans,
        machines,
        machineDowntimes,
        settings,
        nowMs,
        reason: 'Reassigned to another machine'
      });
      nextPlans = resOld.plans;
      affectedHistory.push(...resOld.historyEntries);
    }
  }

  const affectedPlans = affectedHistory.map((h) => ({
    planId: h.planId,
    batchNo: h.batchNo,
    previousStart: h.previousRevisedStartAt,
    newStart: h.newRevisedStartAt,
    previousEnd: h.previousRevisedEndAt,
    newEnd: h.newRevisedEndAt,
    deltaMinutes: h.delayMinutes
  }));

  return {
    valid: true,
    conflicts: [],
    affectedPlans,
    previewPlans: nextPlans
  };
};

/**
 * Idempotent BPR Lifecycle Event Processor:
 * - BPR_GENERATED
 * - BPR_STARTED
 * - BPR_COMPLETED
 */
export const processBprLifecycleEvent = ({
  eventType,
  eventKey,
  bpr,
  plans = [],
  machines = [],
  machineDowntimes = [],
  processedBprEvents = [],
  settings: rawSettings = {},
  username = 'System',
  userId = null,
  nowMs = Date.now()
}) => {
  const settings = mergeSchedulingSettings(rawSettings);
  const tz = settings.timezone || DEFAULT_TIMEZONE;
  const nowIso = toIsoInTz(nowMs, tz) || new Date(nowMs).toISOString();
  const dedupeKey = eventKey || `${bpr?.id || bpr?.bprNo}:${eventType}:${bpr?.processingStartDate || ''}:${bpr?.processingStartTime || ''}:${bpr?.processCompletionDate || ''}:${bpr?.processCompletionTime || ''}`;

  if ((processedBprEvents || []).includes(dedupeKey)) {
    return {
      duplicate: true,
      plans,
      historyEntries: [],
      notifications: [],
      processedBprEvents
    };
  }

  // Match linked production plan by productionPlanId, bprId, or receiptId + product/batch
  const matchPlan = (plans || []).find((p) => !p.isDeleted && (
    (bpr?.productionPlanId && p.id === bpr.productionPlanId)
    || (bpr?.id && p.bprId === bpr.id)
    || (bpr?.receiptId && p.receiptId === bpr.receiptId && (!bpr.productName || String(p.productName || '').trim().toLowerCase() === String(bpr.productName).trim().toLowerCase()))
  ));

  if (!matchPlan) {
    return {
      duplicate: false,
      unlinked: true,
      plans,
      historyEntries: [],
      notifications: [],
      processedBprEvents: [...(processedBprEvents || []), dedupeKey].slice(-500)
    };
  }

  const eventId = `bpr-evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const historyEntries = [];
  const notifications = [];
  let nextPlans = [...(plans || [])];
  let updatedPlan = normalizePlanForEngine(matchPlan, machines, settings);

  if (eventType === 'BPR_GENERATED') {
    const curStatus = normalizePlanStatus(updatedPlan.status);
    updatedPlan = {
      ...updatedPlan,
      bprId: bpr.id,
      bprNo: bpr.bprNo || updatedPlan.bprNo,
      bprGeneratedAt: updatedPlan.bprGeneratedAt || nowIso,
      status: (curStatus === 'Pending' || curStatus === 'Scheduled') ? 'BPR Generated' : curStatus
    };
    nextPlans = nextPlans.map((p) => (p.id === updatedPlan.id ? updatedPlan : p));

    if (settings.bprGenerationStartsProduction) {
      return processBprLifecycleEvent({
        eventType: 'BPR_STARTED',
        eventKey: `${dedupeKey}:auto-start`,
        bpr,
        plans: nextPlans,
        machines,
        machineDowntimes,
        processedBprEvents: [...(processedBprEvents || []), dedupeKey],
        settings,
        username,
        userId,
        nowMs
      });
    }
  } else if (eventType === 'BPR_STARTED') {
    const actualStartMs = parseDateTimeInTz(bpr.processingStartDate, bpr.processingStartTime, tz) ?? nowMs;
    const actualStartIso = toIsoInTz(actualStartMs, tz);
    const durMin = resolveDurationMinutes(updatedPlan, tz);
    const expectedEndMs = durMin > 0 ? actualStartMs + durMin * 60000 : parseDateTimeInTz(updatedPlan.revisedEndAt, '', tz);
    const expectedEndIso = expectedEndMs != null ? toIsoInTz(expectedEndMs, tz) : updatedPlan.revisedEndAt;

    // Check if another batch is already running on the same machine
    const conflictingRunning = updatedPlan.machineId
      ? nextPlans.find((p) => !p.isDeleted && p.id !== updatedPlan.id && p.machineId === updatedPlan.machineId && normalizePlanStatus(p.status) === 'In Process')
      : null;

    // Check out-of-sequence execution on the same machine
    let isOutOfSequence = false;
    let skippedBatches = [];
    if (updatedPlan.machineId) {
      const earlierEligible = nextPlans.filter((p) =>
        !p.isDeleted
        && p.id !== updatedPlan.id
        && p.machineId === updatedPlan.machineId
        && isEligibleForQueue(p)
        && (Number(p.revisedSequence) || Number.MAX_SAFE_INTEGER) < (Number(updatedPlan.revisedSequence) || Number.MAX_SAFE_INTEGER)
      );
      if (earlierEligible.length > 0) {
        isOutOfSequence = true;
        skippedBatches = earlierEligible.map((p) => p.batchNo || p.id);
      }
    }

    const completedOrRunningCount = updatedPlan.machineId
      ? nextPlans.filter((p) => !p.isDeleted && p.id !== updatedPlan.id && p.machineId === updatedPlan.machineId && isProtectedExecutionStatus(p.status)).length
      : 0;
    const actualSequence = completedOrRunningCount + 1;

    const prevRevStart = updatedPlan.revisedStartAt;
    const prevRevEnd = updatedPlan.revisedEndAt;
    const prevSeq = updatedPlan.revisedSequence;

    updatedPlan = syncLegacyTimingFields({
      ...updatedPlan,
      bprId: bpr.id,
      bprNo: bpr.bprNo || updatedPlan.bprNo,
      bprGeneratedAt: updatedPlan.bprGeneratedAt || nowIso,
      actualStartAt: actualStartIso,
      actualSequence,
      revisedStartAt: actualStartIso,
      revisedEndAt: expectedEndIso,
      revisedSequence: actualSequence,
      status: 'In Process',
      schedulingConflict: Boolean(conflictingRunning),
      schedulingConflictReason: conflictingRunning
        ? `Machine conflict: ${conflictingRunning.batchNo || conflictingRunning.id} is already In Process on this machine.`
        : '',
      latestReschedulingReason: isOutOfSequence
        ? `Out-of-sequence BPR execution (${bpr.bprNo || bpr.id}); moved ahead of ${skippedBatches.join(', ')}`
        : `BPR processing started (${bpr.bprNo || bpr.id})`,
      latestReschedulingAt: nowIso
    }, tz);
    updatedPlan = { ...updatedPlan, ...computePlanDelaysAndVariances(updatedPlan, tz) };
    nextPlans = nextPlans.map((p) => (p.id === updatedPlan.id ? updatedPlan : p));

    historyEntries.push({
      historyId: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      eventId,
      planId: updatedPlan.id,
      batchNo: updatedPlan.batchNo || '',
      machineId: updatedPlan.machineId || null,
      originalStartAt: updatedPlan.originalStartAt || null,
      originalEndAt: updatedPlan.originalEndAt || null,
      previousRevisedStartAt: prevRevStart,
      previousRevisedEndAt: prevRevEnd,
      newRevisedStartAt: actualStartIso,
      newRevisedEndAt: expectedEndIso,
      previousDurationMinutes: updatedPlan.revisedDurationMinutes,
      newDurationMinutes: updatedPlan.revisedDurationMinutes,
      previousSequence: prevSeq,
      newSequence: actualSequence,
      delayMinutes: updatedPlan.startDelayMinutes ?? 0,
      reason: updatedPlan.latestReschedulingReason,
      triggeringEvent: isOutOfSequence ? 'OUT_OF_SEQUENCE_BPR' : 'BPR_STARTED',
      bprId: bpr.id,
      bprNo: bpr.bprNo || '',
      affectedPlanIds: [updatedPlan.id],
      updatedByType: 'System',
      userId,
      username,
      createdAt: nowIso
    });

    if (conflictingRunning) {
      notifications.push(createNotification({
        eventKey: `bpr-machine-conflict:${updatedPlan.id}:${conflictingRunning.id}`,
        type: 'MACHINE_CONFLICT',
        severity: 'error',
        title: 'Machine Execution Conflict',
        message: `BPR ${bpr.bprNo || ''} started for ${updatedPlan.batchNo || updatedPlan.id} while ${conflictingRunning.batchNo || conflictingRunning.id} is already In Process.`,
        planId: updatedPlan.id,
        machineId: updatedPlan.machineId,
        bprId: bpr.id,
        bprNo: bpr.bprNo,
        nowIso
      }));
    }

    if (isOutOfSequence) {
      notifications.push(createNotification({
        eventKey: `oos-bpr:${updatedPlan.id}:${bpr.id}`,
        type: 'OUT_OF_SEQUENCE_BPR',
        severity: 'warning',
        title: 'Out-of-Sequence BPR Execution',
        message: `Batch ${updatedPlan.batchNo || updatedPlan.id} (${bpr.bprNo || ''}) started ahead of ${skippedBatches.join(', ')}.`,
        planId: updatedPlan.id,
        machineId: updatedPlan.machineId,
        bprId: bpr.id,
        bprNo: bpr.bprNo,
        nowIso
      }));
    }

    const startDelayThresh = Number(settings.notificationThresholds?.startDelayMinutes) || 15;
    if ((updatedPlan.startDelayMinutes ?? 0) >= startDelayThresh) {
      notifications.push(createNotification({
        eventKey: `start-delay:${updatedPlan.id}:${bpr.id}`,
        type: 'START_DELAY',
        severity: 'warning',
        title: 'Production Start Delay',
        message: `Batch ${updatedPlan.batchNo || updatedPlan.id} started ${formatSignedDuration(updatedPlan.startDelayMinutes)} after original plan.`,
        planId: updatedPlan.id,
        machineId: updatedPlan.machineId,
        bprId: bpr.id,
        bprNo: bpr.bprNo,
        nowIso
      }));
    }

    if (updatedPlan.machineId && settings.autoRescheduleEnabled !== false) {
      const recalc = recalculateMachineQueue({
        machineId: updatedPlan.machineId,
        plans: nextPlans,
        machines,
        machineDowntimes,
        settings,
        triggeringEvent: isOutOfSequence ? 'OUT_OF_SEQUENCE_BPR' : 'BPR_STARTED',
        reason: updatedPlan.latestReschedulingReason,
        bprId: bpr.id,
        bprNo: bpr.bprNo || '',
        eventId,
        nowMs,
        anchorPlanId: updatedPlan.id
      });
      nextPlans = recalc.plans;
      historyEntries.push(...recalc.historyEntries);
      notifications.push(...recalc.notifications);
    }
  } else if (eventType === 'BPR_COMPLETED') {
    const actualEndMs = parseDateTimeInTz(bpr.processCompletionDate, bpr.processCompletionTime, tz) ?? nowMs;
    const actualEndIso = toIsoInTz(actualEndMs, tz);
    const actualStartMs = parseDateTimeInTz(updatedPlan.actualStartAt || bpr.processingStartDate, bpr.processingStartTime, tz);
    const actualStartIso = actualStartMs != null ? toIsoInTz(actualStartMs, tz) : updatedPlan.actualStartAt;
    const prevRevEnd = updatedPlan.revisedEndAt;

    updatedPlan = syncLegacyTimingFields({
      ...updatedPlan,
      bprId: bpr.id,
      bprNo: bpr.bprNo || updatedPlan.bprNo,
      actualStartAt: actualStartIso,
      actualEndAt: actualEndIso,
      revisedEndAt: actualEndIso,
      status: 'Completed',
      schedulingConflict: false,
      schedulingConflictReason: '',
      latestReschedulingReason: `BPR processing completed (${bpr.bprNo || bpr.id})`,
      latestReschedulingAt: nowIso
    }, tz);
    updatedPlan = { ...updatedPlan, ...computePlanDelaysAndVariances(updatedPlan, tz) };
    nextPlans = nextPlans.map((p) => (p.id === updatedPlan.id ? updatedPlan : p));

    historyEntries.push({
      historyId: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      eventId,
      planId: updatedPlan.id,
      batchNo: updatedPlan.batchNo || '',
      machineId: updatedPlan.machineId || null,
      originalStartAt: updatedPlan.originalStartAt || null,
      originalEndAt: updatedPlan.originalEndAt || null,
      previousRevisedStartAt: updatedPlan.revisedStartAt,
      previousRevisedEndAt: prevRevEnd,
      newRevisedStartAt: updatedPlan.revisedStartAt,
      newRevisedEndAt: actualEndIso,
      previousDurationMinutes: updatedPlan.revisedDurationMinutes,
      newDurationMinutes: updatedPlan.actualDurationMinutes ?? updatedPlan.revisedDurationMinutes,
      previousSequence: updatedPlan.revisedSequence,
      newSequence: updatedPlan.revisedSequence,
      delayMinutes: updatedPlan.completionDelayMinutes ?? 0,
      reason: updatedPlan.latestReschedulingReason,
      triggeringEvent: 'BPR_COMPLETED',
      bprId: bpr.id,
      bprNo: bpr.bprNo || '',
      affectedPlanIds: [updatedPlan.id],
      updatedByType: 'System',
      userId,
      username,
      createdAt: nowIso
    });

    notifications.push(createNotification({
      eventKey: `bpr-completed:${updatedPlan.id}:${bpr.id}`,
      type: 'PRODUCTION_COMPLETED',
      severity: 'info',
      title: 'Production Completed',
      message: `Batch ${updatedPlan.batchNo || updatedPlan.id} completed (${formatSignedDuration(updatedPlan.completionDelayMinutes)}).`,
      planId: updatedPlan.id,
      machineId: updatedPlan.machineId,
      bprId: bpr.id,
      bprNo: bpr.bprNo,
      nowIso
    }));

    const compDelayThresh = Number(settings.notificationThresholds?.completionDelayMinutes) || 15;
    if ((updatedPlan.completionDelayMinutes ?? 0) >= compDelayThresh) {
      notifications.push(createNotification({
        eventKey: `comp-delay:${updatedPlan.id}:${bpr.id}`,
        type: 'COMPLETION_DELAY',
        severity: 'warning',
        title: 'Completion Delay',
        message: `Batch ${updatedPlan.batchNo || updatedPlan.id} completed ${formatSignedDuration(updatedPlan.completionDelayMinutes)} after original plan.`,
        planId: updatedPlan.id,
        machineId: updatedPlan.machineId,
        bprId: bpr.id,
        bprNo: bpr.bprNo,
        nowIso
      }));
    }

    if (updatedPlan.machineId && settings.autoRescheduleEnabled !== false) {
      const recalc = recalculateMachineQueue({
        machineId: updatedPlan.machineId,
        plans: nextPlans,
        machines,
        machineDowntimes,
        settings,
        triggeringEvent: 'BPR_COMPLETED',
        reason: updatedPlan.completionDelayMinutes != null && updatedPlan.completionDelayMinutes < 0
          ? `Early completion of ${updatedPlan.batchNo || updatedPlan.id} (${formatSignedDuration(updatedPlan.completionDelayMinutes)})`
          : `Completion of ${updatedPlan.batchNo || updatedPlan.id}`,
        bprId: bpr.id,
        bprNo: bpr.bprNo || '',
        eventId,
        nowMs,
        anchorPlanId: updatedPlan.id,
        anchorFloorMs: settings.earlyCompletionAdjustment !== false ? actualEndMs : null
      });
      nextPlans = recalc.plans;
      historyEntries.push(...recalc.historyEntries);
      notifications.push(...recalc.notifications);
    }
  }

  return {
    duplicate: false,
    plans: nextPlans,
    historyEntries,
    notifications,
    processedBprEvents: [...(processedBprEvents || []), dedupeKey].slice(-500)
  };
};

/**
 * Compute dashboard statistics & machine utilization without misleading numbers when source data is missing.
 */
export const computeDashboardStats = ({
  plans = [],
  machines = [],
  machineDowntimes = [],
  settings: rawSettings = {},
  nowMs = Date.now()
}) => {
  const settings = mergeSchedulingSettings(rawSettings);
  const tz = settings.timezone || DEFAULT_TIMEZONE;
  const activePlans = (plans || []).filter((p) => !p.isDeleted);

  // Detect overdue running batches per machine
  const machineOverdueMap = new Map();
  for (const p of activePlans) {
    if (normalizePlanStatus(p.status) === 'In Process' && p.machineId) {
      const revEnd = parseDateTimeInTz(p.revisedEndAt || p.endDate, p.endTime, tz);
      if (revEnd != null && nowMs > revEnd) {
        machineOverdueMap.set(p.machineId, { planId: p.id, withoutEstimate: !p.revisedEstimateConfirmed });
      }
    }
  }

  let pending = 0;
  let running = 0;
  let completed = 0;
  let delayed = 0;
  let urgent = 0;
  let conflicts = 0;
  let totalScheduledMinutes = 0;
  let totalDelayMinutes = 0;

  for (const p of activePlans) {
    const status = normalizePlanStatus(p.status);
    const indicators = computeDerivedIndicators(p, { nowMs, timeZone: tz, machineOverdueMap });
    if (status === 'Pending' || status === 'Scheduled' || status === 'BPR Generated') pending += 1;
    if (status === 'In Process') running += 1;
    if (status === 'Completed') completed += 1;
    if (indicators.delayed) delayed += 1;
    if (normalizePriority(p.priorityLevel) === 'Urgent' && status !== 'Completed' && status !== 'Cancelled') urgent += 1;
    if (indicators.schedulingConflict) conflicts += 1;

    if (status !== 'Cancelled') {
      totalScheduledMinutes += resolveDurationMinutes(p, tz);
    }
    const dMin = p.completionDelayMinutes ?? p.startDelayMinutes ?? p.pendingCompletionVarianceMinutes ?? 0;
    if (dMin > 0) totalDelayMinutes += dMin;
  }

  const activeMachines = (machines || []).filter((m) => m.active !== false);
  const occupiedMachineIds = new Set(
    activePlans.filter((p) => normalizePlanStatus(p.status) === 'In Process' && p.machineId).map((p) => p.machineId)
  );
  const maintenanceMachineIds = new Set(
    (machineDowntimes || [])
      .filter((d) => {
        if (d.active === false) return false;
        const s = parseDateTimeInTz(d.startAt, '', tz);
        const e = parseDateTimeInTz(d.endAt, '', tz);
        return s != null && e != null && nowMs >= s && nowMs <= e;
      })
      .map((d) => d.machineId)
  );
  activeMachines.forEach((m) => {
    if (m.status === 'Maintenance' || m.status === 'Breakdown') maintenanceMachineIds.add(m.id);
  });

  const availableMachines = activeMachines.filter(
    (m) => !occupiedMachineIds.has(m.id) && !maintenanceMachineIds.has(m.id)
  ).length;

  const upcomingBatches = activePlans
    .filter((p) => isEligibleForQueue(p) && parseDateTimeInTz(p.revisedStartAt || p.startDate, p.startTime, tz) != null)
    .sort((a, b) =>
      parseDateTimeInTz(a.revisedStartAt || a.startDate, a.startTime, tz)
      - parseDateTimeInTz(b.revisedStartAt || b.startDate, b.startTime, tz)
    )
    .slice(0, 6);

  // Machine utilization for today (24h window) only where scheduled minutes exist
  const todayParts = formatPartsInTz(nowMs, tz);
  const dayStartMs = parseDateTimeInTz(todayParts.date, '00:00', tz);
  const dayEndMs = dayStartMs + 24 * 60 * 60000;
  const machineUtilization = activeMachines.map((m) => {
    let busyMs = 0;
    for (const p of activePlans) {
      if (p.machineId !== m.id || normalizePlanStatus(p.status) === 'Cancelled') continue;
      const s = parseDateTimeInTz(p.actualStartAt || p.revisedStartAt || p.startDate, p.startTime, tz);
      const e = parseDateTimeInTz(p.actualEndAt || p.revisedEndAt || p.endDate, p.endTime, tz);
      if (s == null || e == null || e <= s) continue;
      const overlapStart = Math.max(s, dayStartMs);
      const overlapEnd = Math.min(e, dayEndMs);
      if (overlapEnd > overlapStart) busyMs += (overlapEnd - overlapStart);
    }
    return {
      machineId: m.id,
      machineName: m.name,
      utilizationPct: Math.min(100, Math.round((busyMs / (24 * 60 * 60000)) * 100))
    };
  });

  const avgUtilizationPct = machineUtilization.length > 0
    ? Math.round(machineUtilization.reduce((sum, m) => sum + m.utilizationPct, 0) / machineUtilization.length)
    : null;

  return {
    totalPlans: activePlans.length,
    pendingBatches: pending,
    runningBatches: running,
    completedBatches: completed,
    delayedBatches: delayed,
    urgentBatches: urgent,
    availableMachines,
    occupiedMachines: occupiedMachineIds.size,
    maintenanceMachines: maintenanceMachineIds.size,
    totalScheduledHours: Number((totalScheduledMinutes / 60).toFixed(2)),
    totalDelayMinutes,
    avgUtilizationPct,
    machineUtilization,
    upcomingBatches,
    schedulingConflicts: conflicts
  };
};

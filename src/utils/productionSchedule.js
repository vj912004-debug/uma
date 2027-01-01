/**
 * Production queue timing.
 * Carry-forward still closes gaps after a plan's completion.
 * A delay is stored as its own history row and shifts only later pending
 * plans in the same party queue, by the change in total delay minutes.
 */

import { formatVendorCode } from './numbering.js';

const pad2 = (n) => String(n).padStart(2, '0');

export const normalizePlanTime = (timeStr) => {
  if (timeStr == null || String(timeStr).trim() === '') return '';
  const str = String(timeStr).trim();
  const m = str.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
  if (m) {
    let h = parseInt(m[1], 10);
    const min = parseInt(m[2], 10);
    const ap = (m[3] || '').toUpperCase();
    if (!Number.isFinite(h) || !Number.isFinite(min)) return '';
    if (ap === 'AM') h = h % 12;
    else if (ap === 'PM') h = (h % 12) + 12;
    if (h < 0 || h > 23 || min < 0 || min > 59) return '';
    return `${pad2(h)}:${pad2(min)}`;
  }
  return '';
};

export const normalizePlanDate = (dateStr) => {
  if (dateStr == null || String(dateStr).trim() === '') return '';
  const str = String(dateStr).trim();
  const iso = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = str.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (dmy) return `${dmy[3]}-${pad2(dmy[2])}-${pad2(dmy[1])}`;
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};

export const parsePlanDateTime = (dateStr, timeStr) => {
  const datePart = normalizePlanDate(dateStr);
  if (!datePart) return null;
  const [y, mo, da] = datePart.split('-').map((x) => parseInt(x, 10));
  const timePart = normalizePlanTime(timeStr || '00:00') || '00:00';
  const [hh, mm] = timePart.split(':').map((x) => parseInt(x, 10));
  const d = new Date(y, mo - 1, da, hh || 0, mm || 0, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const formatPlanDate = (d) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

export const formatPlanTime = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

const normProduct = (s) => String(s || '').trim().toLowerCase();

export const normalizeStatus = (status) => {
  const s = String(status || '').trim();
  if (!s) return 'Pending';
  if (s === 'Done') return 'Completed';
  return s;
};

export const isPlanDispatched = (plan, deliveryChallans = []) => {
  if (!plan?.receiptId) return false;
  const dcs = (deliveryChallans || []).filter(
    (d) => !d.isDeleted && String(d.receiptId) === String(plan.receiptId)
  );
  if (!dcs.length) return false;
  const planProduct = normProduct(plan.productName);
  if (!planProduct) return true;
  return dcs.some((dc) => {
    const dcProd = normProduct(dc.productName);
    if (!dcProd) return true;
    return (
      dcProd === planProduct ||
      dcProd.includes(planProduct) ||
      planProduct.includes(dcProd) ||
      dcProd.split(',').some((p) => normProduct(p) === planProduct)
    );
  });
};

/** Pending queue jobs only. Completed, cancelled, in-progress, on hold, and dispatched stay as recorded. */
export const isPendingQueuePlan = (plan, deliveryChallans = []) => {
  if (!plan || plan.isDeleted) return false;
  if (isPlanDispatched(plan, deliveryChallans)) return false;
  const s = normalizeStatus(plan.status);
  return s === 'Pending';
};

const partyNameKey = (plan) => String(plan?.customer || plan?.partyName || '').trim().toLowerCase();

/** Same party queue: party id, then vendor code, then customer name. */
export const resolvePartyKey = (plan, parties = []) => {
  if (!plan) return '';
  const list = parties || [];
  const id = String(plan.partyId || '').trim();
  if (id) return `id:${id}`;
  const code = formatVendorCode(plan.partyCode || plan.vendorCode).trim().toLowerCase();
  if (code) {
    const byCode = list.find((p) => formatVendorCode(p.vendorCode).trim().toLowerCase() === code);
    if (byCode?.id) return `id:${byCode.id}`;
    return `code:${code}`;
  }
  const name = partyNameKey(plan);
  if (!name) return '';
  const byName = list.find((p) => String(p.name || '').trim().toLowerCase() === name);
  if (byName?.id) return `id:${byName.id}`;
  return `name:${name}`;
};

export const delayDurationMinutes = (hours, minutes) => {
  const h = Math.max(0, parseInt(hours, 10) || 0);
  let m = parseInt(minutes, 10);
  if (!Number.isFinite(m) || m < 0) m = 0;
  if (m > 59) m = 59;
  return h * 60 + m;
};

export const formatDelayDurationLabel = (minutes) => {
  const total = Math.abs(Math.round(Number(minutes) || 0));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h}h ${pad2(m)}m`;
};

export const totalDelayMinutes = (history) =>
  (Array.isArray(history) ? history : []).reduce(
    (sum, row) => sum + Math.max(0, Math.round(Number(row?.durationMinutes) || 0)),
    0
  );

export const normalizeDelayHistory = (plan) => {
  const history = Array.isArray(plan?.delayHistory)
    ? plan.delayHistory.filter((row) => row && typeof row === 'object')
    : [];
  if (history.length) {
    return history.map((row) => {
      const hours = Math.max(0, parseInt(row.hours, 10) || 0);
      let minutes = parseInt(row.minutes, 10);
      if (!Number.isFinite(minutes) || minutes < 0) minutes = 0;
      if (minutes > 59) minutes = 59;
      const durationMinutes = Number.isFinite(Number(row.durationMinutes))
        ? Math.max(0, Math.round(Number(row.durationMinutes)))
        : delayDurationMinutes(hours, minutes);
      return {
        ...row,
        id: row.id || `delay-${plan?.id || 'plan'}-${durationMinutes}`,
        delayDate: normalizePlanDate(row.delayDate),
        delayTime: normalizePlanTime(row.delayTime),
        hours,
        minutes,
        durationMinutes,
        reason: String(row.reason || '').trim()
      };
    });
  }
  const reason = String(plan?.delayReason || '').trim();
  if (!reason) return [];
  return [{
    id: `legacy-${plan?.id || 'plan'}`,
    delayDate: '',
    delayTime: '',
    hours: 0,
    minutes: 0,
    durationMinutes: 0,
    reason,
    createdAt: plan?.updatedAt || plan?.createdAt || '',
    legacy: true
  }];
};

/** Move start and completion by the same amount so the processing duration stays unchanged. */
export const shiftPlanByMinutes = (plan, deltaMinutes) => {
  const delta = Math.round(Number(deltaMinutes) || 0);
  if (!delta || !plan) return plan;
  const startDt = parsePlanDateTime(plan.startDate, plan.startTime);
  const endDt = parsePlanDateTime(plan.endDate, plan.endTime);
  if (!startDt && !endDt) return plan;

  const next = { ...plan };
  let durationMs = null;
  if (startDt && endDt && endDt > startDt) durationMs = endDt.getTime() - startDt.getTime();
  else if (parseFloat(plan.hours) > 0) durationMs = Math.round(parseFloat(plan.hours) * 3600 * 1000);

  if (startDt) {
    const newStart = new Date(startDt.getTime() + delta * 60000);
    next.startDate = formatPlanDate(newStart);
    next.startTime = formatPlanTime(newStart);
    if (durationMs != null) {
      const newEnd = new Date(newStart.getTime() + durationMs);
      next.endDate = formatPlanDate(newEnd);
      next.endTime = formatPlanTime(newEnd);
      const hoursNum = durationMs / 3600000;
      next.hours = plan.hours && Math.abs(parseFloat(plan.hours) - hoursNum) < 0.001
        ? String(plan.hours)
        : hoursNum.toFixed(2);
      return next;
    }
  }
  if (endDt) {
    const newEnd = new Date(endDt.getTime() + delta * 60000);
    next.endDate = formatPlanDate(newEnd);
    next.endTime = formatPlanTime(newEnd);
  }
  return next;
};

const isSubsequentPlan = (plan, anchor, cutoff) => {
  if (!plan || !anchor || plan.id === anchor.id || !cutoff) return false;
  const startDt = parsePlanDateTime(plan.startDate, plan.startTime);
  if (!startDt) return false;
  return startDt.getTime() > cutoff.getTime();
};

/**
 * Apply only the change in this plan's total delay.
 * Saving again with the same history does not move the queue a second time.
 * The anchor plan's own start and completion stay as entered.
 */
export const applyDelayAdjustment = (anchor, allPlans, { parties = [], deliveryChallans = [] } = {}) => {
  const plans = allPlans || [];
  if (!anchor) return { nextPlans: plans, shiftedCount: 0, deltaMinutes: 0 };

  const history = normalizeDelayHistory(anchor);
  const total = totalDelayMinutes(history);
  const applied = Math.max(0, Math.round(Number(anchor.appliedDelayMinutes) || 0));
  const delta = total - applied;
  const anchorKey = resolvePartyKey(anchor, parties);
  const cutoff = parsePlanDateTime(anchor.startDate, anchor.startTime)
    || parsePlanDateTime(anchor.endDate, anchor.endTime);

  const updatedAnchor = {
    ...anchor,
    delayHistory: history,
    appliedDelayMinutes: (!anchorKey || !cutoff) ? applied : total
  };

  if (!delta || !anchorKey || !cutoff) {
    return {
      nextPlans: plans.map((plan) => (plan.id === anchor.id ? updatedAnchor : plan)),
      shiftedCount: 0,
      deltaMinutes: 0
    };
  }

  let shiftedCount = 0;
  const nextPlans = plans.map((plan) => {
    if (plan.id === anchor.id) return updatedAnchor;
    if (resolvePartyKey(plan, parties) !== anchorKey) return plan;
    if (!isPendingQueuePlan(plan, deliveryChallans)) return plan;
    if (!isSubsequentPlan(plan, anchor, cutoff)) return plan;
    shiftedCount += 1;
    return shiftPlanByMinutes(plan, delta);
  });

  return { nextPlans, shiftedCount, deltaMinutes: delta };
};

/** Most recently saved plan in the same party queue, if a party is known. */
export const latestSavedPlan = (plans, current, parties = []) => {
  const key = resolvePartyKey(current, parties);
  const others = (plans || []).filter((plan) => plan && !plan.isDeleted && plan.id !== current?.id);
  const pool = key ? others.filter((plan) => resolvePartyKey(plan, parties) === key) : others;
  if (!pool.length) return null;
  return [...pool].sort((a, b) => {
    const ta = Date.parse(a.createdAt) || 0;
    const tb = Date.parse(b.createdAt) || 0;
    if (tb !== ta) return tb - ta;
    return String(b.id || '').localeCompare(String(a.id || ''));
  })[0];
};

/**
 * A fresh plan is delayed to start when the previous fresh plan finishes.
 * A plan that was edited by hand does not delay the plan saved after it.
 */
export const delayFreshPlanAfterPrevious = (plan, previous) => {
  if (!plan || !previous || previous.manualSchedule || previous.id === plan.id) {
    return { plan, delayed: false };
  }
  const prevEnd = parsePlanDateTime(previous.endDate, previous.endTime);
  if (!prevEnd) return { plan, delayed: false };

  const start = parsePlanDateTime(plan.startDate, plan.startTime);
  const end = parsePlanDateTime(plan.endDate, plan.endTime);
  if (start && start.getTime() >= prevEnd.getTime()) return { plan, delayed: false };

  let durationMs = null;
  if (start && end && end > start) durationMs = end.getTime() - start.getTime();
  else if (parseFloat(plan.hours) > 0) durationMs = Math.round(parseFloat(plan.hours) * 3600 * 1000);

  const newStart = new Date(prevEnd.getTime());
  const next = {
    ...plan,
    startDate: formatPlanDate(newStart),
    startTime: formatPlanTime(newStart),
    autoDelayedFrom: previous.id,
    manualSchedule: false
  };
  if (durationMs != null) {
    const newEnd = new Date(newStart.getTime() + durationMs);
    next.endDate = formatPlanDate(newEnd);
    next.endTime = formatPlanTime(newEnd);
    const hoursNum = durationMs / 3600000;
    next.hours = plan.hours && Math.abs(parseFloat(plan.hours) - hoursNum) < 0.001
      ? String(plan.hours)
      : hoursNum.toFixed(2);
  }
  return { plan: next, delayed: true };
};

export const performCarryForward = (anchorPlan, allPlans, deliveryChallans = []) => {
  if (!anchorPlan?.endDate || !anchorPlan?.endTime) {
    return { nextPlans: allPlans, shiftedCount: 0 };
  }

  const anchorEnd = parsePlanDateTime(anchorPlan.endDate, anchorPlan.endTime);
  if (!anchorEnd) return { nextPlans: allPlans, shiftedCount: 0 };

  const otherPlans = (allPlans || []).filter(p =>
    !p.isDeleted &&
    p.id !== anchorPlan.id &&
    p.status !== 'Done' &&
    p.status !== 'Cancel' &&
    !isPlanDispatched(p, deliveryChallans)
  );

  if (otherPlans.length === 0) return { nextPlans: allPlans, shiftedCount: 0 };

  const sorted = [...otherPlans].sort((a, b) => {
    const dtA = parsePlanDateTime(a.startDate, a.startTime) || new Date(a.createdAt || 0);
    const dtB = parsePlanDateTime(b.startDate, b.startTime) || new Date(b.createdAt || 0);
    return dtA - dtB;
  });

  let currentChainEnd = new Date(anchorEnd.getTime());
  let shiftedCount = 0;
  const updatedMap = new Map();

  for (const plan of sorted) {
    const startDt = parsePlanDateTime(plan.startDate, plan.startTime);
    const endDt = parsePlanDateTime(plan.endDate, plan.endTime);

    let durationMs = 8 * 3600 * 1000;
    if (startDt && endDt && endDt > startDt) {
      durationMs = endDt.getTime() - startDt.getTime();
    } else if (parseFloat(plan.hours) > 0) {
      durationMs = Math.round(parseFloat(plan.hours) * 3600 * 1000);
    }

    if (!startDt || startDt < currentChainEnd) {
      const newStart = new Date(currentChainEnd.getTime());
      const newEnd = new Date(newStart.getTime() + durationMs);
      const hoursNum = (durationMs / (3600 * 1000)).toFixed(2);

      updatedMap.set(plan.id, {
        ...plan,
        startDate: formatPlanDate(newStart),
        startTime: formatPlanTime(newStart),
        endDate: formatPlanDate(newEnd),
        endTime: formatPlanTime(newEnd),
        hours: hoursNum
      });

      shiftedCount++;
      currentChainEnd = newEnd;
    } else {
      if (endDt && endDt > currentChainEnd) {
        currentChainEnd = new Date(endDt.getTime());
      }
    }
  }

  const nextPlans = (allPlans || []).map(p => updatedMap.get(p.id) || p);
  return { nextPlans, shiftedCount };
};

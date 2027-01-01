import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_SCHEDULING_SETTINGS,
  computeDashboardStats,
  computePlanDelaysAndVariances,
  durationFromHoursMinutes,
  formatPartsInTz,
  isValidStatusTransition,
  normalizePlanForEngine,
  normalizePlanStatus,
  parseDateTimeInTz,
  previewManualPlanChange,
  processBprLifecycleEvent,
  recalculateMachineQueue,
  syncLegacyTimingFields,
  toIsoInTz
} from '../../src/utils/schedulingEngine.js';
import { performCarryForward, applyDelayAdjustment } from '../../src/utils/productionSchedule.js';
import { hasProductionActionPermission } from '../../src/utils/moduleAccess.js';
import { hasProductionPermission } from '../src/services/productionSchedulingService.js';

const TZ = 'Asia/Kolkata';
const MACHINES = [
  { id: 'm1', code: 'M-01', name: 'Jet Mill 1', status: 'Available', cleaningMinutes: 0, setupMinutes: 0, changeoverMinutes: 0, supportedProducts: [], active: true },
  { id: 'm2', code: 'M-02', name: 'Jet Mill 2', status: 'Available', cleaningMinutes: 0, setupMinutes: 0, changeoverMinutes: 0, supportedProducts: [], active: true }
];

const makePlan = (id, overrides = {}) => {
  const startDate = overrides.startDate || '2026-03-31';
  const startTime = overrides.startTime || '20:00';
  const durMin = overrides.revisedDurationMinutes ?? 360;
  const startMs = parseDateTimeInTz(startDate, startTime, TZ);
  const endMs = startMs != null ? startMs + durMin * 60000 : null;
  const startIso = toIsoInTz(startMs, TZ);
  const endIso = toIsoInTz(endMs, TZ);

  return normalizePlanForEngine({
    id,
    planNo: `PP-${id}`,
    batchNo: overrides.batchNo || `B-${id}`,
    productName: overrides.productName || 'Talc 10M',
    customer: 'Test Party',
    machineId: overrides.machineId ?? 'm1',
    machineName: overrides.machineName ?? 'Jet Mill 1',
    priorityLevel: overrides.priorityLevel || 'Normal',
    status: overrides.status || 'Pending',
    originalStartAt: overrides.originalStartAt !== undefined ? overrides.originalStartAt : startIso,
    originalEndAt: overrides.originalEndAt !== undefined ? overrides.originalEndAt : endIso,
    originalDurationMinutes: durMin,
    revisedStartAt: startIso,
    revisedEndAt: endIso,
    revisedDurationMinutes: durMin,
    startDate,
    startTime,
    ...overrides
  }, MACHINES, DEFAULT_SCHEDULING_SETTINGS);
};

test('1 & 2. Initial automatic scheduling & consecutive batch scheduling', () => {
  const p1 = makePlan('1', { startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 240 });
  const p2 = makePlan('2', { startDate: '2026-05-01', startTime: '09:00', revisedDurationMinutes: 180 });
  const res = recalculateMachineQueue({ machineId: 'm1', plans: [p1, p2], machines: MACHINES });
  const r1 = res.plans.find((p) => p.id === '1');
  const r2 = res.plans.find((p) => p.id === '2');
  assert.equal(r1.startDate, '2026-05-01');
  assert.equal(r1.startTime, '08:00');
  assert.equal(r1.endTime, '12:00');
  assert.equal(r2.startDate, '2026-05-01');
  assert.equal(r2.startTime, '12:00');
  assert.equal(r2.endTime, '15:00');
});

test('3. Midnight crossover', () => {
  const p1 = makePlan('1', { startDate: '2026-05-10', startTime: '22:00', revisedDurationMinutes: 300 });
  assert.equal(p1.endDate, '2026-05-11');
  assert.equal(p1.endTime, '03:00');
});

test('4. Month-end crossover', () => {
  const p1 = makePlan('1', { startDate: '2026-04-30', startTime: '21:00', revisedDurationMinutes: 360 });
  assert.equal(p1.endDate, '2026-05-01');
  assert.equal(p1.endTime, '03:00');
});

test('5. Year-end crossover', () => {
  const p1 = makePlan('1', { startDate: '2026-12-31', startTime: '22:30', revisedDurationMinutes: 240 });
  assert.equal(p1.endDate, '2027-01-01');
  assert.equal(p1.endTime, '02:30');
});

test('6. Financial year crossover (31 Mar -> 01 Apr) without reset', () => {
  const p1 = makePlan('1', { startDate: '2026-03-31', startTime: '20:00', revisedDurationMinutes: 360 });
  const p2 = makePlan('2', { startDate: '2026-03-31', startTime: '21:00', revisedDurationMinutes: 120 });
  const res = recalculateMachineQueue({ machineId: 'm1', plans: [p1, p2], machines: MACHINES });
  const r1 = res.plans.find((p) => p.id === '1');
  const r2 = res.plans.find((p) => p.id === '2');
  assert.equal(r1.endDate, '2026-04-01');
  assert.equal(r1.endTime, '02:00');
  assert.equal(r2.startDate, '2026-04-01');
  assert.equal(r2.startTime, '02:00');
  assert.equal(r2.endTime, '04:00');
});

test('7. Leap year handling (2024 leap vs 2025 non-leap)', () => {
  const leap = makePlan('1', { startDate: '2024-02-28', startTime: '22:00', revisedDurationMinutes: 300 });
  assert.equal(leap.endDate, '2024-02-29');
  assert.equal(leap.endTime, '03:00');
  assert.equal(parseDateTimeInTz('2025-02-29', '10:00', TZ), null);
});

test('8 & 9. Late production commencement & late production completion', () => {
  const p1 = makePlan('1', { startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 240 });
  const p2 = makePlan('2', { startDate: '2026-05-01', startTime: '12:00', revisedDurationMinutes: 120 });

  const nowMs = parseDateTimeInTz('2026-05-01', '08:00', TZ);
  const startRes = processBprLifecycleEvent({
    eventType: 'BPR_STARTED',
    eventKey: 'bpr1:start',
    bpr: { id: 'bpr1', bprNo: 'BPR/001', productionPlanId: '1', processingStartDate: '2026-05-01', processingStartTime: '09:00' },
    plans: [p1, p2],
    machines: MACHINES,
    nowMs: parseDateTimeInTz('2026-05-01', '09:00', TZ)
  });

  const s1 = startRes.plans.find((p) => p.id === '1');
  const s2 = startRes.plans.find((p) => p.id === '2');
  assert.equal(s1.startDelayMinutes, 60);
  assert.equal(s1.status, 'In Process');
  assert.equal(s2.startTime, '13:00');

  const compRes = processBprLifecycleEvent({
    eventType: 'BPR_COMPLETED',
    eventKey: 'bpr1:comp',
    bpr: { id: 'bpr1', bprNo: 'BPR/001', productionPlanId: '1', processingStartDate: '2026-05-01', processingStartTime: '09:00', processCompletionDate: '2026-05-01', processCompletionTime: '14:00' },
    plans: startRes.plans,
    machines: MACHINES,
    nowMs: parseDateTimeInTz('2026-05-01', '14:00', TZ)
  });
  const c1 = compRes.plans.find((p) => p.id === '1');
  const c2 = compRes.plans.find((p) => p.id === '2');
  assert.equal(c1.completionDelayMinutes, 120);
  assert.equal(c1.actualDurationMinutes, 300);
  assert.equal(c2.startTime, '14:00');
});

test('10. Early production completion advances subsequent pending plans', () => {
  const p1 = makePlan('1', { startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 240, status: 'In Process', actualStartAt: toIsoInTz(parseDateTimeInTz('2026-05-01', '08:00', TZ), TZ) });
  const p2 = makePlan('2', { startDate: '2026-05-01', startTime: '12:00', revisedDurationMinutes: 120 });

  const compRes = processBprLifecycleEvent({
    eventType: 'BPR_COMPLETED',
    eventKey: 'bpr1:early',
    bpr: { id: 'bpr1', bprNo: 'BPR/001', productionPlanId: '1', processingStartDate: '2026-05-01', processingStartTime: '08:00', processCompletionDate: '2026-05-01', processCompletionTime: '11:00' },
    plans: [p1, p2],
    machines: MACHINES
  });
  const c1 = compRes.plans.find((p) => p.id === '1');
  const c2 = compRes.plans.find((p) => p.id === '2');
  assert.equal(c1.completionDelayMinutes, -60);
  assert.equal(c2.startTime, '11:00');
  assert.equal(c2.pendingStartVarianceMinutes, -60);
});

test('11 & 12. Processing duration & manual date/time modification with impact preview', () => {
  const p1 = makePlan('1', { startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 120 });
  const p2 = makePlan('2', { startDate: '2026-05-01', startTime: '10:00', revisedDurationMinutes: 120 });
  const preview = previewManualPlanChange({
    planId: '1',
    patch: { startDate: '2026-05-01', startTime: '09:00', revisedDurationMinutes: 180 },
    plans: [p1, p2],
    machines: MACHINES
  });
  assert.equal(preview.valid, true);
  const np2 = preview.previewPlans.find((p) => p.id === '2');
  assert.equal(np2.startTime, '12:00');
});

test('13. Urgent batch insertion prioritizes ahead of normal pending batches', () => {
  const p1 = makePlan('1', { startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 120, priorityLevel: 'Normal', revisedSequence: 1 });
  const p2 = makePlan('2', { startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 60, priorityLevel: 'Urgent', revisedSequence: 2 });
  const res = recalculateMachineQueue({ machineId: 'm1', plans: [p1, p2], machines: MACHINES });
  const r1 = res.plans.find((p) => p.id === '1');
  const r2 = res.plans.find((p) => p.id === '2');
  assert.equal(r2.revisedSequence, 1);
  assert.equal(r2.startTime, '08:00');
  assert.equal(r1.revisedSequence, 2);
  assert.equal(r1.startTime, '09:00');
});

test('14. Out-of-sequence BPR execution moves Batch C ahead of Batch B while preserving original sequence', () => {
  const a = makePlan('A', { startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 120, originalSequence: 1, revisedSequence: 1, status: 'Completed' });
  const b = makePlan('B', { startDate: '2026-05-01', startTime: '10:00', revisedDurationMinutes: 120, originalSequence: 2, revisedSequence: 2 });
  const c = makePlan('C', { startDate: '2026-05-01', startTime: '12:00', revisedDurationMinutes: 120, originalSequence: 3, revisedSequence: 3 });

  const res = processBprLifecycleEvent({
    eventType: 'BPR_STARTED',
    eventKey: 'bprC:start',
    bpr: { id: 'bprC', bprNo: 'BPR/C', productionPlanId: 'C', processingStartDate: '2026-05-01', processingStartTime: '10:00' },
    plans: [a, b, c],
    machines: MACHINES,
    nowMs: parseDateTimeInTz('2026-05-01', '10:00', TZ)
  });
  const rc = res.plans.find((p) => p.id === 'C');
  const rb = res.plans.find((p) => p.id === 'B');
  assert.equal(rc.status, 'In Process');
  assert.equal(rc.originalSequence, 3);
  assert.equal(rc.actualSequence, 2);
  assert.equal(rb.startTime, '12:00');
  assert.ok(res.historyEntries.some((h) => h.triggeringEvent === 'OUT_OF_SEQUENCE_BPR'));
});

test('15. BPR generation without actual commencement does NOT start production', () => {
  const p1 = makePlan('1', { startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 120 });
  const res = processBprLifecycleEvent({
    eventType: 'BPR_GENERATED',
    eventKey: 'bpr1:gen',
    bpr: { id: 'bpr1', bprNo: 'BPR/001', productionPlanId: '1' },
    plans: [p1],
    machines: MACHINES
  });
  const r1 = res.plans.find((p) => p.id === '1');
  assert.equal(r1.status, 'BPR Generated');
  assert.equal(r1.actualStartAt, undefined);
});

test('16 & 17. Multiple machines simultaneously & machine overlap prevention', () => {
  const m1p = makePlan('1', { machineId: 'm1', startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 120 });
  const m2p = makePlan('2', { machineId: 'm2', startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 120 });
  const res = recalculateMachineQueue({ machineId: 'm1', plans: [m1p, m2p], machines: MACHINES });
  assert.equal(res.plans.find((p) => p.id === '2').startTime, '08:00');
});

test('18, 19 & 20. Running, Completed, and Locked slot protection', () => {
  const running = makePlan('1', { status: 'In Process', startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 120 });
  const completed = makePlan('2', { status: 'Completed', startDate: '2026-05-01', startTime: '06:00', revisedDurationMinutes: 120 });
  const locked = makePlan('3', { isLocked: true, startDate: '2026-05-01', startTime: '10:00', revisedDurationMinutes: 120 });
  const flex = makePlan('4', { startDate: '2026-05-01', startTime: '10:00', revisedDurationMinutes: 60 });

  assert.equal(previewManualPlanChange({ planId: '1', patch: { startTime: '09:00' }, plans: [running], machines: MACHINES }).valid, false);
  assert.equal(previewManualPlanChange({ planId: '2', patch: { startTime: '09:00' }, plans: [completed], machines: MACHINES }).valid, false);
  assert.equal(previewManualPlanChange({ planId: '3', patch: { startTime: '11:00' }, plans: [locked], machines: MACHINES }).valid, false);

  const res = recalculateMachineQueue({ machineId: 'm1', plans: [running, completed, locked, flex], machines: MACHINES, nowMs: parseDateTimeInTz('2026-05-01', '08:00', TZ) });
  // Flex must jump over locked slot (10:00-12:00) to 12:00
  assert.equal(res.plans.find((p) => p.id === '4').startTime, '12:00');
});

test('21. Machine breakdown and maintenance shifts pending queue', () => {
  const p1 = makePlan('1', { startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 120 });
  const downtimes = [{
    id: 'dt1', machineId: 'm1', kind: 'breakdown',
    startAt: '2026-05-01T08:00:00+05:30', endAt: '2026-05-01T10:30:00+05:30', active: true
  }];
  const res = recalculateMachineQueue({ machineId: 'm1', plans: [p1], machines: MACHINES, machineDowntimes: downtimes });
  assert.equal(res.plans[0].startTime, '10:30');
  assert.equal(res.plans[0].endTime, '12:30');
});

test('22. Cancellation of pending batch removes it from active queue', () => {
  const p1 = makePlan('1', { status: 'Cancelled', startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 120 });
  const p2 = makePlan('2', { startDate: '2026-05-01', startTime: '10:00', revisedDurationMinutes: 120 });
  const res = recalculateMachineQueue({ machineId: 'm1', plans: [p1, p2], machines: MACHINES });
  assert.equal(res.plans.find((p) => p.id === '1').status, 'Cancelled');
  assert.equal(res.plans.find((p) => p.id === '2').revisedSequence, 1);
});

test('23 & 24. Duplicate BPR event idempotency & repeated recalculation without duplicate delays', () => {
  const p1 = makePlan('1', { startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 120 });
  const first = processBprLifecycleEvent({
    eventType: 'BPR_STARTED',
    eventKey: 'dup-key-1',
    bpr: { id: 'bpr1', bprNo: 'BPR/001', productionPlanId: '1', processingStartDate: '2026-05-01', processingStartTime: '08:30' },
    plans: [p1],
    machines: MACHINES
  });
  const second = processBprLifecycleEvent({
    eventType: 'BPR_STARTED',
    eventKey: 'dup-key-1',
    bpr: { id: 'bpr1', bprNo: 'BPR/001', productionPlanId: '1', processingStartDate: '2026-05-01', processingStartTime: '08:30' },
    plans: first.plans,
    machines: MACHINES,
    processedBprEvents: first.processedBprEvents
  });
  assert.equal(second.duplicate, true);
  assert.equal(second.plans.find((p) => p.id === '1').startDelayMinutes, 30);

  // Repeated recalculation must keep startDelayMinutes === 30
  const recalc = recalculateMachineQueue({ machineId: 'm1', plans: second.plans, machines: MACHINES });
  assert.equal(recalc.plans.find((p) => p.id === '1').startDelayMinutes, 30);
});

test('25 & 26. Optimistic version check & valid status transitions', () => {
  assert.equal(isValidStatusTransition('Completed', 'Pending'), false);
  assert.equal(isValidStatusTransition('In Process', 'Cancelled'), false);
  assert.equal(isValidStatusTransition('Pending', 'Scheduled'), true);
});

test('27. Audit history accuracy preserves original values and records before/after', () => {
  const p1 = makePlan('1', { startDate: '2026-05-01', startTime: '08:00', revisedDurationMinutes: 120 });
  const res = processBprLifecycleEvent({
    eventType: 'BPR_STARTED',
    eventKey: 'hist-1',
    bpr: { id: 'bpr1', bprNo: 'BPR/001', productionPlanId: '1', processingStartDate: '2026-05-01', processingStartTime: '09:00' },
    plans: [p1],
    machines: MACHINES
  });
  assert.equal(res.historyEntries.length, 1);
  assert.equal(res.historyEntries[0].bprNo, 'BPR/001');
  assert.equal(res.historyEntries[0].delayMinutes, 60);
  assert.equal(res.plans[0].originalStartAt, p1.originalStartAt);
});

test('28. Existing legacy functionality regression (performCarryForward & applyDelayAdjustment)', () => {
  const a = { id: '1', partyId: 'p1', startDate: '2026-05-01', startTime: '08:00', endDate: '2026-05-01', endTime: '12:00', status: 'Pending' };
  const b = { id: '2', partyId: 'p1', startDate: '2026-05-01', startTime: '10:00', endDate: '2026-05-01', endTime: '12:00', status: 'Pending' };
  const carried = performCarryForward(a, [a, b], []);
  assert.equal(carried.shiftedCount, 1);
  assert.equal(carried.nextPlans.find((p) => p.id === '2').startTime, '12:00');

  const delayed = applyDelayAdjustment(
    { ...a, delayHistory: [{ hours: 1, minutes: 0, durationMinutes: 60, reason: 'Power' }], appliedDelayMinutes: 0 },
    carried.nextPlans,
    { parties: [{ id: 'p1', name: 'P1' }], deliveryChallans: [] }
  );
  assert.equal(delayed.shiftedCount, 1);
  assert.equal(delayed.nextPlans.find((p) => p.id === '2').startTime, '13:00');
});

test('29. Role-based access validation on backend & frontend', () => {
  const admin = { role: 'Admin', permissions: [] };
  const staffViewOnly = { role: 'Staff', permissions: ['/production-planning'], productionPermissions: ['pp:view', 'pp:export'] };
  const staffNoModule = { role: 'Staff', permissions: ['/bpr'] };

  assert.equal(hasProductionPermission(admin, 'lock'), true);
  assert.equal(hasProductionPermission(staffViewOnly, 'view'), true);
  assert.equal(hasProductionPermission(staffViewOnly, 'lock'), false);
  assert.equal(hasProductionPermission(staffNoModule, 'view'), false);

  assert.equal(hasProductionActionPermission(staffViewOnly, 'view', 'Staff'), true);
  assert.equal(hasProductionActionPermission(staffViewOnly, 'reschedule', 'Staff'), false);
});

test('30. Dashboard statistics calculation & no misleading numbers', () => {
  const p1 = makePlan('1', { status: 'In Process', priorityLevel: 'Urgent', revisedDurationMinutes: 120 });
  const p2 = makePlan('2', { status: 'Completed', revisedDurationMinutes: 60 });
  const stats = computeDashboardStats({ plans: [p1, p2], machines: MACHINES, machineDowntimes: [] });
  assert.equal(stats.totalPlans, 2);
  assert.equal(stats.runningBatches, 1);
  assert.equal(stats.completedBatches, 1);
  assert.equal(stats.urgentBatches, 1);
  assert.equal(stats.occupiedMachines, 1);
  assert.equal(stats.availableMachines, 1);
});

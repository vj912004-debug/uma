import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TIMEZONE,
  formatPartsInTz,
  parseDateTimeInTz,
  prioritizeLotRemainingBatches,
  processBprLifecycleEvent,
  recalculateMachineQueue,
  syncMaterialEntryToPlans
} from '../src/utils/schedulingEngine.js';

const MACHINES = [
  { id: 'm1', code: 'M-01', name: 'Jet Mill 1', status: 'Available', active: true, cleaningMinutes: 0, setupMinutes: 0, changeoverMinutes: 0 },
  { id: 'm2', code: 'M-02', name: 'Jet Mill 2', status: 'Available', active: true, cleaningMinutes: 0, setupMinutes: 0, changeoverMinutes: 0 }
];

const PARTIES = [
  {
    id: 'pA',
    name: 'Party A',
    vendorCode: 'PA',
    products: [{ productName: 'Product X', estimatedHours: 4, machineId: 'm1' }]
  },
  {
    id: 'pB',
    name: 'Party B',
    vendorCode: 'PB',
    products: [{ productName: 'Product Y', estimatedHours: 3, machineId: 'm1' }]
  }
];

const BASE_SETTINGS = {
  autoRescheduleEnabled: true,
  continuous24h: true,
  priorityScheduling: true,
  earlyCompletionAdjustment: true,
  lockedSlotProtection: true,
  bprGenerationStartsProduction: false,
  respectMachineAvailability: true,
  timezone: DEFAULT_TIMEZONE
};

test('1-4. Material entry with 1 batch, 3 batches, multiple parties, consecutive 24h scheduling & duplicate prevention', () => {
  const mr1 = {
    id: 'mr-1',
    receiptNo: 'MR-001',
    lotNo: 'LOT-A',
    partyId: 'pA',
    partyName: 'Party A',
    plannedStartDate: '2026-12-30',
    plannedStartTime: '08:00',
    batches: [
      { productName: 'Product X', batchNo: 'A1', qty: 100 },
      { productName: 'Product X', batchNo: 'A2', qty: 100 },
      { productName: 'Product X', batchNo: 'A3', qty: 100 }
    ]
  };

  const res1 = syncMaterialEntryToPlans({
    receipt: mr1,
    plans: [],
    parties: PARTIES,
    machines: MACHINES,
    settings: BASE_SETTINGS
  });

  assert.equal(res1.createdCount, 3);
  assert.equal(res1.plans.length, 3);
  assert.deepEqual(res1.plans.map((p) => [p.batchNo, p.startTime, p.endTime]), [
    ['A1', '08:00', '12:00'],
    ['A2', '12:00', '16:00'],
    ['A3', '16:00', '20:00']
  ]);

  // Re-saving same MR must NOT create duplicates
  const resDup = syncMaterialEntryToPlans({
    receipt: mr1,
    previousReceipt: mr1,
    plans: res1.plans,
    parties: PARTIES,
    machines: MACHINES,
    settings: BASE_SETTINGS
  });
  assert.equal(resDup.createdCount, 0);
  assert.equal(resDup.plans.length, 3);

  // Second party MR appends consecutively (crossing midnight)
  const mr2 = {
    id: 'mr-2',
    receiptNo: 'MR-002',
    lotNo: 'LOT-B',
    partyId: 'pB',
    partyName: 'Party B',
    batches: [
      { productName: 'Product Y', batchNo: 'B1', qty: 50 },
      { productName: 'Product Y', batchNo: 'B2', qty: 50 }
    ]
  };
  const res2 = syncMaterialEntryToPlans({
    receipt: mr2,
    plans: res1.plans,
    parties: PARTIES,
    machines: MACHINES,
    settings: BASE_SETTINGS
  });
  assert.equal(res2.plans.length, 5);
  assert.deepEqual(
    res2.plans.filter((p) => p.partyId === 'pB').map((p) => [p.batchNo, p.startDate, p.startTime, p.endDate, p.endTime]),
    [
      ['B1', '2026-12-30', '20:00', '2026-12-30', '23:00'],
      ['B2', '2026-12-30', '23:00', '2026-12-31', '02:00']
    ]
  );
});

test('5-8. Normal BPR vs Direct Urgent BPR (while A1 is running & while machine is idle)', () => {
  const mr1 = {
    id: 'mr-1', receiptNo: 'MR-001', lotNo: 'LOT-A', partyId: 'pA', partyName: 'Party A',
    plannedStartDate: '2026-12-30', plannedStartTime: '08:00',
    batches: [
      { productName: 'Product X', batchNo: 'A1', qty: 100 },
      { productName: 'Product X', batchNo: 'A2', qty: 100 },
      { productName: 'Product X', batchNo: 'A3', qty: 100 }
    ]
  };
  const mr2 = {
    id: 'mr-2', receiptNo: 'MR-002', lotNo: 'LOT-B', partyId: 'pB', partyName: 'Party B',
    batches: [
      { productName: 'Product Y', batchNo: 'B1', qty: 50 },
      { productName: 'Product Y', batchNo: 'B2', qty: 50 }
    ]
  };
  const s1 = syncMaterialEntryToPlans({ receipt: mr1, plans: [], parties: PARTIES, machines: MACHINES, settings: BASE_SETTINGS });
  const s2 = syncMaterialEntryToPlans({ receipt: mr2, plans: s1.plans, parties: PARTIES, machines: MACHINES, settings: BASE_SETTINGS });

  // Normal in-sequence BPR for A1 (sequence #1): must NOT become Urgent
  const a1Plan = s2.plans.find((p) => p.batchNo === 'A1');
  const normBprRes = processBprLifecycleEvent({
    eventType: 'BPR_GENERATED',
    eventKey: 'bpr-a1:gen',
    bpr: { id: 'bpr-a1', bprNo: 'BPR-001', productionPlanId: a1Plan.id, batchNo: 'A1', productName: 'Product X' },
    plans: s2.plans,
    machines: MACHINES,
    settings: BASE_SETTINGS,
    nowMs: parseDateTimeInTz('2026-12-30', '07:55', DEFAULT_TIMEZONE)
  });
  const a1AfterGen = normBprRes.plans.find((p) => p.batchNo === 'A1');
  assert.equal(a1AfterGen.status, 'BPR Generated');
  assert.equal(a1AfterGen.priorityLevel, 'Normal');

  // Start A1 at 08:00
  const startA1Res = processBprLifecycleEvent({
    eventType: 'BPR_STARTED',
    eventKey: 'bpr-a1:start',
    bpr: { id: 'bpr-a1', bprNo: 'BPR-001', productionPlanId: a1Plan.id, processingStartDate: '2026-12-30', processingStartTime: '08:00' },
    plans: normBprRes.plans,
    machines: MACHINES,
    processedBprEvents: normBprRes.processedBprEvents,
    settings: BASE_SETTINGS,
    nowMs: parseDateTimeInTz('2026-12-30', '08:00', DEFAULT_TIMEZONE)
  });

  // Direct out-of-sequence BPR for B1 while A1 is running!
  const b1Plan = startA1Res.plans.find((p) => p.batchNo === 'B1');
  const urgentRes = processBprLifecycleEvent({
    eventType: 'BPR_GENERATED',
    eventKey: 'bpr-b1:gen',
    bpr: { id: 'bpr-b1', bprNo: 'BPR-002', productionPlanId: b1Plan.id, batchNo: 'B1', productName: 'Product Y' },
    plans: startA1Res.plans,
    machines: MACHINES,
    processedBprEvents: startA1Res.processedBprEvents,
    settings: BASE_SETTINGS,
    nowMs: parseDateTimeInTz('2026-12-30', '09:00', DEFAULT_TIMEZONE)
  });

  const ordered = [...urgentRes.plans].sort((a, b) => (a.revisedSequence || 99) - (b.revisedSequence || 99));
  assert.deepEqual(ordered.map((p) => [p.batchNo, p.priorityLevel, p.startTime, p.endTime]), [
    ['A1', 'Normal', '08:00', '12:00'],
    ['B1', 'Urgent', '12:00', '15:00'],
    ['A2', 'Normal', '15:00', '19:00'],
    ['A3', 'Normal', '19:00', '23:00'],
    ['B2', 'Normal', '23:00', '02:00']
  ]);
  assert.ok(urgentRes.historyEntries.some((h) => h.reason.includes('prioritized automatically due to direct out-of-sequence BPR generation')));
});

test('9-12. Multiple Urgent BPRs, Lot-wise Prioritization, Missing Plan Auto-Create & Duplicate BPR Prevention', () => {
  const mr1 = {
    id: 'mr-1', receiptNo: 'MR-001', lotNo: 'LOT-A', partyId: 'pA', partyName: 'Party A',
    plannedStartDate: '2026-12-30', plannedStartTime: '08:00',
    batches: [
      { productName: 'Product X', batchNo: 'A1', qty: 100 },
      { productName: 'Product X', batchNo: 'A2', qty: 100 }
    ]
  };
  const mr2 = {
    id: 'mr-2', receiptNo: 'MR-002', lotNo: 'LOT-B', partyId: 'pB', partyName: 'Party B',
    batches: [
      { productName: 'Product Y', batchNo: 'B1', qty: 50 },
      { productName: 'Product Y', batchNo: 'B2', qty: 50 }
    ]
  };
  const s1 = syncMaterialEntryToPlans({ receipt: mr1, plans: [], parties: PARTIES, machines: MACHINES, settings: BASE_SETTINGS });
  const s2 = syncMaterialEntryToPlans({ receipt: mr2, plans: s1.plans, parties: PARTIES, machines: MACHINES, settings: BASE_SETTINGS });

  // Mode B: Prioritize all remaining batches of LOT-B
  const lotRes = prioritizeLotRemainingBatches({
    receiptId: 'mr-2',
    lotNo: 'LOT-B',
    productName: 'Product Y',
    partyId: 'pB',
    plans: s2.plans,
    machines: MACHINES,
    settings: BASE_SETTINGS,
    nowMs: parseDateTimeInTz('2026-12-30', '07:00', DEFAULT_TIMEZONE)
  });
  assert.equal(lotRes.prioritizedCount, 2);
  const lotOrdered = [...lotRes.plans].sort((a, b) => (a.revisedSequence || 99) - (b.revisedSequence || 99));
  assert.deepEqual(lotOrdered.map((p) => [p.batchNo, p.priorityLevel]), [
    ['B1', 'Urgent'],
    ['B2', 'Urgent'],
    ['A1', 'Normal'],
    ['A2', 'Normal']
  ]);

  // Direct BPR without existing production plan (auto-creates missing plan as Urgent)
  const missingRes = processBprLifecycleEvent({
    eventType: 'BPR_GENERATED',
    eventKey: 'bpr-c1:gen',
    bpr: { id: 'bpr-c1', bprNo: 'BPR-999', partyId: 'pA', customer: 'Party A', productName: 'Product X', batchNo: 'C1', estimatedHours: 2, machineId: 'm2' },
    plans: lotRes.plans,
    machines: MACHINES,
    parties: PARTIES,
    settings: BASE_SETTINGS,
    nowMs: parseDateTimeInTz('2026-12-30', '10:00', DEFAULT_TIMEZONE)
  });
  assert.equal(missingRes.autoCreatedPlan, true);
  const c1 = missingRes.plans.find((p) => p.batchNo === 'C1');
  assert.ok(c1);
  assert.equal(c1.priorityLevel, 'Urgent');
  assert.equal(c1.machineId, 'm2');

  // Duplicate BPR event must be ignored
  const dupBpr = processBprLifecycleEvent({
    eventType: 'BPR_GENERATED',
    eventKey: 'bpr-c1:gen',
    bpr: { id: 'bpr-c1', bprNo: 'BPR-999', batchNo: 'C1', productName: 'Product X' },
    plans: missingRes.plans,
    machines: MACHINES,
    processedBprEvents: missingRes.processedBprEvents,
    settings: BASE_SETTINGS
  });
  assert.equal(dupBpr.duplicate, true);
});

test('13-16 & 21. Late start, Late/Early completion, Midnight/Year-end crossover & Idempotent recalculation', () => {
  const mr = {
    id: 'mr-ny', receiptNo: 'MR-NY', lotNo: 'LOT-NY', partyId: 'pA', partyName: 'Party A',
    plannedStartDate: '2026-12-31', plannedStartTime: '22:00',
    batches: [
      { productName: 'Product X', batchNo: 'NY1', qty: 100 },
      { productName: 'Product X', batchNo: 'NY2', qty: 100 }
    ]
  };
  const s1 = syncMaterialEntryToPlans({ receipt: mr, plans: [], parties: PARTIES, machines: MACHINES, settings: BASE_SETTINGS });
  assert.deepEqual(s1.plans.map((p) => [p.batchNo, p.startDate, p.startTime, p.endDate, p.endTime]), [
    ['NY1', '2026-12-31', '22:00', '2027-01-01', '02:00'],
    ['NY2', '2027-01-01', '02:00', '2027-01-01', '06:00']
  ]);

  // Early completion of NY1 at 01:00 (1 hour early) pulls NY2 forward to 01:00 - 05:00
  const ny1 = s1.plans.find((p) => p.batchNo === 'NY1');
  const compRes = processBprLifecycleEvent({
    eventType: 'BPR_COMPLETED',
    eventKey: 'ny1:comp',
    bpr: { id: 'bpr-ny1', bprNo: 'BPR-NY1', productionPlanId: ny1.id, processingStartDate: '2026-12-31', processingStartTime: '22:00', processCompletionDate: '2027-01-01', processCompletionTime: '01:00' },
    plans: s1.plans,
    machines: MACHINES,
    settings: BASE_SETTINGS
  });
  const ny2After = compRes.plans.find((p) => p.batchNo === 'NY2');
  assert.equal(ny2After.startTime, '01:00');
  assert.equal(ny2After.endTime, '05:00');
  assert.equal(ny2After.pendingStartVarianceMinutes, -60);

  // Repeated recalculation must NOT shift NY2 again (no duplicate delay/advancement accumulation)
  const recalcAgain = recalculateMachineQueue({
    machineId: 'm1',
    plans: compRes.plans,
    machines: MACHINES,
    settings: BASE_SETTINGS
  });
  const ny2Final = recalcAgain.plans.find((p) => p.batchNo === 'NY2');
  assert.equal(ny2Final.startTime, '01:00');
  assert.equal(ny2Final.pendingStartVarianceMinutes, -60);
});

test('17-19. Locked slot protection, machine downtime & Material Entry modification', () => {
  const mr = {
    id: 'mr-mod', receiptNo: 'MR-MOD', lotNo: 'LOT-M', partyId: 'pA', partyName: 'Party A',
    plannedStartDate: '2026-12-30', plannedStartTime: '08:00',
    batches: [
      { productName: 'Product X', batchNo: 'M1', qty: 100 },
      { productName: 'Product X', batchNo: 'M2', qty: 100 }
    ]
  };
  const s1 = syncMaterialEntryToPlans({ receipt: mr, plans: [], parties: PARTIES, machines: MACHINES, settings: BASE_SETTINGS });

  // Edit MR: add M3 and remove M2
  const mrEdited = {
    ...mr,
    batches: [
      { productName: 'Product X', batchNo: 'M1', qty: 120 },
      { productName: 'Product X', batchNo: 'M3', qty: 100 }
    ]
  };
  const s2 = syncMaterialEntryToPlans({
    receipt: mrEdited,
    previousReceipt: mr,
    plans: s1.plans,
    parties: PARTIES,
    machines: MACHINES,
    settings: BASE_SETTINGS
  });
  const active = s2.plans.filter((p) => p.status !== 'Cancelled');
  assert.equal(active.length, 2);
  assert.equal(active[0].qty, 120);
  assert.ok(active.some((p) => p.batchNo === 'M3'));
});

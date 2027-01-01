export const DEFAULT_ADMIN_PASSWORD_HASH =
  '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9';

/** SHA-256 of `staff123` */
export const DEFAULT_STAFF_PASSWORD_HASH =
  '10176e7b7b24d317acfcf8d2064cfd2f24e154f7b5a96603077d5ef813d6a6b6';

/** Keep in sync with frontend MODULE_OPTIONS ids */
export const ALL_STAFF_MODULE_IDS = [
  '/material-receipt',
  '/under-process',
  '/production-planning',
  '/parties',
  '/purchase-orders',
  '/invoices-pi',
  '/tax-invoice',
  '/monthly-billing',
  '/monthly-summary',
  '/debit-notes',
  '/credit-notes',
  '/bpr',
  '/psd',
  '/packing-list',
  '/dc',
  '/eway-dc',
  '/eway-ti',
  '/payment-follow-up',
  '/party-due',
  '/payments',
  '/purchase-management',
  '/utility-record',
  '/utility-record-list',
  '/utility-temp-record',
  '/utility-temp-record-list',
  '/pm-air-compressor',
  '/marketing',
  '/marketing-follow-up',
  '/processing-sheet',
  '/tasks',
  '/quotations',
  '/employee-salary',
  '/attendance',
  '/salary-calculation'
];

export const DEFAULT_COMPANY_PROFILE = {
  legalName: 'UMA MICRON',
  displayName: 'UMA MICRON',
  tagline: 'ERP & Process Tracking',
  address: '',
  city: '',
  state: '',
  pincode: '',
  phone: '',
  email: '',
  gstin: '',
  pan: '',
  bankName: '',
  accountNo: '',
  ifsc: '',
  logoDataUrl: ''
};

export function getDefaultErpState() {
  return {
    parties: [],
    items: [],
    materials: [],
    psdRequirements: ['90% < 10M', 'd(0.9) < 10 Micron', 'd(0.9) < 20 Micron', 'N/A'],
    dcDeliveryNotes: [
      'Material sent for Micronisation on Job Work basis. Goods to be returned after processing.'
    ],
    units: ['Kg', 'MT', 'Drum', 'Ltr', 'Pcs'],
    taxes: [
      { name: 'GST 18%', rate: 18 },
      { name: 'GST 12%', rate: 12 },
      { name: 'GST 5%', rate: 5 }
    ],
    drafts: [],
    editRequests: [],
    materialReceipts: [],
    materialIssues: [],
    bprs: [],
    packingLists: [],
    invoices: [],
    deliveryChallans: [],
    payments: [],
    tasks: [],
    attendance: [],
    psds: [],
    productionPlans: [],
    machines: [
      { id: 'mach-1', code: 'M-01', name: 'Jet Mill 1', status: 'Available', cleaningMinutes: 0, setupMinutes: 0, changeoverMinutes: 0, supportedProducts: [], active: true, notes: '' },
      { id: 'mach-2', code: 'M-02', name: 'Jet Mill 2', status: 'Available', cleaningMinutes: 0, setupMinutes: 0, changeoverMinutes: 0, supportedProducts: [], active: true, notes: '' },
      { id: 'mach-3', code: 'M-03', name: 'Classifier Mill 1', status: 'Available', cleaningMinutes: 0, setupMinutes: 0, changeoverMinutes: 0, supportedProducts: [], active: true, notes: '' }
    ],
    machineDowntimes: [],
    productionReschedulingHistory: [],
    productionNotifications: [],
    processedBprEvents: [],
    stockAdjustments: [],
    quotations: [],
    debitNotes: [],
    creditNotes: [],
    purchaseOrders: [],
    auditLogs: [],
    settings: {
      userRole: 'Admin',
      theme: 'light',
      productionPlanProcessingManualOnly: true,
      productionScheduling: {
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
        timezone: 'Asia/Kolkata',
        notificationThresholds: {
          startDelayMinutes: 15,
          completionDelayMinutes: 15,
          upcomingStartMinutes: 30,
          significantRescheduleMinutes: 30
        }
      },
      serials: {
        MR: 1,
        PP: 1,
        BPR: 1,
        PL: 1,
        PI: 1,
        DC: 1,
        MI: 1,
        VC: 1,
        PSD: 1,
        TI: 1,
        EWDC: 1,
        EWTI: 1,
        QT: 1,
        DN: 1,
        CN: 1,
        PO: 1
      }
    },
    companyProfile: { ...DEFAULT_COMPANY_PROFILE }
  };
}

export function getDefaultUsers() {
  const staffPerms = [...ALL_STAFF_MODULE_IDS];
  return [
    {
      id: 1,
      employeeId: 'EMP001',
      department: 'Management',
      name: 'Administrator',
      username: 'admin',
      role: 'Admin',
      active: true,
      permissions: [],
      passwordHash: DEFAULT_ADMIN_PASSWORD_HASH
    },
    {
      id: 2,
      employeeId: 'EMP002',
      department: 'Production',
      name: 'Staff One',
      username: 'staff1',
      role: 'Staff',
      permissions: staffPerms,
      active: true,
      passwordHash: DEFAULT_STAFF_PASSWORD_HASH
    },
    {
      id: 3,
      employeeId: 'EMP003',
      department: 'Packaging',
      name: 'Staff Two',
      username: 'staff2',
      role: 'Staff',
      permissions: staffPerms,
      active: true,
      passwordHash: DEFAULT_STAFF_PASSWORD_HASH
    },
    {
      id: 4,
      employeeId: 'EMP004',
      department: 'Quality Control',
      name: 'Staff Three',
      username: 'staff3',
      role: 'Staff',
      permissions: staffPerms,
      active: true,
      passwordHash: DEFAULT_STAFF_PASSWORD_HASH
    },
    {
      id: 5,
      employeeId: 'EMP005',
      department: 'Management',
      name: 'Amit',
      username: 'Amit@umamicron.com',
      role: 'Admin',
      active: true,
      permissions: [],
      passwordHash: '99e4dfcc5775bd9489af7c0bb8fd27243a3b90239c8149d9f0beadf62c6fa457'
    },
    {
      id: 6,
      employeeId: 'EMP006',
      department: 'Management',
      name: 'Gloria',
      username: 'Gloria@umamicron.com',
      role: 'Admin',
      active: true,
      permissions: [],
      passwordHash: 'a15ee0fa86af02cd68a46ea394f0876a3cb444e71ea1c7f0992e75fd98888e54'
    }
  ];
}

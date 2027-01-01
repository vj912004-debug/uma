/** Selectable app modules for Staff login access. Keys are stable path ids. */
export const MODULE_OPTIONS = [
  { id: '/master', label: 'Master Setup', group: 'Master Data' },
  { id: '/parties', label: 'Parties', group: 'Master Data' },
  { id: '/production-planning', label: 'Production Planning', group: 'Production Planning' },

  { id: '/material-receipt', label: 'Material Receipt', group: 'Material Received' },
  { id: '/under-process', label: 'Under Process', group: 'Material Received' },

  { id: '/purchase-orders', label: 'Purchase Orders', group: 'Invoices & Billing' },
  { id: '/invoices-pi', label: 'Proforma Invoice', group: 'Invoices & Billing' },
  { id: '/tax-invoice', label: 'Tax Invoice', group: 'Invoices & Billing' },
  { id: '/monthly-billing', label: 'Monthly Billing', group: 'Invoices & Billing' },
  { id: '/monthly-summary', label: 'Monthly Summary', group: 'Invoices & Billing' },
  { id: '/debit-notes', label: 'Debit Note', group: 'Invoices & Billing' },
  { id: '/credit-notes', label: 'Credit Note', group: 'Invoices & Billing' },

  { id: '/bpr', label: 'BPR', group: 'Dispatch & Delivery' },
  { id: '/psd-method-master', label: 'PSD Method Master', group: 'Dispatch & Delivery' },
  { id: '/psd', label: 'PSD & TD Reports', group: 'Dispatch & Delivery' },
  { id: '/packing-list', label: 'Packing List', group: 'Dispatch & Delivery' },
  { id: '/stock-register', label: 'Stock Register', group: 'Dispatch & Delivery' },
  { id: '/dc', label: 'Delivery Challan', group: 'Dispatch & Delivery' },
  { id: '/eway-dc', label: 'E-Way (Delivery Challan)', group: 'Dispatch & Delivery', highlight: true },
  { id: '/eway-ti', label: 'E-Way (Tax Invoice)', group: 'Dispatch & Delivery', highlight: true },

  { id: '/payment-follow-up', label: 'Payment Follow-Up', group: 'Payments' },
  { id: '/payments', label: 'Payments', group: 'Payments' },
  { id: '/party-due', label: 'Party Due', group: 'Payments' },

  { id: '/purchase-management', label: 'Purchase Dashboard', group: 'Procurement & Maintenance' },
  { id: '/utility-record', label: 'Utility Record', group: 'Procurement & Maintenance' },
  { id: '/utility-temp-record', label: 'Utility Temp. Record', group: 'Procurement & Maintenance' },
  { id: '/pm-air-compressor', label: 'PM Air Compressor', group: 'Procurement & Maintenance' },

  { id: '/marketing', label: 'Lead Entry', group: 'Marketing' },
  { id: '/marketing-follow-up', label: 'Follow Up', group: 'Marketing' },

  { id: '/quotations', label: 'Quotation', group: 'Master Data' },
  { id: '/processing-sheet', label: 'Processing Sheet', group: 'Reports & Logs' },
  { id: '/customer-ledger', label: 'Customer Ledger', group: 'Reports & Logs' },
  { id: '/reports', label: 'Reports', group: 'Reports & Logs' },
  { id: '/tasks', label: 'Tasks', group: 'Reports & Logs' },
  { id: '/employee-master', label: 'Employee Master', group: 'Reports & Logs' },
  { id: '/employee-performance', label: 'Performance View', group: 'Reports & Logs' },
  { id: '/employee-salary', label: 'Employee Salary', group: 'Reports & Logs', highlight: true },
  { id: '/attendance', label: 'Attendance', group: 'Reports & Logs' },
  { id: '/salary-calculation', label: 'Salary Calculation', group: 'Reports & Logs' },
  { id: '/bonus-management', label: 'Bonus Management', group: 'Reports & Logs' },
  { id: '/payslip', label: 'Payslip', group: 'Reports & Logs' },
  { id: '/device-management', label: 'Device Management', group: 'Reports & Logs' }
];

export const ALL_STAFF_MODULE_IDS = MODULE_OPTIONS.map((m) => m.id);

/** Normalize permissions from array / JSON string / null. */
export const parsePermissionsList = (raw) => {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      value = [];
    }
  }
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((p) => String(p || '').trim()).filter(Boolean))];
};

/** Normalize legacy/alias paths to permission ids. */
export const resolvePermissionId = (pathname = '') => {
  const path = String(pathname).split('?')[0].split('#')[0];
  if (path === '/eway') return '/eway';
  if (path === '/eway-dc' || path === '/eway-ti') return path;
  if (path === '/attendance-report') return '/attendance';
  return path;
};

export const getUserPermissions = (user) => {
  if (!user) return [];
  if (user.role === 'Admin') return ALL_STAFF_MODULE_IDS;
  return parsePermissionsList(user.permissions);
};

export const canAccessModule = (user, pathname) => {
  if (!user) return false;
  if (user.role === 'Admin') return true;
  const path = resolvePermissionId(pathname);
  // Dashboard always allowed
  if (path === '/' || path === '') return true;

  const perms = getUserPermissions(user);
  if (!perms.length) return false;

  // Unified E-Way page: allow if either DC or TI (or explicit /eway) is granted
  if (path === '/eway') {
    return perms.includes('/eway') || perms.includes('/eway-dc') || perms.includes('/eway-ti');
  }

  if (perms.includes(path)) return true;

  // Marketing hash routes share /marketing permission
  if (path.startsWith('/marketing')) {
    return perms.includes('/marketing') || perms.includes(path);
  }

  return false;
};

/** Which E-Way document types this user may manage. */
export const getEwayTypeAccess = (user) => {
  if (!user || user.role === 'Admin') return { dc: true, ti: true };
  const perms = getUserPermissions(user);
  const allEway = perms.includes('/eway');
  return {
    dc: allEway || perms.includes('/eway-dc'),
    ti: allEway || perms.includes('/eway-ti')
  };
};

export const PRODUCTION_ACTION_PERMISSIONS = [
  { id: 'pp:view', label: 'View Production Planning' },
  { id: 'pp:create', label: 'Create Production Plans' },
  { id: 'pp:edit', label: 'Edit Pending Plans' },
  { id: 'pp:priority', label: 'Change Production Priority' },
  { id: 'pp:reschedule', label: 'Manual Rescheduling & Drag-Drop' },
  { id: 'pp:lock', label: 'Lock / Unlock Schedules' },
  { id: 'pp:bprCorrection', label: 'Authorized BPR Corrections' },
  { id: 'pp:history', label: 'View Audit History' },
  { id: 'pp:settings', label: 'Configure Scheduling Rules & Machines' },
  { id: 'pp:export', label: 'Export Production Reports' }
];

export const hasProductionActionPermission = (user, action, fallbackRole = 'Admin') => {
  if (!user && fallbackRole === 'Admin') return true;
  if (!user) return false;
  if (user.role === 'Admin') return true;
  if (!canAccessModule(user, '/production-planning')) return false;
  const fine = Array.isArray(user.productionPermissions) ? user.productionPermissions : null;
  if (!fine || fine.length === 0) {
    return action === 'view' || action === 'export' || action === 'history';
  }
  return fine.includes(`pp:${action}`);
};

export const groupModuleOptions = () => {
  const map = new Map();
  MODULE_OPTIONS.forEach((m) => {
    if (!map.has(m.group)) map.set(m.group, []);
    map.get(m.group).push(m);
  });
  return [...map.entries()];
};

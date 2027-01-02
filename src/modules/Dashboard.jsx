import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  IndianRupee,
  Factory,
  ClipboardList,
  FlaskConical,
  Truck,
  Eye,
  ArrowRight,
  TrendingUp,
  Users,
  Package,
  Activity,
  Sparkles,
  Search,
  X,
  MessageCircle,
  Mail
} from 'lucide-react';
import WhatsAppConnectModal from '../components/WhatsAppConnectModal';
import EmailConnectModal from '../components/EmailConnectModal';
import { checkApiHealth, getAuthToken, whatsappStatus, emailStatus } from '../api/client';
import { useAppContext } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import SearchableSelect from '../components/SearchableSelect';
import DateField from '../components/DateField';
import { formatDate, formatTime, newestFirst } from '../utils/dateUtils';
import { formatMoney, formatQty } from '../utils/numberFormat';
import { getCurrentFYKey, getFYKeysThroughCurrent } from '../utils/financialYear';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import { isEmptyDrumsLabel } from '../utils/receiptProducts';

const PURPLE = '#5b1c85';

const toDate = (value) => {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  // Prefer YYYY-MM-DD local noon to avoid UTC day-shift
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 12, 0, 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(raw.includes('T') ? raw : `${raw}T12:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** Best available document date for dashboard filtering. */
const docDateValue = (doc) =>
  doc?.date
  || doc?.invoiceDate
  || doc?.dcDate
  || doc?.plDate
  || (typeof doc?.createdAt === 'string' ? doc.createdAt.slice(0, 10) : '')
  || '';

const invoiceAmount = (inv) =>
  parseFloat(inv?.total)
  || parseFloat(inv?.grandTotal)
  || parseFloat(inv?.netAmount)
  || parseFloat(inv?.amount)
  || parseFloat(inv?.subtotal)
  || 0;

const isTaxInvoiceDoc = (inv) => {
  if (!inv || inv.isDeleted) return false;
  const no = String(inv.invoiceNo || inv.docNo || '');
  if (no.includes('/PI/') || inv.docType === 'PI' || inv.type === 'proforma') return false;
  if (no.includes('/IN/') || /\/TI\//i.test(no)) return true;
  if (inv.docType === 'TI' || inv.type === 'tax' || inv.kind === 'taxInvoice') return true;
  // Legacy records sometimes omit /IN/ — count if total exists and not marked PI
  return Boolean(no) && invoiceAmount(inv) > 0;
};

const startOfDay = (d) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
};

const endOfDay = (d) => {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
};

const inRange = (dateStr, from, to) => {
  const d = toDate(dateStr);
  if (!d) return false;
  if (from && d < startOfDay(from)) return false;
  if (to && d > endOfDay(to)) return false;
  return true;
};

const daysBetween = (from, to) => {
  const a = startOfDay(from).getTime();
  const b = startOfDay(to).getTime();
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
};

const shiftRange = (from, to, direction = -1) => {
  const len = daysBetween(from, to);
  const nextTo = new Date(startOfDay(from));
  nextTo.setDate(nextTo.getDate() + direction);
  const nextFrom = new Date(nextTo);
  nextFrom.setDate(nextFrom.getDate() - (len - 1) * (direction < 0 ? 1 : -1));
  if (direction < 0) {
    const end = new Date(startOfDay(from));
    end.setDate(end.getDate() - 1);
    const start = new Date(end);
    start.setDate(start.getDate() - (len - 1));
    return { from: start, to: end };
  }
  return { from: nextFrom, to: nextTo };
};

const money = (n) => `₹ ${formatMoney(n)}`;

const pctChange = (current, previous) => {
  if (!previous) return current ? 100 : 0;
  return Math.round(((current - previous) / Math.abs(previous)) * 100);
};

const initials = (name) =>
  String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();

const StatusDot = ({ tone }) => (
  <span className={`dash-att-dot dash-att-dot--${tone}`} />
);

const StatusPill = ({ status }) => {
  const key = String(status || 'Pending').toLowerCase().replace(/\s+/g, '-');
  const map = {
    'in-progress': 'in-process',
    planned: 'pending',
    completed: 'completed',
    done: 'completed',
    present: 'completed',
    late: 'in-process',
    absent: 'absent'
  };
  return <span className={`dash-status ${map[key] || 'pending'}`}>{status || 'Pending'}</span>;
};

const Panel = ({ title, actionLabel = 'View All', onAction, children, className = '' }) => (
  <div className={`premium-card dash-card ${className}`.trim()}>
    <div className="dash-card-head">
      <h3>{title}</h3>
      {onAction && (
        <button type="button" className="dash-link" onClick={onAction}>
          {actionLabel} <ArrowRight size={14} />
        </button>
      )}
    </div>
    {children}
    </div>
  );

const Dashboard = () => {
  const { data } = useAppContext();
  const { currentUser } = useAuth();
  const navigate = useNavigate();

  const today = useMemo(() => new Date(), []);
  const monthStart = useMemo(() => new Date(today.getFullYear(), today.getMonth(), 1), [today]);
  const monthEnd = useMemo(() => new Date(today.getFullYear(), today.getMonth() + 1, 0), [today]);
  const toLocalYmd = (d) => {
    const x = d instanceof Date ? d : new Date(d);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  };

  const [selectedFy, setSelectedFy] = useState('');
  const [rangeFrom, setRangeFrom] = useState(() => toLocalYmd(monthStart));
  const [rangeTo, setRangeTo] = useState(() => toLocalYmd(monthEnd));
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [universalQuery, setUniversalQuery] = useState('');
  const [waModalOpen, setWaModalOpen] = useState(false);
  const [waConnected, setWaConnected] = useState(false);
  const [waPhone, setWaPhone] = useState('');
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [emailConnected, setEmailConnected] = useState(false);
  const [connectedEmail, setConnectedEmail] = useState('');

  const refreshConnectionStatuses = async () => {
    try {
      const ok = await checkApiHealth();
      if (!ok || !getAuthToken()) {
        setWaConnected(false);
        setWaPhone('');
        setEmailConnected(false);
        setConnectedEmail('');
        return;
      }
      const [waRes, emRes] = await Promise.all([
        whatsappStatus().catch(() => null),
        emailStatus().catch(() => null)
      ]);
      setWaConnected(Boolean(waRes?.ready || waRes?.status === 'connected'));
      setWaPhone(waRes?.connectedPhone || '');
      setEmailConnected(Boolean(emRes?.configured));
      setConnectedEmail(emRes?.email || '');
    } catch {
      setWaConnected(false);
      setEmailConnected(false);
    }
  };

  useEffect(() => {
    refreshConnectionStatuses();
  }, []);

  const universalResults = useMemo(() => {
    const q = universalQuery.trim().toLowerCase();
    if (!q) return [];
    const out = [];
    const pushIfMatch = (moduleLabel, path, docNo, title, subtitle, dateStr, extra = '') => {
      const hay = `${moduleLabel} ${docNo || ''} ${title || ''} ${subtitle || ''} ${extra || ''}`.toLowerCase();
      if (!hay.includes(q)) return;
      out.push({
        id: `${moduleLabel}-${docNo || title}-${out.length}`,
        moduleLabel,
        path,
        docNo: docNo || '—',
        title: title || '—',
        subtitle: subtitle || '',
        dateStr: dateStr ? formatDate(dateStr) : ''
      });
    };

    (data.parties || []).filter((p) => !p.isDeleted).forEach((p) => {
      pushIfMatch('Party', '/parties', p.gstinBill || p.gstin || 'Party', p.name, [p.city, p.state].filter(Boolean).join(', '), '', p.phone1 || p.mobile);
    });
    (data.materialReceipts || []).filter((m) => !m.isDeleted).forEach((m) => {
      const batches = (m.batches || []).map((b) => b.batchNo).filter(Boolean).join(', ');
      pushIfMatch('MR', '/material-receipt', m.receiptNo, m.partyName, m.productName, m.date || m.createdAt, batches);
    });
    (data.productionPlans || []).filter((p) => !p.isDeleted).forEach((p) => {
      pushIfMatch('Plan', '/production-planning', p.planNo, p.partyName || p.customerName, `${p.productName || ''} ${p.batchNo ? `· ${p.batchNo}` : ''}`, p.date || p.createdAt, p.batchNo);
    });
    (data.invoices || []).filter((inv) => !inv.isDeleted).forEach((inv) => {
      const isTi = isTaxInvoiceDoc(inv);
      pushIfMatch(
        isTi ? 'TI' : 'PI',
        isTi ? '/tax-invoice' : '/invoices-pi',
        inv.invoiceNo || inv.docNo,
        inv.partyName || inv.customerName,
        `${inv.productName || ''}${invoiceAmount(inv) ? ` · ₹ ${formatMoney(invoiceAmount(inv), { grouped: true })}` : ''}`,
        docDateValue(inv),
        inv.batchNo
      );
    });
    (data.deliveryChallans || []).filter((d) => !d.isDeleted).forEach((d) => {
      pushIfMatch('DC', '/dc', d.dcNo, d.partyName, d.productName, d.date || d.dcDate || d.createdAt, d.batchNo);
    });
    (data.bprs || []).filter((b) => !b.isDeleted).forEach((b) => {
      pushIfMatch('BPR', '/bpr', b.bprNo, b.partyName, `${b.productName || ''} ${b.batchNo || ''}`, b.date || b.createdAt, b.batchNo);
    });
    (data.packingLists || []).filter((p) => !p.isDeleted).forEach((p) => {
      pushIfMatch('PL', '/packing-list', p.plNo, p.partyName, p.productName, p.date || p.plDate || p.createdAt, p.batchNo);
    });
    (data.psdReports || []).filter((p) => !p.isDeleted).forEach((p) => {
      pushIfMatch('PSD', '/psd', p.psdNo, p.partyName, p.productName, p.date || p.createdAt, p.batchNo);
    });
    (data.purchaseOrders || []).filter((p) => !p.isDeleted).forEach((p) => {
      pushIfMatch('PO', '/purchase-orders', p.poNo, p.partyName || p.supplierName, p.productName, p.date || p.createdAt);
    });
    (data.quotations || []).filter((qt) => !qt.isDeleted).forEach((qt) => {
      pushIfMatch('Quotation', '/quotations', qt.quotationNo, qt.partyName || qt.customerName, qt.productName, qt.date || qt.createdAt);
    });
    (data.debitNotes || []).filter((d) => !d.isDeleted).forEach((d) => {
      pushIfMatch('DN', '/debit-notes', d.noteNo, d.partyName, `${d.reason || d.particulars || ''}${d.amount ? ` · ₹ ${formatMoney(d.amount, { grouped: true })}` : ''}`, d.date || d.createdAt);
    });
    (data.creditNotes || []).filter((c) => !c.isDeleted).forEach((c) => {
      pushIfMatch('CN', '/credit-notes', c.noteNo, c.partyName, `${c.reason || c.particulars || ''}${c.amount ? ` · ₹ ${formatMoney(c.amount, { grouped: true })}` : ''}`, c.date || c.createdAt);
    });
    (data.payments || []).filter((p) => !p.isDeleted).forEach((p) => {
      pushIfMatch('Payment', '/payments', p.receiptNo || p.referenceNo || 'Receipt', p.partyName, `${p.paymentMode || ''}${p.amount ? ` · ₹ ${formatMoney(p.amount, { grouped: true })}` : ''}`, p.date || p.createdAt, p.referenceNo);
    });
    (data.employees || []).filter((e) => !e.isDeleted).forEach((e) => {
      pushIfMatch('Employee', '/employee-master', e.empId || e.code, e.name, e.department || e.designation, '', e.mobile || e.phone);
    });
    return out.slice(0, 40);
  }, [universalQuery, data]);

  const fyOptions = useMemo(() => {
    const current = getCurrentFYKey();
    const [curStart] = current.split('-').map((n) => parseInt(n, 10));
    const nextFy = `${String(curStart + 1).padStart(2, '0')}-${String(curStart + 2).padStart(2, '0')}`;
    const keys = [...getFYKeysThroughCurrent('21-22'), nextFy].reverse();
    return keys.map((code) => {
      const [y1, y2] = code.split('-');
      return {
        code,
        label: `FY 20${y1} – ${y2}${code === current ? ' (Current)' : code === nextFy ? ' (Upcoming)' : ''}`
      };
    });
  }, []);

  const handleFySelect = (fyCode) => {
    setSelectedFy(fyCode);
    if (!fyCode) {
      setRangeFrom(toLocalYmd(monthStart));
      setRangeTo(toLocalYmd(monthEnd));
      return;
    }
    const [y1] = fyCode.split('-').map((n) => parseInt(n, 10));
    const startYear = 2000 + y1;
    setRangeFrom(`${startYear}-04-01`);
    setRangeTo(`${startYear + 1}-03-31`);
  };

  const displayName = currentUser?.name || currentUser?.username || 'Admin';

  const partyOptions = useMemo(
    () => uniqueSortedOptions((data.parties || []).filter((p) => !p.isDeleted).map((p) => p.name)),
    [data.parties]
  );

  const productOptions = useMemo(() => {
    const names = [];
    (data.parties || []).forEach((p) => {
      (p.products || []).forEach((prod) => {
        if (prod?.name) names.push(prod.name);
      });
    });
    (data.materialReceipts || []).forEach((mr) => {
      if (mr.productName) names.push(mr.productName);
      (mr.productSummaries || []).forEach((s) => {
        if (s.prodName || s.productName) names.push(s.prodName || s.productName);
      });
    });
    return uniqueSortedOptions(names);
  }, [data.parties, data.materialReceipts]);

  const matchParty = (name) => !partyFilter || String(name || '').trim() === partyFilter;
  const matchProduct = (name) =>
    !productFilter
    || String(name || '').toLowerCase().includes(String(productFilter).toLowerCase());

  const filterFrom = useMemo(() => toDate(rangeFrom) || monthStart, [rangeFrom, monthStart]);
  const filterTo = useMemo(() => toDate(rangeTo) || monthEnd, [rangeTo, monthEnd]);
  const prevFilter = useMemo(() => shiftRange(filterFrom, filterTo, -1), [filterFrom, filterTo]);

  const matchesDoc = (doc, from, to) => {
    if (!doc || doc.isDeleted) return false;
    if (!inRange(docDateValue(doc), from, to)) return false;
    const partyName = doc.partyName || doc.customer || doc.customerName || '';
    const productName = doc.productName || doc.product || '';
    return matchParty(partyName) && matchProduct(productName);
  };

  const taxInvoices = useMemo(
    () => (data.invoices || []).filter(isTaxInvoiceDoc),
    [data.invoices]
  );

  const mrsById = useMemo(() => {
    const map = new Map();
    (data.materialReceipts || []).forEach((mr) => {
      if (mr?.id) map.set(String(mr.id), mr);
    });
    return map;
  }, [data.materialReceipts]);

  const bprProcessValue = (bprList) => {
    let invoiceSum = 0;
    let netKg = 0;
    let mrValue = 0;
    const receiptIds = new Set();
    (bprList || []).forEach((b) => {
      netKg += parseFloat(b.totalDispatchedNet) || parseFloat(b.totalInputQty) || 0;
      if (b.receiptId) receiptIds.add(String(b.receiptId));
    });
    taxInvoices.forEach((inv) => {
      if (inv.receiptId && receiptIds.has(String(inv.receiptId))) {
        invoiceSum += invoiceAmount(inv);
      }
    });
    if (invoiceSum > 0) return invoiceSum;
    receiptIds.forEach((id) => {
      const mr = mrsById.get(id);
      if (!mr) return;
      const v = parseFloat(mr.value);
      if (Number.isFinite(v) && v > 0) mrValue += v;
      else {
        Object.values(mr.productSettings || {}).forEach((s) => {
          const pv = parseFloat(s?.value);
          if (Number.isFinite(pv) && pv > 0) mrValue += pv;
        });
      }
    });
    if (mrValue > 0) return mrValue;
    // Fallback: show processed kg as numeric value (not fake ₹ rate)
    return netKg;
  };

  const salesNow = useMemo(
    () => taxInvoices.filter((inv) => matchesDoc(inv, filterFrom, filterTo)).reduce((s, inv) => s + invoiceAmount(inv), 0),
    [taxInvoices, filterFrom, filterTo, partyFilter, productFilter]
  );
  const salesPrev = useMemo(
    () => taxInvoices.filter((inv) => matchesDoc(inv, prevFilter.from, prevFilter.to)).reduce((s, inv) => s + invoiceAmount(inv), 0),
    [taxInvoices, prevFilter, partyFilter, productFilter]
  );

  const bprsNow = useMemo(
    () => (data.bprs || []).filter((b) => matchesDoc(b, filterFrom, filterTo)),
    [data.bprs, filterFrom, filterTo, partyFilter, productFilter]
  );
  const bprsPrev = useMemo(
    () => (data.bprs || []).filter((b) => matchesDoc(b, prevFilter.from, prevFilter.to)),
    [data.bprs, prevFilter, partyFilter, productFilter]
  );
  const bprValueNow = useMemo(() => bprProcessValue(bprsNow), [bprsNow, taxInvoices, mrsById]);
  const bprValuePrev = useMemo(() => bprProcessValue(bprsPrev), [bprsPrev, taxInvoices, mrsById]);
  const bprIsMoney = useMemo(() => {
    // Money when invoices or MR declared value contributed; otherwise value is kg
    let hasMoney = false;
    const receiptIds = new Set(bprsNow.map((b) => b.receiptId).filter(Boolean).map(String));
    if (taxInvoices.some((inv) => inv.receiptId && receiptIds.has(String(inv.receiptId)) && invoiceAmount(inv) > 0)) {
      hasMoney = true;
    } else {
      receiptIds.forEach((id) => {
        const mr = mrsById.get(id);
        if (!mr) return;
        if (parseFloat(mr.value) > 0) hasMoney = true;
        Object.values(mr.productSettings || {}).forEach((s) => {
          if (parseFloat(s?.value) > 0) hasMoney = true;
        });
      });
    }
    return hasMoney;
  }, [bprsNow, taxInvoices, mrsById]);

  const packingNow = useMemo(
    () => (data.packingLists || []).filter((p) => matchesDoc(p, filterFrom, filterTo)),
    [data.packingLists, filterFrom, filterTo, partyFilter, productFilter]
  );
  const packingPrev = useMemo(
    () => (data.packingLists || []).filter((p) => matchesDoc(p, prevFilter.from, prevFilter.to)),
    [data.packingLists, prevFilter, partyFilter, productFilter]
  );

  const psdNow = useMemo(
    () => (data.psds || []).filter((p) => matchesDoc(p, filterFrom, filterTo)),
    [data.psds, filterFrom, filterTo, partyFilter, productFilter]
  );
  const psdPrev = useMemo(
    () => (data.psds || []).filter((p) => matchesDoc(p, prevFilter.from, prevFilter.to)),
    [data.psds, prevFilter, partyFilter, productFilter]
  );

  const dcNow = useMemo(
    () => (data.deliveryChallans || []).filter((d) => matchesDoc(d, filterFrom, filterTo)),
    [data.deliveryChallans, filterFrom, filterTo, partyFilter, productFilter]
  );

  const kpis = [
    {
      title: 'Total Sales',
      value: money(salesNow),
      delta: pctChange(salesNow, salesPrev),
      deltaLabel: 'vs prior period',
      icon: IndianRupee,
      path: '/tax-invoice',
      tone: 'purple'
    },
    {
      title: 'BPR Processing',
      value: bprIsMoney ? money(bprValueNow) : `${formatQty(bprValueNow)} Kg`,
      delta: pctChange(bprValueNow, bprValuePrev),
      deltaLabel: `${bprsNow.length} BPR · vs prior`,
      icon: Factory,
      path: '/bpr',
      tone: 'violet'
    },
    {
      title: 'Packing List',
      value: String(packingNow.length),
      delta: pctChange(packingNow.length, packingPrev.length),
      deltaLabel: 'vs prior period',
      icon: ClipboardList,
      path: '/packing-list',
      tone: 'blue'
    },
    {
      title: 'PSD Record',
      value: String(psdNow.length),
      delta: pctChange(psdNow.length, psdPrev.length),
      deltaLabel: 'vs prior period',
      icon: FlaskConical,
      path: '/psd',
      tone: 'teal'
    },
    {
      title: 'Dispatches',
      value: String(packingNow.length + dcNow.length),
      deltaLabel: `${packingNow.length} PL, ${dcNow.length} Delivery Challan`,
      icon: Truck,
      path: '/dc',
      tone: 'orange',
      hideTrend: true
    }
  ];

  const productionRows = useMemo(() => {
    const plans = newestFirst((data.productionPlans || []).filter((p) => {
      if (p.isDeleted) return false;
      const name = p.productName || p.product || '';
      const batch = p.batchNo || p.batchNumber || '';
      return !p.isEmptyDrums && !isEmptyDrumsLabel(name) && !isEmptyDrumsLabel(batch);
    }));
    return plans
      .filter((p) => matchParty(p.customer || p.partyName) && matchProduct(p.productName || p.product))
      .slice(0, 6)
      .map((p, idx) => {
        const statusRaw = String(p.status || '').trim();
        let status = 'Planned';
        if (/done|complete/i.test(statusRaw)) status = 'Completed';
        else if (statusRaw && !/cancel/i.test(statusRaw)) status = 'In Progress';
        return {
          id: p.id || `plan-${idx}`,
          bprNo: p.batchNo || p.planNo || p.bprNo || '—',
          product: p.productName || p.product || '—',
          qty: p.qty ? `${p.qty} Drums` : '—',
          status
        };
      });
  }, [data.productionPlans, partyFilter, productFilter]);

  const attendanceRows = useMemo(() => {
    const todayIso = today.toISOString().slice(0, 10);
    const rows = (data.attendance || []).filter((a) => !a.isDeleted && a.date === todayIso);
    const source = rows.length
      ? rows
      : (data.users || [])
        .filter((u) => u.active !== false && u.role !== 'Admin')
        .slice(0, 6)
        .map((u) => ({
          id: u.id,
          employeeName: u.name || u.username,
          shiftType: u.shiftType || '9hr',
          status: '—'
        }));
    return source.slice(0, 6).map((row) => {
      const status = String(row.status || row.attendance || 'Present');
      let tone = 'present';
      if (/late/i.test(status)) tone = 'late';
      else if (/absent/i.test(status)) tone = 'absent';
      else if (status === '—') tone = 'pending';
      const shift = row.shiftType === '12hr' || /night|12/i.test(row.shift || '')
        ? 'Night 12 hrs'
        : (row.shift || 'Day 9 hrs');
      return {
        id: row.id || row.userId || row.employeeName,
        name: row.employeeName || row.name || row.username || '—',
        shift,
        status: status === '—' ? 'Pending' : status,
        tone
      };
    });
  }, [data.attendance, data.users, today]);

  const dispatchRows = useMemo(() => {
    const rows = [
      ...dcNow.map((d) => ({
        id: `dc-${d.id}`,
        party: d.partyName || '—',
        product: d.productName || '—',
        qty: d.qty != null ? `${formatQty(d.qty)} kg` : '—',
        date: formatDate(docDateValue(d)) || '—'
      })),
      ...packingNow.map((p) => ({
        id: `pl-${p.id}`,
        party: p.partyName || '—',
        product: p.productName || '—',
        qty: p.totalWeight != null
          ? `${formatQty(p.totalWeight)} kg`
          : (p.qty != null ? `${formatQty(p.qty)} kg` : '—'),
        date: formatDate(docDateValue(p)) || '—'
      }))
    ];
    return rows.slice(0, 6);
  }, [dcNow, packingNow]);

  const recentActivity = useMemo(() => {
    const logs = newestFirst(data.auditLogs || []).slice(0, 8);
    return logs.map((log) => {
      const ts = toDate(log.timestamp || log.createdAt);
      const time = ts ? formatTime(ts) : '—';
      const action = log.action || 'UPDATE';
      const module = log.module || 'Record';
      const label = action === 'CREATE'
        ? `Created ${module}`
        : action === 'UPDATE'
          ? `Updated ${module}`
          : action === 'DELETE'
            ? `Deleted ${module}`
            : `${action} ${module}`;
      const docId = log.refNo || log.newValue?.quotationNo || log.newValue?.invoiceNo
        || log.newValue?.dcNo || log.newValue?.bprNo || log.newValue?.receiptNo
        || log.details || '—';
      return {
        id: log.id || `${time}-${label}`,
        time,
        user: log.user || log.username || 'System',
        activity: label,
        docId: String(docId).slice(0, 28)
      };
    });
  }, [data.auditLogs]);

  const customers = (data.parties || []).filter((p) => !p.isDeleted).length;
  const products = productOptions.length;
  const filteredRangeLabel = `${formatDate(rangeFrom) || rangeFrom} - ${formatDate(rangeTo) || rangeTo}`;
  const kpiCards = kpis;

  return (
    <div className="dash-page dash-page--admin">
      <header className="dash-welcome">
        <div>
          <h1 className="dash-welcome-title">Welcome, {displayName}</h1>
          <p className="dash-welcome-sub">Here&apos;s what&apos;s happening with your business today.</p>
        </div>
        <div className="dash-filters">
          <div className="dash-filter">
            <span className="dash-filter-label">Financial Year</span>
            <select
              className="input-field"
              value={selectedFy}
              onChange={(e) => handleFySelect(e.target.value)}
              aria-label="Financial Year"
            >
              <option value="">Current Month / Custom</option>
              {fyOptions.map((fy) => (
                <option key={fy.code} value={fy.code}>{fy.label}</option>
              ))}
            </select>
          </div>
          <div className="dash-filter">
            <span className="dash-filter-label">Date Range</span>
            <div className="dash-filter-dates">
              <DateField className="input-field" value={rangeFrom} onChange={(e) => { setSelectedFy(''); setRangeFrom(e.target.value); }} />
              <span>–</span>
              <DateField className="input-field" value={rangeTo} onChange={(e) => { setSelectedFy(''); setRangeTo(e.target.value); }} />
            </div>
          </div>
          <div className="dash-filter">
            <span className="dash-filter-label">Party</span>
            <SearchableSelect
              className="input-field"
              value={partyFilter}
              onChange={(e) => setPartyFilter(e.target.value)}
              placeholder="All Parties"
              remember={false}
            >
              <option value="">All Parties</option>
              {partyOptions.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </SearchableSelect>
          </div>
          <div className="dash-filter">
            <span className="dash-filter-label">Products</span>
            <SearchableSelect
              className="input-field"
              value={productFilter}
              onChange={(e) => setProductFilter(e.target.value)}
              placeholder="All Products"
              remember={false}
            >
              <option value="">All Products</option>
              {productOptions.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </SearchableSelect>
          </div>
          <div className="dash-filter">
            <span className="dash-filter-label">WhatsApp</span>
            <button
              type="button"
              className="btn"
              onClick={() => setWaModalOpen(true)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                background: waConnected ? '#dcfce7' : '#fff',
                borderColor: waConnected ? '#25D366' : 'var(--border-color)',
                color: waConnected ? '#166534' : 'var(--brand-purple)',
                fontWeight: 700,
                whiteSpace: 'nowrap',
                height: '38px',
                boxSizing: 'border-box'
              }}
              title="Scan QR & Connect WhatsApp"
            >
              <MessageCircle size={15} color="#25D366" />
              {waConnected ? `Connected${waPhone ? ` (+${waPhone})` : ''}` : 'Connect WhatsApp'}
            </button>
          </div>
          <div className="dash-filter">
            <span className="dash-filter-label">Email</span>
            <button
              type="button"
              className="btn"
              onClick={() => setEmailModalOpen(true)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                background: emailConnected ? 'var(--brand-purple-light)' : '#fff',
                borderColor: emailConnected ? 'var(--brand-purple)' : 'var(--border-color)',
                color: 'var(--brand-purple)',
                fontWeight: 700,
                whiteSpace: 'nowrap',
                height: '38px',
                boxSizing: 'border-box'
              }}
              title="Connect Email for Sending Documents"
            >
              <Mail size={15} color="var(--brand-purple)" />
              {emailConnected ? `Connected (${connectedEmail})` : 'Connect Email'}
            </button>
          </div>
        </div>
      </header>

      <p className="dash-range-hint">Showing {filteredRangeLabel}</p>

      {/* Universal Search (Dashboard Only) */}
      <div className="premium-card" style={{ padding: '0.65rem 0.9rem', marginBottom: '0.85rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
          <Search size={17} style={{ color: 'var(--brand-purple)', flexShrink: 0 }} />
          <input
            type="text"
            className="input-field"
            value={universalQuery}
            onChange={(e) => setUniversalQuery(e.target.value)}
            placeholder="Universal Search across Dashboard (Party, Product, Batch No., TI / PI / PO / DC / BPR / PL / MR / Quotation / UTR...)"
            style={{ flex: 1, border: 'none', boxShadow: 'none', padding: '0.25rem 0', background: 'transparent' }}
          />
          {universalQuery && (
            <button
              type="button"
              className="btn"
              onClick={() => setUniversalQuery('')}
              title="Clear Search"
              style={{ padding: '0.25rem 0.45rem' }}
            >
              <X size={14} />
            </button>
          )}
        </div>
        {universalQuery.trim() && (
          <div style={{ marginTop: '0.6rem', borderTop: '1px solid var(--border-color)', paddingTop: '0.55rem', maxHeight: 280, overflowY: 'auto' }}>
            {universalResults.length === 0 ? (
              <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', padding: '0.4rem 0' }}>
                No matching records found for &ldquo;{universalQuery.trim()}&rdquo;.
              </div>
            ) : (
              <div style={{ display: 'grid', gap: '0.35rem' }}>
                {universalResults.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.path)}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '78px 150px 1fr auto',
                      gap: '0.65rem',
                      alignItems: 'center',
                      textAlign: 'left',
                      padding: '0.42rem 0.6rem',
                      borderRadius: '8px',
                      border: '1px solid #ede9fe',
                      background: '#faf7ff',
                      cursor: 'pointer',
                      fontSize: '0.8rem'
                    }}
                  >
                    <span className="pp-badge st-planning" style={{ justifyContent: 'center' }}>{item.moduleLabel}</span>
                    <strong style={{ color: 'var(--brand-purple)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.docNo}</strong>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <strong>{item.title}</strong>
                      {item.subtitle ? <span style={{ color: '#64748b' }}> — {item.subtitle}</span> : null}
                    </span>
                    <span style={{ color: '#64748b', fontSize: '0.75rem', whiteSpace: 'nowrap' }}>{item.dateStr}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="dash-kpi-grid">
        {kpiCards.map((kpi) => (
          <button
            key={kpi.title}
            type="button"
            className={`dash-kpi dash-kpi--${kpi.tone}`}
            onClick={() => kpi.path && navigate(kpi.path)}
          >
            <div className="dash-kpi-top">
              <span className="dash-kpi-label">{kpi.title}</span>
              <span className="dash-kpi-icon">
                <kpi.icon size={18} />
              </span>
            </div>
            <span className="dash-kpi-value">{kpi.value}</span>
            <span className={`dash-kpi-sub ${kpi.hideTrend ? '' : (kpi.delta >= 0 ? 'up' : 'down')}`}>
              {!kpi.hideTrend && (
                <>
                  <TrendingUp size={12} style={{ transform: kpi.delta < 0 ? 'rotate(180deg)' : undefined }} />
                  {Math.abs(kpi.delta)}% {kpi.deltaLabel}
                </>
              )}
              {kpi.hideTrend && kpi.deltaLabel}
            </span>
          </button>
        ))}
      </div>

      <div className="dash-mid-grid dash-mid-grid--3">
        <Panel title="Production Planning" onAction={() => navigate('/production-planning')}>
          <div className="dash-table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>Sr. No</th>
                  <th>BPR No.</th>
                  <th>Product</th>
                  <th>Planned Qty</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {productionRows.length === 0 ? (
                  <tr><td colSpan={6} className="dash-empty">No production plans yet.</td></tr>
                ) : productionRows.map((row, idx) => (
                  <tr key={row.id} onClick={() => navigate('/production-planning')}>
                    <td>{idx + 1}</td>
                    <td className="dash-strong">{row.bprNo}</td>
                    <td>{row.product}</td>
                    <td>{row.qty}</td>
                    <td><StatusPill status={row.status} /></td>
                    <td>
                      <button type="button" className="dash-icon-btn" title="View" onClick={(e) => { e.stopPropagation(); navigate('/production-planning'); }}>
                        <Eye size={15} />
            </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Employee Attendance" onAction={() => navigate('/attendance')} actionLabel="View Details">
          <div className="dash-table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>Sr. No</th>
                  <th>Name</th>
                  <th>Shift</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {attendanceRows.length === 0 ? (
                  <tr><td colSpan={4} className="dash-empty">No attendance for today.</td></tr>
                ) : attendanceRows.map((row, idx) => (
                  <tr key={row.id} onClick={() => navigate('/attendance')}>
                    <td>{idx + 1}</td>
                    <td>
                      <div className="dash-person">
                        <span className="dash-avatar">{initials(row.name)}</span>
                        <span>{row.name}</span>
                      </div>
                    </td>
                    <td>{row.shift}</td>
                    <td>
                      <span className="dash-att-status">
                        <StatusDot tone={row.tone} />
                        {row.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Dispatches for the Week" onAction={() => navigate('/dc')}>
          <div className="dash-table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>Sr. No</th>
                  <th>Party</th>
                  <th>Product</th>
                  <th>Qty</th>
                  <th>Dispatch Date</th>
                </tr>
              </thead>
              <tbody>
                {dispatchRows.length === 0 ? (
                  <tr><td colSpan={5} className="dash-empty">No dispatches this week.</td></tr>
                ) : dispatchRows.map((row, idx) => (
                  <tr key={row.id} onClick={() => navigate('/dc')}>
                    <td>{idx + 1}</td>
                    <td className="dash-strong">{row.party}</td>
                    <td>{row.product}</td>
                    <td>{row.qty}</td>
                    <td>{row.date}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        </div>

      <div className="dash-bottom-grid dash-bottom-grid--2">
        <Panel title="Recent Activity" onAction={() => navigate('/system-logs')} actionLabel="View All">
          <div className="dash-table-wrap">
            <table className="dash-table">
              <thead>
                <tr>
                  <th>Sr. No</th>
                  <th>Time</th>
                  <th>User</th>
                  <th>Activity</th>
                  <th>Document</th>
                </tr>
              </thead>
              <tbody>
                {recentActivity.length === 0 ? (
                  <tr><td colSpan={5} className="dash-empty">No recent activity.</td></tr>
                ) : recentActivity.map((row, idx) => (
                  <tr key={row.id}>
                    <td>{idx + 1}</td>
                    <td>{row.time}</td>
                    <td>{row.user}</td>
                    <td>{row.activity}</td>
                    <td className="dash-strong">{row.docId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Company Highlights" className="dash-highlights-card">
          <div className="dash-highlights">
            <div className="dash-highlight">
              <Users size={18} />
              <div>
                <span className="dash-highlight-label">Total Customers</span>
                <strong>{customers}</strong>
                  </div>
            </div>
            <div className="dash-highlight">
              <Package size={18} />
              <div>
                <span className="dash-highlight-label">Total Products</span>
                <strong>{products}</strong>
          </div>
        </div>
            <div className="dash-highlight">
              <Factory size={18} />
              <div>
                <span className="dash-highlight-label">Processing Capacity</span>
                <strong>300 MT / Month</strong>
      </div>
          </div>
            <div className="dash-highlight">
              <Activity size={18} />
              <div>
                <span className="dash-highlight-label">Factory Uptime</span>
                <strong>98%</strong>
          </div>
        </div>
          </div>
          <div className="dash-banner">
            <Sparkles size={16} />
            Let&apos;s achieve more together.
          </div>
        </Panel>
      </div>

      <footer className="dash-footer">
        <span>© {new Date().getFullYear()} UMA MICRON — Micronization of API&apos;s</span>
        <span>Version 1.0</span>
      </footer>
      <WhatsAppConnectModal
        open={waModalOpen}
        onClose={() => { setWaModalOpen(false); refreshConnectionStatuses(); }}
        onConnected={() => refreshConnectionStatuses()}
      />
      <EmailConnectModal
        open={emailModalOpen}
        onClose={() => { setEmailModalOpen(false); refreshConnectionStatuses(); }}
        onConnected={() => refreshConnectionStatuses()}
      />
    </div>
  );
};

export default Dashboard;

import { formatMoney, formatQty } from '../utils/numberFormat';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useAppContext } from '../context/AppContext';
import { useLocation } from 'react-router-dom';
import DateField from '../components/DateField';
import { 
  Search, 
  Building2, 
  Package, 
  FileText, 
  Receipt,
  FileCheck,
  Percent,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Eye,
  Layers,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Table,
  Banknote,
  X
} from 'lucide-react';
import ExportButton from '../components/ExportButton';
import {
  getReceiptPayments,
  getReceiptBillAmount,
  getReceiptOutstanding,
  getReceiptEffectivePaid,
  getReceiptEffectiveTds,
  hasSheetOverride,
  getMergedSheetOverrides,
  samePartyRef,
  isTaxInvoiceDoc
} from '../utils/paymentTotals';
import SearchableSelect from '../components/SearchableSelect';
import { MoneyDecimalInput } from '../components/QtyDecimalInput';
import StatusTabBar from '../components/StatusTabBar';
import { getCurrentFYKey, getFYOfDate } from '../utils/financialYear';
import {
  getProductQty,
  getReceiptProductNames,
  isEmptyDrumsLabel,
  receiptProductOptions
} from '../utils/receiptProducts';

const DATE_COLUMNS = new Set(['date', 'bprDate', 'dcDate', 'invoiceDate']);

/** "26-27" → "2026-2027" for the Party Wise Due heading. */
const formatFyHeading = (fyKey) => {
  const [start, end] = String(fyKey || '').split('-');
  const startYear = 2000 + parseInt(start, 10);
  const endYear = 2000 + parseInt(end, 10);
  if (!Number.isFinite(startYear) || !Number.isFinite(endYear)) return fyKey;
  return `${startYear}-${endYear}`;
};

/** Master table columns the user can show/hide on screen. */
const MASTER_SCREEN_COLS = [
  { key: 'srNo', label: 'Sr No' },
  { key: 'date', label: 'M.R. Date' },
  { key: 'partyName', label: 'Party Name' },
  { key: 'productName', label: 'Product' },
  { key: 'receivedQty', label: 'Recd Qty' },
  { key: 'invPiNo', label: 'Inv / Proforma Invoice Number' },
  { key: 'bprNo', label: 'BPR No' },
  { key: 'bprDate', label: 'BPR Generation Date' },
  { key: 'dcNo', label: 'Delivery Challan Number' },
  { key: 'dcDate', label: 'Dispatch Date' },
  { key: 'invoiceDate', label: 'Invoice Date' },
  { key: 'totalBill', label: 'Bill Amount' },
  { key: 'paid', label: 'Amount Paid' },
  { key: 'tdsDeduction', label: 'TDS Amount' },
  { key: 'paymentDates', label: 'Total Recd Date' },
  { key: 'amountsReceived', label: 'Total Recd' },
  { key: 'outstanding', label: 'Outstanding' },
  { key: 'dueStatus', label: 'Status' },
  { key: 'action', label: 'Action' }
];

const DEFAULT_VISIBLE_COLS = MASTER_SCREEN_COLS.map((c) => c.key);

const toDateInputValue = (val) => {
  if (!val) return '';
  const str = String(val).trim();
  const first = str.split(',')[0].trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(first)) return first;
  const d = new Date(first.length === 10 ? `${first}T00:00:00` : first);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().split('T')[0];
};

const productKeyOf = (name) => String(name || '').trim().toLowerCase();

const ProductNameField = ({ value, onChange }) => {
  const ref = useRef(null);
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };
  useEffect(() => { fit(); }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value ?? ''}
      title={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
      onInput={fit}
      style={{
        width: '200px',
        minWidth: '200px',
        maxWidth: '200px',
        boxSizing: 'border-box',
        display: 'block',
        resize: 'none',
        overflow: 'hidden',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        overflowWrap: 'anywhere',
        lineHeight: '1.35',
        background: 'transparent',
        border: '1px solid transparent',
        color: 'inherit',
        fontSize: 'inherit',
        fontFamily: 'inherit',
        fontWeight: 'inherit',
        padding: '2px 4px',
        borderRadius: '4px',
        textAlign: 'left'
      }}
      onFocus={(e) => {
        e.target.style.background = 'var(--bg-input, #fff)';
        e.target.style.border = '1px solid var(--accent-primary)';
      }}
      onBlur={(e) => {
        e.target.style.background = 'transparent';
        e.target.style.border = '1px solid transparent';
      }}
    />
  );
};

const DecimalCell = ({ value, kind = 'money', onChange, style = {} }) => {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');
  const format = kind === 'qty' ? formatQty : formatMoney;
  const formatted = format(value);
  const shown = focused ? draft : (formatted || (value ?? ''));
  return (
    <input
      type="text"
      inputMode="decimal"
      value={shown}
      size={Math.max(8, String(shown).length + 1)}
      title={shown}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => {
        setFocused(true);
        setDraft(formatted || String(value ?? ''));
        e.target.style.background = 'var(--bg-input, #fff)';
        e.target.style.border = '1px solid var(--accent-primary)';
      }}
      onBlur={(e) => {
        const next = format(draft);
        setFocused(false);
        if ((next || '') !== (formatted || '')) onChange(next || draft);
        e.target.style.background = 'transparent';
        e.target.style.border = '1px solid transparent';
      }}
      style={{
        background: 'transparent',
        border: '1px solid transparent',
        color: 'inherit',
        width: 'auto',
        minWidth: '60px',
        fontSize: 'inherit',
        outline: 'none',
        fontFamily: 'inherit',
        fontWeight: 'inherit',
        padding: '2px 4px',
        borderRadius: '4px',
        textAlign: 'right',
        ...style
      }}
    />
  );
};

const StatMini = ({ title, value, icon: Icon, color, bg }) => {
  const isCurrency = typeof value === 'number' && title !== 'Due Status';
  const displayValue = isCurrency ? `₹${formatMoney(value || 0, { grouped: true })}` : value;
  
  let valColor = 'var(--text-main)';
  if (title === 'Due Status') {
     valColor = value === 'Overdue' ? '#ef4444' : value === '0' ? 'var(--status-done-text)' : '#eab308';
  } else if (title === 'Outstanding Amount') {
     valColor = value > 0 ? '#ef4444' : 'var(--text-main)';
  }

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', background: bg, padding: '1rem 1.25rem', borderRadius: '8px' }}>
      <div style={{ background: 'var(--bg-card)', width: '40px', height: '40px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 1px 3px rgba(0,0,0,0.1)' }}>
         <Icon size={20} color={color} />
      </div>
      <div>
         <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>{title}</p>
         <p style={{ margin: '0.2rem 0 0', fontSize: '1.1rem', fontWeight: 700, color: valColor }}>{displayValue}</p>
      </div>
    </div>
  );
};

const ProcessingSheet = () => {
  const { data, setData, updateItem, updateData } = useAppContext();
  const location = useLocation();
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState(location.state?.partyName || '');
  const [productFilter, setProductFilter] = useState('');
  const [statusTab, setStatusTab] = useState('pending');
  const [expandedRows, setExpandedRows] = useState({});
  const [viewMode, setViewMode] = useState('master'); // 'master' | 'sections'
  const [openSections, setOpenSections] = useState({ receipt: true, billing: false, recon: false });
  const [showColumnPicker, setShowColumnPicker] = useState(true);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentStep, setPaymentStep] = useState(1);
  const [paymentParty, setPaymentParty] = useState('');
  const [paymentForm, setPaymentForm] = useState({
    date: new Date().toISOString().split('T')[0],
    bankAmount: '',
    referenceNo: ''
  });
  const [paymentAllocations, setPaymentAllocations] = useState([]);

  const savedVisible = data.settings?.processingSheetVisibleColumns;
  const visibleColumns = useMemo(() => {
    if (Array.isArray(savedVisible) && savedVisible.length) {
      const allowed = new Set(DEFAULT_VISIBLE_COLS);
      return savedVisible.filter((k) => allowed.has(k));
    }
    return DEFAULT_VISIBLE_COLS;
  }, [savedVisible]);

  const showCol = (key) => visibleColumns.includes(key);
  const visibleColCount = visibleColumns.length;

  const setVisibleColumns = (nextKeys) => {
    const allowed = new Set(DEFAULT_VISIBLE_COLS);
    const cleaned = [...new Set(nextKeys)].filter((k) => allowed.has(k));
    setData((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        processingSheetVisibleColumns: cleaned.length ? cleaned : ['srNo', 'partyName', 'productName']
      }
    }));
  };

  const toggleColumn = (key) => {
    const next = new Set(visibleColumns);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setVisibleColumns(Array.from(next));
  };

  useEffect(() => {
    if (location.state?.partyName) {
      setPartyFilter(location.state.partyName);
    }
  }, [location.state?.partyName]);

  const toggleRowExpanded = (rowKey) => {
    setExpandedRows((prev) => ({
      ...prev,
      [rowKey]: !prev[rowKey]
    }));
  };

  const toggleAllExpanded = (expand) => {
    const next = {};
    if (expand) {
      filteredRows.forEach((r) => { next[r.rowKey] = true; });
    }
    setExpandedRows(next);
  };

  const toggleSection = (sectionKey) => {
    setOpenSections((prev) => ({
      ...prev,
      [sectionKey]: !prev[sectionKey]
    }));
  };

  // Table Helpers to retrieve downstream details
  const getPIs = (mrId) => (data.invoices || []).filter(inv => inv.receiptId === mrId && inv.invoiceNo?.includes('/PI/'));
  const getTIs = (mrId) => (data.invoices || []).filter((inv) => String(inv.receiptId) === String(mrId) && isTaxInvoiceDoc(inv));
  const getBPRs = (mrId) => (data.bprs || []).filter(b => b.receiptId === mrId);
  const getDCs = (mrId) => (data.deliveryChallans || []).filter(dc => dc.receiptId === mrId);
  const getTI = (mrId) => getTIs(mrId)[0];
  const matchProduct = (doc, productName) => {
    if (!productName || !doc?.productName) return true;
    return String(doc.productName).toLowerCase().includes(String(productName).toLowerCase())
      || String(productName).toLowerCase().includes(String(doc.productName).toLowerCase());
  };
  const pickDoc = (docs, productName) => {
    if (!docs?.length) return null;
    if (!productName) return docs[0];
    return docs.find((d) => matchProduct(d, productName)) || docs[0];
  };

  const getPaymentHistory = (mrId) => getReceiptPayments(data.payments, mrId);

  const handleCellChange = (mrId, field, value, invoiceId = null, productKey = null) => {
    let mr = (data.materialReceipts || []).find((m) => String(m.id) === String(mrId));
    if (!mr && invoiceId) {
      const ti = (data.invoices || []).find((inv) => String(inv.id) === String(invoiceId));
      if (ti?.receiptId) {
        mr = (data.materialReceipts || []).find((m) => String(m.id) === String(ti.receiptId));
      }
    }
    if (!mr) return;
    const currentOverrides = { ...(mr.sheetOverrides || {}) };
    const numericFields = new Set([
      'receivedQty', 'bprNetQty', 'dcNetQty', 'totalBill', 'paid', 'manualPaid', 'tdsDeduction', 'outstanding'
    ]);
    const paymentFields = new Set(['totalBill', 'paid', 'manualPaid', 'tdsDeduction', 'outstanding', 'paymentAmounts']);
    const recalcFields = new Set(['totalBill', 'paid', 'manualPaid', 'tdsDeduction', 'paymentAmounts']);
    const nextVal = numericFields.has(field) && field !== 'outstanding' && (value === '' || value === null || value === undefined)
      ? '0'
      : value;

    const fieldValue = field === 'paymentAmounts' || field === 'outstanding' ? value : nextVal;

    if (productKey && (field === 'receivedQty' || field === 'productName')) {
      const byProduct = { ...(currentOverrides.byProduct || {}) };
      const prod = { ...(byProduct[productKey] || {}) };
      prod[field] = field === 'receivedQty' ? fieldValue : value;
      byProduct[productKey] = prod;
      currentOverrides.byProduct = byProduct;
      updateItem('materialReceipts', mr.id, { ...mr, sheetOverrides: currentOverrides });
      return;
    }

    const applyChange = (bucket) => {
      bucket[field] = fieldValue;
      if (recalcFields.has(field)) {
        delete bucket.outstanding;
        delete bucket.outstandingManual;
        delete bucket.dueStatus;
      } else if (field === 'outstanding') {
        bucket.outstanding = value;
        bucket.outstandingManual = true;
        const typedDue = parseFloat(String(value).replace(/[₹,\s]/g, ''));
        bucket.dueStatus = Number.isFinite(typedDue) && typedDue > 0 ? 'Due' : '0';
      }
    };

    if (invoiceId && paymentFields.has(field)) {
      const byInvoice = { ...(currentOverrides.byInvoice || {}) };
      const invO = { ...(byInvoice[invoiceId] || {}) };
      applyChange(invO);
      byInvoice[invoiceId] = invO;
      currentOverrides.byInvoice = byInvoice;
      delete currentOverrides.outstanding;
      delete currentOverrides.outstandingManual;
    } else {
      applyChange(currentOverrides);
    }

    updateItem('materialReceipts', mr.id, {
      ...mr,
      sheetOverrides: currentOverrides
    });
  };

  const findPartyRecord = (partyId, partyName) => (data.parties || []).find((p) => !p.isDeleted && (
    (partyId && String(p.id) === String(partyId)) || samePartyRef(p, partyId, partyName)
  ));

  const handlePartyDueChange = (partyId, partyName, fy, value, commitEmpty = false) => {
    const party = findPartyRecord(partyId, partyName);
    if (!party) return;
    const dueOverrides = { ...(party.dueOverrides || {}) };
    if (commitEmpty && String(value).trim() === '') delete dueOverrides[fy];
    else dueOverrides[fy] = value;
    updateItem('parties', party.id, { ...party, dueOverrides });
  };

  const productsForSheet = (mr, ti) => {
    const opts = receiptProductOptions(mr, data);
    let names = getReceiptProductNames(mr, opts).filter((name) => name && !isEmptyDrumsLabel(name));
    if (names.length <= 1) {
      const combined = String(ti?.productName || mr.productName || '');
      const split = combined.split(',').map((part) => part.trim()).filter((part) => part && !isEmptyDrumsLabel(part));
      if (split.length > 1) names = split;
    }
    if (!names.length) {
      return [{
        name: ti?.productName || mr.productName || '',
        qty: parseFloat(ti?.qty) || parseFloat(mr.totalQty) || 0,
        multi: false
      }];
    }
    return names.map((name) => ({
      name,
      qty: names.length === 1
        ? (getProductQty(mr, name, opts) || parseFloat(ti?.qty) || parseFloat(mr.totalQty) || 0)
        : getProductQty(mr, name, opts),
      multi: names.length > 1
    }));
  };

  const buildSheetRow = (mr, ti, srNo, product) => {
    const productHint = product?.name || ti?.productName || mr.productName || '';
    const pi = pickDoc(getPIs(mr.id), productHint);
    const bpr = pickDoc(getBPRs(mr.id), productHint);
    const dc = pickDoc(getDCs(mr.id), productHint);
    const paymentHistory = getPaymentHistory(mr.id);
    const o = getMergedSheetOverrides(mr, ti?.id);
    const productKey = productKeyOf(product?.name);
    const productOverride = (mr.sheetOverrides?.byProduct || {})[productKey] || {};
    const multi = !!product?.multi;
    const carriesBill = product?.carriesBill !== false;

    const finalTotalBill = carriesBill ? getReceiptBillAmount(mr, ti) : 0;
    const compOutstanding = getReceiptOutstanding(mr, ti, data.payments);
    const overdue = compOutstanding > 0.01 && ti?.date && new Date(ti.date) < new Date();
    const amountPaid = carriesBill ? getReceiptEffectivePaid(mr, data.payments, ti?.id) : 0;
    const finalTds = carriesBill ? getReceiptEffectiveTds(mr, data.payments, ti?.id) : 0;
    const dispatchDate = hasSheetOverride(o, 'dcDate') ? o.dcDate : (dc?.date || '');
    const paymentDates = hasSheetOverride(o, 'paymentDates')
      ? o.paymentDates
      : paymentHistory.map((p) => p.date).filter(Boolean).join(', ');

    let ewayStatus = 'Pending';
    if (dc?.ewayBillNo || ti?.ewayBillNo) ewayStatus = 'Done';

    return {
      id: mr.id,
      rowKey: `${mr.id}__${ti?.id || 'pending'}__${productKey || 'product'}`,
      txKey: `${mr.id}__${ti?.id || 'pending'}`,
      productKey,
      carriesBill,
      invoiceId: ti?.id || null,
      partyId: mr.partyId || ti?.partyId || '',
      srNo,
      date: hasSheetOverride(o, 'date') ? o.date : mr.date,
      partyName: hasSheetOverride(o, 'partyName') ? o.partyName : (mr.partyName || ti?.partyName || ''),
      productName: hasSheetOverride(productOverride, 'productName')
        ? productOverride.productName
        : (!multi && hasSheetOverride(o, 'productName') ? o.productName : productHint),
      receivedQty: hasSheetOverride(productOverride, 'receivedQty')
        ? productOverride.receivedQty
        : (!multi && hasSheetOverride(o, 'receivedQty')
          ? o.receivedQty
          : (product?.qty ?? (parseFloat(ti?.qty) || parseFloat(mr.totalQty) || 0))),
      piNo: hasSheetOverride(o, 'piNo') ? o.piNo : (pi?.invoiceNo || 'Pending'),
      bprNo: hasSheetOverride(o, 'bprNo') ? o.bprNo : (bpr?.bprNo || 'Pending'),
      bprDate: hasSheetOverride(o, 'bprDate') ? o.bprDate : (bpr?.date || ''),
      bprNetQty: hasSheetOverride(o, 'bprNetQty') ? o.bprNetQty : (bpr?.totalDispatchedNet || 0),
      dcNo: hasSheetOverride(o, 'dcNo') ? o.dcNo : (dc?.dcNo || 'Pending'),
      dcDate: dispatchDate,
      dispatchDate,
      dcNetQty: hasSheetOverride(o, 'dcNetQty') ? o.dcNetQty : (dc?.qty || 0),
      tiNo: hasSheetOverride(o, 'tiNo') ? o.tiNo : (ti?.invoiceNo || 'Pending'),
      invoiceDate: hasSheetOverride(o, 'invoiceDate') ? o.invoiceDate : (ti?.date || ''),
      totalBill: finalTotalBill,
      paid: carriesBill ? amountPaid : 0,
      amountPaid,
      manualPaid: carriesBill && hasSheetOverride(o, 'manualPaid') ? o.manualPaid : '',
      tdsDeduction: finalTds,
      amountsReceivedTotal: carriesBill ? amountPaid + finalTds : 0,
      outstanding: carriesBill ? compOutstanding : 0,
      transactionOutstanding: compOutstanding,
      outstandingText: !carriesBill
        ? '0'
        : (o.outstandingManual === true
          ? String(o.outstanding ?? '')
          : (compOutstanding ? String(compOutstanding) : '')),
      dueStatus: compOutstanding <= 0
        ? '0'
        : (hasSheetOverride(o, 'dueStatus') && o.dueStatus !== '0'
          ? o.dueStatus
          : (overdue ? 'Overdue' : 'Due')),
      paymentDates: carriesBill ? paymentDates : '',
      totalRecdDate: carriesBill ? paymentDates : '',
      paymentAmounts: !carriesBill
        ? ''
        : (hasSheetOverride(o, 'paymentAmounts')
          ? o.paymentAmounts
          : paymentHistory.map(p => `₹${formatMoney(p.amount || 0)}${p.tds ? ` (TDS ₹${formatMoney(p.tds || 0)})` : ''}`).join(' | ')),
      paymentRef: carriesBill && hasSheetOverride(o, 'paymentRef') ? o.paymentRef : '',
      ewayStatus: hasSheetOverride(o, 'ewayStatus') ? o.ewayStatus : ewayStatus
    };
  };

  const rows = (() => {
    const list = [];
    const mrsCoveredByInvoice = new Set();
    let sr = 0;

    (data.invoices || [])
      .filter((inv) => inv.invoiceNo?.includes('/IN/'))
      .forEach((ti) => {
        const mr = (data.materialReceipts || []).find((m) => m.id === ti.receiptId);
        if (!mr) {
          const syntheticMr = {
            id: ti.receiptId || `orphan-${ti.id}`,
            partyName: ti.partyName || '',
            productName: ti.productName || '',
            date: ti.date || '',
            totalQty: ti.qty || 0,
            sheetOverrides: {}
          };
          productsForSheet(syntheticMr, ti).forEach((product, index) => {
            sr += 1;
            list.push(buildSheetRow(syntheticMr, ti, sr, { ...product, carriesBill: index === 0 }));
          });
          return;
        }
        mrsCoveredByInvoice.add(mr.id);
        productsForSheet(mr, ti).forEach((product, index) => {
          sr += 1;
          list.push(buildSheetRow(mr, ti, sr, { ...product, carriesBill: index === 0 }));
        });
      });

    (data.materialReceipts || []).forEach((mr) => {
      if (mrsCoveredByInvoice.has(mr.id)) return;
      productsForSheet(mr, null).forEach((product, index) => {
        sr += 1;
        list.push(buildSheetRow(mr, null, sr, { ...product, carriesBill: index === 0 }));
      });
    });

    return list;
  })();

  const statusCounts = useMemo(() => {
    const seen = new Set();
    let pending = 0;
    let completed = 0;
    rows.forEach((row) => {
      if (seen.has(row.txKey)) return;
      seen.add(row.txKey);
      if ((parseFloat(row.transactionOutstanding) || 0) > 0.01) pending += 1;
      else completed += 1;
    });
    return { pending, completed, all: seen.size };
  }, [rows]);

  const filteredRows = (() => {
    const groups = new Map();
    const order = [];
    rows.forEach((row) => {
      if (!groups.has(row.txKey)) {
        groups.set(row.txKey, []);
        order.push(row.txKey);
      }
      groups.get(row.txKey).push(row);
    });
    const invoiced = [];
    const awaitingTi = [];
    [...order].reverse().forEach((txKey) => {
      groups.get(txKey).forEach((row) => {
      const isPending = (parseFloat(row.transactionOutstanding) || 0) > 0.01;
      if (statusTab === 'pending' && !isPending) return;
      if (statusTab === 'completed' && isPending) return;
      const s = searchTerm.toLowerCase().trim();
      const matchesSearch = !s ||
        (row.partyName || '').toLowerCase().includes(s) ||
        (row.productName || '').toLowerCase().includes(s) ||
        (row.tiNo || '').toLowerCase().includes(s) ||
        (row.piNo || '').toLowerCase().includes(s);
      const matchesParty = !partyFilter ||
        (row.partyName || '').trim().toLowerCase() === partyFilter.trim().toLowerCase();
      const matchesProduct = !productFilter ||
        (row.productName || '').trim().toLowerCase() === productFilter.trim().toLowerCase();
      if (!matchesSearch || !matchesParty || !matchesProduct) return;
      if (!row.invoiceId) awaitingTi.push(row);
      else invoiced.push(row);
      });
    });
    return [...invoiced, ...awaitingTi].map((row, idx) => ({ ...row, srNo: idx + 1 }));
  })();

  const summaryTotals = filteredRows.reduce(
    (acc, row) => {
      acc.totalBill += parseFloat(row.totalBill) || 0;
      acc.totalReceived += parseFloat(row.amountsReceivedTotal) || 0;
      acc.outstanding += parseFloat(row.outstanding) || 0;
      acc.tds += parseFloat(row.tdsDeduction) || 0;
      return acc;
    },
    { totalBill: 0, totalReceived: 0, outstanding: 0, tds: 0 }
  );

  const partyOptions = Array.from(new Set(rows.map(r => r.partyName))).filter(Boolean).sort();
  const fyKeys = useMemo(() => [getCurrentFYKey()], []);
  const partyDueRows = useMemo(() => {
    const currentFY = getCurrentFYKey();
    const byParty = new Map();
    rows.forEach((row) => {
      const name = String(row.partyName || '').trim() || 'Unknown';
      if (partyFilter && name.toLowerCase() !== partyFilter.trim().toLowerCase()) return;
      if (!byParty.has(name)) {
        byParty.set(name, {
          name,
          partyId: row.partyId || '',
          byFy: Object.fromEntries(fyKeys.map((key) => [key, 0])),
          totalDue: 0
        });
      } else if (row.partyId && !byParty.get(name).partyId) {
        byParty.get(name).partyId = row.partyId;
      }
      const due = parseFloat(row.outstanding) || 0;
      if (due < 0.01) return;
      const bucket = byParty.get(name);
      let fy = getFYOfDate(row.invoiceDate || row.date);
      if (!fy) {
        const fromNo = String(row.tiNo || '').match(/(\d{2}-\d{2})/);
        fy = fromNo ? fromNo[1] : '';
      }
      if (fy === currentFY) bucket.byFy[fy] += due;
    });
    byParty.forEach((bucket) => {
      const master = (data.parties || []).find((p) => !p.isDeleted && (
        (bucket.partyId && String(p.id) === String(bucket.partyId)) || samePartyRef(p, bucket.partyId, bucket.name)
      ));
      bucket.id = master?.id || '';
      bucket.overrides = master?.dueOverrides || {};
      fyKeys.forEach((fy) => {
        const raw = bucket.overrides[fy];
        if (raw !== undefined && String(raw).trim() !== '') {
          const typed = parseFloat(String(raw).replace(/[₹,\s]/g, ''));
          bucket.byFy[fy] = Number.isFinite(typed) ? typed : 0;
        }
      });
      bucket.totalDue = fyKeys.reduce((sum, fy) => sum + (bucket.byFy[fy] || 0), 0);
    });
    return [...byParty.values()]
      .filter((party) => party.totalDue > 0.01 || fyKeys.some((fy) => {
        const raw = party.overrides?.[fy];
        return raw !== undefined && String(raw).trim() !== '';
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [rows, fyKeys, partyFilter, data.parties]);
  const formatInr = (value) => `₹${formatMoney(value || 0, { grouped: true })}`;
  const productOptions = Array.from(new Set(rows.map(r => r.productName))).filter(Boolean).sort();

  const tableCols = [
    { key: 'srNo', label: 'Sr No' },
    { key: 'date', label: 'M.R. Date' },
    { key: 'partyName', label: 'Party Name' },
    { key: 'productName', label: 'Product' },
    { key: 'receivedQty', label: 'Recd Qty', type: 'number' },
    { key: 'piNo', label: 'Proforma Invoice Number' },
    { key: 'bprNo', label: 'BPR No' },
    { key: 'bprDate', label: 'BPR Generation Date' },
    { key: 'dcNo', label: 'Delivery Challan Number' },
    { key: 'dcDate', label: 'Dispatch Date' },
    { key: 'tiNo', label: 'Tax Invoice Number' },
    { key: 'invoiceDate', label: 'Invoice Date' },
    { key: 'totalBill', label: 'Bill Amount', type: 'money' },
    { key: 'paid', label: 'Amount Paid' },
    { key: 'manualPaid', label: 'Total Recd (Manual)' },
    { key: 'paymentRef', label: 'Cheque / Ref Details' },
    { key: 'paymentDates', label: 'Total Recd Date' },
    { key: 'paymentAmounts', label: 'Amounts Received' },
    { key: 'tdsDeduction', label: 'TDS Amount' },
    { key: 'dueStatus', label: 'Due Status' },
    { key: 'outstanding', label: 'Outstanding', type: 'money' },
    { key: 'ewayStatus', label: 'E-Way' }
  ];

  const fullTextStyle = (value, minPx = 80) => {
    const len = String(value ?? '').length;
    return {
      minWidth: `${Math.max(minPx, Math.ceil(len * 8.2) + 16)}px`,
      width: 'auto',
      textAlign: 'left',
      overflow: 'visible'
    };
  };

  const renderInput = (row, field, value, extraStyle = {}) => (
    <input
      type="text"
      value={value ?? ''}
      size={Math.max(8, String(value ?? '').length + 1)}
      onChange={(e) => handleCellChange(row.id, field, e.target.value, row.invoiceId)}
      title={value ?? ''}
      style={{
        background: 'transparent',
        border: '1px solid transparent',
        color: 'inherit',
        width: 'auto',
        minWidth: '60px',
        fontSize: 'inherit',
        outline: 'none',
        fontFamily: 'inherit',
        fontWeight: 'inherit',
        padding: '2px 4px',
        borderRadius: '4px',
        textAlign: 'center',
        transition: 'all 0.2s ease',
        overflow: 'visible',
        ...extraStyle
      }}
      onFocus={(e) => { 
        e.target.style.background = 'var(--bg-input, #fff)';
        e.target.style.border = '1px solid var(--accent-primary)'; 
      }}
      onBlur={(e) => { 
        e.target.style.background = 'transparent';
        e.target.style.border = '1px solid transparent'; 
      }}
    />
  );

  const renderDateInput = (row, field, value) => (
    <DateField
      className="dt-cell-input"
      value={toDateInputValue(value)}
      onChange={(e) => handleCellChange(row.id, field, e.target.value, row.invoiceId)}
      style={{
        width: '100%',
        minWidth: '118px',
      }}
    />
  );

  const renderCell = (row, col) => {
    const value = row[col.key];
    if (DATE_COLUMNS.has(col.key)) {
      return renderDateInput(row, col.key, value);
    }
    switch (col.key) {
      case 'srNo':
        return <span style={{ fontWeight: 600 }}>{row.srNo}</span>;
      case 'paid':
        if (!row.carriesBill) return <span>{formatMoney(0)}</span>;
        return renderInput(row, 'paid', value, {
          ...fullTextStyle(value, 80),
          textAlign: 'right',
          fontWeight: 700,
          color: 'var(--accent-primary)'
        });
      case 'tdsDeduction':
        if (!row.carriesBill) return <span>{formatMoney(0)}</span>;
        return renderInput(row, 'tdsDeduction', value, {
          ...fullTextStyle(value, 70),
          textAlign: 'right',
          fontWeight: 700,
          color: '#8b5cf6'
        });
      case 'dueStatus':
        return renderInput(row, 'dueStatus', value, {
          ...fullTextStyle(value, 70),
          textAlign: 'center',
          fontWeight: 700,
          color: value === 'Overdue' ? '#ef4444' : value === '0' ? '#10b981' : '#f59e0b'
        });
      case 'outstanding': {
        if (!row.carriesBill) return <span>{formatMoney(0)}</span>;
        const outstandingValue = row.outstandingText ?? value;
        return (
          <DecimalCell
            kind="money"
            value={outstandingValue}
            onChange={(next) => handleCellChange(row.id, 'outstanding', next, row.invoiceId)}
            style={{
              ...fullTextStyle(formatMoney(outstandingValue) || outstandingValue, 90),
              fontWeight: 700,
              color: parseFloat(outstandingValue) > 0 ? '#ef4444' : 'inherit'
            }}
          />
        );
      }
      case 'piNo':
        return renderInput(row, 'piNo', value, fullTextStyle(value, 170));
      case 'tiNo':
        return renderInput(row, 'tiNo', value, fullTextStyle(value, 170));
      case 'dcNo':
        return renderInput(row, 'dcNo', value, fullTextStyle(value, 150));
      case 'bprNo':
        return renderInput(row, 'bprNo', value, fullTextStyle(value, 150));
      case 'manualPaid':
        if (!row.carriesBill) return <span>{formatMoney(0)}</span>;
        return renderInput(row, 'manualPaid', value, fullTextStyle(value, 80));
      case 'partyName':
        return renderInput(row, 'partyName', value, fullTextStyle(value, 160));
      case 'productName':
        return (
          <ProductNameField
            value={value}
            onChange={(next) => handleCellChange(row.id, 'productName', next, row.invoiceId, row.productKey)}
          />
        );
      case 'paymentAmounts':
        return renderInput(row, 'paymentAmounts', value, fullTextStyle(value, 140));
      case 'paymentRef':
        return renderInput(row, 'paymentRef', value, fullTextStyle(value, 140));
      case 'totalBill':
        if (!row.carriesBill) return <span>{formatMoney(0)}</span>;
        return (
          <DecimalCell
            kind="money"
            value={value}
            onChange={(next) => handleCellChange(row.id, 'totalBill', next, row.invoiceId)}
            style={fullTextStyle(formatMoney(value) || value, 90)}
          />
        );
      case 'receivedQty':
        return (
          <DecimalCell
            kind="qty"
            value={value}
            onChange={(next) => handleCellChange(row.id, 'receivedQty', next, row.invoiceId, row.productKey)}
            style={fullTextStyle(formatQty(value) || value, 70)}
          />
        );
      case 'ewayStatus':
        return renderInput(row, 'ewayStatus', value, fullTextStyle(value, 80));
      default:
        return renderInput(row, col.key, value, fullTextStyle(value, 80));
    }
  };

  const thStyle = { padding: '0.85rem 1rem', fontWeight: 600, color: 'var(--text-muted)', background: 'var(--bg-card)', borderBottom: '1px solid var(--border-color)', fontSize: '0.78rem', whiteSpace: 'nowrap' };
  const tdStyle = { padding: '0.85rem 1rem', borderBottom: '1px solid var(--border-color)', fontSize: '0.85rem', whiteSpace: 'nowrap', overflow: 'visible' };
  const productThStyle = { ...thStyle, textAlign: 'left', width: '200px', minWidth: '200px', maxWidth: '200px', whiteSpace: 'normal' };
  const productTdStyle = { ...tdStyle, textAlign: 'left', width: '200px', minWidth: '200px', maxWidth: '200px', whiteSpace: 'normal', verticalAlign: 'top', wordBreak: 'break-word' };
  const tableStyle = { width: '100%', borderCollapse: 'collapse', textAlign: 'center', tableLayout: 'auto' };
  const sheetStyle = { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', textAlign: 'center', whiteSpace: 'nowrap', tableLayout: 'auto' };

  const billRows = (() => {
    const seen = new Set();
    const list = [];
    rows.forEach((row) => {
      if (!row.carriesBill || seen.has(row.txKey)) return;
      seen.add(row.txKey);
      list.push(row);
    });
    return list;
  })();

  const paymentPartyOptions = useMemo(() => {
    const names = new Set();
    billRows.forEach((row) => {
      const name = String(row.partyName || '').trim();
      if (name) names.add(name);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [billRows]);

  const parsePayMoney = (value) => {
    const n = parseFloat(String(value ?? '').replace(/[₹,\s]/g, ''));
    return Number.isFinite(n) ? n : 0;
  };

  const invoiceLabel = (row) => {
    const no = row.tiNo && row.tiNo !== 'Pending'
      ? row.tiNo
      : (row.piNo && row.piNo !== 'Pending' ? row.piNo : '');
    if (!no) return 'Pending invoice';
    const digits = String(no).replace(/\D/g, '');
    const ending = digits.slice(-4);
    return ending ? `Invoice ending ${ending}` : no;
  };

  const buildAllocationsForParty = (partyName, bankAmount = 0) => {
    const partyRows = billRows.filter((row) =>
      String(row.partyName || '').trim().toLowerCase() === String(partyName || '').trim().toLowerCase()
    );
    let remaining = Math.max(0, parsePayMoney(bankAmount));
    return partyRows.map((row) => {
      const due = Math.max(0, parsePayMoney(row.outstanding));
      const apply = remaining > 0.01 && due > 0.01 ? Math.min(due, remaining) : 0;
      if (apply > 0) remaining = Math.max(0, remaining - apply);
      return {
        txKey: row.txKey,
        selected: due > 0.01,
        bankApplied: apply > 0.01 ? String(Number(apply.toFixed(2))) : '',
        tds: due > 0.01 ? '0' : ''
      };
    });
  };

  const redistributeBank = (rowsState, bankAmount) => {
    let remaining = Math.max(0, parsePayMoney(bankAmount));
    return rowsState.map((item) => {
      if (!item.selected) return { ...item, bankApplied: '' };
      const row = billRows.find((r) => r.txKey === item.txKey);
      const due = Math.max(0, parsePayMoney(row?.outstanding));
      const apply = remaining > 0.01 && due > 0.01 ? Math.min(due, remaining) : 0;
      if (apply > 0) remaining = Math.max(0, remaining - apply);
      return { ...item, bankApplied: apply > 0.01 ? String(Number(apply.toFixed(2))) : '' };
    });
  };

  const openRecordPayment = () => {
    const preferred = String(partyFilter || '').trim()
      || paymentPartyOptions.find((name) => billRows.some((row) =>
        String(row.partyName || '').trim().toLowerCase() === name.toLowerCase()
        && parsePayMoney(row.outstanding) > 0.01
      ))
      || paymentPartyOptions[0]
      || '';
    setPaymentForm({
      date: new Date().toISOString().split('T')[0],
      bankAmount: '',
      referenceNo: ''
    });
    if (preferred) {
      setPaymentParty(preferred);
      setPaymentAllocations(buildAllocationsForParty(preferred, 0));
      setPaymentStep(2);
    } else {
      setPaymentParty('');
      setPaymentAllocations([]);
      setPaymentStep(1);
    }
    setPaymentOpen(true);
  };

  const continuePaymentToStep2 = () => {
    if (!paymentParty) return;
    setPaymentAllocations(buildAllocationsForParty(paymentParty, paymentForm.bankAmount));
    setPaymentStep(2);
  };

  const setBankAmount = (value) => {
    setPaymentForm((prev) => ({ ...prev, bankAmount: value }));
    setPaymentAllocations((prev) => redistributeBank(prev, value));
  };

  const toggleAllocation = (txKey) => {
    setPaymentAllocations((prev) => {
      const next = prev.map((item) => (
        item.txKey === txKey ? { ...item, selected: !item.selected, bankApplied: !item.selected ? item.bankApplied : '', tds: !item.selected ? item.tds : '' } : item
      ));
      return redistributeBank(next, paymentForm.bankAmount);
    });
  };

  const patchAllocation = (txKey, field, value) => {
    setPaymentAllocations((prev) => prev.map((item) => (
      item.txKey === txKey ? { ...item, [field]: value, selected: true } : item
    )));
  };

  const allocatedBankTotal = paymentAllocations.reduce((sum, item) => (
    item.selected ? sum + parsePayMoney(item.bankApplied) : sum
  ), 0);
  const unallocatedBank = Math.max(0, parsePayMoney(paymentForm.bankAmount) - allocatedBankTotal);

  const foldPaymentIntoSheet = (row, amount, tds, form) => {
    const mr = (data.materialReceipts || []).find((m) => String(m.id) === String(row.id));
    if (!mr) return;
    const invoiceId = row.invoiceId;
    const current = { ...(mr.sheetOverrides || {}) };
    const source = invoiceId
      ? (current.byInvoice?.[invoiceId] || current.byInvoice?.[String(invoiceId)] || {})
      : current;
    const bucket = { ...source };
    const blocksLedger = ['paid', 'manualPaid', 'paymentAmounts', 'tdsDeduction'].some((key) => hasSheetOverride(bucket, key))
      || bucket.outstandingManual === true;
    if (!blocksLedger) return;

    const addNum = (key, extra) => {
      if (!hasSheetOverride(bucket, key) || !extra) return;
      const currentVal = parseFloat(String(bucket[key]).replace(/[₹,\s]/g, '')) || 0;
      bucket[key] = String(currentVal + extra);
    };
    addNum('paid', amount);
    addNum('manualPaid', amount);
    if (hasSheetOverride(bucket, 'paymentAmounts') && (amount || tds)) {
      const piece = `₹${formatMoney(amount)}${tds ? ` (TDS ₹${formatMoney(tds)})` : ''}`;
      bucket.paymentAmounts = `${bucket.paymentAmounts} | ${piece}`;
    }
    addNum('tdsDeduction', tds);
    if (hasSheetOverride(bucket, 'paymentDates') && form.date) {
      bucket.paymentDates = bucket.paymentDates ? `${bucket.paymentDates}, ${form.date}` : form.date;
    }
    if (form.referenceNo) {
      bucket.paymentRef = hasSheetOverride(bucket, 'paymentRef')
        ? `${bucket.paymentRef}, ${form.referenceNo}`
        : form.referenceNo;
    }
    if (bucket.outstandingManual === true) {
      const currentDue = parseFloat(String(bucket.outstanding || '').replace(/[₹,\s]/g, '')) || 0;
      const nextDue = Math.max(0, currentDue - amount - tds);
      bucket.outstanding = nextDue > 0.01 ? String(nextDue) : '0';
      bucket.outstandingManual = true;
      bucket.dueStatus = nextDue > 0.01 ? 'Due' : '0';
    }
    if (invoiceId) {
      current.byInvoice = { ...(current.byInvoice || {}), [invoiceId]: bucket };
    }
    updateItem('materialReceipts', mr.id, { ...mr, sheetOverrides: current });
  };

  const handleRecordPayment = (e) => {
    e.preventDefault();
    const lines = paymentAllocations
      .map((item) => {
        const row = billRows.find((r) => r.txKey === item.txKey);
        if (!row || !item.selected) return null;
        const amount = parsePayMoney(item.bankApplied);
        const tds = parsePayMoney(item.tds);
        if (amount <= 0 && tds <= 0) return null;
        return { row, amount, tds };
      })
      .filter(Boolean);
    if (!lines.length) {
      alert('Select at least one invoice and enter a bank amount or TDS.');
      return;
    }
    if (unallocatedBank > 0.01) {
      alert(`₹${formatMoney(unallocatedBank, { grouped: true })} is still unallocated. Apply the full bank amount before saving.`);
      return;
    }
    const stamp = Date.now();
    lines.forEach((line, index) => {
      const { row, amount, tds } = line;
      const invoice = row.invoiceId
        ? (data.invoices || []).find((inv) => String(inv.id) === String(row.invoiceId))
        : null;
      const newPayment = {
        id: `${stamp}-${index}`,
        date: paymentForm.date,
        invoiceId: row.invoiceId || '',
        receiptId: invoice?.receiptId || row.id || '',
        amount,
        tds,
        paymentMode: 'Bank Transfer',
        referenceNo: paymentForm.referenceNo,
        remarks: '',
        partyName: row.partyName,
        invoiceNo: invoice?.invoiceNo || (row.tiNo && row.tiNo !== 'Pending' ? row.tiNo : '')
      };
      updateData('payments', newPayment);
      if (invoice) {
        const paidTotal = (data.payments || [])
          .filter((p) => String(p.invoiceId) === String(invoice.id))
          .reduce((sum, p) => sum + (parseFloat(p.amount) || 0) + (parseFloat(p.tds) || 0), 0)
          + amount + tds;
        const bill = parseFloat(row.totalBill) || parseFloat(invoice.total) || 0;
        updateItem('invoices', invoice.id, {
          ...invoice,
          status: paidTotal + 0.01 >= bill && bill > 0 ? 'Paid' : 'Unpaid'
        });
      }
      foldPaymentIntoSheet(row, amount, tds, paymentForm);
    });
    setPaymentOpen(false);
  };

  return (
    <div style={{ paddingBottom: '2rem' }}>
      <header style={{ marginBottom: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--bg-card)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--border-color)', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h1 style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Table size={26} color="var(--accent-primary)" />
            Excel Processing Sheet
          </h1>
          <p style={{ color: 'var(--text-muted)', margin: '0.25rem 0 0', fontSize: '0.88rem' }}>
            Interactive master tracking sheet. Click any row to expand complete material, billing, & payment details.
          </p>
        </div>
        
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          {/* View Mode Switcher */}
          <div style={{ display: 'flex', background: 'var(--bg-input, #f1f5f9)', padding: '4px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
            <button
              type="button"
              onClick={() => setViewMode('master')}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.4rem',
                padding: '6px 12px',
                borderRadius: '6px',
                border: 'none',
                fontSize: '0.8rem',
                fontWeight: 600,
                cursor: 'pointer',
                background: viewMode === 'master' ? 'var(--bg-card, #fff)' : 'transparent',
                color: viewMode === 'master' ? 'var(--accent-primary)' : 'var(--text-muted)',
                boxShadow: viewMode === 'master' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                transition: 'all 0.2s'
              }}
            >
              <Eye size={14} /> Unified Table View
            </button>
            <button
              type="button"
              onClick={() => setViewMode('sections')}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.4rem',
                padding: '6px 12px',
                borderRadius: '6px',
                border: 'none',
                fontSize: '0.8rem',
                fontWeight: 600,
                cursor: 'pointer',
                background: viewMode === 'sections' ? 'var(--bg-card, #fff)' : 'transparent',
                color: viewMode === 'sections' ? 'var(--accent-primary)' : 'var(--text-muted)',
                boxShadow: viewMode === 'sections' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                transition: 'all 0.2s'
              }}
            >
              <Layers size={14} /> Collapsible Sections
            </button>
          </div>

          <button type="button" className="btn btn-primary" onClick={openRecordPayment} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
            <Banknote size={16} /> Record Payment
          </button>
          <ExportButton
            data={filteredRows}
            columns={tableCols}
            filename="Master_Processing_Sheet"
            title="Master Processing Sheet"
            groupBy="partyName"
            layout="table"
          />
        </div>
      </header>

      <StatusTabBar
        value={statusTab}
        onChange={setStatusTab}
        allCount={statusCounts.all}
        pendingCount={statusCounts.pending}
        completedCount={statusCounts.completed}
        pendingLabel="Pending Payment"
        completedLabel="Cleared"
      />

      {/* Column visibility — only checked details show on the master table */}
      <div
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '12px',
          padding: '0.85rem 1.1rem',
          marginBottom: '1rem',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', marginBottom: showColumnPicker ? '0.75rem' : 0 }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)' }}>
              Show Columns
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 2 }}>
              Tick the boxes for details you want on screen. Unticked columns stay hidden.
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" className="btn" style={{ fontSize: '0.78rem', padding: '4px 10px' }} onClick={() => setVisibleColumns(DEFAULT_VISIBLE_COLS)}>
              Select All
            </button>
            <button
              type="button"
              className="btn"
              style={{ fontSize: '0.78rem', padding: '4px 10px' }}
              onClick={() => setVisibleColumns(['srNo', 'date', 'partyName', 'productName', 'receivedQty', 'invPiNo', 'bprNo'])}
            >
              Basic Only
            </button>
            <button
              type="button"
              className="btn"
              style={{ fontSize: '0.78rem', padding: '4px 10px' }}
              onClick={() => setShowColumnPicker((v) => !v)}
            >
              {showColumnPicker ? 'Hide Boxes' : 'Show Boxes'}
            </button>
          </div>
        </div>
        {showColumnPicker && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {MASTER_SCREEN_COLS.map((col) => {
              const checked = showCol(col.key);
              return (
                <label
                  key={col.key}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    padding: '0.35rem 0.75rem',
                    borderRadius: '999px',
                    border: checked ? '1px solid var(--accent-primary)' : '1px solid var(--border-color)',
                    background: checked ? 'rgba(61, 43, 125, 0.1)' : 'var(--bg-input, #f8fafc)',
                    color: checked ? 'var(--accent-primary)' : 'var(--text-muted)',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    userSelect: 'none'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleColumn(col.key)}
                    style={{ accentColor: 'var(--accent-primary)', margin: 0 }}
                  />
                  {col.label}
                </label>
              );
            })}
          </div>
        )}
      </div>

      {/* Filter Row */}
      <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', flex: 1, minWidth: '260px', padding: '0 1rem' }}>
          <Search size={18} color="#94a3b8" />
          <input 
            type="text" 
            placeholder="Search by customer name, chemical or invoice number..." 
            style={{ border: 'none', background: 'transparent', padding: '0.85rem', width: '100%', outline: 'none', fontSize: '0.9rem' }}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0 1rem', minWidth: '220px' }}>
          <Building2 size={18} color="#9b62c4" />
          <SearchableSelect 
            style={{ border: 'none', background: 'transparent', padding: '0.85rem', width: '100%', outline: 'none', fontSize: '0.9rem', color: '#475569' }}
            value={partyFilter} onChange={e => setPartyFilter(e.target.value)}
          >
            <option value="">All Parties</option>
            {partyOptions.map(p => <option key={p} value={p}>{p}</option>)}
          </SearchableSelect>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0 1rem', minWidth: '220px' }}>
          <Package size={18} color="#9b62c4" />
          <SearchableSelect 
            style={{ border: 'none', background: 'transparent', padding: '0.85rem', width: '100%', outline: 'none', fontSize: '0.9rem', color: '#475569' }}
            value={productFilter} onChange={e => setProductFilter(e.target.value)}
          >
            <option value="">All Products</option>
            {productOptions.map(p => <option key={p} value={p}>{p}</option>)}
          </SearchableSelect>
        </div>
      </div>

      <div>
        {rows.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '5rem', color: 'var(--text-muted)', background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.02)' }}>
            <div style={{ background: '#f1f5f9', padding: '1.5rem', borderRadius: '50%' }}>
              <Building2 size={48} color="#94a3b8" />
            </div>
            <div>
              <h3 style={{ fontSize: '1.3rem', color: '#334155', margin: '0 0 0.5rem 0', fontWeight: 700 }}>No Records Yet</h3>
              <p style={{ margin: 0, fontSize: '0.95rem' }}>Create Material Receipts and Tax Invoices to see them listed here.</p>
            </div>
          </div>
        ) : filteredRows.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-muted)', background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-color)' }}>
            No master logs found matching your filters.
          </div>
        ) : viewMode === 'master' ? (
          /* ================= MODE 1: UNIFIED MASTER TABLE WITH EXPANDABLE ROWS ================= */
          <div style={{ background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-color)', overflow: 'hidden', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.02)' }}>
            
            {/* Table Header Bar */}
            <div style={{ padding: '0.85rem 1.25rem', borderBottom: '1px solid var(--border-color)', background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)' }}>Master Processing Logs</span>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600 }}>({filteredRows.length} records)</span>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => toggleAllExpanded(true)}
                  style={{ background: 'transparent', border: 'none', color: 'var(--accent-primary)', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' }}
                >
                  Expand All
                </button>
                <span style={{ color: 'var(--border-color)' }}>|</span>
                <button
                  type="button"
                  onClick={() => toggleAllExpanded(false)}
                  style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' }}
                >
                  Collapse All
                </button>
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table style={tableStyle}>
                <thead>
                  <tr>
                    <th style={{ ...thStyle, width: '40px', padding: '0.85rem 0.5rem' }}></th>
                    {showCol('srNo') && <th style={thStyle}>Sr No</th>}
                    {showCol('date') && <th style={thStyle}>M.R. Date</th>}
                    {showCol('partyName') && <th style={{ ...thStyle, textAlign: 'left', minWidth: '160px' }}>Party Name</th>}
                    {showCol('productName') && <th style={productThStyle}>Product</th>}
                    {showCol('receivedQty') && <th style={thStyle}>Recd Qty</th>}
                    {showCol('invPiNo') && <th style={{ ...thStyle, textAlign: 'left', minWidth: '140px' }}>Inv / Proforma Invoice Number</th>}
                    {showCol('bprNo') && <th style={{ ...thStyle, textAlign: 'left', minWidth: '130px' }}>BPR No</th>}
                    {showCol('bprDate') && <th style={thStyle}>BPR Generation Date</th>}
                    {showCol('dcNo') && <th style={{ ...thStyle, textAlign: 'left', minWidth: '130px' }}>Delivery Challan Number</th>}
                    {showCol('dcDate') && <th style={thStyle}>Dispatch Date</th>}
                    {showCol('invoiceDate') && <th style={thStyle}>Invoice Date</th>}
                    {showCol('totalBill') && <th style={{ ...thStyle, textAlign: 'right' }}>Bill Amount</th>}
                    {showCol('paid') && <th style={{ ...thStyle, textAlign: 'right' }}>Amount Paid</th>}
                    {showCol('tdsDeduction') && <th style={{ ...thStyle, textAlign: 'right' }}>TDS Amount</th>}
                    {showCol('paymentDates') && <th style={{ ...thStyle, textAlign: 'left', minWidth: '120px' }}>Total Recd Date</th>}
                    {showCol('amountsReceived') && <th style={{ ...thStyle, textAlign: 'right' }}>Total Recd</th>}
                    {showCol('outstanding') && <th style={{ ...thStyle, textAlign: 'right' }}>Outstanding</th>}
                    {showCol('dueStatus') && <th style={thStyle}>Status</th>}
                    {showCol('action') && <th style={{ ...thStyle, textAlign: 'center', width: '120px' }}>Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row) => {
                    const isExpanded = !!expandedRows[row.rowKey];
                    const isPaidOff = (parseFloat(row.transactionOutstanding) || 0) <= 0.01;
                    const isOverdue = row.dueStatus === 'Overdue';

                    return (
                      <React.Fragment key={row.rowKey}>
                        {/* Summary Master Row */}
                        <tr 
                          onClick={() => toggleRowExpanded(row.rowKey)}
                          style={{
                            cursor: 'pointer',
                            background: isExpanded ? 'rgba(155, 98, 196, 0.04)' : 'transparent',
                            transition: 'background 0.2s'
                          }}
                          className="hover-row"
                        >
                          <td style={{ ...tdStyle, padding: '0.85rem 0.5rem', textAlign: 'center' }}>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); toggleRowExpanded(row.rowKey); }}
                              style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 2, color: 'var(--accent-primary)', display: 'flex', alignItems: 'center' }}
                            >
                              {isExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                            </button>
                          </td>
                          {showCol('srNo') && <td style={tdStyle}>{row.srNo}</td>}
                          {showCol('date') && <td style={tdStyle} onClick={(e) => e.stopPropagation()}>{renderCell(row, { key: 'date' })}</td>}
                          {showCol('partyName') && <td style={{ ...tdStyle, textAlign: 'left' }} onClick={(e) => e.stopPropagation()}>{renderCell(row, { key: 'partyName' })}</td>}
                          {showCol('productName') && <td style={productTdStyle} onClick={(e) => e.stopPropagation()}>{renderCell(row, { key: 'productName' })}</td>}
                          {showCol('receivedQty') && <td style={tdStyle} onClick={(e) => e.stopPropagation()}>{renderCell(row, { key: 'receivedQty' })}</td>}
                          {showCol('invPiNo') && (
                            <td style={{ ...tdStyle, textAlign: 'left' }} onClick={(e) => e.stopPropagation()}>
                              {renderCell(row, { key: row.tiNo && row.tiNo !== 'Pending' ? 'tiNo' : 'piNo' })}
                            </td>
                          )}
                          {showCol('bprNo') && <td style={{ ...tdStyle, textAlign: 'left' }} onClick={(e) => e.stopPropagation()}>{renderCell(row, { key: 'bprNo' })}</td>}
                          {showCol('bprDate') && <td style={tdStyle} onClick={(e) => e.stopPropagation()}>{renderCell(row, { key: 'bprDate' })}</td>}
                          {showCol('dcNo') && <td style={{ ...tdStyle, textAlign: 'left' }} onClick={(e) => e.stopPropagation()}>{renderCell(row, { key: 'dcNo' })}</td>}
                          {showCol('dcDate') && <td style={tdStyle} onClick={(e) => e.stopPropagation()}>{renderCell(row, { key: 'dcDate' })}</td>}
                          {showCol('invoiceDate') && <td style={tdStyle} onClick={(e) => e.stopPropagation()}>{renderCell(row, { key: 'invoiceDate' })}</td>}
                          {showCol('totalBill') && <td style={{ ...tdStyle, textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>{renderCell(row, { key: 'totalBill' })}</td>}
                          {showCol('paid') && <td style={{ ...tdStyle, textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>{renderCell(row, { key: 'paid' })}</td>}
                          {showCol('tdsDeduction') && <td style={{ ...tdStyle, textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>{renderCell(row, { key: 'tdsDeduction' })}</td>}
                          {showCol('paymentDates') && <td style={{ ...tdStyle, textAlign: 'left' }} onClick={(e) => e.stopPropagation()}>{renderCell(row, { key: 'paymentDates' })}</td>}
                          {showCol('amountsReceived') && (
                            <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 700, color: 'var(--accent-primary)' }}>
                              ₹{formatMoney(row.amountsReceivedTotal || 0, { grouped: true })}
                            </td>
                          )}
                          {showCol('outstanding') && (
                            <td
                              style={{ ...tdStyle, textAlign: 'right', fontWeight: 700, color: isPaidOff ? '#10b981' : '#ef4444' }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {renderCell(row, { key: 'outstanding' })}
                            </td>
                          )}
                          {showCol('dueStatus') && (
                            <td style={tdStyle}>
                              <span style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '4px 10px',
                                borderRadius: '12px',
                                fontSize: '0.75rem',
                                fontWeight: 700,
                                background: isPaidOff ? '#ecfdf5' : isOverdue ? '#fef2f2' : '#fefce8',
                                color: isPaidOff ? '#047857' : isOverdue ? '#dc2626' : '#d97706'
                              }}>
                                {isPaidOff ? <CheckCircle2 size={12} /> : isOverdue ? <AlertTriangle size={12} /> : <Clock size={12} />}
                                {isPaidOff ? 'Cleared' : isOverdue ? 'Overdue' : 'Due'}
                              </span>
                            </td>
                          )}
                          {showCol('action') && (
                            <td style={{ ...tdStyle, textAlign: 'center' }}>
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); toggleRowExpanded(row.rowKey); }}
                                className="btn btn-sm"
                                style={{
                                  fontSize: '0.75rem',
                                  padding: '4px 10px',
                                  background: isExpanded ? 'var(--accent-primary)' : 'var(--bg-input, #f1f5f9)',
                                  color: isExpanded ? '#fff' : 'var(--text-main)',
                                  border: '1px solid var(--border-color)',
                                  borderRadius: '6px'
                                }}
                              >
                                {isExpanded ? 'Close' : 'Details'}
                              </button>
                            </td>
                          )}
                        </tr>

                        {isExpanded && (
                          <tr key={`expanded-panel-${row.rowKey}`} style={{ background: '#f8fafc' }}>
                            <td colSpan={Math.max(2, visibleColCount + 1)} style={{ padding: '0.75rem', borderBottom: '2px solid var(--accent-primary)' }}>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
                                  <div style={{ background: '#f8fafc', padding: '0.65rem 1rem', borderBottom: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                    <FileText size={16} color="#3b82f6" />
                                    <span style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--text-main)' }}>Receipt Details</span>
                                  </div>
                                  <div style={{ overflowX: 'auto' }}>
                                    <table style={sheetStyle}>
                                      <thead>
                                        <tr>
                                          <th style={thStyle}>Sr No</th>
                                          <th style={thStyle}>M.R. Date</th>
                                          <th style={{ ...thStyle, minWidth: '160px' }}>Party Name</th>
                                          <th style={productThStyle}>Product</th>
                                          <th style={thStyle}>Recd Qty</th>
                                          <th style={{ ...thStyle, minWidth: '170px' }}>P / I No</th>
                                          <th style={{ ...thStyle, minWidth: '150px' }}>BPR No</th>
                                          <th style={thStyle}>BPR Generation Date</th>
                                          <th style={thStyle}>BPR Net Qty</th>
                                          <th style={{ ...thStyle, minWidth: '150px' }}>Delivery Challan Number</th>
                                          <th style={thStyle}>Dispatch Date</th>
                                          <th style={{ ...thStyle, minWidth: '170px' }}>Tax Invoice Number</th>
                                          <th style={thStyle}>Invoice Date</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        <tr>
                                          <td style={tdStyle}>{renderCell(row, { key: 'srNo' })}</td>
                                          <td style={tdStyle}>{renderCell(row, { key: 'date' })}</td>
                                          <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, { key: 'partyName' })}</td>
                                          <td style={productTdStyle}>{renderCell(row, { key: 'productName' })}</td>
                                          <td style={tdStyle}>{renderCell(row, { key: 'receivedQty' })}</td>
                                          <td style={{ ...tdStyle, color: '#8b5cf6', fontWeight: 600, textAlign: 'left' }}>{renderCell(row, { key: 'piNo' })}</td>
                                          <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, { key: 'bprNo' })}</td>
                                          <td style={tdStyle}>{renderCell(row, { key: 'bprDate' })}</td>
                                          <td style={tdStyle}>{renderCell(row, { key: 'bprNetQty' })}</td>
                                          <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, { key: 'dcNo' })}</td>
                                          <td style={tdStyle}>{renderCell(row, { key: 'dcDate' })}</td>
                                          <td style={{ ...tdStyle, color: 'var(--accent-primary)', fontWeight: 600, textAlign: 'left' }}>{renderCell(row, { key: 'tiNo' })}</td>
                                          <td style={tdStyle}>{renderCell(row, { key: 'invoiceDate' })}</td>
                                        </tr>
                                      </tbody>
                                    </table>
                                  </div>
                                </div>

                                <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
                                  <div style={{ background: 'var(--table-header-bg)', padding: '0.65rem 1rem', borderBottom: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                    <FileCheck size={16} color="#5b1c85" />
                                    <span style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--text-main)' }}>Invoice / Billing Details</span>
                                  </div>
                                  <div style={{ overflowX: 'auto' }}>
                                    <table style={sheetStyle}>
                                      <thead>
                                        <tr>
                                          <th style={{ ...thStyle, minWidth: '170px' }}>Tax Invoice Number</th>
                                          <th style={thStyle}>Invoice Date</th>
                                          <th style={thStyle}>Bill Amount</th>
                                          <th style={thStyle}>Amount Paid</th>
                                          <th style={thStyle}>Total Recd (Manual)</th>
                                          <th style={{ ...thStyle, minWidth: '140px' }}>Cheque / Ref Details</th>
                                          <th style={{ ...thStyle, minWidth: '120px' }}>Total Recd Date</th>
                                          <th style={{ ...thStyle, minWidth: '140px' }}>Amounts Received</th>
                                          <th style={thStyle}>TDS Amount</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        <tr>
                                          <td style={{ ...tdStyle, color: 'var(--accent-primary)', fontWeight: 600, textAlign: 'left' }}>{renderCell(row, { key: 'tiNo' })}</td>
                                          <td style={tdStyle}>{renderCell(row, { key: 'invoiceDate' })}</td>
                                          <td style={tdStyle}>{renderCell(row, { key: 'totalBill' })}</td>
                                          <td style={{ ...tdStyle, color: 'var(--accent-primary)', fontWeight: 600 }}>{renderCell(row, { key: 'paid' })}</td>
                                          <td style={tdStyle}>{renderCell(row, { key: 'manualPaid' })}</td>
                                          <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, { key: 'paymentRef' })}</td>
                                          <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, { key: 'paymentDates' })}</td>
                                          <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, { key: 'paymentAmounts' })}</td>
                                          <td style={{ ...tdStyle, color: '#8b5cf6', fontWeight: 600 }}>{renderCell(row, { key: 'tdsDeduction' })}</td>
                                        </tr>
                                      </tbody>
                                    </table>
                                  </div>
                                </div>

                                <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
                                  <div style={{ background: '#fefce8', padding: '0.65rem 1rem', borderBottom: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                    <Receipt size={16} color="#eab308" />
                                    <span style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--text-main)' }}>Payment Reconciliation</span>
                                  </div>
                                  <div style={{ overflowX: 'auto' }}>
                                    <table style={sheetStyle}>
                                      <thead>
                                        <tr>
                                          <th style={{ ...thStyle, minWidth: '170px' }}>Tax Invoice Number</th>
                                          <th style={thStyle}>Amount Paid</th>
                                          <th style={thStyle}>Total Recd (Manual)</th>
                                          <th style={{ ...thStyle, minWidth: '140px' }}>Cheque / Ref Details</th>
                                          <th style={{ ...thStyle, minWidth: '120px' }}>Total Recd Date</th>
                                          <th style={{ ...thStyle, minWidth: '140px' }}>Amounts Received</th>
                                          <th style={thStyle}>TDS Amount</th>
                                          <th style={thStyle}>Due Status</th>
                                          <th style={thStyle}>Outstanding</th>
                                          <th style={thStyle}>E-Way</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        <tr>
                                          <td style={{ ...tdStyle, color: 'var(--accent-primary)', fontWeight: 600, textAlign: 'left' }}>{renderCell(row, { key: 'tiNo' })}</td>
                                          <td style={{ ...tdStyle, color: 'var(--accent-primary)', fontWeight: 600 }}>{renderCell(row, { key: 'paid' })}</td>
                                          <td style={tdStyle}>{renderCell(row, { key: 'manualPaid' })}</td>
                                          <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, { key: 'paymentRef' })}</td>
                                          <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, { key: 'paymentDates' })}</td>
                                          <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, { key: 'paymentAmounts' })}</td>
                                          <td style={{ ...tdStyle, color: '#8b5cf6', fontWeight: 600 }}>{renderCell(row, { key: 'tdsDeduction' })}</td>
                                          <td style={tdStyle}>{renderCell(row, { key: 'dueStatus' })}</td>
                                          <td style={{ ...tdStyle, color: '#ef4444', fontWeight: 600 }}>{renderCell(row, { key: 'outstanding' })}</td>
                                          <td style={tdStyle}>{renderCell(row, { key: 'ewayStatus' })}</td>
                                        </tr>
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Footer Metrics */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem', padding: '1.25rem', background: 'var(--bg-card)', borderTop: '1px solid var(--border-color)' }}>
               <StatMini title="Total Bill Amount" value={summaryTotals.totalBill} icon={FileText} color="#3b82f6" bg="#eff6ff" />
               <StatMini title="Total Received" value={summaryTotals.totalReceived} icon={FileCheck} color="#9b62c4" bg="var(--table-header-bg)" />
               <StatMini title="Outstanding Amount" value={summaryTotals.outstanding} icon={Percent} color="#ef4444" bg="#fee2e2" />
               <StatMini title="TDS Deducted" value={summaryTotals.tds} icon={Receipt} color="#8b5cf6" bg="#f3e8ff" />
               <StatMini title="Invoices" value={String(filteredRows.length)} icon={ShieldAlert} color="#eab308" bg="#fef9c3" />
            </div>

          </div>
        ) : (
          /* ================= MODE 2: COLLAPSIBLE ACCORDION SECTIONS ================= */
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>

            {/* Section 1 — Receipt Details */}
            <div style={{ background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-color)', overflow: 'hidden' }}>
              <div 
                onClick={() => toggleSection('receipt')}
                style={{ background: '#f8fafc', padding: '1rem 1.5rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.75rem', borderBottom: openSections.receipt ? '1px solid var(--border-color)' : 'none' }}
              >
                <FileText size={18} color="#3b82f6" />
                <span style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.95rem' }}>Receipt Details</span>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600 }}>({filteredRows.length} records)</span>
                <button type="button" style={{ marginLeft: 'auto', background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}>
                  {openSections.receipt ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                </button>
              </div>

              {openSections.receipt && (
                <div style={{ overflowX: 'auto' }}>
                  <table style={tableStyle}>
                    <thead>
                       <tr>
                         <th style={thStyle}>Sr No</th>
                         <th style={thStyle}>M.R. Date</th>
                         <th style={{ ...thStyle, minWidth: '160px' }}>Party Name</th>
                         <th style={productThStyle}>Product</th>
                         <th style={thStyle}>Recd Qty</th>
                         <th style={{ ...thStyle, minWidth: '170px' }}>P / I No</th>
                         <th style={{ ...thStyle, minWidth: '150px' }}>BPR No</th>
                         <th style={thStyle}>BPR Generation Date</th>
                         <th style={{ ...thStyle, minWidth: '150px' }}>Delivery Challan Number</th>
                         <th style={thStyle}>Dispatch Date</th>
                         <th style={{ ...thStyle, minWidth: '170px' }}>Tax Invoice Number</th>
                         <th style={thStyle}>Invoice Date</th>
                       </tr>
                    </thead>
                    <tbody>
                      {filteredRows.map((row) => (
                       <tr key={`receipt-${row.rowKey}`}>
                         <td style={tdStyle}>{renderCell(row, {key: 'srNo'})}</td>
                         <td style={tdStyle}>{renderCell(row, {key: 'date'})}</td>
                         <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, {key: 'partyName'})}</td>
                         <td style={productTdStyle}>{renderCell(row, {key: 'productName'})}</td>
                         <td style={tdStyle}>{renderCell(row, {key: 'receivedQty'})}</td>
                         <td style={{...tdStyle, color: '#8b5cf6', fontWeight: 600, textAlign: 'left' }}>{renderCell(row, {key: 'piNo'})}</td>
                         <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, {key: 'bprNo'})}</td>
                         <td style={tdStyle}>{renderCell(row, {key: 'bprDate'})}</td>
                         <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, {key: 'dcNo'})}</td>
                         <td style={tdStyle}>{renderCell(row, {key: 'dcDate'})}</td>
                         <td style={{...tdStyle, color: 'var(--accent-primary)', fontWeight: 600, textAlign: 'left' }}>{renderCell(row, {key: 'tiNo'})}</td>
                         <td style={tdStyle}>{renderCell(row, {key: 'invoiceDate'})}</td>
                       </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Section 2 — Invoice / Billing Details */}
            <div style={{ background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-color)', overflow: 'hidden' }}>
              <div 
                onClick={() => toggleSection('billing')}
                style={{ background: 'var(--table-header-bg)', padding: '1rem 1.5rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.75rem', borderBottom: openSections.billing ? '1px solid var(--border-color)' : 'none' }}
              >
                <FileCheck size={18} color="#9b62c4" />
                <span style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.95rem' }}>Invoice / Billing Details</span>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600 }}>({filteredRows.length} invoices)</span>
                <button type="button" style={{ marginLeft: 'auto', background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}>
                  {openSections.billing ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                </button>
              </div>

              {openSections.billing && (
                <div style={{ overflowX: 'auto' }}>
                  <table style={tableStyle}>
                    <thead>
                       <tr>
                         <th style={{ ...thStyle, minWidth: '170px' }}>Tax Invoice Number</th>
                         <th style={thStyle}>Invoice Date</th>
                         <th style={thStyle}>Bill Amount</th>
                         <th style={thStyle}>Amount Paid</th>
                         <th style={thStyle}>Total Recd (Manual)</th>
                         <th style={{ ...thStyle, minWidth: '140px' }}>Cheque / Ref Details</th>
                         <th style={{ ...thStyle, minWidth: '120px' }}>Total Recd Date</th>
                         <th style={{ ...thStyle, minWidth: '140px' }}>Amounts Received</th>
                         <th style={thStyle}>TDS Amount</th>
                       </tr>
                    </thead>
                    <tbody>
                      {filteredRows.map((row) => (
                       <tr key={`billing-${row.rowKey}`}>
                         <td style={{...tdStyle, color: 'var(--accent-primary)', fontWeight: 600, textAlign: 'left' }}>{renderCell(row, {key: 'tiNo'})}</td>
                         <td style={tdStyle}>{renderCell(row, {key: 'invoiceDate'})}</td>
                         <td style={tdStyle}>{renderCell(row, {key: 'totalBill'})}</td>
                         <td style={{...tdStyle, color: 'var(--accent-primary)', fontWeight: 600 }}>{renderCell(row, {key: 'paid'})}</td>
                         <td style={tdStyle}>{renderCell(row, {key: 'manualPaid'})}</td>
                         <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, {key: 'paymentRef'})}</td>
                         <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, {key: 'paymentDates'})}</td>
                         <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, {key: 'paymentAmounts'})}</td>
                         <td style={{...tdStyle, color: '#8b5cf6', fontWeight: 600 }}>{renderCell(row, {key: 'tdsDeduction'})}</td>
                       </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Section 3 — Payment Reconciliation */}
            <div style={{ background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-color)', overflow: 'hidden' }}>
              <div 
                onClick={() => toggleSection('recon')}
                style={{ background: '#fefce8', padding: '1rem 1.5rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.75rem', borderBottom: openSections.recon ? '1px solid var(--border-color)' : 'none' }}
              >
                <Receipt size={18} color="#eab308" />
                <span style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.95rem' }}>Payment Reconciliation</span>
                <button type="button" style={{ marginLeft: 'auto', background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}>
                  {openSections.recon ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                </button>
              </div>

              {openSections.recon && (
                <div style={{ overflowX: 'auto' }}>
                  <table style={tableStyle}>
                    <thead>
                       <tr>
                         <th style={{ ...thStyle, minWidth: '170px' }}>Tax Invoice Number</th>
                         <th style={thStyle}>Amount Paid</th>
                         <th style={thStyle}>Total Recd (Manual)</th>
                         <th style={{ ...thStyle, minWidth: '140px' }}>Cheque / Ref Details</th>
                         <th style={{ ...thStyle, minWidth: '120px' }}>Total Recd Date</th>
                         <th style={{ ...thStyle, minWidth: '140px' }}>Amounts Received</th>
                         <th style={thStyle}>TDS Amount</th>
                         <th style={thStyle}>Due Status</th>
                         <th style={thStyle}>Outstanding</th>
                         <th style={thStyle}>E-Way</th>
                       </tr>
                    </thead>
                    <tbody>
                      {filteredRows.map((row) => (
                       <tr key={`recon-${row.rowKey}`}>
                         <td style={{...tdStyle, color: 'var(--accent-primary)', fontWeight: 600, textAlign: 'left' }}>{renderCell(row, {key: 'tiNo'})}</td>
                         <td style={{...tdStyle, color: 'var(--accent-primary)', fontWeight: 600 }}>{renderCell(row, {key: 'paid'})}</td>
                         <td style={tdStyle}>{renderCell(row, {key: 'manualPaid'})}</td>
                         <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, {key: 'paymentRef'})}</td>
                         <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, {key: 'paymentDates'})}</td>
                         <td style={{ ...tdStyle, textAlign: 'left' }}>{renderCell(row, {key: 'paymentAmounts'})}</td>
                         <td style={{...tdStyle, color: '#8b5cf6', fontWeight: 600 }}>{renderCell(row, {key: 'tdsDeduction'})}</td>
                         <td style={tdStyle}>{renderCell(row, {key: 'dueStatus'})}</td>
                         <td style={{...tdStyle, color: '#ef4444', fontWeight: 600 }}>{renderCell(row, {key: 'outstanding'})}</td>
                         <td style={tdStyle}>{renderCell(row, {key: 'ewayStatus'})}</td>
                       </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Footer Metrics */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem', padding: '1.25rem', background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-color)' }}>
               <StatMini title="Total Bill Amount" value={summaryTotals.totalBill} icon={FileText} color="#3b82f6" bg="#eff6ff" />
               <StatMini title="Total Received" value={summaryTotals.totalReceived} icon={FileCheck} color="#9b62c4" bg="var(--table-header-bg)" />
               <StatMini title="Outstanding Amount" value={summaryTotals.outstanding} icon={Percent} color="#ef4444" bg="#fee2e2" />
               <StatMini title="TDS Deducted" value={summaryTotals.tds} icon={Receipt} color="#8b5cf6" bg="#f3e8ff" />
               <StatMini title="Invoices" value={String(filteredRows.length)} icon={ShieldAlert} color="#eab308" bg="#fef9c3" />
            </div>

          </div>
        )}
      </div>

      <div style={{ marginTop: '1.5rem', background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-color)', overflow: 'hidden' }}>
        <div style={{ background: '#f8fafc', padding: '1rem 1.25rem', borderBottom: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
          <Receipt size={18} color="#ef4444" />
          <span style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.95rem' }}>Party Wise Due</span>
          <span style={{ marginLeft: 'auto', fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600 }}>
            {partyDueRows.length} part{partyDueRows.length === 1 ? 'y' : 'ies'}
          </span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={sheetStyle}>
            <thead>
              <tr>
                <th style={{ ...thStyle, textAlign: 'left' }}>Sr. No</th>
                <th style={{ ...thStyle, textAlign: 'left', minWidth: '180px' }}>Party Name</th>
                {fyKeys.map((fy) => (
                  <th key={fy} style={{ ...thStyle, textAlign: 'right' }}>Dues FY {formatFyHeading(fy)}</th>
                ))}
                <th style={{ ...thStyle, textAlign: 'right' }}>Total Outstanding</th>
              </tr>
            </thead>
            <tbody>
              {partyDueRows.length === 0 ? (
                <tr>
                  <td colSpan={fyKeys.length + 3} style={{ ...tdStyle, textAlign: 'center', color: 'var(--text-muted)' }}>
                    No party has an outstanding due.
                  </td>
                </tr>
              ) : partyDueRows.map((party, idx) => (
                <tr key={party.name}>
                  <td style={{ ...tdStyle }}>{idx + 1}</td>
                  <td style={{ ...tdStyle, textAlign: 'left', fontWeight: 700 }}>{party.name}</td>
                  {fyKeys.map((fy) => (
                      <td key={fy} style={{ ...tdStyle, textAlign: 'right', color: party.byFy[fy] > 0.01 ? '#ef4444' : 'var(--text-muted)', fontWeight: party.byFy[fy] > 0.01 ? 600 : 400 }}>
                        <DecimalCell
                          kind="money"
                          value={party.byFy[fy] || ''}
                          onChange={(next) => {
                            if (String(next).trim() === '') handlePartyDueChange(party.id, party.name, fy, '', true);
                            else handlePartyDueChange(party.id, party.name, fy, next);
                          }}
                          style={{ width: '110px', color: 'inherit', fontWeight: 'inherit' }}
                        />
                      </td>
                  ))}
                  <td style={{ ...tdStyle, textAlign: 'right', color: '#ef4444', fontWeight: 700 }}>{formatInr(party.totalDue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {paymentOpen && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: paymentStep === 2 ? '560px' : '420px', maxWidth: '96vw', position: 'relative' }}>
            <button
              type="button"
              onClick={() => setPaymentOpen(false)}
              aria-label="Close"
              style={{
                position: 'absolute',
                top: '0.85rem',
                right: '0.85rem',
                border: 'none',
                background: 'transparent',
                color: 'var(--text-muted)',
                cursor: 'pointer',
                padding: 4
              }}
            >
              <X size={18} />
            </button>

            {paymentStep === 1 ? (
              <>
                <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.2rem', fontWeight: 800 }}>Step 1: Choose Party</h2>
                <p style={{ margin: '0 0 1.25rem', color: 'var(--text-muted)', fontSize: '0.88rem' }}>
                  Pick the party whose invoices this bank receipt should clear.
                </p>
                <label style={{ display: 'block', marginBottom: '0.35rem', fontWeight: 600 }}>Party</label>
                <SearchableSelect
                  className="input-field"
                  value={paymentParty}
                  onChange={(e) => setPaymentParty(e.target.value)}
                  placeholder="Select party"
                >
                  <option value="">Select party</option>
                  {paymentPartyOptions.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </SearchableSelect>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
                  <button type="button" className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={() => setPaymentOpen(false)}>Cancel</button>
                  <button type="button" className="btn btn-primary" disabled={!paymentParty} onClick={continuePaymentToStep2}>Continue</button>
                </div>
              </>
            ) : (
              <form onSubmit={handleRecordPayment}>
                <h2 style={{ margin: '0 0 1.15rem', fontSize: '1.2rem', fontWeight: 800, paddingRight: '1.5rem' }}>
                  Step 2: Record the Payment
                </h2>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                  <div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: 4 }}>Party</div>
                    <div style={{ fontWeight: 700, fontSize: '1rem' }}>{paymentParty || '—'}</div>
                  </div>

                  <div>
                    <label style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Payment date</label>
                    <DateField
                      className="input-field"
                      required
                      value={paymentForm.date}
                      onChange={(e) => setPaymentForm({ ...paymentForm, date: e.target.value })}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Bank reference</label>
                    <input
                      type="text"
                      className="input-field"
                      value={paymentForm.referenceNo}
                      onChange={(e) => setPaymentForm({ ...paymentForm, referenceNo: e.target.value })}
                      placeholder="UTR / cheque no."
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Bank amount received</label>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                      <span style={{ fontWeight: 700, color: 'var(--text-muted)' }}>₹</span>
                      <MoneyDecimalInput
                        required
                        allowEmpty
                        value={paymentForm.bankAmount}
                        onChange={setBankAmount}
                      />
                    </div>
                  </div>

                  <div style={{ border: '1px solid var(--border-color)', borderRadius: 10, overflow: 'hidden' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                      <thead>
                        <tr style={{ background: '#f8fafc' }}>
                          <th style={{ width: 36, padding: '0.55rem 0.45rem' }} />
                          <th style={{ textAlign: 'left', padding: '0.55rem 0.5rem', fontWeight: 700, color: 'var(--text-muted)', fontSize: '0.72rem', letterSpacing: '0.04em' }}>INVOICE</th>
                          <th style={{ textAlign: 'right', padding: '0.55rem 0.5rem', fontWeight: 700, color: 'var(--text-muted)', fontSize: '0.72rem', letterSpacing: '0.04em' }}>BANK APPLIED</th>
                          <th style={{ textAlign: 'right', padding: '0.55rem 0.5rem', fontWeight: 700, color: 'var(--text-muted)', fontSize: '0.72rem', letterSpacing: '0.04em', width: 90 }}>TDS</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paymentAllocations.length === 0 ? (
                          <tr>
                            <td colSpan={4} style={{ padding: '1rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                              No invoices found for this party.
                            </td>
                          </tr>
                        ) : paymentAllocations.map((item) => {
                          const row = billRows.find((r) => r.txKey === item.txKey);
                          if (!row) return null;
                          return (
                            <tr key={item.txKey} style={{ borderTop: '1px solid var(--border-color)' }}>
                              <td style={{ padding: '0.55rem 0.45rem', textAlign: 'center' }}>
                                <input
                                  type="checkbox"
                                  checked={item.selected}
                                  onChange={() => toggleAllocation(item.txKey)}
                                />
                              </td>
                              <td style={{ padding: '0.55rem 0.5rem', textAlign: 'left' }}>
                                <div style={{ fontWeight: 700 }}>{invoiceLabel(row)}</div>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                                  Due ₹{formatMoney(row.outstanding || 0, { grouped: true })}
                                </div>
                              </td>
                              <td style={{ padding: '0.45rem 0.5rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }}>
                                  <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>₹</span>
                                  <MoneyDecimalInput
                                    allowEmpty
                                    value={item.bankApplied}
                                    onChange={(v) => patchAllocation(item.txKey, 'bankApplied', v)}
                                    readOnly={!item.selected}
                                    style={{ width: 110, textAlign: 'right', opacity: item.selected ? 1 : 0.55 }}
                                  />
                                </div>
                              </td>
                              <td style={{ padding: '0.45rem 0.5rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }}>
                                  <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>₹</span>
                                  <MoneyDecimalInput
                                    allowEmpty
                                    value={item.tds}
                                    onChange={(v) => patchAllocation(item.txKey, 'tds', v)}
                                    readOnly={!item.selected}
                                    style={{ width: 80, textAlign: 'right', opacity: item.selected ? 1 : 0.55 }}
                                  />
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.9rem' }}>
                    <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Unallocated</span>
                    <strong style={{ color: unallocatedBank > 0.01 ? '#dc2626' : '#047857' }}>
                      ₹{formatMoney(unallocatedBank, { grouped: true })}
                    </strong>
                  </div>
                </div>

                <div style={{ marginTop: '1.35rem' }}>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    style={{ width: '100%', padding: '0.85rem 1rem', fontWeight: 700, fontSize: '0.95rem' }}
                    disabled={!paymentAllocations.some((item) => item.selected && (parsePayMoney(item.bankApplied) > 0 || parsePayMoney(item.tds) > 0))}
                  >
                    Save Payment
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentStep(1)}
                    style={{
                      display: 'block',
                      width: '100%',
                      marginTop: '0.65rem',
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--text-muted)',
                      cursor: 'pointer',
                      fontSize: '0.85rem'
                    }}
                  >
                    Change party
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default ProcessingSheet;

import { formatMoney, formatQty } from '../utils/numberFormat';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useAppContext } from '../context/AppContext';
import { useLocation } from 'react-router-dom';
import DateField from '../components/DateField';
import { formatDate } from '../utils/dateUtils';
import { mergeCompanyProfile } from '../utils/companyProfile';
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
  X,
  Printer,
  Paperclip,
  Info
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

const localIsoDate = (date = new Date()) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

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

/** When a receipt or invoice was generated, used to keep the sheet in sequence. */
const generatedAt = (item) => {
  if (!item) return 0;
  const created = Date.parse(item.createdAt);
  if (Number.isFinite(created) && created > 0) return created;
  const idNum = Number(String(item.id || '').match(/\d{12,}/)?.[0]);
  if (Number.isFinite(idNum) && idNum > 1e11) return idNum;
  const dated = Date.parse(item.date);
  if (Number.isFinite(dated) && dated > 0) return dated;
  return 0;
};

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
  const [statusTab, setStatusTab] = useState('all');
  const [expandedRows, setExpandedRows] = useState({});
  const [viewMode, setViewMode] = useState('master'); // 'master' | 'sections'
  const [openSections, setOpenSections] = useState({ receipt: true, billing: false, recon: false });
  const [showColumnPicker, setShowColumnPicker] = useState(true);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentParty, setPaymentParty] = useState('');
  const [paymentForm, setPaymentForm] = useState({
    date: localIsoDate(),
    bankAmount: '',
    referenceNo: '',
    paymentMode: 'Bank Transfer (NEFT)',
    bankName: '',
    remarks: '',
    receiptNo: '',
    allocationType: 'against',
    tdsSection: '194C',
    addToTdsRegister: true,
    attachmentName: ''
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
    if (!names.length) {
      const combined = String(mr.productName || ti?.productName || '');
      names = combined.split(',').map((part) => part.trim()).filter((part) => part && !isEmptyDrumsLabel(part));
    }
    if (!names.length) {
      return [{
        name: mr.productName || ti?.productName || '',
        qty: parseFloat(mr.totalQty) || parseFloat(ti?.qty) || 0,
        multi: false
      }];
    }
    return names.map((name) => ({
      name,
      qty: names.length === 1
        ? (getProductQty(mr, name, opts) || parseFloat(mr.totalQty) || parseFloat(ti?.qty) || 0)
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
    const groups = [];
    const mrsCoveredByInvoice = new Set();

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
            sheetOverrides: {},
            createdAt: ti.createdAt
          };
          groups.push({
            time: generatedAt(ti),
            rows: productsForSheet(syntheticMr, ti).map((product, index) => (
              buildSheetRow(syntheticMr, ti, 0, { ...product, carriesBill: index === 0 })
            ))
          });
          return;
        }
        mrsCoveredByInvoice.add(mr.id);
        groups.push({
          time: generatedAt(mr) || generatedAt(ti),
          rows: productsForSheet(mr, ti).map((product, index) => (
            buildSheetRow(mr, ti, 0, { ...product, carriesBill: index === 0 })
          ))
        });
      });

    (data.materialReceipts || []).forEach((mr) => {
      if (mrsCoveredByInvoice.has(mr.id)) return;
      groups.push({
        time: generatedAt(mr),
        rows: productsForSheet(mr, null).map((product, index) => (
          buildSheetRow(mr, null, 0, { ...product, carriesBill: index === 0 })
        ))
      });
    });

    groups.sort((a, b) => (a.time - b.time));
    let sr = 0;
    return groups.flatMap((group) => group.rows.map((row) => {
      sr += 1;
      return { ...row, srNo: sr };
    }));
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
    const visible = [];
    order.forEach((txKey) => {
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
      visible.push(row);
      });
    });
    return visible.map((row, idx) => ({ ...row, srNo: idx + 1 }));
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
    (data.parties || []).forEach((party) => {
      if (party?.isDeleted) return;
      const name = String(party.name || '').trim();
      if (name) names.add(name);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [billRows, data.parties]);

  const parsePayMoney = (value) => {
    const n = parseFloat(String(value ?? '').replace(/[₹,\s]/g, ''));
    return Number.isFinite(n) ? n : 0;
  };

  const invoiceNoOf = (row) => {
    if (row?.tiNo && row.tiNo !== 'Pending') return row.tiNo;
    if (row?.piNo && row.piNo !== 'Pending') return row.piNo;
    return 'Pending';
  };

  const partyPanOf = (partyName) => {
    const wanted = String(partyName || '').trim().toLowerCase();
    const party = findPartyRecord('', partyName)
      || (data.parties || []).find((p) => String(p.name || '').trim().toLowerCase() === wanted);
    const gstin = String(party?.gstinBill || party?.gstinShip || '').trim().toUpperCase();
    if (gstin.length >= 12) return gstin.slice(2, 12);
    return String(party?.pan || party?.PAN || '').trim();
  };

  const nextReceiptNo = () => {
    const fy = getCurrentFYKey();
    const prefix = `RC/${fy}/`;
    const nums = (data.payments || [])
      .map((p) => String(p.receiptNo || ''))
      .filter((no) => no.startsWith(prefix))
      .map((no) => parseInt(no.slice(prefix.length), 10))
      .filter((n) => Number.isFinite(n));
    const next = (nums.length ? Math.max(...nums) : 0) + 1;
    return `${prefix}${String(next).padStart(4, '0')}`;
  };

  const emptyPaymentForm = () => ({
    date: localIsoDate(),
    bankAmount: '',
    referenceNo: '',
    paymentMode: 'Bank Transfer (NEFT)',
    bankName: mergeCompanyProfile(data.companyProfile).bankName || '',
    remarks: '',
    receiptNo: nextReceiptNo(),
    allocationType: 'against',
    tdsSection: '194C',
    addToTdsRegister: true,
    attachmentName: ''
  });

  const buildAllocationsForParty = (partyName, bankAmount = 0, outstandingOnly = false) => {
    const partyRows = billRows.filter((row) =>
      String(row.partyName || '').trim().toLowerCase() === String(partyName || '').trim().toLowerCase()
    );
    const source = outstandingOnly
      ? partyRows.filter((row) => parsePayMoney(row.outstanding) > 0.01)
      : partyRows;
    const rowsToUse = source.length ? source : partyRows;
    let remaining = Math.max(0, parsePayMoney(bankAmount));
    return rowsToUse.map((row) => {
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
    setPaymentForm(emptyPaymentForm());
    if (preferred) {
      setPaymentParty(preferred);
      setPaymentAllocations(buildAllocationsForParty(preferred, 0));
    } else {
      setPaymentParty('');
      setPaymentAllocations([]);
    }
    setPaymentOpen(true);
  };

  const changePaymentParty = (name) => {
    setPaymentParty(name);
    setPaymentAllocations(buildAllocationsForParty(name, paymentForm.bankAmount));
  };

  const fetchOutstandingForParty = () => {
    if (!paymentParty) return;
    setPaymentAllocations(buildAllocationsForParty(paymentParty, paymentForm.bankAmount, true));
  };

  const addInvoiceManually = () => {
    if (!paymentParty) return;
    const existing = new Set(paymentAllocations.map((item) => item.txKey));
    const extra = billRows.filter((row) => (
      String(row.partyName || '').trim().toLowerCase() === paymentParty.trim().toLowerCase()
      && !existing.has(row.txKey)
    ));
    if (!extra.length) {
      alert('All invoices for this party are already listed.');
      return;
    }
    setPaymentAllocations((prev) => ([
      ...prev,
      ...extra.map((row) => ({
        txKey: row.txKey,
        selected: parsePayMoney(row.outstanding) > 0.01,
        bankApplied: '',
        tds: parsePayMoney(row.outstanding) > 0.01 ? '0' : ''
      }))
    ]));
  };

  const toggleAllAllocations = () => {
    const allSelected = paymentAllocations.length > 0 && paymentAllocations.every((item) => item.selected);
    setPaymentAllocations((prev) => {
      const next = prev.map((item) => ({
        ...item,
        selected: !allSelected,
        bankApplied: !allSelected ? item.bankApplied : '',
        tds: !allSelected ? item.tds : ''
      }));
      return redistributeBank(next, paymentForm.bankAmount);
    });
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
  const allocatedTdsTotal = paymentAllocations.reduce((sum, item) => (
    item.selected ? sum + parsePayMoney(item.tds) : sum
  ), 0);
  const unallocatedBank = Math.max(0, parsePayMoney(paymentForm.bankAmount) - allocatedBankTotal);
  const selectedPayRows = paymentAllocations
    .map((item) => {
      const row = billRows.find((r) => r.txKey === item.txKey);
      return row ? { item, row } : null;
    })
    .filter(Boolean);
  const allocationInvoiceTotal = selectedPayRows.reduce((sum, { item, row }) => (
    item.selected ? sum + parsePayMoney(row.totalBill) : sum
  ), 0);
  const allocationOutstandingTotal = selectedPayRows.reduce((sum, { item, row }) => (
    item.selected ? sum + parsePayMoney(row.outstanding) : sum
  ), 0);
  const allocationBalanceDue = Math.max(0, allocationOutstandingTotal - allocatedBankTotal - allocatedTdsTotal);
  const paymentTdsRate = allocatedBankTotal > 0.01
    ? ((allocatedTdsTotal / allocatedBankTotal) * 100)
    : (paymentForm.tdsSection === '194C' ? 2 : 0);
  const partyPaymentReceipts = useMemo(() => {
    const wanted = String(paymentParty || '').trim().toLowerCase();
    const list = (data.payments || []).filter((p) => (
      !p.isDeleted
      && String(p.partyName || '').trim().toLowerCase() === wanted
    ));
    const groups = new Map();
    list.forEach((pay) => {
      const key = String(pay.receiptNo || `${pay.date || ''}|${pay.referenceNo || ''}|${pay.id}`);
      const current = groups.get(key) || {
        key,
        receiptNo: pay.receiptNo || pay.id,
        date: pay.date,
        referenceNo: pay.referenceNo || '',
        paymentMode: pay.paymentMode || '',
        received: 0,
        allocated: 0,
        tds: 0,
        onAccount: 0,
        invoices: 0
      };
      const amount = parsePayMoney(pay.amount);
      const tds = parsePayMoney(pay.tds);
      const onAcc = pay.allocationType === 'onAccount' || (!pay.invoiceId && !pay.invoiceNo);
      current.received += amount;
      current.tds += tds;
      if (onAcc) current.onAccount += amount;
      else {
        current.allocated += amount;
        current.invoices += 1;
      }
      if (!current.date && pay.date) current.date = pay.date;
      if (!current.referenceNo && pay.referenceNo) current.referenceNo = pay.referenceNo;
      if (!current.paymentMode && pay.paymentMode) current.paymentMode = pay.paymentMode;
      groups.set(key, current);
    });
    return Array.from(groups.values()).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }, [data.payments, paymentParty]);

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
    if (!paymentParty) {
      alert('Select a party before saving the receipt.');
      return;
    }
    const bankAmount = parsePayMoney(paymentForm.bankAmount);
    if (bankAmount <= 0) {
      alert('Enter the bank amount received.');
      return;
    }
    if (allocatedBankTotal - bankAmount > 0.01) {
      alert('Allocated bank amount cannot exceed the amount received.');
      return;
    }
    const onAccount = paymentForm.allocationType === 'onAccount';
    const lines = onAccount ? [] : paymentAllocations
      .map((item) => {
        const row = billRows.find((r) => r.txKey === item.txKey);
        if (!row || !item.selected) return null;
        const amount = parsePayMoney(item.bankApplied);
        const tds = parsePayMoney(item.tds);
        if (amount <= 0 && tds <= 0) return null;
        return { row, amount, tds };
      })
      .filter(Boolean);
    if (!onAccount && !lines.length && unallocatedBank <= 0.01) {
      alert('Select at least one invoice and enter a bank amount or TDS.');
      return;
    }
    const stamp = Date.now();
    const shared = {
      date: paymentForm.date,
      paymentMode: paymentForm.paymentMode || 'Bank Transfer',
      referenceNo: paymentForm.referenceNo,
      remarks: paymentForm.remarks || '',
      partyName: paymentParty,
      receiptNo: paymentForm.receiptNo,
      bankName: paymentForm.bankName || '',
      tdsSection: paymentForm.tdsSection || '',
      addToTdsRegister: !!paymentForm.addToTdsRegister,
      attachmentName: paymentForm.attachmentName || ''
    };
    lines.forEach((line, index) => {
      const { row, amount, tds } = line;
      const invoice = row.invoiceId
        ? (data.invoices || []).find((inv) => String(inv.id) === String(row.invoiceId))
        : null;
      const newPayment = {
        ...shared,
        id: `${stamp}-${index}`,
        invoiceId: row.invoiceId || '',
        receiptId: invoice?.receiptId || row.id || '',
        amount,
        tds,
        partyName: row.partyName || paymentParty,
        invoiceNo: invoice?.invoiceNo || (row.tiNo && row.tiNo !== 'Pending' ? row.tiNo : ''),
        allocationType: 'against'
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
    const leftover = onAccount ? bankAmount : unallocatedBank;
    if (leftover > 0.01) {
      updateData('payments', {
        ...shared,
        id: `${stamp}-onaccount`,
        invoiceId: '',
        receiptId: '',
        amount: leftover,
        tds: 0,
        invoiceNo: '',
        allocationType: 'onAccount'
      });
    }
    setPaymentOpen(false);
  };

  return (
    <div className="eway-page" style={{ paddingBottom: '2rem' }}>
      {!paymentOpen && (
      <>
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Table size={24} color="#5b1c85" />
            Excel Processing Sheet
          </h1>
          <p className="eway-header-sub">
            Interactive master tracking sheet. Click any row to expand complete material, billing, &amp; payment details.
          </p>
        </div>

        <div className="eway-header-actions">
          <div className="pi-tabs" style={{ margin: 0 }}>
            <button
              type="button"
              className={`pi-tab ${viewMode === 'master' ? 'is-active' : ''}`}
              onClick={() => setViewMode('master')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <Eye size={13} /> Unified Table View
            </button>
            <button
              type="button"
              className={`pi-tab ${viewMode === 'sections' ? 'is-active' : ''}`}
              onClick={() => setViewMode('sections')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <Layers size={13} /> Collapsible Sections
            </button>
          </div>

          <button type="button" className="btn bpr-create-pill-btn" onClick={openRecordPayment}>
            <Banknote size={15} /> Record Payment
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
      </>
      )}

      {paymentOpen && (
        <div className="page-form-overlay">
          <form className="ps-pay-page" onSubmit={handleRecordPayment}>
            <div className="ps-pay-banner">
              <div className="ps-pay-banner-title">
                <Receipt size={18} />
                <span>Payment Receipt Entry (Against Invoices / On Account)</span>
              </div>
              <button type="button" className="ps-pay-close" onClick={() => setPaymentOpen(false)} aria-label="Close">
                <X size={18} />
              </button>
            </div>

            <div className="ps-pay-tabs">
              <button
                type="button"
                className={`ps-pay-tab ${paymentForm.allocationType === 'against' ? 'is-active' : ''}`}
                onClick={() => setPaymentForm((prev) => ({ ...prev, allocationType: 'against' }))}
              >
                Against Invoices (Adjust Payment)
              </button>
              <button
                type="button"
                className={`ps-pay-tab ${paymentForm.allocationType === 'onAccount' ? 'is-active' : ''}`}
                onClick={() => setPaymentForm((prev) => ({ ...prev, allocationType: 'onAccount' }))}
              >
                On Account / Advance (Not Against Invoices)
              </button>
              <div className="ps-pay-tab-note">
                <Info size={14} />
                <span>Use “Against Invoices” to allocate received payment to one or more invoices. Use “On Account / Advance” when payment is received without invoice reference.</span>
              </div>
            </div>

            <section className="ps-pay-card">
              <div className="ps-pay-card-head">1. Receipt Details</div>
              <div className="ps-pay-grid">
                <label>
                  Customer / Party *
                  <SearchableSelect
                    className="input-field"
                    value={paymentParty}
                    onChange={(e) => changePaymentParty(e.target.value)}
                    placeholder="Select party"
                  >
                    <option value="">Select party</option>
                    {paymentPartyOptions.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </SearchableSelect>
                </label>
                <label>
                  Receipt Date *
                  <DateField
                    className="input-field"
                    required
                    value={paymentForm.date}
                    onChange={(e) => setPaymentForm({ ...paymentForm, date: e.target.value })}
                  />
                </label>
                <label>
                  Receipt No. (Auto)
                  <input className="input-field" value={paymentForm.receiptNo} readOnly />
                </label>
                <label>
                  Payment Mode *
                  <select
                    className="input-field"
                    value={paymentForm.paymentMode}
                    onChange={(e) => setPaymentForm({ ...paymentForm, paymentMode: e.target.value })}
                  >
                    <option>Bank Transfer (NEFT)</option>
                    <option>RTGS</option>
                    <option>IMPS</option>
                    <option>UPI</option>
                    <option>Cheque</option>
                    <option>Cash</option>
                  </select>
                </label>
                <label>
                  Bank Name
                  <input
                    className="input-field"
                    value={paymentForm.bankName}
                    onChange={(e) => setPaymentForm({ ...paymentForm, bankName: e.target.value })}
                    placeholder="Bank name"
                  />
                </label>
                <label>
                  Bank Ref. / UTR No.
                  <input
                    className="input-field"
                    value={paymentForm.referenceNo}
                    onChange={(e) => setPaymentForm({ ...paymentForm, referenceNo: e.target.value })}
                    placeholder="UTR / cheque no."
                  />
                </label>
                <label>
                  Total Amount Received (Bank) *
                  <div className="ps-pay-amount">
                    <span>₹</span>
                    <MoneyDecimalInput
                      required
                      allowEmpty
                      value={paymentForm.bankAmount}
                      onChange={setBankAmount}
                    />
                  </div>
                </label>
                <div className="ps-pay-alloc-type">
                  <span>Allocation Type</span>
                  <div>
                    <button
                      type="button"
                      className={paymentForm.allocationType === 'against' ? 'is-active' : ''}
                      onClick={() => setPaymentForm((prev) => ({ ...prev, allocationType: 'against' }))}
                    >
                      Against Invoices
                    </button>
                    <button
                      type="button"
                      className={paymentForm.allocationType === 'onAccount' ? 'is-active' : ''}
                      onClick={() => setPaymentForm((prev) => ({ ...prev, allocationType: 'onAccount' }))}
                    >
                      On Account
                    </button>
                  </div>
                </div>
                <label className="ps-pay-remarks">
                  Remarks
                  <input
                    className="input-field"
                    value={paymentForm.remarks}
                    onChange={(e) => setPaymentForm({ ...paymentForm, remarks: e.target.value })}
                    placeholder="Payment remarks"
                  />
                </label>
              </div>
            </section>

            {paymentForm.allocationType === 'against' && (
              <section className="ps-pay-card">
                <div className="ps-pay-card-head ps-pay-card-head-row">
                  <span>2. Allocate Payment to Invoices</span>
                  <div className="ps-pay-card-actions">
                    <button type="button" onClick={fetchOutstandingForParty}>Fetch Outstanding (This Party)</button>
                    <button type="button" onClick={addInvoiceManually}>+ Add Invoice Manually</button>
                  </div>
                </div>
                <div className="ps-pay-table-wrap">
                  <table className="ps-pay-table">
                    <thead>
                      <tr>
                        <th>
                          <input
                            type="checkbox"
                            checked={paymentAllocations.length > 0 && paymentAllocations.every((item) => item.selected)}
                            onChange={toggleAllAllocations}
                            aria-label="Select all invoices"
                          />
                        </th>
                        <th>Sr. No.</th>
                        <th>Invoice No.</th>
                        <th>Invoice Date</th>
                        <th>Invoice Amount (₹)</th>
                        <th>Outstanding (₹)</th>
                        <th>Amount Paid (₹)</th>
                        <th>TDS Amount (₹)</th>
                        <th>Balance Due (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedPayRows.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="ps-pay-empty">No invoices found for this party.</td>
                        </tr>
                      ) : selectedPayRows.map(({ item, row }, idx) => {
                        const paid = item.selected ? parsePayMoney(item.bankApplied) : 0;
                        const tds = item.selected ? parsePayMoney(item.tds) : 0;
                        const balance = Math.max(0, parsePayMoney(row.outstanding) - paid - tds);
                        return (
                          <tr key={item.txKey}>
                            <td>
                              <input
                                type="checkbox"
                                checked={item.selected}
                                onChange={() => toggleAllocation(item.txKey)}
                              />
                            </td>
                            <td>{idx + 1}</td>
                            <td className="ps-pay-inv">{invoiceNoOf(row)}</td>
                            <td>{formatDate(row.invoiceDate || row.date) || '—'}</td>
                            <td>{formatMoney(row.totalBill || 0, { grouped: true })}</td>
                            <td>{formatMoney(row.outstanding || 0, { grouped: true })}</td>
                            <td>
                              <MoneyDecimalInput
                                allowEmpty
                                value={item.bankApplied}
                                onChange={(v) => patchAllocation(item.txKey, 'bankApplied', v)}
                                readOnly={!item.selected}
                              />
                            </td>
                            <td>
                              <MoneyDecimalInput
                                allowEmpty
                                value={item.tds}
                                onChange={(v) => patchAllocation(item.txKey, 'tds', v)}
                                readOnly={!item.selected}
                              />
                            </td>
                            <td className={balance > 0.01 ? 'is-due' : 'is-clear'}>
                              {formatMoney(balance, { grouped: true })}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    {selectedPayRows.length > 0 && (
                      <tfoot>
                        <tr>
                          <td colSpan={4}>Total</td>
                          <td>{formatMoney(allocationInvoiceTotal, { grouped: true })}</td>
                          <td>{formatMoney(allocationOutstandingTotal, { grouped: true })}</td>
                          <td>{formatMoney(allocatedBankTotal, { grouped: true })}</td>
                          <td>{formatMoney(allocatedTdsTotal, { grouped: true })}</td>
                          <td>{formatMoney(allocationBalanceDue, { grouped: true })}</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </section>
            )}

            <div className="ps-pay-bottom">
              <section className="ps-pay-card">
                <div className="ps-pay-card-head">3. Allocation Summary</div>
                <div className="ps-pay-summary">
                  <div><span>Total Invoice Amount</span><strong>₹ {formatMoney(allocationInvoiceTotal, { grouped: true })}</strong></div>
                  <div><span>Total Amount Paid (Allocated)</span><strong>₹ {formatMoney(allocatedBankTotal, { grouped: true })}</strong></div>
                  <div><span>Total TDS Amount</span><strong>₹ {formatMoney(allocatedTdsTotal, { grouped: true })}</strong></div>
                  <div><span>Total Settlement (Paid + TDS)</span><strong>₹ {formatMoney(allocatedBankTotal + allocatedTdsTotal, { grouped: true })}</strong></div>
                  <div><span>Unallocated Amount (To On Account)</span><strong>₹ {formatMoney(paymentForm.allocationType === 'onAccount' ? parsePayMoney(paymentForm.bankAmount) : unallocatedBank, { grouped: true })}</strong></div>
                  <div className="is-balance"><span>Balance Due</span><strong>₹ {formatMoney(allocationBalanceDue, { grouped: true })}</strong></div>
                </div>
              </section>

              <section className="ps-pay-card">
                <div className="ps-pay-card-head">TDS Details (for TDS Register)</div>
                <div className="ps-pay-tds">
                  <label>Party PAN<input className="input-field" value={partyPanOf(paymentParty) || '—'} readOnly /></label>
                  <label>
                    TDS Section
                    <select
                      className="input-field"
                      value={paymentForm.tdsSection}
                      onChange={(e) => setPaymentForm({ ...paymentForm, tdsSection: e.target.value })}
                    >
                      <option value="194C">194C – Contract (Job Work)</option>
                      <option value="194J">194J – Professional / Technical</option>
                      <option value="194Q">194Q – Purchase of Goods</option>
                      <option value="194H">194H – Commission</option>
                    </select>
                  </label>
                  <label>TDS Rate<input className="input-field" value={`${paymentTdsRate.toFixed(2)}%`} readOnly /></label>
                  <label>Total TDS Amount<input className="input-field" value={`₹ ${formatMoney(allocatedTdsTotal, { grouped: true })}`} readOnly /></label>
                  <label>Financial Year<input className="input-field" value={`20${getFYOfDate(paymentForm.date).replace('-', ' – ')}`} readOnly /></label>
                  <label className="ps-pay-check">
                    <input
                      type="checkbox"
                      checked={!!paymentForm.addToTdsRegister}
                      onChange={(e) => setPaymentForm({ ...paymentForm, addToTdsRegister: e.target.checked })}
                    />
                    Add to TDS Register
                  </label>
                </div>
              </section>

              <section className="ps-pay-card">
                <div className="ps-pay-card-head">On Account / Advance (Not Against Invoices)</div>
                <p className="ps-pay-help">If any part of the received amount is not adjusted against invoices, it will be recorded as On Account / Advance and will be available for future invoice adjustment.</p>
                <div className="ps-pay-attach">
                  <Paperclip size={14} />
                  <span>{paymentForm.attachmentName || 'Attachments (Optional)'}</span>
                  <label className="ps-pay-add-file">
                    + Add File
                    <input
                      type="file"
                      hidden
                      onChange={(e) => setPaymentForm({ ...paymentForm, attachmentName: e.target.files?.[0]?.name || '' })}
                    />
                  </label>
                </div>
                <div className="ps-pay-footer-actions">
                  <button type="button" className="btn" onClick={() => window.print()}>
                    <Printer size={14} /> Print Receipt
                  </button>
                  <button type="submit" className="btn btn-primary">Save Receipt</button>
                  <button type="button" className="btn" onClick={() => setPaymentOpen(false)}>
                    <X size={14} /> Cancel
                  </button>
                </div>
              </section>
            </div>

            <section className="ps-pay-card">
              <div className="ps-pay-card-head">Recent Payment Receipts (This Party)</div>
              <div className="ps-pay-table-wrap">
                <table className="ps-pay-table">
                  <thead>
                    <tr>
                      <th>Receipt No.</th>
                      <th>Receipt Date</th>
                      <th>Bank Ref. / UTR</th>
                      <th>Mode</th>
                      <th>Received (₹)</th>
                      <th>Allocated (₹)</th>
                      <th>TDS (₹)</th>
                      <th>On Account (₹)</th>
                      <th>No. of Invoices</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {partyPaymentReceipts.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="ps-pay-empty">No payment receipts for this party yet.</td>
                      </tr>
                    ) : partyPaymentReceipts.map((pay) => {
                      const onAcc = pay.onAccount > 0.01 && pay.allocated <= 0.01;
                      return (
                        <tr key={pay.key}>
                          <td>{pay.receiptNo || '—'}</td>
                          <td>{formatDate(pay.date) || '—'}</td>
                          <td>{pay.referenceNo || '—'}</td>
                          <td>{pay.paymentMode || '—'}</td>
                          <td>{formatMoney(pay.received || 0, { grouped: true })}</td>
                          <td>{formatMoney(pay.allocated || 0, { grouped: true })}</td>
                          <td>{formatMoney(pay.tds || 0, { grouped: true })}</td>
                          <td>{formatMoney(pay.onAccount || 0, { grouped: true })}</td>
                          <td>{pay.invoices || 0}</td>
                          <td>
                            <span className={`ps-pay-status ${onAcc ? 'is-advance' : 'is-adjusted'}`}>
                              {onAcc ? 'On Account' : 'Adjusted'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </form>
        </div>
      )}
    </div>
  );
};

export default ProcessingSheet;

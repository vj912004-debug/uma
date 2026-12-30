import { formatMoney, formatQty } from '../utils/numberFormat';
import React, { useMemo, useState } from 'react';
import {
  Search,
  Truck,
  CheckCircle2,
  AlertTriangle,
  FileText,
  Eye,
  Calendar,
  ChevronDown,
  ChevronRight,
  Download,
  Printer,
  ArrowLeft
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import SearchableSelect from '../components/SearchableSelect';
import DateField from '../components/DateField';
import GstTaxBlock from '../components/GstTaxBlock';
import { formatDate, newestFirst } from '../utils/dateUtils';
import ExportButton from '../components/ExportButton';
import { nextAvailableDocNumber } from '../utils/numbering';
import { findAnyTaxInvoice, findAnyProformaInvoice, enrichTIForPrint } from '../utils/documentCharges';
import { getMRMaterialValue } from '../utils/receiptProducts';
import { viewPDF, exportToPDF } from '../utils/pdfExport';
import { downloadInvoiceExcel } from '../utils/invoiceExcel';
import {
  buildMonthlyBillingInvoicePayload,
  buildMonthlySummaryStatement,
  downloadMonthlySummaryPdf,
  openMonthlySummaryPdf,
  shortInvoiceNo,
  summaryExportRows,
  summaryFileName
} from '../utils/monthlySummaryPdf';
import { downloadTablesExcel, downloadTablesWord } from '../utils/documentFileExport';
import {
  GST_TYPE_CGST_SGST,
  GST_TYPE_IGST,
  TI_CHARGES_LIST,
  normalizeGstType,
  splitTaxableGstAmount
} from '../utils/taxInvoiceLayout';

const STEPS = [
  'Select Party & Dates',
  'Verify Dispatches',
  'Generate Invoice',
  'Review & Send'
];

const REVIEW_STEPS = ['Dispatch Summary', 'Invoice Summary', 'Download / Print'];

const money = (n) =>
  `₹ ${formatMoney(n || 0, { grouped: true })}`;

const isoDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const monthStart = () => {
  const d = new Date();
  return isoDate(new Date(d.getFullYear(), d.getMonth(), 1));
};

const monthEnd = () => {
  const d = new Date();
  return isoDate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
};

const dateStamp = (raw) => {
  const parts = parseDcDateParts(raw);
  if (!parts) return null;
  return parts.y * 10000 + parts.mo * 100 + parts.d;
};

const rangeLabel = (from, to) => {
  const a = from ? formatDate(from) : '';
  const b = to ? formatDate(to) : '';
  if (a && b) return `${a} to ${b}`;
  return a || b;
};

const parseMoney = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const normName = (s) =>
  String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

/** Parse DC dates stored as YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, etc. */
const parseDcDateParts = (raw) => {
  if (raw == null || raw === '') return null;
  const s = String(raw).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return { y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]) };
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = Number(m[3]);
    // Prefer DD/MM/YYYY (Indian); if first > 12 treat as day
    if (a > 12) return { y, mo: b, d: a };
    if (b > 12) return { y, mo: a, d: b };
    return { y, mo: b, d: a };
  }
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    return { y: d.getFullYear(), mo: d.getMonth() + 1, d: d.getDate() };
  }
  return null;
};

const sameId = (a, b) => {
  if (a == null || b == null || a === '' || b === '') return false;
  return String(a) === String(b);
};

const StatusBadge = ({ kind, children }) => (
  <span className={`mb-badge mb-badge-${kind}`}>{children}</span>
);

const MonthlyBilling = () => {
  const { data, updateData, updateItem, ensureSerialAtLeast } = useAppContext();
  const parties = (data.parties || []).filter((p) => !p.isDeleted);
  const mrs = data.materialReceipts || [];
  const invoices = data.invoices || [];
  const dcs = data.deliveryChallans || [];

  const [activeStep, setActiveStep] = useState(0);
  const [reviewStep, setReviewStep] = useState(1);
  const [partyId, setPartyId] = useState('');
  const [summaryId, setSummaryId] = useState('');
  const [dateFrom, setDateFrom] = useState(monthStart);
  const [dateTo, setDateTo] = useState(monthEnd);
  const [loaded, setLoaded] = useState(false);
  const [rows, setRows] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [filterTab, setFilterTab] = useState('all');
  const [search, setSearch] = useState('');
  const [showTax, setShowTax] = useState(true);
  const [taxRate, setTaxRate] = useState(18);
  const [gstType, setGstType] = useState(GST_TYPE_CGST_SGST);
  const [discount, setDiscount] = useState(0);
  const [generatedInvoice, setGeneratedInvoice] = useState(null);
  const [loadMessage, setLoadMessage] = useState('');
  const [clickNote, setClickNote] = useState('');

  const selectedParty = parties.find((p) => sameId(p.id, partyId)) || null;
  const partyName = selectedParty?.name || '';
  const period = rangeLabel(dateFrom, dateTo);

  const isSummaryBilled = (s) => {
    if (!s) return false;
    if (s.monthlyInvoiceId && invoices.some((inv) => !inv.isDeleted && sameId(inv.id, s.monthlyInvoiceId))) return true;
    const summaryDcs = Array.isArray(s.dcIds) ? s.dcIds : [];
    return invoices.some((inv) => (
      !inv.isDeleted
      && inv.monthlyBilling
      && (
        sameId(inv.summaryId, s.id)
        || (summaryDcs.length > 0 && summaryDcs.every((dcId) => (inv.linkedDcIds || []).some((id) => sameId(id, dcId))))
      )
    ));
  };

  const summaryOptions = (data.monthlySummaries || [])
    .filter((s) => !s.isDeleted && s.refNo && !isSummaryBilled(s))
    .filter((s) => !partyId || sameId(s.partyId, partyId) || String(s.partyName || '').trim().toLowerCase() === partyName.trim().toLowerCase());

  const handleSummarySelect = (nextSummaryId) => {
    setSummaryId(nextSummaryId);
    const chosen = (data.monthlySummaries || []).find((s) => sameId(s.id, nextSummaryId));
    if (chosen) {
      const matchedParty = parties.find((p) => sameId(p.id, chosen.partyId) || String(p.name || '').trim().toLowerCase() === String(chosen.partyName || '').trim().toLowerCase());
      if (matchedParty) setPartyId(matchedParty.id);
      if (chosen.dateFrom) setDateFrom(chosen.dateFrom);
      if (chosen.dateTo) setDateTo(chosen.dateTo);
    }
    setLoaded(false);
    setRows([]);
    setSelectedIds([]);
    setGeneratedInvoice(null);
    setLoadMessage('');
    setActiveStep(0);
  };

  const findMr = (dc) =>
    mrs.find((m) => !m.isDeleted && (
      sameId(m.id, dc.receiptId) ||
      sameId(m.id, dc.mrId) ||
      (dc.receiptNo && m.receiptNo === dc.receiptNo)
    )) || null;

  const resolvePartyRecord = (dc, mr) => {
    const pid = dc.partyId || mr?.partyId || '';
    if (pid) {
      const byId = parties.find((p) => sameId(p.id, pid));
      if (byId) return byId;
    }
    const name = normName(dc.partyName || mr?.partyName);
    if (!name) return null;
    return parties.find((p) => normName(p.name) === name) || null;
  };

  const resolveDcPartyId = (dc, mr) => resolvePartyRecord(dc, mr)?.id || dc.partyId || mr?.partyId || '';

  const dcMatchesParty = (dc, party) => {
    if (!party) return false;
    const mr = findMr(dc);
    if (sameId(dc.partyId, party.id) || sameId(mr?.partyId, party.id)) return true;
    const resolved = resolvePartyRecord(dc, mr);
    if (resolved && sameId(resolved.id, party.id)) return true;
    const target = normName(party.name);
    if (!target) return false;
    return (
      normName(dc.partyName) === target ||
      normName(mr?.partyName) === target
    );
  };

  const dcInDateRange = (dc, from, to) => {
    const stamp = dateStamp(dc.date);
    if (stamp == null) return false;
    const start = dateStamp(from);
    const end = dateStamp(to);
    if (start != null && stamp < start) return false;
    if (end != null && stamp > end) return false;
    return true;
  };

  const isMonthlyInvoiced = (dc) => {
    if (dc.monthlyInvoiceId) {
      const inv = invoices.find((i) => sameId(i.id, dc.monthlyInvoiceId) && !i.isDeleted);
      if (inv) return inv;
    }
    return invoices.find((inv) =>
      !inv.isDeleted &&
      inv.monthlyBilling &&
      Array.isArray(inv.linkedDcIds) &&
      inv.linkedDcIds.some((id) => sameId(id, dc.id))
    ) || null;
  };

  /** Informational only — does not block monthly selection. */
  const findExistingTaxInvoice = (dc) => {
    const monthly = isMonthlyInvoiced(dc);
    if (monthly) return monthly;
    if (dc.receiptId) {
      const ti = findAnyTaxInvoice(invoices, dc.receiptId);
      if (ti && !ti.monthlyBilling) return ti;
    }
    return null;
  };

  const resolveAmount = (dc, mr) => {
    const pi = mr ? findAnyProformaInvoice(invoices, mr.id) : null;
    if (pi) {
      const sub = parseMoney(pi.subtotal);
      const disc = parseMoney(pi.discount);
      const taxable = Math.max(0, sub - disc);
      if (taxable > 0) return { amount: taxable, source: 'pi', taxRate: pi.taxRate ?? 18, gstType: pi.gstType };
    }
    const dcVal = parseMoney(dc.value);
    if (dcVal > 0) return { amount: dcVal, source: 'dc' };
    const mrVal = getMRMaterialValue(mr);
    if (mrVal > 0) return { amount: mrVal, source: 'mr' };
    return { amount: 0, source: 'none' };
  };

  const mapDcToRow = (dc) => {
    const mr = findMr(dc);
    const monthlyInv = isMonthlyInvoiced(dc);
    const anyTi = findExistingTaxInvoice(dc);
    const qty =
      parseMoney(dc.qty) ||
      parseMoney(dc.totalQty) ||
      parseMoney(mr?.totalQty) ||
      0;
    const { amount, source, taxRate: rowRate, gstType: rowGst } = resolveAmount(dc, mr);
    const productName = dc.productName || mr?.productName || '—';
    const processDone = Boolean(dc.date) && qty > 0;

    // Only monthly-invoiced DCs are locked. Missing amount still selectable as Billable
    // so Select All / Generate Invoice remain usable; amount shows ₹ 0 until data exists.
    let billingStatus = 'Billable';
    if (monthlyInv) billingStatus = 'Not Billable';
    else if (!qty || productName === '—') billingStatus = 'Missing';

    const invoiceStatus = monthlyInv || anyTi ? 'Invoiced' : 'Not Invoiced';
    const invoiceNo = monthlyInv?.invoiceNo || anyTi?.invoiceNo || '';

    return {
      id: String(dc.id),
      receiptId: dc.receiptId || mr?.id || '',
      partyId: resolveDcPartyId(dc, mr),
      partyName: dc.partyName || mr?.partyName || '',
      dcNo: dc.dcNo || '—',
      partyDocNo: dc.partyDocNo || mr?.partyDocNo || '',
      date: dc.date || '',
      productName,
      qty,
      amount,
      amountSource: source,
      taxRate: rowRate,
      gstType: rowGst,
      processStatus: processDone ? 'Completed' : 'In Process',
      billingStatus,
      invoiceStatus,
      invoiceNo,
      selectable: billingStatus !== 'Not Billable',
      raw: dc
    };
  };

  const scrollToSection = (id) => {
    window.requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const loadData = () => {
    if (!partyId) {
      alert('Please select a party first.');
      return;
    }
    if (!dateFrom || !dateTo) {
      alert('Please select a From date and a To date.');
      return;
    }
    if (dateStamp(dateFrom) > dateStamp(dateTo)) {
      alert('From date must be on or before the To date.');
      return;
    }

    const period = rangeLabel(dateFrom, dateTo);
    const party = parties.find((p) => sameId(p.id, partyId));
    if (!party) {
      alert('Selected party was not found.');
      return;
    }

    const chosenSummary = summaryId
      ? (data.monthlySummaries || []).find((s) => sameId(s.id, summaryId) && !s.isDeleted)
      : null;

    const periodFrom = dateFrom;
    const partyDcs = dcs.filter((dc) => !dc.isDeleted && dcMatchesParty(dc, party));
    let matched = chosenSummary?.dcIds?.length
      ? dcs.filter((dc) => !dc.isDeleted && chosenSummary.dcIds.some((id) => sameId(id, dc.id)))
      : [];
    if (!matched.length) {
      matched = partyDcs.filter((dc) => dcInDateRange(dc, periodFrom, dateTo));
    }
    let widened = false;

    if (!matched.length && partyDcs.length) {
      const widen = window.confirm(
        `No delivery challans for "${party.name}" from ${period}.\n\n` +
        `Found ${partyDcs.length} Delivery Challan(s) for this party outside this range.\n\n` +
        `Load all Delivery Challans for this party anyway?`
      );
      if (widen) {
        matched = partyDcs;
        widened = true;
      } else {
        setRows([]);
        setSelectedIds([]);
        setLoaded(true);
        setGeneratedInvoice(null);
        setActiveStep(1);
        setFilterTab('all');
        setSearch('');
        setLoadMessage(`No delivery challans for this party from ${period}.`);
        return;
      }
    } else if (!matched.length) {
      setRows([]);
      setSelectedIds([]);
      setLoaded(true);
      setGeneratedInvoice(null);
      setActiveStep(1);
      setFilterTab('all');
      setSearch('');
      setLoadMessage(
        `No delivery challans found for "${party.name}". Create a Delivery Challan linked to this party, then try again.`
      );
      return;
    }

    const next = newestFirst(matched.map(mapDcToRow));
    const pending = next.filter((r) => r.selectable && r.invoiceStatus !== 'Invoiced');
    const alreadyInvoiced = next.length - pending.length;

    if (!pending.length) {
      const rebill = window.confirm(
        `Monthly bill has already been generated for ${next.length} dispatch(es) from ${period}.\n\nAre you sure you want to generate a bill a second time?`
      );
      if (rebill) {
        const forced = next.map((r) => ({ ...r, selectable: true, billingStatus: 'Billable' }));
        setRows(forced);
        setSelectedIds(forced.map((r) => r.id));
        setLoaded(true);
        setGeneratedInvoice(null);
        setActiveStep(1);
        setFilterTab('all');
        setSearch('');
        setLoadMessage(`Loaded ${forced.length} dispatch(es) for second-time billing.`);
        setReviewStep(1);
        setClickNote('');
        scrollToSection('mb-verify');
        return;
      }
      setRows([]);
      setSelectedIds([]);
      setLoaded(true);
      setGeneratedInvoice(null);
      setActiveStep(1);
      setFilterTab('all');
      setSearch('');
      setLoadMessage(
        `All ${next.length} dispatch(es) from ${period} already have a monthly invoice. No pending dispatches to bill.`
      );
      return;
    }

    setRows(pending);
    setSelectedIds(pending.filter((r) => r.selectable).map((r) => r.id));
    setLoaded(true);
    setGeneratedInvoice(null);
    setActiveStep(1);
    setFilterTab('all');
    setSearch('');
    const rangeNote = widened ? ` (none were dated ${period}, so every pending challan for this party is shown)` : '';
    setLoadMessage(
      alreadyInvoiced
        ? `Loaded ${pending.length} pending dispatch(es)${rangeNote}. ${alreadyInvoiced} already invoiced are not shown.`
        : `Loaded ${pending.length} pending dispatch(es) from ${widened ? 'this party' : period}.`
    );
    setReviewStep(1);
    setClickNote('');
    scrollToSection('mb-verify');

    const firstPi = next.find((r) => r.amountSource === 'pi');
    if (firstPi?.taxRate != null) setTaxRate(parseInt(firstPi.taxRate, 10) || 18);
    if (firstPi?.gstType) setGstType(normalizeGstType(firstPi.gstType));
  };

  const pendingRows = useMemo(
    () => rows.filter((r) => r.invoiceStatus !== 'Invoiced'),
    [rows]
  );

  const counts = useMemo(() => {
    const total = pendingRows.length;
    const completed = pendingRows.filter((r) => r.processStatus === 'Completed').length;
    const missing = pendingRows.filter((r) => r.billingStatus === 'Missing').length;
    const ready = pendingRows.filter((r) => r.billingStatus === 'Billable').length;
    return { total, completed, missing, ready };
  }, [pendingRows]);

  const filteredRows = useMemo(() => {
    let list = pendingRows;
    if (filterTab === 'ready') list = list.filter((r) => r.billingStatus === 'Billable');
    if (filterTab === 'missing') list = list.filter((r) => r.billingStatus === 'Missing');
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((r) =>
        [r.dcNo, r.productName, r.partyName, r.partyDocNo, r.invoiceNo]
          .some((v) => String(v || '').toLowerCase().includes(q))
      );
    }
    return list;
  }, [pendingRows, filterTab, search]);

  const selectedRows = useMemo(
    () => rows.filter((r) => selectedIds.some((id) => sameId(id, r.id)) && r.selectable),
    [rows, selectedIds]
  );
  const selectedPreview = selectedRows.slice(0, 5);
  const moreSelected = Math.max(0, selectedRows.length - selectedPreview.length);

  const selectableFilteredIds = useMemo(
    () => filteredRows.filter((r) => r.selectable).map((r) => r.id),
    [filteredRows]
  );
  const allFilteredSelected =
    selectableFilteredIds.length > 0 &&
    selectableFilteredIds.every((id) => selectedIds.some((sid) => sameId(sid, id)));
  const someFilteredSelected =
    selectableFilteredIds.some((id) => selectedIds.some((sid) => sameId(sid, id)));

  const totals = useMemo(() => {
    const qty = selectedRows.reduce((s, r) => s + (parseFloat(r.qty) || 0), 0);
    const subtotal = selectedRows.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);
    const taxable = Math.max(0, subtotal - (parseFloat(discount) || 0));
    const split = splitTaxableGstAmount(taxable, taxRate, gstType);
    return {
      qty,
      subtotal,
      taxable,
      ...split,
      grand: taxable + split.taxAmount
    };
  }, [selectedRows, discount, taxRate, gstType]);

  const toggleOne = (id) => {
    const row = rows.find((r) => sameId(r.id, id));
    if (!row || !row.selectable) return;
    const key = String(row.id);
    setSelectedIds((prev) =>
      prev.some((x) => sameId(x, key))
        ? prev.filter((x) => !sameId(x, key))
        : [...prev, key]
    );
  };

  const toggleAll = () => {
    if (!loaded) {
      setClickNote('Select a party and dates, then click Load Data.');
      setActiveStep(0);
      scrollToSection('mb-select');
      return;
    }
    const ids = selectableFilteredIds;
    if (!ids.length) {
      setClickNote('No dispatches in this tab to select.');
      return;
    }
    setClickNote('');
    if (allFilteredSelected) {
      setSelectedIds((prev) => prev.filter((id) => !ids.some((x) => sameId(x, id))));
    } else {
      setSelectedIds((prev) => [...new Set([...prev.map(String), ...ids.map(String)])]);
    }
  };

  const dateRange = useMemo(() => {
    if (!selectedRows.length) return '—';
    const dates = selectedRows.map((r) => r.date).filter(Boolean).sort();
    if (!dates.length) return '—';
    const a = formatDate(dates[0]);
    const b = formatDate(dates[dates.length - 1]);
    return a === b ? a : `${a} – ${b}`;
  }, [selectedRows]);

  const goToStep = (idx) => {
    setClickNote('');
    if (idx <= 0) {
      setActiveStep(0);
      scrollToSection('mb-select');
      return;
    }
    if (!partyId || !dateFrom || !dateTo) {
      setActiveStep(0);
      setClickNote('Select a party and the From / To dates, then click Load Data.');
      scrollToSection('mb-select');
      return;
    }
    if (!loaded) {
      loadData();
      return;
    }
    if (idx === 1) {
      setActiveStep(1);
      scrollToSection('mb-verify');
      return;
    }
    if (idx === 2) {
      if (!selectedRows.length && !generatedInvoice) {
        setActiveStep(1);
        setClickNote('Tick the dispatches to bill, then click Generate Invoice.');
        scrollToSection('mb-verify');
        return;
      }
      setActiveStep(2);
      scrollToSection('mb-generate');
      return;
    }
    if (!generatedInvoice && !selectedRows.length) {
      setActiveStep(1);
      setClickNote('Select dispatches and generate the invoice before review.');
      scrollToSection('mb-verify');
      return;
    }
    setActiveStep(3);
    setReviewStep(2);
    scrollToSection('mb-review');
  };

  const viewDc = (row) => {
    const dc = dcs.find((d) => sameId(d.id, row.id)) || row.raw;
    if (!dc) {
      alert('Delivery challan not found.');
      return;
    }
    viewPDF('DC', dc);
  };

  const selectedChallans = () => {
    const sourceRows = generatedInvoice
      ? rows.filter((r) => (generatedInvoice.linkedDcIds || []).some((id) => sameId(id, r.id)))
      : selectedRows;
    return sourceRows
      .map((row) => dcs.find((dc) => sameId(dc.id, row.id)))
      .filter(Boolean);
  };

  const billingInvoiceBundle = (opts = {}) => {
    const challans = selectedChallans();
    if (!challans.length) return null;
    const inv = generatedInvoice;
    const name = partyName || inv?.partyName || selectedRows[0]?.partyName || '';
    return buildMonthlyBillingInvoicePayload({
      data,
      companyId: selectedParty?.id || inv?.partyId || selectedRows[0]?.partyId || '',
      companyName: name,
      dateFrom: dateFrom || inv?.dateFrom || '',
      dateTo: dateTo || inv?.dateTo || '',
      month: String(dateFrom || inv?.date || '').slice(0, 7),
      challans,
      taxRate: inv?.taxRate ?? taxRate,
      gstType: inv?.gstType || gstType,
      discount: inv?.discount ?? discount,
      invoiceNo: opts.invoiceNo || inv?.invoiceNo || '',
      summaryDate: inv?.date || new Date().toISOString().slice(0, 10)
    });
  };

  const billingSummaryStatement = () => {
    const bundle = billingInvoiceBundle();
    if (!bundle?.statement) return null;
    const name = partyName || generatedInvoice?.partyName || '';
    return {
      ...bundle.statement,
      fileName: summaryFileName({
        companyName: name,
        dateFrom,
        dateTo,
        month: String(dateFrom || '').slice(0, 7)
      })
    };
  };

  const buildMonthlyTiPrintPayload = () => {
    const bundle = billingInvoiceBundle();
    if (!bundle) return null;
    const inv = generatedInvoice;
    const challans = selectedChallans();
    const first = selectedRows[0] || {};
    const dates = challans.map((dc) => dc.date).filter(Boolean).sort();
    return {
      ...(inv || {}),
      invoiceNo: inv?.invoiceNo || 'DRAFT',
      date: inv?.date || new Date().toISOString().split('T')[0],
      type: 'Tax Invoice',
      monthlyBilling: true,
      summaryId: summaryId || '',
      dateFrom,
      dateTo,
      billingMonth: dateFrom,
      billingMonthLabel: period,
      partyId: selectedParty?.id || inv?.partyId || first.partyId || '',
      partyName: selectedParty?.name || inv?.partyName || first.partyName || '',
      billAddress: selectedParty?.billAddress || inv?.billAddress || '',
      shipAddress: selectedParty?.shipAddress || selectedParty?.billAddress || inv?.shipAddress || '',
      gstinBill: selectedParty?.gstinBill || selectedParty?.gstin || inv?.gstinBill || '',
      gstinShip: selectedParty?.gstinShip || selectedParty?.gstinBill || inv?.gstinShip || '',
      linkedDcIds: challans.map((dc) => String(dc.id)),
      dcNo: challans.map((dc) => dc.dcNo).filter(Boolean).join(', '),
      dcDate: dates.length ? dates[dates.length - 1] : '',
      partyDocNo: first.partyDocNo || inv?.partyDocNo || '',
      // Keep product list empty so TI print uses one rolled-up Processing line.
      productName: '',
      productSummaries: [],
      charges: bundle.charges,
      rates: bundle.rates,
      qtys: bundle.qtys,
      chargeOrder: bundle.chargeOrder,
      productCharges: {},
      customCharges: [],
      qty: Object.values(bundle.qtys || {}).reduce((sum, q) => sum + (parseFloat(q) || 0), 0),
      discount: bundle.discount,
      taxRate: bundle.taxRate,
      gstType: bundle.gstType,
      subtotal: bundle.subtotal,
      taxAmount: bundle.taxAmount,
      total: bundle.total,
      terms: inv?.terms || `Consolidated invoice for ${period}.`,
      companyProfile: data.companyProfile,
      appData: data
    };
  };

  const generateInvoice = () => {
    if (!selectedParty) {
      alert('Select a party and load data first.');
      return;
    }
    if (!selectedRows.length) {
      alert('Select at least one billable dispatch.');
      return;
    }

    const invoiceDate = new Date().toISOString().split('T')[0];
    const tiPool = invoices.filter((inv) =>
      !inv.isDeleted && (inv.type === 'Tax Invoice' || inv.invoiceNo?.includes('/IN/'))
    );
    const { docNo, nextSerial } = nextAvailableDocNumber(
      'IN',
      data.settings?.serials?.TI || 1,
      invoiceDate,
      tiPool
    );

    const challans = selectedChallans();
    const bundle = buildMonthlyBillingInvoicePayload({
      data,
      companyId: selectedParty.id,
      companyName: selectedParty.name,
      dateFrom,
      dateTo,
      challans,
      taxRate,
      gstType,
      discount,
      invoiceNo: docNo,
      summaryDate: invoiceDate
    });

    if (!bundle.subtotal || bundle.subtotal <= 0) {
      const ok = window.confirm(
        'Monthly charge total is ₹ 0 for the selected dispatches.\n\nGenerate invoice anyway?'
      );
      if (!ok) return;
    }

    const first = selectedRows[0];
    const linkedDcIds = selectedRows.map((r) => String(r.id));
    const dates = selectedRows.map((r) => r.date).filter(Boolean).sort();
    const finalDoc = {
      id: Date.now().toString(),
      invoiceNo: docNo,
      date: invoiceDate,
      type: 'Tax Invoice',
      monthlyBilling: true,
      summaryId: summaryId || '',
      dateFrom,
      dateTo,
      billingMonth: dateFrom,
      billingMonthLabel: period,
      partyId: selectedParty.id,
      partyName: selectedParty.name,
      billAddress: selectedParty.billAddress || '',
      shipAddress: selectedParty.shipAddress || selectedParty.billAddress || '',
      gstinBill: selectedParty.gstinBill || selectedParty.gstin || '',
      gstinShip: selectedParty.gstinShip || selectedParty.gstinBill || '',
      // No single receiptId — monthly TI must not block separate per-MR Tax Invoices.
      receiptId: '',
      linkedDcIds,
      linkedReceiptIds: [...new Set(selectedRows.map((r) => r.receiptId).filter(Boolean))],
      dcNo: selectedRows.map((r) => r.dcNo).join(', '),
      dcDate: dates.length ? dates[dates.length - 1] : '',
      partyDocNo: first.partyDocNo || '',
      productName: '',
      productSummaries: [],
      charges: bundle.charges,
      rates: bundle.rates,
      qtys: bundle.qtys,
      chargeOrder: bundle.chargeOrder,
      productCharges: {},
      customCharges: [],
      qty: Object.values(bundle.qtys || {}).reduce((sum, q) => sum + (parseFloat(q) || 0), 0),
      discount: bundle.discount,
      taxRate: bundle.taxRate,
      gstType: bundle.gstType,
      subtotal: bundle.subtotal,
      taxAmount: bundle.taxAmount,
      total: bundle.total,
      terms: `Consolidated invoice for ${period}.`,
      declaration: ''
    };

    updateData('invoices', finalDoc);
    ensureSerialAtLeast('TI', nextSerial);

    linkedDcIds.forEach((id) => {
      const dc = dcs.find((d) => sameId(d.id, id));
      if (!dc) return;
      updateItem('deliveryChallans', dc.id, {
        ...dc,
        monthlyInvoiceId: finalDoc.id,
        monthlyInvoiceNo: finalDoc.invoiceNo
      });
    });

    setGeneratedInvoice(finalDoc);
    setActiveStep(3);
    setReviewStep(1);
    setClickNote('');
    scrollToSection('mb-review');

    setRows((prev) => prev.map((r) => (
      linkedDcIds.some((id) => sameId(id, r.id))
        ? {
          ...r,
          billingStatus: 'Not Billable',
          selectable: false,
          invoiceStatus: 'Invoiced',
          invoiceNo: finalDoc.invoiceNo
        }
        : r
    )));
    setSelectedIds([]);
    setSummaryId('');
  };

  const downloadExcel = async () => {
    const statement = billingSummaryStatement();
    if (!statement) {
      alert('Nothing to export. Select dispatches or generate an invoice first.');
      return;
    }
    try {
      await downloadTablesExcel(
        statement.fileName.replace(/\.pdf$/i, ''),
        [{ name: 'Monthly Summary', rows: summaryExportRows(statement) }]
      );
      setReviewStep(2);
      setActiveStep(3);
    } catch (err) {
      alert(`Excel export failed: ${err?.message || err}`);
    }
  };

  const downloadWord = async () => {
    const statement = billingSummaryStatement();
    if (!statement) {
      alert('Nothing to export. Select dispatches or generate an invoice first.');
      return;
    }
    await downloadTablesWord(
      statement.fileName.replace(/\.pdf$/i, ''),
      statement.title,
      [{ name: 'Summary', rows: summaryExportRows(statement) }]
    );
    setActiveStep(3);
    setReviewStep(2);
  };

  const printInvoice = async () => {
    const statement = billingSummaryStatement();
    if (!statement) {
      alert('Generate an invoice first, or select billable dispatches.');
      return;
    }
    setReviewStep(2);
    setActiveStep(3);
    await openMonthlySummaryPdf(statement, { companyProfile: data.companyProfile });
  };

  const downloadPdfInvoice = async () => {
    const statement = billingSummaryStatement();
    if (!statement) {
      alert('Generate an invoice first, or select billable dispatches.');
      return;
    }
    setReviewStep(2);
    setActiveStep(3);
    await downloadMonthlySummaryPdf(statement, { companyProfile: data.companyProfile });
  };

  const displayInvoiceNo = generatedInvoice?.invoiceNo || '—';
  const displayInvoiceDate = generatedInvoice?.date
    ? formatDate(generatedInvoice.date)
    : formatDate(new Date().toISOString().slice(0, 10));

  const invoiceLines = generatedInvoice
    ? rows.filter((r) => (generatedInvoice.linkedDcIds || []).some((id) => sameId(id, r.id)))
    : selectedRows;

  const materialQty = invoiceLines.reduce((sum, r) => sum + (parseFloat(r.qty) || 0), 0);

  /** One TI line per charge type for the whole month (processing, cleaning, …). */
  const tiChargeLines = (() => {
    const source = generatedInvoice?.charges
      ? generatedInvoice
      : (billingInvoiceBundle() || {});
    const charges = source.charges || {};
    const rates = source.rates || {};
    const qtys = source.qtys || {};
    const half = (parseFloat(source.taxRate ?? taxRate) || 18) / 2;
    const useIgst = normalizeGstType(source.gstType || gstType) === GST_TYPE_IGST;
    return TI_CHARGES_LIST
      .filter((c) => charges[c.key])
      .map((c) => {
        const qty = parseFloat(qtys[c.key]) || 0;
        const rate = parseFloat(rates[c.key]) || 0;
        const amount = +(qty * rate).toFixed(2);
        const tax = +(amount * ((parseFloat(source.taxRate ?? taxRate) || 18) / 100)).toFixed(2);
        return {
          key: c.key,
          label: c.label,
          qty,
          rate,
          amount,
          tax,
          total: +(amount + tax).toFixed(2),
          half,
          useIgst
        };
      })
      .filter((row) => row.amount > 0);
  })();

  const invoiceTotals = generatedInvoice
    ? (() => {
      const taxable = Math.max(0, (generatedInvoice.subtotal || 0) - (generatedInvoice.discount || 0));
      const split = splitTaxableGstAmount(taxable, generatedInvoice.taxRate, generatedInvoice.gstType);
      return {
        qty: materialQty,
        subtotal: generatedInvoice.subtotal || 0,
        taxable,
        ...split,
        grand: generatedInvoice.total || taxable + split.taxAmount,
        taxRate: generatedInvoice.taxRate || 18,
        gstType: normalizeGstType(generatedInvoice.gstType)
      };
    })()
    : { ...totals, qty: materialQty || totals.qty, taxRate, gstType: normalizeGstType(gstType) };

  return (
    <div className="mb-page">
      <div className="mb-topbar no-print">
        <div>
          <h1 className="mb-title">Monthly Billing</h1>
          <p className="mb-subtitle">
            Create one consolidated invoice for the selected dispatches. Verify, review and download.
          </p>
        </div>
        <div className="mb-top-tools">
          <ExportButton
            data={pendingRows}
            columns={[
              { label: 'Delivery Challan Number', key: 'dcNo' },
              { label: 'Date', key: 'date' },
              { label: 'Party', key: 'partyName' },
              { label: 'Product', key: 'productName' },
              { label: 'Qty', key: 'qty' },
              { label: 'Amount', key: 'amount' },
              { label: 'Billing Status', key: 'billingStatus' },
              { label: 'Invoice Status', key: 'invoiceStatus' },
              { label: 'Invoice No', key: 'invoiceNo' }
            ]}
            filename="Monthly_Billing"
            title="Monthly Billing"
          />
          <div className="mb-chip">
            <Calendar size={14} />
            <span>{period}</span>
          </div>
          {generatedInvoice?.invoiceNo ? (
            <div className="mb-chip mb-chip-code">Invoice: {generatedInvoice.invoiceNo}</div>
          ) : (
            <div className="mb-chip mb-chip-code">{period}</div>
          )}
        </div>
      </div>

      <div className="mb-stepper no-print">
        {STEPS.map((label, idx) => (
          <button
            key={label}
            type="button"
            className={`mb-step ${idx === activeStep ? 'active' : ''} ${idx < activeStep ? 'done' : ''}`}
            onClick={() => goToStep(idx)}
          >
            <span className="mb-step-num">{idx + 1}</span>
            <span className="mb-step-label">{label}</span>
            {idx < STEPS.length - 1 && <span className="mb-step-line" />}
          </button>
        ))}
      </div>

      {clickNote ? <div className="mb-load-msg warn">{clickNote}</div> : null}

      <div className="mb-layout no-print">
        <div className="mb-main">
          <section className="mb-card" id="mb-select">
            <div className="mb-card-head">
              <h2>1. Select Party &amp; Dates</h2>
            </div>
            <div className="mb-select-row">
              <div className="mb-field">
                <label>Party Name</label>
                <SearchableSelect
                  className="input-field"
                  value={partyId}
                  onChange={(e) => {
                    setPartyId(e.target.value);
                    setSummaryId('');
                    setLoaded(false);
                    setRows([]);
                    setSelectedIds([]);
                    setGeneratedInvoice(null);
                    setLoadMessage('');
                    setActiveStep(0);
                  }}
                  placeholder="Select party"
                  required
                >
                  <option value="">Select party</option>
                  {parties.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </SearchableSelect>
              </div>
              <div className="mb-field">
                <label>Summary No.</label>
                <SearchableSelect
                  className="input-field"
                  value={summaryId}
                  onChange={(e) => handleSummarySelect(e.target.value)}
                  placeholder="Select summary no."
                >
                  <option value="">-- Select Summary No. --</option>
                  {summaryOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.refNo}{s.partyName ? ` (${s.partyName})` : ''}
                    </option>
                  ))}
                </SearchableSelect>
              </div>
              <div className="mb-field">
                <label>From</label>
                <DateField
                  className="input-field"
                  value={dateFrom}
                  onChange={(e) => {
                    setDateFrom(e.target.value);
                    setLoaded(false);
                    setGeneratedInvoice(null);
                    setLoadMessage('');
                    setActiveStep(0);
                  }}
                />
              </div>
              <div className="mb-field">
                <label>To</label>
                <DateField
                  className="input-field"
                  value={dateTo}
                  onChange={(e) => {
                    setDateTo(e.target.value);
                    setLoaded(false);
                    setGeneratedInvoice(null);
                    setLoadMessage('');
                    setActiveStep(0);
                  }}
                />
              </div>
              <button type="button" className="btn btn-primary mb-load-btn" onClick={loadData}>
                <Search size={16} /> Load Data
              </button>
            </div>

            {loadMessage ? (
              <div className={`mb-load-msg ${loaded && counts.total === 0 ? 'warn' : ''}`}>
                {loadMessage}
              </div>
            ) : null}

            <div className="mb-kpi-grid">
              <div className="mb-kpi">
                <div className="mb-kpi-icon purple"><Truck size={18} /></div>
                <div>
                  <div className="mb-kpi-label">Total Dispatches</div>
                  <div className="mb-kpi-value">{loaded ? counts.total : 0}</div>
                </div>
              </div>
              <div className="mb-kpi">
                <div className="mb-kpi-icon green"><CheckCircle2 size={18} /></div>
                <div>
                  <div className="mb-kpi-label">Completed</div>
                  <div className="mb-kpi-value">{loaded ? counts.completed : 0}</div>
                </div>
              </div>
              <div className="mb-kpi">
                <div className="mb-kpi-icon orange"><AlertTriangle size={18} /></div>
                <div>
                  <div className="mb-kpi-label">Missing</div>
                  <div className="mb-kpi-value">{loaded ? counts.missing : 0}</div>
                </div>
              </div>
              <div className="mb-kpi">
                <div className="mb-kpi-icon blue"><FileText size={18} /></div>
                <div>
                  <div className="mb-kpi-label">Ready to Invoice</div>
                  <div className="mb-kpi-value">{loaded ? counts.ready : 0}</div>
                </div>
              </div>
            </div>
          </section>

          <section className="mb-card" id="mb-verify">
            <div className="mb-card-head mb-recon-head">
              <h2>2. Dispatch Reconciliation</h2>
              <div className="mb-recon-tools">
                <div className="mb-search">
                  <Search size={14} />
                  <input
                    type="text"
                    placeholder="Search by Delivery Challan Number, Product, Party..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <label className="mb-check">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someFilteredSelected && !allFilteredSelected;
                    }}
                    onChange={toggleAll}
                  />
                  Select All
                </label>
              </div>
            </div>

            <div className="mb-tabs">
              {[
                ['all', `Pending (${counts.total})`],
                ['ready', `Ready (${counts.ready})`],
                ['missing', `Missing (${counts.missing})`]
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`mb-tab ${filterTab === key ? 'active' : ''}`}
                  onClick={() => setFilterTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="mb-table-wrap">
              <table className="mb-table">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        title="Select all billable"
                        checked={allFilteredSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someFilteredSelected && !allFilteredSelected;
                        }}
                        onChange={toggleAll}
                      />
                    </th>
                    <th>Sr. No</th>
                    <th>Delivery Challan Number</th>
                    <th>Dispatch Date</th>
                    <th>Product</th>
                    <th>Qty (Kg)</th>
                    <th>Amount</th>
                    <th>Process Status</th>
                    <th>Billing Status</th>
                    <th>Invoice Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {!loaded ? (
                    <tr>
                      <td colSpan={11} className="mb-empty">
                        Select party and a From / To date, then click Load Data.
                      </td>
                    </tr>
                  ) : filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="mb-empty">
                        {loadMessage || `No delivery challans found for this party from ${period}.`}
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row, idx) => (
                      <tr key={row.id}>
                        <td>
                          <input
                            type="checkbox"
                            checked={selectedIds.some((id) => sameId(id, row.id))}
                            disabled={!row.selectable}
                            onChange={() => toggleOne(row.id)}
                          />
                        </td>
                        <td>{idx + 1}</td>
                        <td className="mb-dc-cell">
                          <div className="mb-dc-main">{row.dcNo}</div>
                          {row.partyDocNo ? <div className="mb-dc-sub">{row.partyDocNo}</div> : null}
                        </td>
                        <td>{formatDate(row.date) || '—'}</td>
                        <td>{row.productName}</td>
                        <td>{formatQty(row.qty)}</td>
                        <td>{money(row.amount)}</td>
                        <td>
                          <span className={`mb-process ${row.processStatus === 'Completed' ? 'done' : ''}`}>
                            {row.processStatus === 'Completed' ? <CheckCircle2 size={14} /> : null}
                            {row.processStatus}
                          </span>
                        </td>
                        <td>
                          <StatusBadge
                            kind={
                              row.billingStatus === 'Billable'
                                ? 'green'
                                : row.billingStatus === 'Missing'
                                  ? 'orange'
                                  : 'gray'
                            }
                          >
                            {row.billingStatus}
                          </StatusBadge>
                        </td>
                        <td>
                          <StatusBadge kind={row.invoiceStatus === 'Invoiced' ? 'green' : 'blue'}>
                            {row.invoiceStatus === 'Invoiced' && row.invoiceNo
                              ? row.invoiceNo
                              : row.invoiceStatus}
                          </StatusBadge>
                        </td>
                        <td>
                          <button type="button" className="mb-view-btn" onClick={() => viewDc(row)}>
                            <Eye size={14} /> View
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <aside className="mb-side">
          <section className="mb-card">
            <div className="mb-card-head mb-side-head">
              <h2>Selected Dispatches</h2>
              <button type="button" className="mb-link" onClick={() => setSelectedIds([])}>
                Clear Selection
              </button>
            </div>
            <div className="mb-side-table-wrap">
              {!selectedPreview.length ? (
                <div className="mb-empty">No selection</div>
              ) : (
                <ul className="mb-selected-list">
                  {selectedPreview.map((r) => (
                    <li key={r.id} className="mb-selected-item">
                      <div className="mb-selected-top">
                        <span className="mb-selected-dc">{String(r.dcNo).replace(/^UMA\//, '')}</span>
                        <span className="mb-selected-amt">{money(r.amount)}</span>
                      </div>
                      <div className="mb-selected-meta">
                        {formatDate(r.date) || '—'} · {formatQty(r.qty)} Kg
                      </div>
                      <div className="mb-selected-prod" title={r.productName}>{r.productName}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {moreSelected > 0 && (
              <div className="mb-more">+ {moreSelected} more selected dispatches</div>
            )}
          </section>

          <section className="mb-card mb-summary-card" id="mb-generate">
            <div className="mb-card-head"><h2>Summary (Tax Details)</h2></div>
            <div className="mb-summary-row">
              <span>Total Quantity</span>
              <strong>{formatQty(totals.qty)} Kg</strong>
            </div>
            <div className="mb-summary-row">
              <span>Sub Total (₹)</span>
              <strong>{money(totals.subtotal)}</strong>
            </div>

            <button type="button" className="mb-tax-toggle" onClick={() => setShowTax((v) => !v)}>
              View Tax Summary {showTax ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>

            {showTax && (
              <div className="mb-tax-box">
                <GstTaxBlock
                  compact
                  taxable={totals.taxable}
                  taxRate={taxRate}
                  gstType={gstType}
                  discount={discount}
                  showDiscountInput
                  discountValue={discount}
                  onDiscountChange={setDiscount}
                  showSubtotal={false}
                  onTaxRateChange={setTaxRate}
                  onGstTypeChange={setGstType}
                />
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary mb-generate"
              onClick={() => {
                if (generatedInvoice) {
                  setClickNote('Invoice already generated. Use “Start another billing run” to create a new one.');
                  setActiveStep(3);
                  scrollToSection('mb-review');
                  return;
                }
                if (!selectedRows.length) {
                  setClickNote('Select at least one dispatch (use Select All or the row checkboxes), then click Generate Invoice.');
                  setActiveStep(loaded ? 1 : 0);
                  scrollToSection(loaded ? 'mb-verify' : 'mb-select');
                  return;
                }
                setClickNote('');
                generateInvoice();
              }}
            >
              <FileText size={16} />
              {generatedInvoice ? 'Invoice Generated' : 'Generate Invoice'}
            </button>
            {generatedInvoice && (
              <button
                type="button"
                className="mb-link"
                style={{ marginTop: '0.65rem', width: '100%', textAlign: 'center' }}
                onClick={() => {
                  setGeneratedInvoice(null);
                  loadData();
                }}
              >
                Start another billing run
              </button>
            )}
          </section>
        </aside>
      </div>

      {(generatedInvoice || selectedRows.length > 0) && (
        <section className="mb-card mb-invoice-block mb-print-root" id="mb-review">
          <div className="mb-invoice-layout">
            <nav className="mb-review-nav no-print">
              {REVIEW_STEPS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  className={`mb-review-step ${reviewStep === idx ? 'active' : ''}`}
                  onClick={() => {
                    setReviewStep(idx);
                    setActiveStep(3);
                    setClickNote('');
                    scrollToSection(idx === 2 ? 'mb-downloads' : 'mb-review');
                  }}
                >
                  <span className="mb-review-dot">{idx + 1}</span>
                  {label}
                </button>
              ))}
            </nav>

            <div className="mb-invoice-body">
              <div className="mb-invoice-head">
                <div>
                  <h2>Invoice Summary</h2>
                  <StatusBadge kind="purple">
                    {invoiceLines.length} Dispatches Included
                  </StatusBadge>
                </div>
                <div className="mb-invoice-meta">
                  <div><span>Invoice No.</span><strong>{displayInvoiceNo}</strong></div>
                  <div><span>Date</span><strong>{displayInvoiceDate}</strong></div>
                  <div><span>Period</span><strong>{period}</strong></div>
                </div>
              </div>

              {reviewStep === 0 && (
                <>
                  <h3 className="mb-section-title">Dispatches in this bill</h3>
                  <div className="mb-table-wrap">
                    <table className="mb-table">
                      <thead>
                        <tr>
                          <th>Sr.</th>
                          <th>Delivery Challan</th>
                          <th>Date</th>
                          <th>Product</th>
                          <th>Qty (Kg)</th>
                          <th>Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {invoiceLines.length ? invoiceLines.map((row, i) => (
                          <tr key={row.id}>
                            <td>{i + 1}</td>
                            <td>{row.dcNo}</td>
                            <td>{formatDate(row.date) || '—'}</td>
                            <td>{row.productName}</td>
                            <td>{formatQty(row.qty)}</td>
                            <td>{money(row.amount)}</td>
                          </tr>
                        )) : (
                          <tr>
                            <td colSpan={6} className="mb-empty">Select dispatches to see them here.</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {reviewStep === 1 && (
                <>
                  <h3 className="mb-section-title">Party Wise Summary with Tax</h3>
                  <div className="mb-table-wrap">
                    <table className="mb-table">
                      <thead>
                        <tr>
                          <th>Sr. No</th>
                          <th>Party Name</th>
                          <th>Delivery Challan Date Range</th>
                          <th>Total Qty (Kg)</th>
                          <th>Rate (₹/Kg)</th>
                          <th>Amount (₹)</th>
                          {invoiceTotals.gstType === GST_TYPE_IGST ? (
                            <th>IGST ({invoiceTotals.taxRate}%)</th>
                          ) : (
                            <>
                              <th>CGST ({invoiceTotals.taxRate / 2}%)</th>
                              <th>SGST ({invoiceTotals.taxRate / 2}%)</th>
                            </>
                          )}
                          <th>Total (₹)</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td>1</td>
                          <td>{partyName || generatedInvoice?.partyName || '—'}</td>
                          <td>{dateRange}</td>
                          <td>{formatQty(invoiceTotals.qty)}</td>
                          <td>
                            {money(
                              invoiceTotals.qty > 0
                                ? invoiceTotals.taxable / invoiceTotals.qty
                                : 0
                            )}
                          </td>
                          <td>{money(invoiceTotals.taxable)}</td>
                          {invoiceTotals.gstType === GST_TYPE_IGST ? (
                            <td>{money(invoiceTotals.igst)}</td>
                          ) : (
                            <>
                              <td>{money(invoiceTotals.cgst)}</td>
                              <td>{money(invoiceTotals.sgst)}</td>
                            </>
                          )}
                          <td><strong>{money(invoiceTotals.grand)}</strong></td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <h3 className="mb-section-title">Tax Invoice Lines (whole month roll-up)</h3>
                  <div className="mb-table-wrap">
                    <table className="mb-table mb-detail-table">
                      <thead>
                        <tr>
                          <th>Sr.</th>
                          <th>Description</th>
                          <th>Qty</th>
                          <th>Rate (₹)</th>
                          <th>Amount (₹)</th>
                          {invoiceTotals.gstType === GST_TYPE_IGST ? (
                            <th>IGST %</th>
                          ) : (
                            <>
                              <th>CGST %</th>
                              <th>SGST %</th>
                            </>
                          )}
                          <th>Total (₹)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tiChargeLines.length ? tiChargeLines.map((row, i) => (
                          <tr key={row.key}>
                            <td>{i + 1}</td>
                            <td>{row.label}</td>
                            <td>{formatQty(row.qty)}</td>
                            <td>{money(row.rate)}</td>
                            <td>{money(row.amount)}</td>
                            {invoiceTotals.gstType === GST_TYPE_IGST ? (
                              <td>{invoiceTotals.taxRate}%</td>
                            ) : (
                              <>
                                <td>{invoiceTotals.taxRate / 2}%</td>
                                <td>{invoiceTotals.taxRate / 2}%</td>
                              </>
                            )}
                            <td>{money(row.total)}</td>
                          </tr>
                        )) : (
                          <tr>
                            <td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                              Select dispatches / generate invoice to see monthly charge lines.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {reviewStep === 2 && (
                <h3 className="mb-section-title">Download or print this invoice</h3>
              )}

              <div className="mb-invoice-actions no-print" id={reviewStep === 2 ? 'mb-downloads' : undefined}>
                <button
                  type="button"
                  className="btn mb-back-btn"
                  onClick={() => {
                    setActiveStep(1);
                    setReviewStep(0);
                  }}
                >
                  <ArrowLeft size={14} /> Back
                </button>
                <div className="mb-invoice-actions-right">
                  <button type="button" className="btn btn-primary" onClick={downloadExcel}>
                    <Download size={14} /> Download Excel
                  </button>
                  <button type="button" className="btn btn-primary" onClick={downloadPdfInvoice}>
                    <Download size={14} /> Download PDF
                  </button>
                  <button type="button" className="btn btn-primary" onClick={downloadWord}>
                    <Download size={14} /> Download Word
                  </button>
                  <button type="button" className="btn btn-primary" onClick={printInvoice}>
                    <Printer size={14} /> Print
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};

export default MonthlyBilling;

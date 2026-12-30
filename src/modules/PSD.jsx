import { formatQty } from '../utils/numberFormat';
import { useState, useEffect, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { generateDocNumber } from '../utils/numbering';
import { viewPDF } from '../utils/pdfExport';
import { downloadDocumentExcel, downloadDocumentPdf, downloadDocumentWord } from '../utils/documentFileExport';
import ExportButton from '../components/ExportButton';
import {
  Activity,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Eye,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  Hourglass,
  Layers,
  PauseCircle,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Settings,
  TestTubes,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import { TD_COLUMNS, TD_PARAMETERS, formatTdSummary, normalizePsdReport } from '../utils/psdReports';
import SearchableSelect from '../components/SearchableSelect';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import StatusTabBar from '../components/StatusTabBar';
import DateField from '../components/DateField';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import OnHoldLongPendingSection, { HoldReasonModal } from '../components/OnHoldLongPendingSection';
import { getDefaultFiscalYearRange, newestFirst } from '../utils/dateUtils';
import { keepStaffWindow } from '../utils/staffDataWindow';
import { useIsStaff } from '../hooks/useIsStaff';

const DEFAULT_RANGE = getDefaultFiscalYearRange();

const toIsoDay = (value) => {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  const text = String(value).trim();
  const isoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const dmyMatch = text.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (dmyMatch) return `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`;
};

const formatDashDate = (value) => {
  const iso = toIsoDay(value);
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y}`;
};

const inDateRange = (day, from, to) => {
  if (!day) return true;
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
};

const hasReportPsd = (rep) => Boolean(String(rep?.result || '').trim() || String(rep?.fileName || '').trim());

/** Two-digit PSD results move straight on to the next batch result box. */
const focusNextPsdResult = (index) => {
  const next = document.querySelector(`[data-psd-result-index="${index + 1}"]`);
  if (!next || typeof next.focus !== 'function') return;
  next.focus();
  if (typeof next.select === 'function') next.select();
};

const hasReportTd = (rep) => {
  const td = rep?.tdAnalysis;
  if (!td || typeof td !== 'object') return false;
  return TD_PARAMETERS.some((p) => TD_COLUMNS.some((c) => Boolean(String(td[p.key]?.[c.key] || '').trim())));
};

const buildPageNumbers = (current, total) => {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages = new Set([1, total, current - 1, current, current + 1]);
  if (current <= 3) {
    pages.add(2);
    pages.add(3);
    pages.add(4);
    pages.add(5);
  } else if (current >= total - 2) {
    pages.add(total - 1);
    pages.add(total - 2);
    pages.add(total - 3);
    pages.add(total - 4);
  }
  const sorted = [...pages].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const items = [];
  sorted.forEach((p, idx) => {
    if (idx > 0 && p - sorted[idx - 1] > 1) items.push(`gap-${p}`);
    items.push(p);
  });
  return items;
};

const normText = (value) => String(value || '').trim().toLowerCase();

const partyProductForBatch = (party, productName, psdReq) => {
  const products = party?.products || [];
  const name = normText(productName);
  const psd = normText(psdReq);
  if (!name) return null;
  if (psd) {
    const exact = products.find((item) => normText(item.name) === name && normText(item.psdReq) === psd);
    if (exact) return exact;
  }
  return products.find((item) => normText(item.name) === name || normText(item.nickname) === name) || null;
};

const receiptSettingsForBatch = (mr, productName, psdReq) => {
  const settings = mr?.productSettings || {};
  const name = normText(productName);
  const psd = normText(psdReq);
  const entries = Object.entries(settings);
  if (name && psd) {
    const matched = entries.find(([key, value]) => {
      const keyName = normText(key);
      return (keyName === name || keyName.startsWith(`${name}||`) || keyName.includes(name))
        && (normText(value?.micronSize) === psd || keyName.includes(psd));
    });
    if (matched) return matched[1];
  }
  if (productName && settings[productName]) return settings[productName];
  return entries.find(([key]) => normText(key) === name)?.[1] || null;
};

const singleReceiptProduct = (mr) => {
  const name = String(mr?.productName || '').trim();
  if (!name || name.includes(',')) return '';
  return name;
};

const emptyPsdReport = () => normalizePsdReport();

const receiptBatchList = (mr) => {
  const seen = new Set();
  const list = [];
  (mr?.batches || []).forEach((batch) => {
    if (!batch || batch.isEmptyDrums) return;
    const batchNo = String(batch.batchNo || '').trim();
    if (!batchNo || seen.has(normText(batchNo))) return;
    seen.add(normText(batchNo));
    list.push(batch);
  });
  return list;
};

const batchStatus = (hasPsd, hasTd, pendingDoc) => {
  if (pendingDoc) return 'Pending';
  if (hasPsd && hasTd) return 'Completed';
  return 'In Process';
};

/** One PSD report per Material Receipt batch. Saved results and files stay on that batch. */
const reportsFromReceipt = (mr, parties, existingPsd) => {
  const party = (parties || []).find((item) => item.id === mr?.partyId);
  const fallbackProduct = singleReceiptProduct(mr);
  const savedByBatch = new Map();
  (existingPsd?.reports || []).forEach((report) => {
    const key = normText(report?.batchNo);
    if (key && !savedByBatch.has(key)) savedByBatch.set(key, report);
  });

  const seen = new Set();
  const reports = [];
  (mr?.batches || []).forEach((batch) => {
    if (!batch || batch.isEmptyDrums) return;
    const batchNo = String(batch.batchNo || '').trim();
    if (!batchNo || seen.has(normText(batchNo))) return;
    seen.add(normText(batchNo));

    const productName = String(batch.productName || fallbackProduct || '').trim();
    const settings = receiptSettingsForBatch(mr, productName, batch.psdReq);
    const product = partyProductForBatch(party, productName, batch.psdReq || settings?.micronSize);
    const requirement = String(batch.psdReq || settings?.micronSize || product?.psdReq || '90% < 10M').trim() || '90% < 10M';
    const method = String(batch.psdMethod || product?.psdMethodDefault || 'Dry').trim() || 'Dry';
    const saved = savedByBatch.get(normText(batchNo));
    reports.push(normalizePsdReport({
      batchNo: batch.batchNo,
      method: saved?.method || method,
      requirement: saved?.requirement || requirement,
      result: saved?.result || '',
      fileName: saved?.fileName || '',
      fileSize: saved?.fileSize || '',
      ...(saved?.fileData ? { fileData: saved.fileData } : {}),
      tdAnalysis: saved?.tdAnalysis
    }));
  });

  return reports.length ? reports : [emptyPsdReport()];
};

const PSD = () => {
  const { data, updateData, updateItem, incrementSerial, deleteItemSoftly, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [statusTab, setStatusTab] = useState('all');
  const [reportFilter, setReportFilter] = useState('');
  const [fromDate, setFromDate] = useState(DEFAULT_RANGE.rangeFrom);
  const [toDate, setToDate] = useState(DEFAULT_RANGE.rangeTo);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [viewRow, setViewRow] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [focusTarget, setFocusTarget] = useState(null);
  const [selectedMR, setSelectedMR] = useState(null);
  const [editingPsdId, setEditingPsdId] = useState(null);
  const [draftId, setDraftId] = useState(null);

  // PSD Form State
  const [form, setForm] = useState({
    psdNo: '',
    date: new Date().toISOString().split('T')[0],
    partyName: '',
    productName: '',
    receiptId: '',
    independent: false,
    reports: [emptyPsdReport()],
    notes: ''
  });

  const activeMR = selectedMR;

  useEffect(() => {
    if (!isModalOpen || !focusTarget?.batchNo) return undefined;
    const timer = window.setTimeout(() => {
      const selector = `[data-psd-batch="${CSS.escape(focusTarget.batchNo)}"][data-psd-focus="${focusTarget.kind || 'psd'}"]`;
      const target = document.querySelector(selector);
      target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (target && typeof target.focus === 'function') target.focus();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [isModalOpen, focusTarget, form.reports]);

  useEffect(() => {
    if (!isModalOpen || editingPsdId || draftId) return;
    if (!selectedMR && !form.independent) return;
    const psdSerial = data.settings?.serials?.PSD || 1;
    const docNo = generateDocNumber('PSD', psdSerial, new Date(form.date));
    setForm((prev) => (prev.psdNo === docNo ? prev : { ...prev, psdNo: docNo }));
  }, [form.date, form.independent, selectedMR, isModalOpen, editingPsdId, draftId, data.settings?.serials?.PSD]);

  const updateReport = (index, patch) => {
    setForm((prev) => ({
      ...prev,
      reports: prev.reports.map((report, i) => (i === index ? { ...report, ...patch } : report))
    }));
  };

  const updateTdCell = (index, rowKey, colKey, value) => {
    setForm((prev) => ({
      ...prev,
      reports: prev.reports.map((report, i) => {
        if (i !== index) return report;
        const tdAnalysis = normalizePsdReport(report).tdAnalysis;
        return {
          ...report,
          tdAnalysis: {
            ...tdAnalysis,
            [rowKey]: { ...tdAnalysis[rowKey], [colKey]: value }
          }
        };
      })
    }));
  };

  const handleFileUpload = (e, index) => {
    const file = e.target.files[0];
    if (file) {
      updateReport(index, {
        fileName: file.name,
        fileSize: `${(file.size / 1024).toFixed(1)} KB`
      });
    }
  };

  const addReport = () => {
    setForm((prev) => ({
      ...prev,
      reports: [...prev.reports, emptyPsdReport()]
    }));
  };

  const removeReport = (index) => {
    if (form.reports.length > 1) {
      setForm(prev => ({
        ...prev,
        reports: prev.reports.filter((_, i) => i !== index)
      }));
    }
  };

  const handleCreate = (mr, focus = null) => {
    const existing = (data.psds || []).find((item) => !item.isDeleted && item.receiptId === mr.id);
    if (existing && !guardEdit({ moduleKey: 'psds', moduleLabel: 'PSD', record: existing, label: existing.psdNo || existing.partyName, path: '/psd' })) return;
    setDraftId(null);
    setSelectedMR(mr);
    setEditingPsdId(existing?.id || null);
    setFocusTarget(focus);
    setForm({
      psdNo: existing?.psdNo || '',
      date: existing?.date || new Date().toISOString().split('T')[0],
      partyName: mr.partyName || '',
      productName: mr.productName || '',
      receiptId: mr.id,
      independent: false,
      reports: reportsFromReceipt(mr, data.parties, existing),
      notes: existing?.notes || ''
    });
    setIsModalOpen(true);
  };

  const handleCreateIndependent = () => {
    const today = new Date().toISOString().split('T')[0];
    const psdSerial = data.settings?.serials?.PSD || 1;
    setDraftId(null);
    setSelectedMR(null);
    setEditingPsdId(null);
    setFocusTarget(null);
    setForm({
      psdNo: generateDocNumber('PSD', psdSerial, new Date()),
      date: today,
      partyName: '',
      productName: '',
      receiptId: '',
      independent: true,
      reports: [emptyPsdReport()],
      notes: ''
    });
    setIsModalOpen(true);
  };

  const handleEdit = (psd, focus = null) => {
    if (!guardEdit({ moduleKey: 'psds', moduleLabel: 'PSD', record: psd, label: psd?.psdNo || psd?.partyName, path: '/psd' })) return;
    setFocusTarget(focus);
    const mr = psd.receiptId
      ? (data.materialReceipts || []).find((item) => String(item.id) === String(psd.receiptId)) || null
      : null;
    setDraftId(null);
    setSelectedMR(mr);
    setEditingPsdId(psd.id);
    setForm({
      psdNo: psd.psdNo || '',
      date: psd.date || new Date().toISOString().split('T')[0],
      partyName: psd.partyName || mr?.partyName || '',
      productName: psd.productName || mr?.productName || '',
      receiptId: psd.receiptId || '',
      independent: !psd.receiptId,
      reports: mr ? reportsFromReceipt(mr, data.parties, psd) : (psd.reports || []).map(normalizePsdReport),
      notes: psd.notes || ''
    });
    setIsModalOpen(true);
  };

  const deletePSD = (id) => {
    if (window.confirm("Delete this PSD test report?")) {
      deleteItemSoftly('psds', id);
    }
  };

  const [holdTarget, setHoldTarget] = useState(null);

  const toggleHoldPSD = (psd) => {
    if (staff || !psd) return;
    if (psd.status === 'On Hold') {
      updateItem('psds', psd.id, { ...psd, status: 'In Process' });
      return;
    }
    setHoldTarget(psd);
  };

  const confirmHoldPSD = (reason, holdSince) => {
    if (!holdTarget) return;
    const psd = holdTarget;
    updateItem('psds', psd.id, {
      ...psd,
      status: 'On Hold',
      holdSince: holdSince || psd.holdSince || new Date().toISOString().split('T')[0],
      holdReason: reason || psd.holdReason || ''
    });
    setHoldTarget(null);
  };

  const openPsdDraft = (draft) => {
    const payload = draft.payload || {};
    const receiptId = payload.receiptId || draft.meta?.receiptId;
    const mr = (data.materialReceipts || []).find((item) => String(item.id) === String(receiptId)) || null;
    setSelectedMR(mr);
    setEditingPsdId(draft.sourceId || null);
    setForm({
      psdNo: '',
      date: new Date().toISOString().split('T')[0],
      partyName: mr?.partyName || '',
      productName: mr?.productName || '',
      receiptId: receiptId || '',
      independent: !receiptId,
      reports: [emptyPsdReport()],
      notes: '',
      ...payload,
      reports: (payload.reports || [emptyPsdReport()]).map(normalizePsdReport)
    });
    setDraftId(draft.id);
    setIsModalOpen(true);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const partyName = selectedMR?.partyName || form.partyName || '';
    const productName = selectedMR?.productName || form.productName || '';
    if (!partyName.trim() || !productName.trim()) {
      alert('Enter the customer and product name.');
      return;
    }
    if (!(form.reports || []).some((report) => String(report.batchNo || '').trim())) {
      alert('Enter a batch number for at least one report.');
      return;
    }
    if (!(form.reports || []).some((report) => String(report.batchNo || '').trim() && (hasReportPsd(report) || hasReportTd(report)))) {
      alert('Enter the PSD result or TD analysis for at least one batch.');
      return;
    }
    const existing = editingPsdId
      ? (data.psds || []).find((item) => item.id === editingPsdId)
      : (selectedMR?.id
        ? (data.psds || []).find((item) => !item.isDeleted && item.receiptId === selectedMR.id)
        : null);
    const reports = (form.reports || []).map((report) => {
      const normalized = normalizePsdReport(report);
      const saved = (existing?.reports || []).find((item) => normText(item.batchNo) === normText(report.batchNo));
      if (!saved) return normalized;
      return normalizePsdReport({
        ...saved,
        ...normalized,
        batchNo: normalized.batchNo || saved.batchNo,
        result: normalized.result || saved.result || '',
        fileName: normalized.fileName || saved.fileName || '',
        fileSize: normalized.fileSize || saved.fileSize || '',
        fileData: normalized.fileData || saved.fileData,
        tdAnalysis: normalized.tdAnalysis || saved.tdAnalysis
      });
    });

    const finalDoc = {
      ...form,
      reports,
      receiptId: selectedMR?.id || form.receiptId || '',
      partyName,
      productName,
      independent: !(selectedMR?.id || form.receiptId),
      uploadedAt: existing?.uploadedAt || new Date().toLocaleString()
    };

    if (existing) {
      if (!saveLockedEdit('psds', existing.id, { ...existing, ...finalDoc, id: existing.id }, { moduleLabel: 'PSD', label: finalDoc.psdNo || existing.psdNo || partyName, path: '/psd' })) return;
    } else {
      updateData('psds', { ...finalDoc, id: Date.now().toString() });
      incrementSerial('PSD');
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setFocusTarget(null);
    setIsModalOpen(false);
    setEditingPsdId(null);
  };

  const openBatchOk = (row, kind) => {
    const focus = { batchNo: row.batchNumber === '—' ? '' : row.batchNumber, kind };
    if (staff) {
      setViewRow(row);
      return;
    }
    if (row.rowType === 'pending') {
      handleCreate(row.raw, focus);
      return;
    }
    handleEdit(row.raw, focus);
  };

  const joinDocNos = (docs, key) => {
    const values = [...new Set(docs.map((doc) => String(doc[key] || '').trim()).filter(Boolean))];
    return values.join(', ') || '—';
  };

  const productFields = (mr) => {
    const party = (data.parties || []).find((item) => String(item.id) === String(mr.partyId));
    const productName = String(mr.productName || '').trim();
    const nicks = new Set(
      (mr.batches || []).map((batch) => String(batch.nickName || '').trim()).filter(Boolean)
    );
    if (mr.nickName) nicks.add(String(mr.nickName).trim());
    if (!nicks.size && party) {
      productName.split(',').map((part) => part.trim()).filter(Boolean).forEach((name) => {
        const match = (party.products || []).find((item) => normText(item.name) === normText(name));
        if (match?.nickname) nicks.add(match.nickname);
      });
    }
    return { productName: productName || '—', product: [...nicks].join(', ') || '—' };
  };

  // Find receipts that do not have a PSD generated yet
  const pendingReceipts = useMemo(
    () => keepStaffWindow(newestFirst((data.materialReceipts || []).filter((mr) =>
      !mr.isDeleted && !(data.psds || []).some((p) => !p.isDeleted && String(p.receiptId) === String(mr.id))
    )), staff),
    [data.materialReceipts, data.psds, staff]
  );

  const psdList = useMemo(
    () => (staff ? [] : keepStaffWindow(newestFirst((data.psds || []).filter((p) => !p.isDeleted)), false)),
    [data.psds, staff]
  );

  const allRows = useMemo(() => {
    const mrById = new Map(
      (data.materialReceipts || [])
        .filter((mr) => !mr.isDeleted)
        .map((mr) => [String(mr.id), mr])
    );

    const bprsByReceipt = (receiptId) => (data.bprs || []).filter(
      (bpr) => !bpr.isDeleted && receiptId && String(bpr.receiptId) === String(receiptId)
    );

    const pendingRows = pendingReceipts.flatMap((mr) => {
      const products = productFields(mr);
      const bprNo = joinDocNos(bprsByReceipt(mr.id), 'bprNo');
      const date = mr.date || mr.createdAt || '';
      const batches = receiptBatchList(mr);
      const source = batches.length ? batches : [{ batchNo: '', psdReq: '', psdMethod: '' }];
      return source.map((batch, index) => {
        const productName = String(batch.productName || products.productName || '').trim() || products.productName;
        const settings = receiptSettingsForBatch(mr, productName, batch.psdReq);
        const micronSize = String(batch.psdReq || settings?.micronSize || '').trim() || '—';
        const batchNumber = String(batch.batchNo || '').trim() || '—';
        return {
          id: `mr-${mr.id}-${batchNumber}-${index}`,
          rowType: 'pending',
          psdNumber: '—',
          bprNo,
          date,
          day: toIsoDay(date),
          partyName: mr.partyName || '—',
          productName,
          batchNumber,
          micronSize,
          method: String(batch.psdMethod || '').trim(),
          psdResult: '',
          tdSummary: '',
          hasPsd: false,
          hasTd: false,
          status: 'Pending',
          qty: mr.totalQty,
          raw: mr
        };
      });
    });

    const completedRows = psdList.flatMap((psd) => {
      const mr = psd.receiptId ? mrById.get(String(psd.receiptId)) : null;
      const bprNo = psd.bprNo || (psd.receiptId ? joinDocNos(bprsByReceipt(psd.receiptId), 'bprNo') : '—');
      const reports = (psd.reports || []).map(normalizePsdReport);
      const byBatch = new Map();
      reports.forEach((report) => {
        const key = normText(report.batchNo) || `report-${byBatch.size}`;
        if (!byBatch.has(key)) byBatch.set(key, report);
      });
      receiptBatchList(mr).forEach((batch) => {
        const key = normText(batch.batchNo);
        if (!key || byBatch.has(key)) return;
        byBatch.set(key, normalizePsdReport({
          batchNo: batch.batchNo,
          method: batch.psdMethod || 'Dry',
          requirement: batch.psdReq || ''
        }));
      });
      const batchReports = byBatch.size ? [...byBatch.values()] : [emptyPsdReport()];
      const date = psd.date || psd.createdAt || '';
      return batchReports.map((report, index) => {
        const hasPsd = hasReportPsd(report);
        const hasTd = hasReportTd(report);
        const batchNumber = String(report.batchNo || '').trim() || '—';
        return {
          id: `psd-${psd.id}-${batchNumber}-${index}`,
          rowType: 'psd',
          psdNumber: psd.psdNo || '—',
          bprNo,
          date,
          day: toIsoDay(date),
          partyName: psd.partyName || mr?.partyName || '—',
          productName: psd.productName || mr?.productName || '—',
          batchNumber,
          micronSize: String(report.requirement || '').trim() || '—',
          method: report.method || '',
          psdResult: String(report.result || '').trim(),
          tdSummary: formatTdSummary(report.tdAnalysis),
          hasPsd,
          hasTd,
          status: psd.status === 'On Hold' ? 'On Hold' : batchStatus(hasPsd, hasTd, false),
          qty: mr?.totalQty,
          raw: psd,
          report
        };
      });
    });

    return [...completedRows, ...pendingRows];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingReceipts, psdList, data.materialReceipts, data.bprs, data.parties]);

  const dateScopedRows = useMemo(
    () => allRows.filter((row) => inDateRange(row.day, fromDate, toDate)),
    [allRows, fromDate, toDate]
  );

  const kpiStats = useMemo(() => {
    const pending = dateScopedRows.filter((r) => r.status === 'Pending').length;
    const completed = dateScopedRows.filter((r) => r.status === 'Completed').length;
    const psdOnly = dateScopedRows.filter((r) => r.hasPsd && !r.hasTd).length;
    const tdOnly = dateScopedRows.filter((r) => !r.hasPsd && r.hasTd).length;
    const psdAndTd = dateScopedRows.filter((r) => r.hasPsd && r.hasTd).length;
    return {
      totalEntries: dateScopedRows.length,
      pending,
      completed,
      psdOnly,
      tdOnly,
      psdAndTd
    };
  }, [dateScopedRows]);

  const partyOptions = useMemo(() => uniqueSortedOptions(dateScopedRows.map((p) => p.partyName).filter((v) => v !== '—')), [dateScopedRows]);
  const productOptions = useMemo(() => uniqueSortedOptions(dateScopedRows.map((p) => p.productName).filter((v) => v !== '—')), [dateScopedRows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return dateScopedRows.filter((row) => {
      if (statusTab === 'pending' && row.status !== 'Pending') return false;
      if (statusTab === 'completed' && row.status !== 'Completed') return false;
      if (reportFilter === 'psd_only' && !(row.hasPsd && !row.hasTd)) return false;
      if (reportFilter === 'td_only' && !(!row.hasPsd && row.hasTd)) return false;
      if (reportFilter === 'psd_td' && !(row.hasPsd && row.hasTd)) return false;
      if (partyFilter && (row.partyName || '') !== partyFilter) return false;
      if (productFilter && (row.productName || '') !== productFilter) return false;
      if (!q) return true;
      return (
        (row.psdNumber || '').toLowerCase().includes(q) ||
        (row.bprNo || '').toLowerCase().includes(q) ||
        (row.batchNumber || '').toLowerCase().includes(q) ||
        (row.partyName || '').toLowerCase().includes(q) ||
        (row.productName || '').toLowerCase().includes(q) ||
        (row.micronSize || '').toLowerCase().includes(q) ||
        (row.psdResult || '').toLowerCase().includes(q) ||
        (row.tdSummary || '').toLowerCase().includes(q)
      );
    });
  }, [dateScopedRows, statusTab, reportFilter, partyFilter, productFilter, searchTerm]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const pageSafe = Math.min(page, totalPages);
  const paginatedRows = useMemo(
    () => filteredRows.slice((pageSafe - 1) * pageSize, pageSafe * pageSize),
    [filteredRows, pageSafe, pageSize]
  );
  const pageItems = useMemo(() => buildPageNumbers(pageSafe, totalPages), [pageSafe, totalPages]);

  const handleResetFilters = () => {
    setSearchTerm('');
    setPartyFilter('');
    setProductFilter('');
    setStatusTab('all');
    setReportFilter('');
    setFromDate(DEFAULT_RANGE.rangeFrom);
    setToDate(DEFAULT_RANGE.rangeTo);
    setPage(1);
  };

  const exportRows = useMemo(
    () => filteredRows
      .filter((r) => r.rowType === 'psd')
      .map((r) => {
        const psd = r.raw;
        const rep = r.report || {};
        return {
          psdNo: psd.psdNo,
          partyName: r.partyName,
          productName: r.productName,
          batchNo: r.batchNumber,
          specResult: `${r.method || rep.method || '-'} / ${r.micronSize || '-'} / ${r.psdResult || '-'}`,
          tdAnalysis: r.tdSummary || '',
          notes: psd.notes || '',
          fileName: rep.fileName || ''
        };
      }),
    [filteredRows]
  );
  const selectedParty = (data.parties || []).find((party) => normText(party.name) === normText(form.partyName));
  const partyProductNames = [...new Set((selectedParty?.products || []).map((item) => item.name).filter(Boolean))];

  const exportColumns = [
    { label: 'PSD No', key: 'psdNo' },
    { label: 'Customer', key: 'partyName' },
    { label: 'Product', key: 'productName' },
    { label: 'Batch No', key: 'batchNo' },
    { label: 'Report Details', key: 'specResult' },
    { label: 'TD Analysis', key: 'tdAnalysis' },
    { label: 'Notes', key: 'notes' },
    { label: 'File Name', key: 'fileName' }
  ];

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">PSD &amp; TD Reports</h1>
          <p className="eway-header-sub">Each batch is listed separately, with its own PSD OK and TD OK.</p>
        </div>
        <div className="eway-header-actions">
          <button type="button" className="btn btn-primary" onClick={handleCreateIndependent}>
            <Plus size={16} /> Create New Entry
          </button>
          <ExportButton data={exportRows} columns={exportColumns} filename="PSD_TD_Reports" title="PSD & TD Reports" groupBy="partyName" layout="table" />
        </div>
      </header>
      <DraftTray module="psds" onOpen={openPsdDraft} />

      {/* 6 KPI Summary Cards */}
      <div className="psd-kpi-grid">
        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-total${statusTab === 'all' && !reportFilter ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('all'); setReportFilter(''); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <Layers size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Entries</span>
            <span className="eway-kpi-value">{kpiStats.totalEntries}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-pending${statusTab === 'pending' && !reportFilter ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('pending'); setReportFilter(''); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <Hourglass size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Pending</span>
            <span className="eway-kpi-value">{kpiStats.pending}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-generated${statusTab === 'completed' && !reportFilter ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('completed'); setReportFilter(''); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <Check size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Completed</span>
            <span className="eway-kpi-value">{kpiStats.completed}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-transit${reportFilter === 'psd_only' ? ' is-active' : ''}`}
          onClick={() => {
            setStatusTab('all');
            setReportFilter((prev) => (prev === 'psd_only' ? '' : 'psd_only'));
            setPage(1);
          }}
        >
          <span className="eway-kpi-icon">
            <Activity size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">PSD Only</span>
            <span className="eway-kpi-value">{kpiStats.psdOnly}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-advance${reportFilter === 'td_only' ? ' is-active' : ''}`}
          onClick={() => {
            setStatusTab('all');
            setReportFilter((prev) => (prev === 'td_only' ? '' : 'td_only'));
            setPage(1);
          }}
        >
          <span className="eway-kpi-icon">
            <FlaskConical size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">TD Only</span>
            <span className="eway-kpi-value">{kpiStats.tdOnly}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-psd-td${reportFilter === 'psd_td' ? ' is-active' : ''}`}
          onClick={() => {
            setStatusTab('completed');
            setReportFilter((prev) => (prev === 'psd_td' ? '' : 'psd_td'));
            setPage(1);
          }}
        >
          <span className="eway-kpi-icon">
            <TestTubes size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">PSD + TD</span>
            <span className="eway-kpi-value">{kpiStats.psdAndTd}</span>
          </span>
        </button>
      </div>

      {/* Filter Bar */}
      <form
        className="eway-filter-bar"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
        }}
      >
        <div className="eway-search-box">
          <Search size={16} className="eway-search-icon" />
          <input
            type="text"
            className="input-field"
            placeholder="Search PSD No., BPR No., Batch No., Party, Product..."
            value={searchTerm}
            onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
          />
        </div>

        <div className="eway-filter-select">
          <SearchableSelect
            className="input-field"
            value={partyFilter}
            onChange={(e) => { setPartyFilter(e.target.value); setPage(1); }}
          >
            <option value="">All Parties</option>
            {partyOptions.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </SearchableSelect>
        </div>

        <div className="eway-filter-select">
          <SearchableSelect
            className="input-field"
            value={productFilter}
            onChange={(e) => { setProductFilter(e.target.value); setPage(1); }}
          >
            <option value="">All Products</option>
            {productOptions.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </SearchableSelect>
        </div>

        <div className="eway-date-group">
          <label>From Date</label>
          <DateField
            className="input-field"
            value={fromDate}
            onChange={(e) => { setFromDate(e.target.value); setPage(1); }}
          />
        </div>

        <div className="eway-date-group">
          <label>To Date</label>
          <DateField
            className="input-field"
            value={toDate}
            onChange={(e) => { setToDate(e.target.value); setPage(1); }}
          />
        </div>

        <div className="eway-filter-actions">
          <button type="submit" className="btn btn-primary eway-search-btn">
            <Search size={15} /> Search
          </button>
          <button
            type="button"
            className="eway-reset-btn"
            title="Reset filters"
            aria-label="Reset filters"
            onClick={handleResetFilters}
          >
            <RotateCw size={16} />
          </button>
        </div>
      </form>

      {/* Status Pill Tabs */}
      <StatusTabBar
        value={statusTab}
        onChange={(val) => { setStatusTab(val); setReportFilter(''); setPage(1); }}
        allCount={kpiStats.totalEntries}
        pendingCount={kpiStats.pending}
        completedCount={kpiStats.completed}
        style={{ marginBottom: 0 }}
      />

      {/* Main PSD & TD Reports Table Card */}
      <div className="eway-table-card">
        <h2 className="eway-table-title">PSD &amp; TD Reports</h2>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th style={{ textAlign: 'center' }}>SR.<br />NO.</th>
                <th>PSD/TD NUMBER</th>
                <th>BPR NUMBER</th>
                <th>PARTY</th>
                <th>PRODUCT</th>
                <th>BATCH NUMBER</th>
                <th>MICRON SIZE</th>
                <th>PSD RESULT</th>
                <th>TD ANALYSIS</th>
                <th style={{ textAlign: 'center' }}>PSD OK</th>
                <th style={{ textAlign: 'center' }}>TD OK</th>
                <th style={{ textAlign: 'center' }}>STATUS</th>
                <th style={{ textAlign: 'center' }}>ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {paginatedRows.length === 0 ? (
                <tr>
                  <td colSpan="13" style={{ padding: '2.25rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    {statusTab === 'pending' ? 'No batches awaiting lab results.' : 'No PSD reports found.'}
                  </td>
                </tr>
              ) : (
                paginatedRows.map((row, idx) => {
                  const srNo = (pageSafe - 1) * pageSize + idx + 1;
                  const isPending = row.rowType === 'pending';
                  const isCompleted = row.status === 'Completed';
                  return (
                    <tr key={row.id}>
                      <td style={{ textAlign: 'center', fontWeight: 600 }}>{srNo}</td>
                      <td>
                        {isPending ? (
                          <span style={{ color: 'var(--text-muted)' }}>—</span>
                        ) : (
                          <button
                            type="button"
                            className="eway-doc-link"
                            onClick={() => setViewRow(row)}
                            title="View PSD & TD Report Details"
                          >
                            {row.psdNumber}
                          </button>
                        )}
                      </td>
                      <td>{row.bprNo}</td>
                      <td className="eway-wrap-cell" style={{ fontWeight: 600 }}>{row.partyName}</td>
                      <td className="eway-wrap-cell">{row.productName}</td>
                      <td style={{ minWidth: '150px', whiteSpace: 'nowrap' }}>{row.batchNumber}</td>
                      <td>{row.micronSize}</td>
                      <td className="eway-wrap-cell">{row.psdResult || '—'}</td>
                      <td className="eway-wrap-cell" title={row.tdSummary || ''}>{row.tdSummary ? 'Recorded' : '—'}</td>
                      <td style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          className={`psd-ok-btn${row.hasPsd ? ' is-ok' : ''}`}
                          onClick={() => openBatchOk(row, 'psd')}
                          title={row.hasPsd ? `PSD OK for batch ${row.batchNumber}` : `Mark PSD OK for batch ${row.batchNumber}`}
                        >
                          <Check size={13} /> {row.hasPsd ? 'PSD OK' : 'PSD OK'}
                        </button>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          className={`psd-ok-btn${row.hasTd ? ' is-ok' : ''}`}
                          onClick={() => openBatchOk(row, 'td')}
                          title={row.hasTd ? `TD OK for batch ${row.batchNumber}` : `Mark TD OK for batch ${row.batchNumber}`}
                        >
                          <Check size={13} /> {row.hasTd ? 'TD OK' : 'TD OK'}
                        </button>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        {isPending ? (
                          <span className="eway-status-pill is-pending">
                            <Hourglass size={13} /> Pending
                          </span>
                        ) : isCompleted ? (
                          <span className="eway-status-pill is-generated">
                            <CheckCircle2 size={13} /> Completed
                          </span>
                        ) : (
                          <span className="eway-status-pill is-dispatched">
                            <Settings size={13} /> In Process
                          </span>
                        )}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        {isPending ? (
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ padding: '0.28rem 0.7rem', fontSize: '0.76rem' }}
                            onClick={() => handleCreate(row.raw)}
                          >
                            <Upload size={13} /> Upload PSD
                          </button>
                        ) : (
                          <div className="eway-row-actions">
                            <button
                              type="button"
                              className="eway-action-btn"
                              title={staff ? 'View Details' : 'Preview PDF'}
                              aria-label={staff ? 'View Details' : 'Preview PDF'}
                              onClick={() => (staff ? setViewRow(row) : viewPDF('PSD', row.raw))}
                            >
                              <Eye size={15} />
                            </button>
                            {!staff && (
                              <button
                                type="button"
                                className="eway-action-btn"
                                title="Upload / Update Report"
                                aria-label="Upload / Update Report"
                                onClick={() => handleEdit(row.raw)}
                              >
                                <Upload size={14} />
                              </button>
                            )}
                            {!staff && (
                              <button
                                type="button"
                                className="eway-action-btn"
                                title="Edit PSD & TD Entry"
                                aria-label="Edit PSD & TD Entry"
                                onClick={() => handleEdit(row.raw)}
                              >
                                <Pencil size={14} />
                              </button>
                            )}
                            {!staff && (
                              <button
                                type="button"
                                className="eway-action-btn"
                                title={row.status === 'On Hold' ? 'Release Hold' : 'Put On Hold'}
                                aria-label={row.status === 'On Hold' ? 'Release Hold' : 'Put On Hold'}
                                onClick={() => toggleHoldPSD(row.raw)}
                                style={row.status === 'On Hold' ? { color: '#15803d', background: '#f0fdf4' } : { color: '#b45309' }}
                              >
                                <PauseCircle size={14} />
                              </button>
                            )}
                            {!staff && (
                              <button
                                type="button"
                                className="eway-action-btn is-delete"
                                title="Delete Entry"
                                aria-label="Delete Entry"
                                onClick={() => deletePSD(row.raw.id)}
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination Bar */}
      <div className="eway-pagination-bar">
        <div className="eway-page-size">
          <span>Show</span>
          <select
            className="eway-page-size-select"
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            aria-label="Entries per page"
          >
            {[10, 25, 50, 100].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
          <span>entries</span>
        </div>

        <div className="eway-pager">
          <button
            type="button"
            className="eway-page-btn"
            disabled={pageSafe <= 1}
            onClick={() => setPage(1)}
            title="First page"
            aria-label="First page"
          >
            <ChevronsLeft size={14} />
          </button>
          <button
            type="button"
            className="eway-page-btn"
            disabled={pageSafe <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            title="Previous page"
            aria-label="Previous page"
          >
            <ChevronLeft size={14} />
          </button>

          {pageItems.map((item) => (
            typeof item === 'string' ? (
              <span key={item} style={{ padding: '0 0.25rem', color: 'var(--text-muted)', fontSize: '0.82rem' }}>…</span>
            ) : (
              <button
                key={item}
                type="button"
                className={`eway-page-btn${pageSafe === item ? ' is-active' : ''}`}
                onClick={() => setPage(item)}
              >
                {item}
              </button>
            )
          ))}

          <button
            type="button"
            className="eway-page-btn"
            disabled={pageSafe >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            title="Next page"
            aria-label="Next page"
          >
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            className="eway-page-btn"
            disabled={pageSafe >= totalPages}
            onClick={() => setPage(totalPages)}
            title="Last page"
            aria-label="Last page"
          >
            <ChevronsRight size={14} />
          </button>
        </div>
      </div>

      <OnHoldLongPendingSection
        title="On Hold / Long Pending PSD & TD Reports"
        docNoLabel="PSD No."
        items={allRows.map((row) => ({
          id: row.id,
          raw: row.raw,
          docNo: row.psdNumber || row.bprNo,
          batchNo: row.batchNumber,
          customer: row.partyName,
          productName: row.productName,
          quantity: row.qty ?? row.raw?.qty ?? '',
          date: row.date || row.day || '',
          holdSince: row.raw?.holdSince || row.date || row.day || '',
          holdReason: row.raw?.holdReason || row.raw?.remarks || '',
          status: row.status
        }))}
        onView={(item) => (staff ? setViewRow(item) : item.raw && viewPDF('PSD', item.raw))}
        onEdit={!staff ? (item) => {
          if (item.raw) handleEdit(item.raw);
        } : undefined}
        onResume={(item) => {
          if (item.raw) toggleHoldPSD(item.raw);
        }}
        onDelete={!staff ? (item) => {
          if (item.raw) deletePSD(item.raw.id);
        } : undefined}
      />

      <HoldReasonModal
        open={Boolean(holdTarget)}
        docLabel={holdTarget?.psdNo || holdTarget?.bprNo || 'PSD & TD'}
        initialReason={holdTarget?.holdReason || holdTarget?.remarks || ''}
        onClose={() => setHoldTarget(null)}
        onConfirm={confirmHoldPSD}
      />

      {/* View PSD & TD Details Modal */}
      {viewRow && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: '760px', maxWidth: '95%' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', gap: '1rem' }}>
              <h2 style={{ margin: 0 }}>{viewRow.psdNumber}</h2>
              <button type="button" className="btn" onClick={() => setViewRow(null)}>
                <X size={15} /> Close
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '1rem', marginBottom: '1.25rem' }}>
              <div>
                <label>Date</label>
                <div style={{ fontWeight: 600 }}>{formatDashDate(viewRow.date)}</div>
              </div>
              <div>
                <label>BPR Number</label>
                <div style={{ fontWeight: 600 }}>{viewRow.bprNo}</div>
              </div>
              <div>
                <label>Party</label>
                <div style={{ fontWeight: 600 }}>{viewRow.partyName}</div>
              </div>
              <div>
                <label>Product</label>
                <div style={{ fontWeight: 600 }}>{viewRow.productName}</div>
              </div>
              <div>
                <label>Batch Number</label>
                <div style={{ fontWeight: 600 }}>{viewRow.batchNumber}</div>
              </div>
              <div>
                <label>Micron Size</label>
                <div style={{ fontWeight: 600 }}>{viewRow.micronSize}</div>
              </div>
              {viewRow.qty != null && viewRow.qty !== '' && (
                <div>
                  <label>Receipt Qty</label>
                  <div style={{ fontWeight: 600 }}>{formatQty(viewRow.qty)} Kg</div>
                </div>
              )}
            </div>

            {(viewRow.raw?.reports || []).length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', marginBottom: '1.25rem' }}>
                {(viewRow.raw.reports || []).map((rep, idx) => {
                  const normalized = normalizePsdReport(rep);
                  const tdSummary = formatTdSummary(normalized.tdAnalysis);
                  const selected = normText(normalized.batchNo) === normText(viewRow.batchNumber);
                  return (
                    <div key={idx} style={{ padding: '0.75rem 0.9rem', borderRadius: '8px', background: selected ? '#f5f3ff' : 'var(--input-bg)', border: selected ? '1px solid #c4b5fd' : '1px solid var(--border-color)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.6rem', alignItems: 'center', marginBottom: '0.35rem' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.85rem' }}>
                          Batch {normalized.batchNo || '—'} ({normalized.method || 'Dry'})
                        </div>
                        <div className="psd-report-badges">
                          <span className={`psd-mini-badge ${hasReportPsd(normalized) ? 'is-ok' : 'is-dim'}`}>PSD {hasReportPsd(normalized) ? 'OK' : '—'}</span>
                          <span className={`psd-mini-badge ${hasReportTd(normalized) ? 'is-ok' : 'is-dim'}`}>TD {hasReportTd(normalized) ? 'OK' : '—'}</span>
                        </div>
                      </div>
                      <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                        Requirement: <strong style={{ color: 'var(--text-main)' }}>{normalized.requirement || '—'}</strong> · Result: <strong style={{ color: '#15803d' }}>{normalized.result || '—'}</strong>
                        {normalized.fileName ? ` · File: ${normalized.fileName}` : ''}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                        TD Analysis: {tdSummary || '—'}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', flexWrap: 'wrap', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
              <button type="button" className="btn" onClick={() => downloadDocumentExcel('PSD', viewRow.raw, 'PSD & TD Report')}>
                <FileSpreadsheet size={15} color="#9b62c4" /> Excel
              </button>
              <button type="button" className="btn" onClick={() => downloadDocumentWord('PSD', viewRow.raw, 'PSD & TD Report')}>
                <FileText size={15} color="#3b82f6" /> Word
              </button>
              <button type="button" className="btn" onClick={() => downloadDocumentPdf('PSD', viewRow.raw, 'PSD & TD Report')}>
                <FileText size={15} color="#dc2626" /> PDF
              </button>
              {!staff && (
                <button type="button" className="btn" onClick={() => viewPDF('PSD', viewRow.raw)}>
                  <Eye size={15} /> Preview PDF
                </button>
              )}
              {!staff && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    const target = viewRow.raw;
                    setViewRow(null);
                    handleEdit(target);
                  }}
                >
                  <Pencil size={14} /> Edit
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PSD Modal Form */}
      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="erp-form-shell">
            <div className="erp-form-topbar">
              <div className="erp-form-topbar-left">
                <button
                  type="button"
                  className="erp-back-btn"
                  onClick={() => { setDraftId(null); setFocusTarget(null); setIsModalOpen(false); setEditingPsdId(null); }}
                >
                  <ArrowLeft size={14} /> Back
                </button>
                <h2 className="erp-form-title">
                  {editingPsdId ? 'Edit PSD & TD Report' : form.independent ? 'New PSD & TD Entry' : 'Upload PSD Lab Analysis Report'}
                </h2>
              </div>
              <div className="erp-doc-badge">
                <span>PSD / TD No. :</span>
                <span className="erp-doc-value">{form.psdNo || '—'}</span>
              </div>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <FlaskConical size={14} /> 1. Document &amp; Party Details
                  </span>
                </div>
                <div className="erp-grid-4">
                  <div className="erp-field">
                    <label>PSD Document No</label>
                    <input type="text" className="input-field" readOnly value={form.psdNo} style={{ color: 'var(--accent-primary)', fontWeight: 700 }} />
                  </div>
                  <div className="erp-field">
                    <label>PSD Date</label>
                    <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Customer / Party</label>
                    {activeMR ? (
                      <input type="text" className="input-field" readOnly value={activeMR.partyName || form.partyName} />
                    ) : (
                      <SearchableSelect
                        allowCustom
                        className="input-field"
                        required
                        placeholder="Select or type party"
                        value={form.partyName || ''}
                        onChange={(e) => setForm({ ...form, partyName: e.target.value })}
                      >
                        <option value="">Select or type party</option>
                        {(data.parties || []).filter((party) => !party.isDeleted).map((party) => (
                          <option key={party.id} value={party.name}>{party.name}</option>
                        ))}
                      </SearchableSelect>
                    )}
                  </div>
                  <div className="erp-field">
                    <label>Product Name</label>
                    {activeMR ? (
                      <input type="text" className="input-field" readOnly value={activeMR.productName || form.productName} />
                    ) : (
                      <SearchableSelect
                        allowCustom
                        className="input-field"
                        required
                        placeholder="Select or type product"
                        value={form.productName || ''}
                        onChange={(e) => setForm({ ...form, productName: e.target.value })}
                      >
                        <option value="">Select or type product</option>
                        {partyProductNames.map((name) => (
                          <option key={name} value={name}>{name}</option>
                        ))}
                      </SearchableSelect>
                    )}
                  </div>
                </div>
              </div>

              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <TestTubes size={14} /> 2. PSD &amp; TD Analysis Reports
                  </span>
                  <button type="button" className="btn qtn-section-toggle" onClick={addReport}>
                    <Plus size={13} /> Add Report
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                  {form.reports.map((rep, idx) => (
                    <div key={idx} data-psd-batch={rep.batchNo || ''} style={{ background: '#faf7ff', padding: '0.85rem 1rem', borderRadius: '8px', border: focusTarget?.batchNo && normText(focusTarget.batchNo) === normText(rep.batchNo) ? '2px solid #7c3aed' : '1px solid #e9d5ff', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                        <h4 style={{ margin: 0, fontSize: '0.86rem', color: '#4c1d95', fontWeight: 700 }}>Batch {rep.batchNo || idx + 1}</h4>
                        <div className="psd-report-badges">
                          <span className={`psd-mini-badge ${hasReportPsd(rep) ? 'is-ok' : 'is-dim'}`}>PSD {hasReportPsd(rep) ? 'OK' : 'Pending'}</span>
                          <span className={`psd-mini-badge ${hasReportTd(rep) ? 'is-ok' : 'is-dim'}`}>TD {hasReportTd(rep) ? 'OK' : 'Pending'}</span>
                        </div>
                        {form.reports.length > 1 && (
                          <button type="button" className="qtn-row-icon-btn delete" style={{ width: 'auto', padding: '0 0.55rem', fontSize: '0.74rem', gap: '0.25rem' }} onClick={() => removeReport(idx)}>
                            <Trash2 size={12} /> Remove
                          </button>
                        )}
                      </div>

                      <div className="erp-grid-4">
                        <div className="erp-field">
                          <label>Batch No *</label>
                          {activeMR ? (
                            <SearchableSelect className="input-field" required value={rep.batchNo} onChange={(e) => updateReport(idx, { batchNo: e.target.value })}>
                              <option value="">-- Select Batch --</option>
                              {(activeMR.batches || []).filter((b) => !b.isEmptyDrums).map((b, bIdx) => (
                                <option key={bIdx} value={b.batchNo}>{b.batchNo}</option>
                              ))}
                            </SearchableSelect>
                          ) : (
                            <input type="text" className="input-field" required value={rep.batchNo} onChange={(e) => updateReport(idx, { batchNo: e.target.value })} />
                          )}
                        </div>
                        <div className="erp-field">
                          <label>Method</label>
                          <SearchableSelect className="input-field" value={rep.method} onChange={(e) => updateReport(idx, { method: e.target.value })}>
                            <option value="Dry">Dry</option>
                            <option value="Wet">Wet</option>
                            <option value="N/A">N/A</option>
                          </SearchableSelect>
                        </div>
                        <div className="erp-field">
                          <label>PSD Requirement *</label>
                          <input type="text" className="input-field" required value={rep.requirement} onChange={(e) => updateReport(idx, { requirement: e.target.value })} />
                        </div>
                        <div className="erp-field">
                          <label>PSD Result</label>
                          <input
                            type="text"
                            className="input-field"
                            data-psd-batch={rep.batchNo || ''}
                            data-psd-focus="psd"
                            data-psd-result-index={idx}
                            value={rep.result}
                            onChange={(e) => {
                              const value = e.target.value;
                              updateReport(idx, { result: value });
                              if (/^\d{2}$/.test(value.trim())) {
                                window.requestAnimationFrame(() => focusNextPsdResult(idx));
                              }
                            }}
                          />
                        </div>
                      </div>

                      <div className="erp-form-table-wrap" style={{ background: '#fff' }} data-psd-batch={rep.batchNo || ''} data-psd-focus="td" tabIndex={-1}>
                        <table className="erp-form-table" style={{ minWidth: '720px' }}>
                          <thead>
                            <tr>
                              <th>TD Analysis Parameter</th>
                              {TD_COLUMNS.map((col) => (
                                <th key={col.key} style={{ textAlign: 'center' }}>{col.label}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {TD_PARAMETERS.map((row) => (
                              <tr key={row.key}>
                                <td style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{row.label}</td>
                                {TD_COLUMNS.map((col) => (
                                  <td key={col.key}>
                                    <input
                                      type="text"
                                      className="input-field"
                                      value={rep.tdAnalysis?.[row.key]?.[col.key] || ''}
                                      onChange={(e) => updateTdCell(idx, row.key, col.key, e.target.value)}
                                      style={{ padding: '0.28rem 0.35rem', fontSize: '0.75rem', minWidth: '64px' }}
                                    />
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                        <label style={{ margin: 0, fontSize: '0.75rem', fontWeight: 600 }}>Upload Lab PDF:</label>
                        <input type="file" accept=".pdf" onChange={(e) => handleFileUpload(e, idx)} style={{ fontSize: '0.78rem' }} />
                        {rep.fileName && (
                          <span className="qtn-attach-chip">
                            <span>{rep.fileName} ({rep.fileSize})</span>
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <FileText size={14} /> 3. Additional Notes / Remarks
                  </span>
                </div>
                <div className="erp-field">
                  <textarea className="input-field" rows="2" placeholder="Remarks or special lab instructions..." value={form.notes} onChange={e => setForm({...form, notes: e.target.value})} />
                </div>
              </div>

              <div className="erp-form-actions">
                <button type="button" className="btn" onClick={() => { setDraftId(null); setFocusTarget(null); setIsModalOpen(false); setEditingPsdId(null); }}>Cancel</button>
                <SaveDraftButton
                  module="psds"
                  title={form.partyName || selectedMR?.partyName || form.psdNo || 'PSD & TD Report'}
                  payload={{ ...form, receiptId: selectedMR?.id || form.receiptId || '' }}
                  draftId={draftId}
                  sourceId={editingPsdId || ''}
                  onSaved={() => { setDraftId(null); setIsModalOpen(false); }}
                />
                <button type="submit" className="btn erp-primary-btn">Save &amp; Confirm</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default PSD;

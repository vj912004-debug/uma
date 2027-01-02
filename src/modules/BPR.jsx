import { formatQty, formatQtyGrouped, toNumber } from '../utils/numberFormat';
import QtyDecimalInput from '../components/QtyDecimalInput';
import React, { Fragment, useState, useMemo, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { isApiModeEnabled, getAuthToken, ppSendBprEvent } from '../api/client';
import { processBprLifecycleEvent, mergeNotifications } from '../utils/schedulingEngine';
import { generateDocNumber } from '../utils/numbering';
import { exportToPDF, viewPDF, padBPRBatchRows } from '../utils/pdfExport';
import { downloadDocumentExcel, downloadDocumentPdf, downloadDocumentWord } from '../utils/documentFileExport';
import DocDownloadButtons from '../components/DocDownloadButtons';
import { buildBlankBprPayload } from '../utils/bprHtml';
import { getStoredCompanyProfile } from '../utils/companyProfile';
import ExportButton from '../components/ExportButton';
import { currentLocalDateTime, formatDate, getDefaultFiscalYearRange, newestFirst } from '../utils/dateUtils';
import { keepStaffWindow } from '../utils/staffDataWindow';
import { useIsStaff } from '../hooks/useIsStaff';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Columns2,
  Database,
  Eye,
  FileSpreadsheet,
  FileText,
  Hourglass,
  Layers,
  List,
  PauseCircle,
  Pencil,
  Plus,
  Printer,
  RotateCw,
  Scale,
  Search,
  Settings,
  Trash2,
  X
} from 'lucide-react';
import { numberInputValue, parseOptionalNumber } from '../utils/numberInput';
import SearchableSelect from '../components/SearchableSelect';
import DocCreationLogModal from '../components/DocCreationLogModal';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import OnHoldLongPendingSection, { HoldReasonModal } from '../components/OnHoldLongPendingSection';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import DateField from '../components/DateField';
import TimeField from '../components/TimeField';
import {
  getPartyProductForMR,
  getReceiptProductNames,
  getProductQty,
  getProductDrums,
  receiptProductOptions,
  enrichBPRForPrint,
  findBprForProductMicron,
  getProductMicronSlots,
  buildBprRowsForProduct,
  resolveReceiptProductName,
  isEmptyDrumsBatch,
  getEmptyDrumsCount
} from '../utils/receiptProducts';

const emptyRow = (batchNo, drumNo, productName = '') => ({ batchNo, drumNo, productName, gross: '', tare: '', net: '' });
const emptyMetrics = () => ({ volBefore: '', volAfter: '', bd: '', td: '', micron: '' });
const emptyPreviousBulkDensity = () => ({
  asSuch: emptyMetrics(),
  finalPass: emptyMetrics(),
  ap: emptyMetrics(),
  fp: emptyMetrics(),
  fr: emptyMetrics(),
  clearance: emptyMetrics(),
  totalPassNeed: emptyMetrics()
});
const emptyBulkDensity = () => ({
  asSuch: emptyMetrics(),
  sp: emptyMetrics(),
  dp: emptyMetrics(),
  tp: emptyMetrics(),
  fp: emptyMetrics(),
  fip: emptyMetrics(),
  sip: emptyMetrics(),
  sep: emptyMetrics(),
  ep: emptyMetrics(),
  np: emptyMetrics()
});
const emptyMachineParams = () => ({
  micUsed: '', nm: '', tona: '', jetUsed: '', oil: '', venturyUsed: '',
  nv: '', dsv: '', mvd: '', mbd: '',
  compressor: '', compressorPressure: '', clearance: '', feedingPressure: '', millingPressure: ''
});

const calcNet = (gross, tare) => {
  if (gross === '' || gross === undefined || tare === '' || tare === undefined) return '';
  const g = parseFloat(gross);
  const t = parseFloat(tare);
  if (isNaN(g) || isNaN(t)) return '';
  return Math.max(0, g - t);
};

const sumNet = (rows) => (rows || []).reduce((s, r) => {
  const n = r.net !== '' && r.net !== undefined ? parseFloat(r.net) : calcNet(r.gross, r.tare);
  return s + (typeof n === 'number' && !isNaN(n) ? n : 0);
}, 0);

const sumGross = (rows) => (rows || []).reduce((s, r) => {
  const g = parseFloat(r.gross);
  return s + (!isNaN(g) && r.gross !== '' && r.gross != null ? g : 0);
}, 0);

const countFilledDrums = (rows) => (rows || []).filter((r) => r.batchNo || r.drumNo).length;

const countProductDrums = (rows) => (rows || []).filter((r) => (r.batchNo || r.drumNo) && !isEmptyDrumsBatch(r)).length;

const receiptProductDrumTotal = (mr) =>
  (mr?.batches || [])
    .filter((batch) => !isEmptyDrumsBatch(batch))
    .reduce((sum, batch) => sum + (parseInt(batch.drums, 10) || 0), 0);

/** Front-view drum total: product drums only, empty drums stay off this count. */
const bprFrontDrumTotal = (bpr, mr) => {
  const fromRows = countProductDrums(bpr?.dispatchedBatches) || countProductDrums(bpr?.receivedBatches);
  if (fromRows) return fromRows;
  const stored = parseInt(bpr?.totalDrums, 10) || 0;
  const empty = getEmptyDrumsCount(mr);
  if (empty > 0 && stored >= empty) return stored - empty;
  return stored;
};

const normalizeRow = (r) => ({
  ...r,
  gross: numberInputValue(r.gross ?? ''),
  tare: numberInputValue(r.tare ?? ''),
  net: numberInputValue(r.net ?? '')
});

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

const inDateRange = (day, from, to) => {
  if (!day) return true;
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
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

const summarizeBatches = (rows = []) => {
  const groups = [];
  const byBatch = new Map();
  (rows || []).forEach((r) => {
    const batchNo = String(r?.batchNo || '').trim();
    if (!batchNo && !r?.drumNo) return;
    const key = batchNo || '—';
    if (!byBatch.has(key)) {
      const entry = { batchNo: key, drums: 0, gross: 0, net: 0 };
      byBatch.set(key, entry);
      groups.push(entry);
    }
    const entry = byBatch.get(key);
    entry.drums += 1;
    const g = toNumber(r?.gross) || 0;
    const nVal = r?.net !== '' && r?.net != null ? toNumber(r.net) : calcNet(r?.gross, r?.tare);
    const n = typeof nVal === 'number' && !Number.isNaN(nVal) ? nVal : 0;
    entry.gross += g;
    entry.net += n;
  });
  return groups;
};

const displayNet = (net, gross, tare) => {
  const val = net !== '' && net !== undefined ? net : calcNet(gross, tare);
  return val === '' || val == null ? '' : (formatQty(val) || String(val));
};

const BPR = () => {
  const { data, updateData, updateItem, setData, incrementSerial, deleteItemSoftly, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [statusTab, setStatusTab] = useState('all');
  const [fromDate, setFromDate] = useState(DEFAULT_RANGE.rangeFrom);
  const [toDate, setToDate] = useState(DEFAULT_RANGE.rangeTo);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [showBatchDetails, setShowBatchDetails] = useState(false);
  const [groupByParty, setGroupByParty] = useState(false);
  const [showCreationLog, setShowCreationLog] = useState(false);
  const [viewRow, setViewRow] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBPR, setEditingBPR] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [selectedMR, setSelectedMR] = useState(null);
  const [activeTab, setActiveTab] = useState('page1');
  const [listView, setListView] = useState('page1');

  // BPR Form State
  const [form, setForm] = useState({
    bprNo: '',
    date: new Date().toISOString().split('T')[0],
    partyName: '',
    productName: '',
    totalInputQty: 0,
    psdRequirement: '90% < 10M',
    psdNote: '',
    specialNote: '',
    totalDrums: 0,
    doubleDispatch: false,
    receivedBatches: [],
    dispatchedBatches: [],
    cleaningChecklist: { equipmentCleaned: false, areaCleaned: false, lineClearance: false, bagClean: false },
    pressureMetrics: { grindingPressure: '', injectionPressure: '', feedingSP: '', feedingDP: '', feedingTP: '', millingFP: '', millingFiP: '' },
    packingConsumables: { fiberDrumsUsed: '', hdpeDrumsUsed: '', linersUsed: '', whiteLdBags: '', blackLdBags: '', brownTapes: '', drumUsed: '', otherDetails: '' },
    machineParams: emptyMachineParams(),
    previousBulkDensity: emptyPreviousBulkDensity(),
    bulkDensity: emptyBulkDensity(),
    processingSupervisor: '',
    materialReceivedDate: '',
    materialReceivedTime: '',
    committedDate: '',
    committedTime: '',
    processingStartDate: currentLocalDateTime().date,
    processingStartTime: currentLocalDateTime().time,
    actualProcessingStarted: false,
    productionPlanId: '',
    sizingReportRequired: '',
    particleSizeResult: '',
    lumpsNetWeight: '',
    floorDustNetWeight: '',
    sampleNetWeight: '',
    irrecoverableLoss: '',
    processLoss: '',
    dispatchRemark: '',
    remark: '',
    filterBagPacked: false,
    processCompletionDate: '',
    processCompletionTime: ''
  });

  const totalReceivedNet = sumNet(form.receivedBatches);
  const totalDispatchedNet = sumNet(form.dispatchedBatches);
  const totalReceivedGross = sumGross(form.receivedBatches);
  const totalDispatchedGross = sumGross(form.dispatchedBatches);

  const buildEmptyBPRForm = (docNo) => ({
    bprNo: docNo,
    date: new Date().toISOString().split('T')[0],
    partyName: '',
    productName: '',
    totalInputQty: '',
    psdRequirement: '90% < 10M',
    psdNote: '',
    specialNote: '',
    totalDrums: 0,
    doubleDispatch: false,
    receivedBatches: padBPRBatchRows([emptyRow('', '1')]),
    dispatchedBatches: padBPRBatchRows([emptyRow('', '1')]),
    cleaningChecklist: { equipmentCleaned: false, areaCleaned: false, lineClearance: false, bagClean: false },
    pressureMetrics: { grindingPressure: '', injectionPressure: '', feedingSP: '', feedingDP: '', feedingTP: '', millingFP: '', millingFiP: '' },
    packingConsumables: { fiberDrumsUsed: '', hdpeDrumsUsed: '', linersUsed: '', whiteLdBags: '', blackLdBags: '', brownTapes: '', drumUsed: '', otherDetails: '' },
    machineParams: emptyMachineParams(),
    previousBulkDensity: emptyPreviousBulkDensity(),
    bulkDensity: emptyBulkDensity(),
    processingSupervisor: '',
    materialReceivedDate: '',
    materialReceivedTime: '',
    committedDate: '',
    committedTime: '',
    processingStartDate: currentLocalDateTime().date,
    processingStartTime: currentLocalDateTime().time,
    actualProcessingStarted: false,
    productionPlanId: '',
    sizingReportRequired: '',
    particleSizeResult: '',
    lumpsNetWeight: '',
    floorDustNetWeight: '',
    sampleNetWeight: '',
    irrecoverableLoss: '',
    processLoss: '',
    dispatchRemark: '',
    remark: '',
    filterBagPacked: false,
    processCompletionDate: '',
    processCompletionTime: ''
  });

  const handleCreateNew = (openTab = 'page1') => {
    setDraftId(null);
    setSelectedMR(null);
    setEditingBPR(null);
    setActiveTab(openTab);
    const bprSerial = data.settings?.serials?.BPR || 1;
    const docNo = generateDocNumber('BPR', bprSerial, new Date());
    setForm(buildEmptyBPRForm(docNo));
    setIsModalOpen(true);
  };

  const handleCreate = (mr, productName = '', openTab = 'page1', psdReq = '') => {
    setDraftId(null);
    setSelectedMR(mr);
    setEditingBPR(null);
    setActiveTab(openTab);

    const bprSerial = data.settings?.serials?.BPR || 1;
    const docNo = generateDocNumber('BPR', bprSerial, new Date());
    const prodOpts = receiptProductOptions(mr, data);
    const productNames = getReceiptProductNames(mr, prodOpts);
    const liveBprs = (data.bprs || []).filter((b) => !b.isDeleted);
    const pendingName = productNames.find((n) => {
      const slots = getProductMicronSlots(mr, n, prodOpts);
      return slots.some((m) => !findBprForProductMicron(liveBprs, mr.id, n, m));
    });
    const prod = resolveReceiptProductName(
      mr,
      productName || pendingName || productNames[0] || mr.productName,
      prodOpts
    ) || productName || pendingName || productNames[0] || mr.productName || '';
    const micron = String(psdReq || '').trim()
      || getProductMicronSlots(mr, prod, prodOpts).find((m) => !findBprForProductMicron(liveBprs, mr.id, prod, m))
      || '';
    const built = buildBprRowsForProduct(mr, prod, { ...prodOpts, psdReq: micron });
    const prodConfig = getPartyProductForMR(mr, data, prod, micron);
    const firstBatch = built.batches[0];
    const psdRequirement = micron || firstBatch?.psdReq || built.psdReq || prodConfig?.psdReq || '90% < 10M';
    const psdNote = mr?.psdNote || prodConfig?.psdNote || '';
    const specialNote = mr?.specialNote || prodConfig?.specialNote || '';
    const drumTotal = built.drums || 0;
    const paddedReceived = padBPRBatchRows(built.receivedRows);
    const paddedDispatched = padBPRBatchRows(built.dispatchedRows);

    setForm({
      bprNo: docNo,
      date: new Date().toISOString().split('T')[0],
      partyName: mr.partyName,
      productName: built.productName || prod,
      totalInputQty: built.qty,
      psdRequirement,
      psdNote,
      specialNote,
      totalDrums: drumTotal,
      doubleDispatch: false,
      receivedBatches: paddedReceived,
      dispatchedBatches: paddedDispatched,
      cleaningChecklist: { equipmentCleaned: false, areaCleaned: false, lineClearance: false, bagClean: false },
      pressureMetrics: { grindingPressure: '', injectionPressure: '', feedingSP: '', feedingDP: '', feedingTP: '', millingFP: '', millingFiP: '' },
      packingConsumables: {
        fiberDrumsUsed: '',
        hdpeDrumsUsed: '',
        linersUsed: '',
        whiteLdBags: '',
        blackLdBags: '',
        brownTapes: '',
        drumUsed: drumTotal ? String(drumTotal) : '',
        otherDetails: ''
      },
      machineParams: emptyMachineParams(),
      previousBulkDensity: emptyPreviousBulkDensity(),
      bulkDensity: emptyBulkDensity(),
      processingSupervisor: '',
      materialReceivedDate: mr.date || '',
      materialReceivedTime: mr.time || '',
      committedDate: '',
      committedTime: '',
      processingStartDate: currentLocalDateTime().date,
      processingStartTime: currentLocalDateTime().time,
      actualProcessingStarted: Boolean(data.settings?.productionScheduling?.bprGenerationStartsProduction),
      productionPlanId: '',
      sizingReportRequired: psdNote,
      particleSizeResult: '',
      lumpsNetWeight: '',
      floorDustNetWeight: '',
      sampleNetWeight: '',
      irrecoverableLoss: '',
      processLoss: '',
      dispatchRemark: '',
      remark: '',
      filterBagPacked: false,
      processCompletionDate: '',
      processCompletionTime: ''
    });

    setIsModalOpen(true);
  };

  const applyFormProduct = (prodName) => {
    if (!selectedMR) {
      setForm((prev) => ({ ...prev, productName: prodName }));
      return;
    }
    const prodOpts = receiptProductOptions(selectedMR, data);
    const name = resolveReceiptProductName(selectedMR, prodName, prodOpts) || prodName;
    const prodConfig = getPartyProductForMR(selectedMR, data, name);
    const built = buildBprRowsForProduct(selectedMR, name, prodOpts);
    const drumTotal = built.drums || 0;
    setForm((prev) => ({
      ...prev,
      productName: built.productName || name,
      totalInputQty: built.qty,
      totalDrums: drumTotal,
      psdRequirement: prodConfig?.psdReq || prev.psdRequirement || '90% < 10M',
      psdNote: selectedMR?.psdNote || prodConfig?.psdNote || '',
      sizingReportRequired: prev.sizingReportRequired || selectedMR?.psdNote || prodConfig?.psdNote || '',
      specialNote: selectedMR?.specialNote || prodConfig?.specialNote || prev.specialNote || '',
      receivedBatches: padBPRBatchRows(built.receivedRows),
      dispatchedBatches: padBPRBatchRows(built.dispatchedRows),
      packingConsumables: {
        ...(prev.packingConsumables || {}),
        drumUsed: drumTotal ? String(drumTotal) : (prev.packingConsumables?.drumUsed || '')
      }
    }));
  };

  const handleEdit = (bpr, openTab = 'page1') => {
    if (!guardEdit({ moduleKey: 'bprs', moduleLabel: 'BPR', record: bpr, label: bpr?.bprNo, path: '/bpr' })) return;
    setEditingBPR(bpr);
    setActiveTab(openTab);
    const mr = data.materialReceipts.find(m => m.id === bpr.receiptId);
    setSelectedMR(mr || null);
    const prodConfig = mr ? getPartyProductForMR(mr, data, bpr.productName) : null;
    let receivedBatches = (bpr.receivedBatches || []).map(normalizeRow);
    let dispatchedBatches = (bpr.dispatchedBatches || []).map(normalizeRow);
    const filledReceived = receivedBatches.filter((r) => r.batchNo || r.drumNo);
    const filledDispatched = dispatchedBatches.filter((r) => r.batchNo || r.drumNo);
    if (filledReceived.length && !filledDispatched.length) {
      receivedBatches = padBPRBatchRows(filledReceived);
      dispatchedBatches = padBPRBatchRows(filledReceived.map((r) => emptyRow(r.batchNo, r.drumNo)));
    } else {
      receivedBatches = padBPRBatchRows(receivedBatches);
      dispatchedBatches = padBPRBatchRows(dispatchedBatches);
    }
    const drumTotal =
      bpr.totalDrums ||
      filledDispatched.length ||
      filledReceived.length ||
      0;
    setForm({
      ...bpr,
      psdNote: bpr.psdNote || mr?.psdNote || prodConfig?.psdNote || '',
      sizingReportRequired: bpr.sizingReportRequired || bpr.psdNote || mr?.psdNote || prodConfig?.psdNote || '',
      specialNote: bpr.specialNote || mr?.specialNote || prodConfig?.specialNote || bpr.remarks || '',
      psdRequirement: bpr.psdRequirement || prodConfig?.psdReq || '90% < 10M',
      totalDrums: drumTotal,
      receivedBatches,
      dispatchedBatches,
      cleaningChecklist: { equipmentCleaned: false, areaCleaned: false, lineClearance: false, bagClean: false, ...(bpr.cleaningChecklist || {}) },
      packingConsumables: {
        fiberDrumsUsed: '', hdpeDrumsUsed: '', linersUsed: '', whiteLdBags: '', blackLdBags: '', brownTapes: '', drumUsed: '', otherDetails: '',
        ...(bpr.packingMaterials || {}),
        ...(bpr.packingConsumables || {}),
        drumUsed: bpr.packingConsumables?.drumUsed || bpr.packingMaterials?.drumUsed || (drumTotal ? String(drumTotal) : '')
      },
      machineParams: { ...emptyMachineParams(), ...(bpr.machineParams || {}) },
      pressureMetrics: {
        grindingPressure: '',
        injectionPressure: '',
        feedingSP: '',
        feedingDP: '',
        feedingTP: '',
        millingFP: '',
        millingFiP: '',
        ...(bpr.pressureMetrics || {})
      },
      previousBulkDensity: { ...emptyPreviousBulkDensity(), ...(bpr.previousBulkDensity || {}) },
      bulkDensity: { ...emptyBulkDensity(), ...(bpr.bulkDensity || {}) },
      actualProcessingStarted: Boolean(bpr.actualProcessingStarted || (bpr.processCompletionDate && bpr.processCompletionTime)),
      productionPlanId: bpr.productionPlanId || ''
    });
    setIsModalOpen(true);
  };

  useEffect(() => {
    const bprIdParam = searchParams.get('bprId');
    if (!bprIdParam) return;
    const target = (data.bprs || []).find((b) => !b.isDeleted && (String(b.id) === String(bprIdParam) || String(b.bprNo) === String(bprIdParam)));
    if (target) {
      handleEdit(target);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, data.bprs]);

  const toggleDoubleDispatch = () => {
    const nextVal = !form.doubleDispatch;
    setForm(prev => {
      const dataRows = prev.receivedBatches.filter(r => r.batchNo);
      let nextDispatch = [];
      if (nextVal) {
        dataRows.forEach(r => {
          nextDispatch.push({ ...r, drumNo: `${r.drumNo}A` });
          nextDispatch.push({ ...r, drumNo: `${r.drumNo}B` });
        });
      } else {
        nextDispatch = dataRows.map(r => ({ ...r }));
      }
      return {
        ...prev,
        doubleDispatch: nextVal,
        dispatchedBatches: padBPRBatchRows(nextDispatch)
      };
    });
  };

  const handleCellChange = (tableKey, idx, field, val) => {
    setForm(prev => {
      const list = [...prev[tableKey]];
      const item = { ...list[idx] };
      if (field === 'batchNo' || field === 'drumNo') {
        item[field] = val;
      } else {
        item[field] = parseOptionalNumber(val);
        if (field === 'gross' || field === 'tare') {
          item.net = calcNet(item.gross, item.tare);
        }
      }
      list[idx] = item;
      return { ...prev, [tableKey]: list };
    });
  };

  const addCustomRow = (tableKey) => {
    setForm(prev => ({
      ...prev,
      [tableKey]: [...prev[tableKey], emptyRow('Custom', (prev[tableKey].length + 1).toString())]
    }));
  };

  const buildBatchGroups = (rows) => {
    const batchGroups = [];
    const map = {};
    const parseWt = (v) => (v === '' || v === undefined || v === null ? 0 : parseFloat(v) || 0);
    rows.forEach((r, idx) => {
      const key = String(r.batchNo ?? '').trim() || '—';
      if (!map[key]) {
        map[key] = { batchNo: key, rows: [], gross: 0, tare: 0, net: 0 };
        batchGroups.push(map[key]);
      }
      const net = r.net !== '' && r.net !== undefined && r.net !== null
        ? parseWt(r.net)
        : Math.max(0, parseWt(r.gross) - parseWt(r.tare));
      map[key].rows.push({ r, idx, netVal: net });
      map[key].gross += parseWt(r.gross);
      map[key].tare += parseWt(r.tare);
      map[key].net += net;
    });
    return batchGroups;
  };

  const renderWeightTable = (tableKey, title) => {
    const batchGroups = buildBatchGroups(form[tableKey] || []);
    return (
      <div style={{ background: 'var(--input-bg)', padding: '0.75rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
          <h4 style={{ margin: 0, fontSize: '0.95rem' }}>{title}</h4>
          <button type="button" className="btn" style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem' }} onClick={() => addCustomRow(tableKey)}>+ Add Row</button>
        </div>
        <div style={{ maxHeight: '400px', overflowY: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-muted)' }}>
                <th style={{ padding: '0.35rem' }}>Batch No</th>
                <th style={{ padding: '0.35rem' }}>Drum No</th>
                <th style={{ padding: '0.35rem' }}>Gross</th>
                <th style={{ padding: '0.35rem' }}>Tare</th>
                <th style={{ padding: '0.35rem' }}>Net</th>
              </tr>
            </thead>
            <tbody>
              {batchGroups.map(group => (
                <Fragment key={`${tableKey}-batch-${group.batchNo}`}>
                  {group.rows.map(({ r, idx, netVal }) => (
                    <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.25rem' }}>
                        <input type="text" className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem' }} value={r.batchNo || ''} onChange={e => handleCellChange(tableKey, idx, 'batchNo', e.target.value)} />
                      </td>
                      <td style={{ padding: '0.25rem' }}>
                        <input type="text" className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem', width: '60px' }} value={r.drumNo || ''} onChange={e => handleCellChange(tableKey, idx, 'drumNo', e.target.value)} />
                      </td>
                      <td style={{ padding: '0.25rem' }}>
                        <QtyDecimalInput allowEmpty className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem' }} placeholder="—" value={r.gross} onChange={(v) => handleCellChange(tableKey, idx, 'gross', v)} />
                      </td>
                      <td style={{ padding: '0.25rem' }}>
                        <QtyDecimalInput allowEmpty className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem' }} placeholder="—" value={r.tare} onChange={(v) => handleCellChange(tableKey, idx, 'tare', v)} />
                      </td>
                      <td style={{ padding: '0.25rem', fontWeight: 600, color: 'var(--accent-primary)' }}>
                        {netVal > 0 ? formatQty(netVal) : displayNet(r.net, r.gross, r.tare)}
                      </td>
                    </tr>
                  ))}
                  <tr style={{ background: 'rgba(155, 98, 196, 0.1)', borderBottom: '2px solid var(--accent-primary)' }}>
                    <td colSpan={2} style={{ padding: '0.45rem 0.35rem', textAlign: 'right', fontWeight: 800, color: 'var(--accent-primary)', fontSize: '0.8rem' }}>
                      TOTAL — Batch {group.batchNo}
                    </td>
                    <td style={{ padding: '0.45rem 0.35rem', fontWeight: 700, textAlign: 'center', fontSize: '0.8rem' }}>{formatQty(group.gross)}</td>
                    <td style={{ padding: '0.45rem 0.35rem', fontWeight: 700, textAlign: 'center', fontSize: '0.8rem' }}>{formatQty(group.tare)}</td>
                    <td style={{ padding: '0.45rem 0.35rem', fontWeight: 800, color: 'var(--accent-primary)' }}>{formatQty(group.net)}</td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ marginTop: '0.75rem', display: 'flex', justifyContent: 'space-between', gap: '1rem', fontSize: '0.85rem', fontWeight: 'bold', borderTop: '1px solid var(--border-color)', paddingTop: '0.5rem' }}>
          <span>GRAND TOTAL:</span>
          <span style={{ display: 'flex', gap: '1rem', color: 'var(--accent-primary)' }}>
            <span>Gross: {formatQty(tableKey === 'receivedBatches' ? totalReceivedGross : totalDispatchedGross)} Kg</span>
            <span>Net: {formatQty(tableKey === 'receivedBatches' ? totalReceivedNet : totalDispatchedNet)} Kg</span>
          </span>
        </div>
      </div>
    );
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const filledDrums = Math.max(
      countFilledDrums(form.dispatchedBatches),
      countFilledDrums(form.receivedBatches),
      parseInt(form.totalDrums, 10) || 0
    );
    const pc = { ...(form.packingConsumables || {}) };
    if (!pc.drumUsed && filledDrums) pc.drumUsed = String(filledDrums);
    const linkedMr = selectedMR || data.materialReceipts.find((m) => m.id === (editingBPR?.receiptId || form.receiptId));
    const resolvedProduct = linkedMr && !String(form.productName || '').includes(',')
      ? (resolveReceiptProductName(linkedMr, form.productName, receiptProductOptions(linkedMr, data)) || form.productName)
      : form.productName;
    const finalDoc = {
      ...form,
      receiptId: editingBPR?.receiptId || selectedMR?.id || '',
      partyName: form.partyName,
      productName: resolvedProduct,
      selectedProducts: resolvedProduct && !String(resolvedProduct).includes(',')
        ? [resolvedProduct]
        : (form.selectedProducts || []),
      totalDrums: filledDrums || form.totalDrums || 0,
      packingConsumables: pc,
      totalReceivedNet,
      totalDispatchedNet,
      totalReceivedGross,
      totalDispatchedGross
    };

    const bprId = editingBPR ? editingBPR.id : Date.now().toString();
    const bprWithId = { ...finalDoc, id: bprId };

    if (editingBPR) {
      if (!saveLockedEdit('bprs', editingBPR.id, finalDoc, { moduleLabel: 'BPR', label: finalDoc.bprNo || editingBPR.bprNo, path: '/bpr' })) return;
    } else {
      updateData('bprs', bprWithId);
      incrementSerial('BPR');
    }

    // Sync BPR lifecycle events to Production Planning
    const hasStarted = Boolean(form.actualProcessingStarted) || Boolean(form.processCompletionDate && form.processCompletionTime);
    const hasCompleted = Boolean(form.processCompletionDate && form.processCompletionTime);
    const eventsToRun = [
      { eventType: 'BPR_GENERATED', eventKey: `${bprId}:BPR_GENERATED` }
    ];
    if (hasStarted) {
      eventsToRun.push({
        eventType: 'BPR_STARTED',
        eventKey: `${bprId}:BPR_STARTED:${form.processingStartDate || ''}:${form.processingStartTime || ''}`
      });
    }
    if (hasCompleted) {
      eventsToRun.push({
        eventType: 'BPR_COMPLETED',
        eventKey: `${bprId}:BPR_COMPLETED:${form.processCompletionDate || ''}:${form.processCompletionTime || ''}`
      });
    }

    setData((prev) => {
      let plans = prev.productionPlans || [];
      let history = prev.productionReschedulingHistory || [];
      let notifications = prev.productionNotifications || [];
      let processed = prev.processedBprEvents || [];
      const userName = prev.currentUser?.username || prev.settings?.userRole || 'System';

      for (const ev of eventsToRun) {
        const res = processBprLifecycleEvent({
          eventType: ev.eventType,
          eventKey: ev.eventKey,
          bpr: bprWithId,
          plans,
          machines: prev.machines || [],
          machineDowntimes: prev.machineDowntimes || [],
          materialReceipts: prev.materialReceipts || [],
          parties: prev.parties || [],
          processedBprEvents: processed,
          settings: prev.settings?.productionScheduling,
          username: userName
        });
        if (!res.duplicate) {
          plans = res.plans;
          history = [...res.historyEntries, ...history].slice(0, 2000);
          notifications = mergeNotifications(notifications, res.notifications);
          processed = res.processedBprEvents;
        }
      }

      return {
        ...prev,
        productionPlans: plans,
        productionReschedulingHistory: history,
        productionNotifications: notifications,
        processedBprEvents: processed
      };
    });

    if (isApiModeEnabled() && getAuthToken()) {
      (async () => {
        for (const ev of eventsToRun) {
          try {
            await ppSendBprEvent({ eventType: ev.eventType, eventKey: ev.eventKey, bpr: bprWithId });
          } catch (err) {
            console.warn('Backend BPR sync failed:', err.message);
          }
        }
      })();
    }

    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setIsModalOpen(false);
  };

  const deleteBPR = (id) => {
    if (window.confirm("Delete this BPR record?")) {
      deleteItemSoftly('bprs', id);
    }
  };

  const [holdTarget, setHoldTarget] = useState(null);

  const toggleHoldBPR = (bpr) => {
    if (staff || !bpr) return;
    if (bpr.status === 'On Hold') {
      updateItem('bprs', bpr.id, { ...bpr, status: 'In Process' });
      return;
    }
    setHoldTarget(bpr);
  };

  const confirmHoldBPR = (reason, holdSince) => {
    if (!holdTarget) return;
    const bpr = holdTarget;
    updateItem('bprs', bpr.id, {
      ...bpr,
      status: 'On Hold',
      holdSince: holdSince || bpr.holdSince || new Date().toISOString().split('T')[0],
      holdReason: reason || bpr.holdReason || ''
    });
    setHoldTarget(null);
  };

  const pendingBprJobs = useMemo(() => {
    const liveBprs = (data.bprs || []).filter((b) => !b.isDeleted);
    const jobs = [];
    (data.materialReceipts || []).forEach((mr) => {
      const prodOpts = receiptProductOptions(mr, data);
      const names = getReceiptProductNames(mr, prodOpts);
      const products = names.length ? names : [mr.productName].filter(Boolean);
      if (!products.length) products.push('');
      products.forEach((productName) => {
        const slots = productName ? getProductMicronSlots(mr, productName, prodOpts) : [''];
        slots.forEach((micron) => {
          if (findBprForProductMicron(liveBprs, mr.id, productName || '', micron)) return;
          const built = productName
            ? buildBprRowsForProduct(mr, productName, { ...prodOpts, psdReq: micron })
            : null;
          jobs.push({
            mr,
            productName,
            psdReq: micron,
            qty: built ? built.qty : (mr.totalQty || 0),
            drums: built ? countProductDrums(built.receivedRows) : receiptProductDrumTotal(mr),
            receivedRows: built ? built.receivedRows : []
          });
        });
      });
    });
    return newestFirst(jobs, (job) => job.mr);
  }, [data]);

  const bprList = useMemo(
    () => keepStaffWindow(newestFirst((data.bprs || []).filter((b) => !b.isDeleted)), staff),
    [data.bprs, staff]
  );

  const allRows = useMemo(() => {
    const mrById = new Map(
      (data.materialReceipts || [])
        .filter((m) => !m.isDeleted)
        .map((m) => [String(m.id), m])
    );

    const pendingRows = pendingBprJobs.map((job) => {
      const mr = job.mr;
      const batchBreakdown = summarizeBatches(job.receivedRows);
      const batchNumbers = batchBreakdown.length
        ? batchBreakdown.map((g) => g.batchNo).join(', ')
        : [...new Set((mr.batches || []).filter((b) => !b?.isEmptyDrums).map((b) => String(b?.batchNo || '').trim()).filter(Boolean))].join(', ') || '—';
      const totalBatches = batchBreakdown.length || (batchNumbers === '—' ? 0 : batchNumbers.split(',').length);
      const grossQty = batchBreakdown.reduce((s, g) => s + g.gross, 0) || (toNumber(job.qty) || 0);
      const netQty = toNumber(job.qty) || 0;
      const date = mr.date || mr.createdAt || '';
      const prodConfig = getPartyProductForMR(mr, data, job.productName, job.psdReq);
      const mrBatch = (mr.batches || []).find((b) => !b?.isEmptyDrums && (!job.productName || String(b.productName || '').trim().toLowerCase() === String(job.productName || '').trim().toLowerCase()));
      const psdMethod = job.receivedRows?.[0]?.psdMethod || mrBatch?.psdMethod || prodConfig?.psdMethodDefault || '';
      return {
        id: `pending-${mr.id}-${job.productName || 'default'}-${job.psdReq || ''}`,
        rowType: 'pending',
        bprNumber: '—',
        mrNo: mr.receiptNo || '—',
        date,
        day: toIsoDay(date),
        partyName: mr.partyName || '—',
        productName: job.productName || mr.productName || '—',
        psdReq: job.psdReq || prodConfig?.psdReq || '',
        psdMethod,
        batchNumbers,
        batchBreakdown,
        totalBatches,
        totalDrums: job.drums || 0,
        grossQty,
        netQty,
        status: 'Pending',
        rawJob: job,
        raw: null
      };
    });

    const bprRows = bprList.map((bpr) => {
      const mr = bpr.receiptId ? mrById.get(String(bpr.receiptId)) : null;
      const dispSummary = summarizeBatches(bpr.dispatchedBatches || []);
      const recvSummary = summarizeBatches(bpr.receivedBatches || []);
      const batchBreakdown = dispSummary.length ? dispSummary : recvSummary;
      const batchNumbers = batchBreakdown.map((g) => g.batchNo).join(', ') || '—';
      const totalBatches = batchBreakdown.length;
      const totalDrums = bprFrontDrumTotal(bpr, mr);
      const grossQty = toNumber(bpr.totalDispatchedGross) ?? sumGross(bpr.dispatchedBatches || []);
      const netQty = toNumber(bpr.totalDispatchedNet) ?? sumNet(bpr.dispatchedBatches || []);
      const isCompleted = bpr.status === 'Completed' || Boolean(bpr.processCompletionDate) || netQty > 0;
      const status = bpr.status === 'On Hold' ? 'On Hold' : (isCompleted ? 'Completed' : 'In Process');
      const date = bpr.date || bpr.createdAt || '';
      const prodConfig = mr ? getPartyProductForMR(mr, data, bpr.productName, bpr.psdRequirement) : null;
      const mrBatch = (mr?.batches || []).find((b) => !b?.isEmptyDrums && (!bpr.productName || String(b.productName || '').trim().toLowerCase() === String(bpr.productName || '').trim().toLowerCase()));
      const psdMethod = bpr.psdMethod || mrBatch?.psdMethod || prodConfig?.psdMethodDefault || '';
      return {
        id: `bpr-${bpr.id}`,
        rowType: 'bpr',
        bprNumber: bpr.bprNo || '—',
        mrNo: mr?.receiptNo || bpr.mrNo || '—',
        date,
        day: toIsoDay(date),
        partyName: bpr.partyName || '—',
        productName: bpr.productName || '—',
        psdReq: bpr.psdRequirement || prodConfig?.psdReq || '',
        psdMethod,
        batchNumbers,
        batchBreakdown,
        totalBatches,
        totalDrums,
        grossQty,
        netQty,
        status,
        rawJob: null,
        raw: bpr
      };
    });

    return [...bprRows, ...pendingRows];
  }, [pendingBprJobs, bprList, data.materialReceipts]);

  const dateScopedRows = useMemo(
    () => allRows.filter((row) => inDateRange(row.day, fromDate, toDate)),
    [allRows, fromDate, toDate]
  );

  const kpiStats = useMemo(() => {
    let pending = 0;
    let inProcess = 0;
    let completed = 0;
    let totalBatches = 0;
    let totalDrums = 0;
    let totalQuantity = 0;
    dateScopedRows.forEach((row) => {
      if (row.status === 'Pending') pending += 1;
      else if (row.status === 'In Process') inProcess += 1;
      else completed += 1;
      totalBatches += row.totalBatches || 0;
      totalDrums += row.totalDrums || 0;
      totalQuantity += row.netQty || 0;
    });
    return {
      totalBpr: dateScopedRows.length,
      inProcess,
      pending,
      completed,
      totalBatches,
      totalDrums,
      totalQuantity
    };
  }, [dateScopedRows]);

  const partyOptions = useMemo(() => uniqueSortedOptions(dateScopedRows.map((b) => b.partyName).filter((v) => v !== '—')), [dateScopedRows]);
  const productOptions = useMemo(() => uniqueSortedOptions(dateScopedRows.map((b) => b.productName).filter((v) => v !== '—')), [dateScopedRows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = dateScopedRows.filter((row) => {
      if (statusTab === 'pending' && row.status !== 'Pending') return false;
      if (statusTab === 'in_process' && row.status !== 'In Process') return false;
      if (statusTab === 'completed' && row.status !== 'Completed') return false;
      if (partyFilter && (row.partyName || '') !== partyFilter) return false;
      if (productFilter && (row.productName || '') !== productFilter) return false;
      if (!q) return true;
      return (
        (row.bprNumber || '').toLowerCase().includes(q) ||
        (row.mrNo || '').toLowerCase().includes(q) ||
        (row.partyName || '').toLowerCase().includes(q) ||
        (row.productName || '').toLowerCase().includes(q) ||
        (row.batchNumbers || '').toLowerCase().includes(q)
      );
    });
    if (!groupByParty) return list;
    return [...list].sort((a, b) => (a.partyName || '').localeCompare(b.partyName || '', undefined, { sensitivity: 'base' }));
  }, [dateScopedRows, statusTab, partyFilter, productFilter, searchTerm, groupByParty]);

  const filteredBPRs = useMemo(
    () => filteredRows.filter((r) => r.rowType === 'bpr').map((r) => r.raw),
    [filteredRows]
  );

  const tableTotals = useMemo(
    () => filteredRows.reduce(
      (acc, row) => ({
        batches: acc.batches + (row.totalBatches || 0),
        drums: acc.drums + (row.totalDrums || 0),
        gross: acc.gross + (row.grossQty || 0),
        net: acc.net + (row.netQty || 0)
      }),
      { batches: 0, drums: 0, gross: 0, net: 0 }
    ),
    [filteredRows]
  );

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
    setFromDate(DEFAULT_RANGE.rangeFrom);
    setToDate(DEFAULT_RANGE.rangeTo);
    setPage(1);
  };

  const tableCols = [
    { key: 'bprNo', label: 'BPR No' },
    { key: 'partyName', label: 'Party Name' },
    { key: 'productName', label: 'Product Name' },
    { key: 'totalDispatchedNet', label: 'Total Net Weight (Kg)' },
    { key: 'totalDispatchedGross', label: 'Total Gross Weight (Kg)' }
  ];

  const handleDownloadBlankBpr = () => {
    const payload = buildBlankBprPayload({
      partyName: '',
      productName: '',
      companyProfile: data.companyProfile || getStoredCompanyProfile()
    });
    exportToPDF('BPR', payload);
  };

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Batch Processing Records (BPR)</h1>
          <p className="eway-header-sub">Monitor milled batches and double-check dispatched weights.</p>
        </div>
        <div className="eway-header-actions">
          <button
            type="button"
            className="btn"
            style={{ borderColor: 'var(--border-color)', color: 'var(--brand-purple)', background: 'var(--bg-card)' }}
            onClick={handleDownloadBlankBpr}
            title="Download blank Batch Processing + Packing Record (2 pages)"
          >
            <FileText size={16} /> Blank BPR Sheet
          </button>
          {!staff && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setShowCreationLog(true)}
            >
              <List size={16} /> BPR Log ({bprList.length})
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => handleCreateNew(listView === 'page2' ? 'page2' : 'page1')}
          >
            <Plus size={16} /> Create New BPR
          </button>
          <ExportButton data={filteredBPRs} columns={tableCols} filename="BPR_Records" title="Batch Processing Records" groupBy="partyName" docType="BPR" />
        </div>
      </header>

      <div className="bpr-page-tabs">
        <button
          type="button"
          className={`bpr-page-tab${listView === 'page1' ? ' is-active' : ''}`}
          onClick={() => setListView('page1')}
        >
          Page 1 — Batch Processing Record
        </button>
        <button
          type="button"
          className={`bpr-page-tab${listView === 'page2' ? ' is-active' : ''}`}
          onClick={() => setListView('page2')}
        >
          Page 2 — Batch Packing Record
        </button>
      </div>

      <DraftTray module="bprs" onOpen={(draft) => {
        const source = draft.sourceId
          ? (data.bprs || []).find((row) => String(row.id) === String(draft.sourceId) && !row.isDeleted) || null
          : null;
        const mr = (data.materialReceipts || []).find((row) => String(row.id) === String(draft.payload?.receiptId || source?.receiptId));
        setSelectedMR(mr || null);
        setEditingBPR(source);
        setForm((prev) => ({ ...prev, ...(draft.payload || {}) }));
        setDraftId(draft.id);
        setIsModalOpen(true);
      }} />

      <DocCreationLogModal
        open={showCreationLog}
        onClose={() => setShowCreationLog(false)}
        title="BPR Log"
        rows={bprList}
        auditLogs={data.auditLogs}
        module="bprs"
        searchPlaceholder="Search by BPR no, party, product, or done by..."
        getSearchText={(row) => `${row.bprNo || ''} ${row.partyName || ''} ${row.productName || ''}`}
        onEdit={(row) => {
          setShowCreationLog(false);
          handleEdit(row);
        }}
        onDelete={(row) => deleteBPR(row.id)}
        columns={[
          { key: 'bprNo', label: 'BPR No' },
          { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
          { key: 'partyName', label: 'Party' },
          { key: 'productName', label: 'Product' },
          {
            key: 'totalDispatchedNet',
            label: 'Dispatched (Kg)',
            render: (r) => formatQty(r.totalDispatchedNet)
          }
        ]}
      />

      {/* 7 KPI Summary Cards */}
      <div className="bpr-kpi-strip">
        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-total${statusTab === 'all' ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('all'); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <Layers size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total BPR</span>
            <span className="eway-kpi-value">{kpiStats.totalBpr}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-transit${statusTab === 'in_process' ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('in_process'); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <Settings size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">In Process</span>
            <span className="eway-kpi-value">{kpiStats.inProcess}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-pending${statusTab === 'pending' ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('pending'); setPage(1); }}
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
          className={`eway-kpi-card pi-kpi-card tone-generated${statusTab === 'completed' ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('completed'); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <Check size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Completed</span>
            <span className="eway-kpi-value">{kpiStats.completed}</span>
          </span>
        </button>

        <div className="pi-kpi-divider" aria-hidden="true" />

        <div className="eway-kpi-card pi-kpi-card tone-drums" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon">
            <Database size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Batches</span>
            <span className="eway-kpi-value">{kpiStats.totalBatches}</span>
          </span>
        </div>

        <div className="eway-kpi-card pi-kpi-card tone-qty" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon">
            <Columns2 size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Drums</span>
            <span className="eway-kpi-value">{kpiStats.totalDrums.toLocaleString('en-IN')}</span>
          </span>
        </div>

        <div className="eway-kpi-card pi-kpi-card tone-balance" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon">
            <Scale size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Quantity</span>
            <span className="eway-kpi-value">
              {formatQtyGrouped(kpiStats.totalQuantity) || '0.000'}{' '}
              <span style={{ fontSize: '0.82rem', fontWeight: 700 }}>Kg</span>
            </span>
          </span>
        </div>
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
            placeholder="Search BPR No., M.R. No., Party, Product, Batch No...."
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

      {listView === 'page1' && (
      <>
      {/* Status Pill Tabs */}
      <div className="tab-bar" style={{ marginBottom: 0 }}>
        {[
          { id: 'all', label: `All (${kpiStats.totalBpr})` },
          { id: 'pending', label: `Pending (${kpiStats.pending})` },
          { id: 'in_process', label: `In Process (${kpiStats.inProcess})` },
          { id: 'completed', label: `Completed (${kpiStats.completed})` }
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`tab-btn${statusTab === tab.id ? ' active' : ''}`}
            onClick={() => { setStatusTab(tab.id); setPage(1); }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Main BPR List Table Card */}
      <div className="eway-table-card">
        <div className="bpr-table-head-bar">
          <h2 className="eway-table-title">BPR List</h2>
          <div className="bpr-toggles">
            <label className="bpr-toggle-label">
              <span>Show Batch Details</span>
              <span
                role="switch"
                tabIndex={0}
                aria-checked={showBatchDetails}
                className={`bpr-switch${showBatchDetails ? ' is-on' : ''}`}
                onClick={() => setShowBatchDetails((v) => !v)}
                onKeyDown={(e) => {
                  if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    setShowBatchDetails((v) => !v);
                  }
                }}
              >
                <span className="bpr-switch-knob" />
              </span>
            </label>
            <label className="bpr-toggle-label">
              <span>Group by Party</span>
              <input
                type="checkbox"
                checked={groupByParty}
                onChange={(e) => { setGroupByParty(e.target.checked); setPage(1); }}
                style={{ width: '16px', height: '16px', accentColor: '#5b1c85', cursor: 'pointer' }}
              />
            </label>
          </div>
        </div>

        <div className="eway-table-wrap">
          <table className="eway-table bpr-table">
            <thead>
              <tr>
                <th rowSpan="2" style={{ textAlign: 'center' }}>Sr.<br />No.</th>
                <th rowSpan="2">BPR Number</th>
                <th rowSpan="2">M.R. Number</th>
                <th rowSpan="2">Party / Customer</th>
                <th rowSpan="2">Product Name</th>
                <th rowSpan="2">PSD Req.</th>
                <th rowSpan="2">PSD Method</th>
                <th rowSpan="2">Batch Number(s)</th>
                <th rowSpan="2" style={{ textAlign: 'center' }}>Total<br />Batches</th>
                <th rowSpan="2" style={{ textAlign: 'center' }}>Total<br />Drums</th>
                <th colSpan="2" style={{ textAlign: 'center' }}>Quantity (Kg)</th>
                <th rowSpan="2" style={{ textAlign: 'center' }}>Status</th>
                <th rowSpan="2" style={{ textAlign: 'center' }}>Actions</th>
              </tr>
              <tr>
                <th style={{ textAlign: 'right' }}>Gross</th>
                <th style={{ textAlign: 'right' }}>Net</th>
              </tr>
            </thead>
            <tbody>
              {paginatedRows.length === 0 ? (
                <tr>
                  <td colSpan="14" style={{ padding: '2.25rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    {statusTab === 'pending' ? 'No receipts awaiting processing.' : 'No BPR records found.'}
                  </td>
                </tr>
              ) : (
                <>
                  {paginatedRows.map((row, idx) => {
                    const srNo = (pageSafe - 1) * pageSize + idx + 1;
                    const prevParty = idx > 0 ? paginatedRows[idx - 1].partyName : null;
                    const showGroupHeader = groupByParty && row.partyName !== prevParty;
                    const isPending = row.status === 'Pending';
                    const isCompleted = row.status === 'Completed';
                    return (
                      <Fragment key={row.id}>
                        {showGroupHeader && (
                          <tr className="bpr-group-row">
                            <td colSpan="14">{row.partyName}</td>
                          </tr>
                        )}
                        <tr>
                          <td style={{ textAlign: 'center', fontWeight: 600 }}>{srNo}</td>
                          <td>
                            {isPending ? (
                              <span style={{ color: 'var(--text-muted)' }}>—</span>
                            ) : (
                              <button
                                type="button"
                                className="eway-doc-link"
                                onClick={() => setViewRow(row)}
                                title="View BPR Summary"
                              >
                                {row.bprNumber}
                              </button>
                            )}
                          </td>
                          <td>{row.mrNo}</td>
                          <td className="eway-wrap-cell" style={{ fontWeight: 600 }}>{row.partyName}</td>
                          <td className="eway-wrap-cell">{row.productName}</td>
                          <td style={{ whiteSpace: 'nowrap', fontWeight: 600, color: '#5b1c85' }}>{row.psdReq || '—'}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>{row.psdMethod || '—'}</td>
                          <td className="eway-wrap-cell" style={{ minWidth: '120px' }}>{row.batchNumbers}</td>
                          <td style={{ textAlign: 'center', fontWeight: 600 }}>{row.totalBatches}</td>
                          <td style={{ textAlign: 'center', fontWeight: 600 }}>{row.totalDrums}</td>
                          <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                            {formatQty(row.grossQty) || '0.000'}
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                            {formatQty(row.netQty) || '0.000'}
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
                                onClick={() => handleCreate(row.rawJob.mr, row.rawJob.productName, 'page1', row.rawJob.psdReq)}
                              >
                                Generate BPR
                              </button>
                            ) : (
                              <div className="eway-row-actions">
                                <button
                                  type="button"
                                  className="eway-action-btn"
                                  title="View BPR Summary"
                                  aria-label="View BPR Summary"
                                  onClick={() => setViewRow(row)}
                                >
                                  <Eye size={15} />
                                </button>
                                {!staff && (
                                  <button
                                    type="button"
                                    className="eway-action-btn"
                                    title="Print / Preview PDF"
                                    aria-label="Print / Preview PDF"
                                    onClick={() => viewPDF('BPR', enrichBPRForPrint(row.raw, data))}
                                  >
                                    <Printer size={15} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="eway-action-btn is-excel"
                                  title="Download Excel"
                                  aria-label="Download Excel"
                                  onClick={() => downloadDocumentExcel('BPR', enrichBPRForPrint(row.raw, data), 'Batch Processing Record')}
                                >
                                  <FileSpreadsheet size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="eway-action-btn is-pdf"
                                  title="Download PDF"
                                  aria-label="Download PDF"
                                  onClick={() => downloadDocumentPdf('BPR', enrichBPRForPrint(row.raw, data), 'Batch Processing Record')}
                                >
                                  <FileText size={15} />
                                </button>
                                {!staff && (
                                  <button
                                    type="button"
                                    className="eway-action-btn"
                                    title="Edit BPR"
                                    aria-label="Edit BPR"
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
                                    onClick={() => toggleHoldBPR(row.raw)}
                                    style={row.status === 'On Hold' ? { color: '#15803d', background: '#f0fdf4' } : { color: '#b45309' }}
                                  >
                                    <PauseCircle size={14} />
                                  </button>
                                )}
                                {!staff && (
                                  <button
                                    type="button"
                                    className="eway-action-btn is-delete"
                                    title="Delete BPR"
                                    aria-label="Delete BPR"
                                    onClick={() => deleteBPR(row.raw.id)}
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                        {showBatchDetails && row.batchBreakdown.length > 0 && (
                          <tr className="bpr-batch-detail-row">
                            <td colSpan="14">
                              <div className="bpr-batch-chips">
                                {row.batchBreakdown.map((b) => (
                                  <span key={`${row.id}-${b.batchNo}`} className="bpr-batch-chip">
                                    <strong>Batch {b.batchNo}</strong>
                                    <span>· {b.drums} drum{b.drums !== 1 ? 's' : ''}</span>
                                    <span>· Gross {formatQty(b.gross) || '0.000'} Kg</span>
                                    <span>· Net {formatQty(b.net) || '0.000'} Kg</span>
                                  </span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                  <tr className="eway-total-row">
                    <td colSpan="8">Total</td>
                    <td style={{ textAlign: 'center' }}>{tableTotals.batches}</td>
                    <td style={{ textAlign: 'center' }}>{tableTotals.drums.toLocaleString('en-IN')}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {formatQtyGrouped(tableTotals.gross) || '0.000'}
                    </td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {formatQtyGrouped(tableTotals.net) || '0.000'}
                    </td>
                    <td colSpan="2" />
                  </tr>
                </>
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
        title="On Hold / Long Pending BPRs"
        docNoLabel="BPR No."
        items={allRows.map((row) => ({
          id: row.id,
          raw: row.raw,
          rawJob: row.rawJob,
          docNo: row.bprNumber || row.mrNo,
          batchNo: row.batchNumbers === '—' ? '' : row.batchNumbers,
          customer: row.partyName,
          productName: row.productName,
          quantity: row.netQty,
          date: row.raw?.date || row.day || '',
          holdSince: row.raw?.holdSince || row.raw?.date || row.day || '',
          holdReason: row.raw?.holdReason || row.raw?.remarks || '',
          status: row.status
        }))}
        onView={(item) => item.raw && setViewRow(item)}
        onEdit={!staff ? (item) => {
          if (item.raw) handleEdit(item.raw);
        } : undefined}
        onResume={(item) => {
          if (item.raw) toggleHoldBPR(item.raw);
        }}
        onDelete={!staff ? (item) => {
          if (item.raw) deleteBPR(item.raw.id);
        } : undefined}
      />

      <HoldReasonModal
        open={Boolean(holdTarget)}
        docLabel={holdTarget?.bprNo || 'BPR'}
        initialReason={holdTarget?.holdReason || holdTarget?.remarks || ''}
        onClose={() => setHoldTarget(null)}
        onConfirm={confirmHoldBPR}
      />
      </>
      )}

      {listView === 'page2' && (
      <>
        <div className="eway-table-card">
          <h2 className="eway-table-title">Batch Packing &amp; Weight Records</h2>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1.15rem' }}>
            Received vs dispatched drum weights. Select a record to enter or edit packing weights.
          </p>

          {pendingBprJobs.length > 0 && (
            <div style={{ marginBottom: '1.5rem' }}>
              <h4 style={{ margin: '0 0 0.75rem', fontSize: '0.95rem', color: 'var(--accent-primary)' }}>Weight Entry</h4>
              <div className="eway-table-wrap">
                <table className="eway-table">
                  <thead>
                    <tr>
                      <th>Sr. No</th>
                      <th>M.R. Number</th>
                      <th>Product</th>
                      <th>Drums</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pendingBprJobs.map((job, idx) => (
                      <tr key={`${job.mr.id}_${job.productName || 'default'}_${job.psdReq || ''}`}>
                        <td>{idx + 1}</td>
                        <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{job.mr.receiptNo}</td>
                        <td>{job.productName || job.mr.productName}</td>
                        <td>{job.drums || 0}</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }}
                            onClick={() => handleCreate(job.mr, job.productName, 'page2', job.psdReq)}
                          >
                            Enter Weights
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="eway-table-wrap">
            <table className="eway-table">
              <thead>
                <tr>
                  <th>Sr. No</th>
                  <th>BPR No</th>
                  <th>Party</th>
                  <th>Product</th>
                  <th style={{ textAlign: 'right' }}>Received Net (Kg)</th>
                  <th style={{ textAlign: 'right' }}>Dispatched Net (Kg)</th>
                  <th style={{ textAlign: 'center' }}>Drums</th>
                  <th style={{ textAlign: 'center' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredBPRs.length === 0 ? (
                  <tr><td colSpan="8" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>No BPR weight records found.</td></tr>
                ) : (
                  filteredBPRs.map((bpr, idx) => (
                    <tr key={bpr.id}>
                      <td>{idx + 1}</td>
                      <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{bpr.bprNo}</td>
                      <td style={{ fontWeight: 600 }}>{bpr.partyName}</td>
                      <td>{bpr.productName}</td>
                      <td style={{ textAlign: 'right' }}>{formatQty(bpr.totalReceivedNet ?? sumNet(bpr.receivedBatches || []))}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatQty(bpr.totalDispatchedNet ?? sumNet(bpr.dispatchedBatches || []))}</td>
                      <td style={{ textAlign: 'center' }}>{bprFrontDrumTotal(bpr, data.materialReceipts.find((m) => String(m.id) === String(bpr.receiptId)))}</td>
                      <td style={{ textAlign: 'center' }}>
                        <div className="eway-row-actions">
                          {!staff && <button type="button" className="btn btn-primary" style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }} onClick={() => handleEdit(bpr, 'page2')}>Edit Weights</button>}
                          {!staff && <button type="button" className="eway-action-btn" onClick={() => viewPDF('BPR', enrichBPRForPrint(bpr, data))} title="Print"><Printer size={14} /></button>}
                          <DocDownloadButtons docType="BPR" title="Batch Processing Record" getData={() => enrichBPRForPrint(bpr, data)} />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </>
      )}

      {/* View BPR Summary Modal */}
      {viewRow && viewRow.raw && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: '720px', maxWidth: '95%' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', gap: '1rem' }}>
              <h2 style={{ margin: 0 }}>{viewRow.bprNumber}</h2>
              <button type="button" className="btn" onClick={() => setViewRow(null)}>
                <X size={15} /> Close
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '1rem', marginBottom: '1.25rem' }}>
              <div>
                <label>M.R. Number</label>
                <div style={{ fontWeight: 600 }}>{viewRow.mrNo}</div>
              </div>
              <div>
                <label>Party / Customer</label>
                <div style={{ fontWeight: 600 }}>{viewRow.partyName}</div>
              </div>
              <div>
                <label>Product Name</label>
                <div style={{ fontWeight: 600 }}>{viewRow.productName}</div>
              </div>
              <div>
                <label>Batch Number(s)</label>
                <div style={{ fontWeight: 600 }}>{viewRow.batchNumbers}</div>
              </div>
              <div>
                <label>Total Drums</label>
                <div style={{ fontWeight: 600 }}>{viewRow.totalDrums}</div>
              </div>
              <div>
                <label>Gross / Net (Kg)</label>
                <div style={{ fontWeight: 700 }}>{formatQty(viewRow.grossQty)} / {formatQty(viewRow.netQty)} Kg</div>
              </div>
            </div>
            {viewRow.batchBreakdown.length > 0 && (
              <div className="bpr-batch-chips" style={{ marginBottom: '1.25rem' }}>
                {viewRow.batchBreakdown.map((b) => (
                  <span key={b.batchNo} className="bpr-batch-chip">
                    <strong>Batch {b.batchNo}</strong>
                    <span>· {b.drums} drums</span>
                    <span>· Gross {formatQty(b.gross)} Kg</span>
                    <span>· Net {formatQty(b.net)} Kg</span>
                  </span>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', flexWrap: 'wrap', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
              <button type="button" className="btn" onClick={() => downloadDocumentExcel('BPR', enrichBPRForPrint(viewRow.raw, data), 'Batch Processing Record')}>
                <FileSpreadsheet size={15} color="#16a34a" /> Excel
              </button>
              <button type="button" className="btn" onClick={() => downloadDocumentWord('BPR', enrichBPRForPrint(viewRow.raw, data), 'Batch Processing Record')}>
                <FileText size={15} color="#3b82f6" /> Word
              </button>
              <button type="button" className="btn" onClick={() => downloadDocumentPdf('BPR', enrichBPRForPrint(viewRow.raw, data), 'Batch Processing Record')}>
                <FileText size={15} color="#dc2626" /> PDF
              </button>
              {!staff && (
                <button type="button" className="btn" onClick={() => viewPDF('BPR', enrichBPRForPrint(viewRow.raw, data))}>
                  <Printer size={14} /> Print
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

      {/* Embedded Generator Modal */}
      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="erp-form-shell">
            <div className="erp-form-topbar">
              <div className="erp-form-topbar-left">
                <button
                  type="button"
                  className="erp-back-btn"
                  onClick={() => { setDraftId(null); setIsModalOpen(false); }}
                >
                  <ArrowLeft size={14} /> Back
                </button>
                <h2 className="erp-form-title">
                  {editingBPR ? 'Modify Batch Processing Record (BPR)' : 'Create Batch Processing Record (BPR)'}
                </h2>
              </div>
              <div className="erp-doc-badge">
                <span>BPR No. :</span>
                <span className="erp-doc-value">{form.bprNo || '—'}</span>
              </div>
            </div>

            <div className="bpr-tabs" style={{ marginBottom: '0.85rem' }}>
              <button
                type="button"
                className={`bpr-tab ${activeTab === 'page1' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('page1')}
              >
                Page 1 — Batch Processing Record
              </button>
              <button
                type="button"
                className={`bpr-tab ${activeTab === 'page2' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('page2')}
              >
                Page 2 — Batch Packing Record
              </button>
            </div>

            <form onSubmit={handleSubmit}>
              <div style={{ position: 'relative' }}>
              <fieldset disabled style={{ border: 'none', margin: 0, padding: 0, minWidth: 0 }}>
              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <FileText size={14} /> 1. BPR Header &amp; Material Details
                  </span>
                </div>
                <div className="erp-grid-5">
                  <div className="erp-field">
                    <label>BPR Number</label>
                    <input type="text" className="input-field" value={form.bprNo} onChange={e => setForm({...form, bprNo: e.target.value})} style={{ color: 'var(--accent-primary)', fontWeight: 700 }} />
                  </div>
                  <div className="erp-field">
                    <label>BPR Date *</label>
                    <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Party Name</label>
                    <SearchableSelect
                      allowCustom
                      className="input-field"
                      placeholder="Select or type party name"
                      value={form.partyName}
                      onChange={e => setForm({...form, partyName: e.target.value})}
                    >
                      <option value="">Select or type party name</option>
                      {(data.parties || []).filter(p => !p.isDeleted).map(p => (
                        <option key={p.id} value={p.name}>{p.name}</option>
                      ))}
                    </SearchableSelect>
                  </div>
                  <div className="erp-field">
                    <label>Product Name</label>
                    {selectedMR ? (
                      <SearchableSelect
                        className="input-field"
                        value={form.productName}
                        disabled={!!editingBPR}
                        onChange={(e) => {
                          if (editingBPR) setForm({ ...form, productName: e.target.value });
                          else applyFormProduct(e.target.value);
                        }}
                      >
                        <option value="">Select product</option>
                        {form.productName && !getReceiptProductNames(selectedMR, receiptProductOptions(selectedMR, data)).includes(form.productName) && (
                          <option value={form.productName}>{form.productName}</option>
                        )}
                        {getReceiptProductNames(selectedMR, receiptProductOptions(selectedMR, data)).map((name) => (
                          <option key={name} value={name}>{name}</option>
                        ))}
                      </SearchableSelect>
                    ) : (
                      <input type="text" className="input-field" value={form.productName} onChange={e => setForm({...form, productName: e.target.value})} />
                    )}
                  </div>
                  <div className="erp-field">
                    <label>PSD Requirement *</label>
                    <input type="text" className="input-field" required value={form.psdRequirement} onChange={e => setForm({...form, psdRequirement: e.target.value})} />
                  </div>
                  <div className="erp-field" style={{ gridColumn: 'span 2' }}>
                    <label>PSD Note</label>
                    <textarea className="input-field" rows={3} value={form.psdNote || ''} onChange={e => setForm({...form, psdNote: e.target.value})} placeholder={'One detail per line'} />
                  </div>
                  <div className="erp-field" style={{ gridColumn: 'span 3' }}>
                    <label>Special Note</label>
                    <textarea className="input-field" rows={3} value={form.specialNote || ''} onChange={e => setForm({...form, specialNote: e.target.value})} placeholder={'One detail per line'} />
                  </div>
                </div>
              </div>

              {activeTab === 'page1' && (
                <>
                  <div className="erp-section-card">
                    <div className="erp-section-header">
                      <span className="erp-section-pill">
                        <Layers size={14} /> 2. Cleaning, Timeline &amp; Machine Parameters
                      </span>
                    </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1.25rem', marginBottom: '1rem', background: '#faf7ff', padding: '0.85rem', borderRadius: '8px', border: '1px solid #e9d5ff' }}>
                    <div>
                      <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.95rem', color: 'var(--accent-primary)' }}>Operational Cleaning</h4>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
                        <input type="checkbox" checked={form.cleaningChecklist.equipmentCleaned} onChange={e => setForm({...form, cleaningChecklist: {...form.cleaningChecklist, equipmentCleaned: e.target.checked}})} />
                        Equipment Cleaned
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
                        <input type="checkbox" checked={form.cleaningChecklist.areaCleaned} onChange={e => setForm({...form, cleaningChecklist: {...form.cleaningChecklist, areaCleaned: e.target.checked}})} />
                        Area Cleaned
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem' }}>
                        <input type="checkbox" checked={form.cleaningChecklist.lineClearance} onChange={e => setForm({...form, cleaningChecklist: {...form.cleaningChecklist, lineClearance: e.target.checked}})} />
                        Line Clearance Received
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.5rem', fontSize: '0.85rem' }}>
                        <input type="checkbox" checked={form.cleaningChecklist.bagClean} onChange={e => setForm({...form, cleaningChecklist: {...form.cleaningChecklist, bagClean: e.target.checked}})} />
                        Bag clean & black spot free
                      </label>
                    </div>
                    <div>
                      <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.95rem', color: 'var(--accent-primary)' }}>Processing Timeline</h4>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', marginBottom: '0.75rem' }}>
                        <div>
                          <label style={{ fontSize: '0.75rem' }}>Material Received Date</label>
                          <DateField className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} value={form.materialReceivedDate || ''} onChange={e => setForm({...form, materialReceivedDate: e.target.value})} />
                        </div>
                        <div>
                          <label style={{ fontSize: '0.75rem' }}>Time</label>
                          <TimeField className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} value={form.materialReceivedTime || ''} onChange={e => setForm({...form, materialReceivedTime: e.target.value})} />
                        </div>
                        <div>
                          <label style={{ fontSize: '0.75rem' }}>Committed Date</label>
                          <DateField className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} value={form.committedDate || ''} onChange={e => setForm({...form, committedDate: e.target.value})} />
                        </div>
                        <div>
                          <label style={{ fontSize: '0.75rem' }}>Time</label>
                          <TimeField className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} value={form.committedTime || ''} onChange={e => setForm({...form, committedTime: e.target.value})} />
                        </div>
                        <div>
                          <label style={{ fontSize: '0.75rem' }}>Processing Start Date</label>
                          <DateField className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} value={form.processingStartDate || ''} onChange={e => setForm({...form, processingStartDate: e.target.value})} />
                        </div>
                        <div>
                          <label style={{ fontSize: '0.75rem' }}>Time</label>
                          <TimeField className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} value={form.processingStartTime || ''} onChange={e => setForm({...form, processingStartTime: e.target.value})} />
                        </div>
                        <div style={{ gridColumn: 'span 2', marginTop: '0.35rem' }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.8rem', fontWeight: 600, color: 'var(--accent-primary)', cursor: 'pointer', margin: 0 }}>
                            <input
                              type="checkbox"
                              checked={Boolean(form.actualProcessingStarted)}
                              onChange={e => setForm({ ...form, actualProcessingStarted: e.target.checked })}
                            />
                            Actual Production Commenced (Sync start time to Production Planning)
                          </label>
                        </div>
                        <div style={{ gridColumn: 'span 2' }}>
                          <label style={{ fontSize: '0.75rem' }}>Linked Production Plan</label>
                          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                            <select
                              className="input-field"
                              style={{ padding: '0.3rem', fontSize: '0.82rem' }}
                              value={form.productionPlanId || ''}
                              onChange={e => setForm({ ...form, productionPlanId: e.target.value })}
                            >
                              <option value="">-- Auto-match by Receipt / Product --</option>
                              {(data.productionPlans || []).filter((p) => !p.isDeleted).map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.planNo || p.id} · {p.batchNo || p.productName || 'Batch'} ({p.status || 'Pending'})
                                </option>
                              ))}
                            </select>
                            {form.productionPlanId && (
                              <button
                                type="button"
                                className="btn"
                                style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                                onClick={() => { setIsModalOpen(false); navigate(`/production-planning?planId=${encodeURIComponent(form.productionPlanId)}`); }}
                              >
                                View Plan
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                    <div>
                      <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.95rem', color: 'var(--accent-primary)' }}>Pressure Metrics</h4>
                      <div style={{ marginBottom: '0.5rem' }}>
                        <label style={{ fontSize: '0.85rem' }}>Grinding Pressure (kg/cm²)</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.pressureMetrics?.grindingPressure || ''} onChange={e => setForm({...form, pressureMetrics: {...(form.pressureMetrics || {}), grindingPressure: e.target.value}})} />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.85rem' }}>Injection Pressure (kg/cm²)</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.pressureMetrics?.injectionPressure || ''} onChange={e => setForm({...form, pressureMetrics: {...(form.pressureMetrics || {}), injectionPressure: e.target.value}})} />
                      </div>
                      <div style={{ marginTop: '0.75rem' }}>
                        <label style={{ fontSize: '0.85rem' }}>Processing Supervisor</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.processingSupervisor || ''} onChange={e => setForm({...form, processingSupervisor: e.target.value})} />
                      </div>
                    </div>

                    <div style={{ gridColumn: '1 / -1' }}>
                      <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.95rem', color: 'var(--accent-primary)' }}>Machine Parameters (Page 1 Print)</h4>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '0.5rem' }}>
                        {[
                          ['micUsed', 'Mic Used'], ['nm', 'NM'], ['tona', 'Tona'], ['jetUsed', 'Jet Used'], ['oil', 'Oil'],
                          ['venturyUsed', 'Ventury Used'], ['nv', 'NV'], ['dsv', 'DSV'], ['mvd', 'MVD'], ['mbd', 'MBD'],
                          ['compressor', 'Compressor'], ['compressorPressure', 'Compressor Pressure'], ['clearance', 'Clearance'],
                          ['feedingPressure', 'Feeding Pressure'], ['millingPressure', 'Milling Pressure']
                        ].map(([key, label]) => (
                          <div key={key}>
                            <label style={{ fontSize: '0.72rem' }}>{label}</label>
                            <input
                              type="text"
                              className="input-field"
                              style={{ padding: '0.25rem', fontSize: '0.8rem' }}
                              value={form.machineParams?.[key] || ''}
                              onChange={e => setForm({ ...form, machineParams: { ...form.machineParams, [key]: e.target.value } })}
                            />
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.95rem', color: 'var(--accent-primary)' }}>Packing Consumables</h4>
                      <div style={{ marginBottom: '0.5rem' }}>
                        <label style={{ fontSize: '0.85rem' }}>Fiber Drums Used</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.packingConsumables.fiberDrumsUsed} onChange={e => setForm({...form, packingConsumables: {...form.packingConsumables, fiberDrumsUsed: e.target.value}})} />
                      </div>
                      <div style={{ marginBottom: '0.5rem' }}>
                        <label style={{ fontSize: '0.85rem' }}>HDPE Drums Used</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.packingConsumables.hdpeDrumsUsed} onChange={e => setForm({...form, packingConsumables: {...form.packingConsumables, hdpeDrumsUsed: e.target.value}})} />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.85rem' }}>Liners / White LD Bags</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.packingConsumables.whiteLdBags || form.packingConsumables.linersUsed} onChange={e => setForm({...form, packingConsumables: {...form.packingConsumables, whiteLdBags: e.target.value, linersUsed: e.target.value}})} />
                      </div>
                      <div style={{ marginTop: '0.5rem' }}>
                        <label style={{ fontSize: '0.85rem' }}>Black LD Bags</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.packingConsumables.blackLdBags} onChange={e => setForm({...form, packingConsumables: {...form.packingConsumables, blackLdBags: e.target.value}})} />
                      </div>
                      <div style={{ marginTop: '0.5rem' }}>
                        <label style={{ fontSize: '0.85rem' }}>Brown Tapes / Drum Used</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.packingConsumables.brownTapes || form.packingConsumables.drumUsed || form.packingConsumables.fiberDrumsUsed} onChange={e => setForm({...form, packingConsumables: {...form.packingConsumables, brownTapes: e.target.value, drumUsed: e.target.value, fiberDrumsUsed: e.target.value}})} />
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
                    <div>
                      <label>Sizing Report Required</label>
                      <input type="text" className="input-field" placeholder="—" value={form.sizingReportRequired || ''} onChange={e => setForm({...form, sizingReportRequired: e.target.value})} />
                    </div>
                    <div>
                      <label>Particle Size Result</label>
                      <input type="text" className="input-field" placeholder="—" value={form.particleSizeResult || ''} onChange={e => setForm({...form, particleSizeResult: e.target.value})} />
                    </div>
                    <div>
                      <label>Total Input Qty (Kg)</label>
                      <input type="text" className="input-field" placeholder="—" value={form.totalInputQty || ''} onChange={e => setForm({...form, totalInputQty: e.target.value})} />
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '1rem', marginBottom: '1.5rem', background: 'var(--input-bg)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                    <div>
                      <label>Micronized Material Net Weight</label>
                      <input type="text" className="input-field" placeholder="—" value={totalDispatchedNet > 0 ? formatQty(totalDispatchedNet) : ''} readOnly style={{ opacity: 0.7 }} />
                    </div>
                    <div>
                      <label>Lumps Net Weight</label>
                      <QtyDecimalInput allowEmpty placeholder="0.000" value={form.lumpsNetWeight} onChange={(v) => setForm({ ...form, lumpsNetWeight: v })} />
                    </div>
                    <div>
                      <label>Floor Dust Net Weight</label>
                      <input type="text" className="input-field" placeholder="—" value={form.floorDustNetWeight || ''} onChange={e => setForm({...form, floorDustNetWeight: e.target.value})} />
                    </div>
                    <div>
                      <label>Net Process Loss</label>
                      <input type="text" className="input-field" placeholder="—" value={form.processLoss || ''} onChange={e => setForm({...form, processLoss: e.target.value})} />
                    </div>
                    <div>
                      <label>Sample Net Weight</label>
                      <input type="text" className="input-field" placeholder="—" value={form.sampleNetWeight || ''} onChange={e => setForm({...form, sampleNetWeight: e.target.value})} />
                    </div>
                    <div>
                      <label>Irrecoverable Loss</label>
                      <input type="text" className="input-field" placeholder="—" value={form.irrecoverableLoss || form.processLoss || ''} onChange={e => setForm({...form, irrecoverableLoss: e.target.value, processLoss: e.target.value})} />
                    </div>
                    <div style={{ gridColumn: 'span 2' }}>
                      <label>Remark</label>
                      <textarea className="input-field" rows="2" placeholder="—" value={form.remark || form.dispatchRemark || ''} onChange={e => setForm({...form, remark: e.target.value, dispatchRemark: e.target.value})} />
                    </div>
                    <div>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', marginTop: '1.5rem' }}>
                        <input type="checkbox" checked={form.filterBagPacked} onChange={e => setForm({...form, filterBagPacked: e.target.checked})} />
                        Filter bag packed in HDPE after processing
                      </label>
                    </div>
                    <div>
                      <label>Process Completion Date</label>
                      <DateField className="input-field" value={form.processCompletionDate || ''} onChange={e => setForm({...form, processCompletionDate: e.target.value})} />
                    </div>
                    <div>
                      <label>Process Completion Time</label>
                      <TimeField className="input-field" value={form.processCompletionTime || ''} onChange={e => setForm({...form, processCompletionTime: e.target.value})} />
                    </div>
                  </div>
                  </div>
                </>
              )}

              {activeTab === 'page2' && (
                <div className="erp-section-card">
                  <div className="erp-section-header">
                    <span className="erp-section-pill">
                      <Columns2 size={14} /> 2. Received vs Dispatched Weight Tables
                    </span>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem', cursor: 'pointer', color: '#5b1c85', fontWeight: 600, margin: 0 }}>
                      <input type="checkbox" checked={form.doubleDispatch} onChange={toggleDoubleDispatch} />
                      Double Dispatch Drums (A/B split)
                    </label>
                  </div>
                  <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '0.85rem' }}>Weights are shown from the record. This sheet cannot be edited.</p>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem' }}>
                    {renderWeightTable('receivedBatches', 'Received Raw Material Weight')}
                    {renderWeightTable('dispatchedBatches', 'Dispatched (Micronised) Weight')}
                  </div>
                </div>
              )}
              </fieldset>
              <div aria-hidden="true" style={{ position: 'absolute', inset: 0, zIndex: 3, cursor: 'not-allowed' }} />
              </div>

              <div className="erp-form-actions">
                <button type="button" className="btn" onClick={() => { setDraftId(null); setIsModalOpen(false); }}>Cancel</button>
                <SaveDraftButton
                  module="bprs"
                  title={form.partyName || form.bprNo || 'BPR'}
                  payload={{ ...form, receiptId: selectedMR?.id || form.receiptId || '' }}
                  draftId={draftId}
                  sourceId={editingBPR?.id || ''}
                  onSaved={() => setIsModalOpen(false)}
                />
                <button type="submit" className="btn erp-primary-btn">Save BPR Entry</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default BPR;

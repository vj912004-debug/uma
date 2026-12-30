import { formatMoney, formatQty, formatQtyGrouped, toNumber } from '../utils/numberFormat';
import { useState, useEffect, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { generateDocNumber } from '../utils/numbering';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Clock,
  Database,
  Eye,
  FileSpreadsheet,
  FileText,
  Layers,
  List,
  Package,
  PauseCircle,
  Pencil,
  Plus,
  Printer,
  RotateCw,
  Scale,
  Search,
  Trash2,
  Truck,
  X
} from 'lucide-react';
import DocCreationLogModal from '../components/DocCreationLogModal';
import { viewPDF } from '../utils/pdfExport';
import { downloadDocumentExcel, downloadDocumentPdf, downloadDocumentWord } from '../utils/documentFileExport';
import ExportButton from '../components/ExportButton';
import SearchableSelect from '../components/SearchableSelect';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import DateField from '../components/DateField';
import QtyDecimalInput, { MoneyDecimalInput } from '../components/QtyDecimalInput';
import { formatDate, getDefaultFiscalYearRange, newestFirst } from '../utils/dateUtils';
import { keepStaffWindow } from '../utils/staffDataWindow';
import { useIsStaff } from '../hooks/useIsStaff';
import DcPartyBoxes from '../components/DcPartyBoxes';
import OnHoldLongPendingSection, { HoldReasonModal } from '../components/OnHoldLongPendingSection';
import {
  buildDCFieldsFromProducts,
  countPackingDrums,
  docCoversProduct,
  findReceiptDoc,
  getDCDefaultSelectedProducts,
  getProductsNeedingDC,
  getReceiptProductSummaries,
  isLinerPackingRow,
  productsCoveredByDoc,
  receiptProductOptions
} from '../utils/receiptProducts';

const DEFAULT_TERMS = 'Material sent for Micronisation on Job Work basis. Goods to be returned after processing.';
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

const emptyDCForm = (docNo = '') => ({
  dcNo: docNo,
  date: new Date().toISOString().split('T')[0],
  partyDocNo: '',
  partyDocDate: '',
  partyId: '',
  partyName: '',
  shipName: '',
  billAddress: '',
  shipAddress: '',
  gstinBill: '',
  gstinShip: '',
  productName: '',
  productSummaries: [],
  selectedProducts: [],
  qty: 0,
  totalDrums: 0,
  emptyDrums: '',
  value: '',
  vehicleNo: '',
  transporterName: '',
  driverName: '',
  driverContact: '',
  deliveryStatus: 'Dispatched',
  termsAndConditions: '',
  deliveryNotes: '',
  productDeliveryNotes: {}
});

const DeliveryChallan = () => {
  const { data, updateData, updateItem, incrementSerial, deleteItemSoftly, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [statusTab, setStatusTab] = useState('all');
  const [fromDate, setFromDate] = useState(DEFAULT_RANGE.rangeFrom);
  const [toDate, setToDate] = useState(DEFAULT_RANGE.rangeTo);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [showCreationLog, setShowCreationLog] = useState(false);
  const [viewRow, setViewRow] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [selectedPL, setSelectedPL] = useState(null);

  const [form, setForm] = useState(emptyDCForm());

  const activePL = editingDoc
    ? data.packingLists.find(p => p.receiptId === editingDoc.receiptId)
    : selectedPL;
  const activeMR = data.materialReceipts.find(mr => mr.id === (activePL?.receiptId || editingDoc?.receiptId));
  const prodOpts = activeMR ? receiptProductOptions(activeMR, data) : {};
  const availableProducts = activeMR ? getReceiptProductSummaries(activeMR, prodOpts).filter(p => p.batchCount > 0 || p.qty > 0) : [];

  const formInitKey = editingDoc?.id || selectedPL?.id || (isModalOpen && !editingDoc && !selectedPL ? 'manual' : '');

  useEffect(() => {
    if (!isModalOpen || draftId) return;

    if (editingDoc) {
      const selected = editingDoc.selectedProducts?.length
        ? editingDoc.selectedProducts
        : (editingDoc.productSummaries || []).map(p => p.prodName).filter(Boolean);
      const computed = activeMR
        ? buildDCFieldsFromProducts(activeMR, activePL, prodOpts, selected)
        : {};
      const mrNotes = (activeMR?.deliveryNotes || '').trim();
      const existingNotes = (editingDoc.termsAndConditions || editingDoc.deliveryNotes || '').trim();
      const useMrNotes = mrNotes && (!existingNotes || existingNotes === DEFAULT_TERMS);
      const plNonLinerDrums = activePL?.batches?.length ? countPackingDrums(activePL.batches) : null;
      const plLinerCount = activePL?.batches?.length ? activePL.batches.filter(isLinerPackingRow).length : 0;
      const savedTotalDrums = parseInt(editingDoc.totalDrums, 10) || 0;
      const resolvedTotalDrums = (plNonLinerDrums !== null && plLinerCount > 0 && savedTotalDrums === plNonLinerDrums + plLinerCount)
        ? plNonLinerDrums
        : (plNonLinerDrums !== null && plLinerCount > 0 && computed.totalDrums > 0 && savedTotalDrums > computed.totalDrums)
          ? computed.totalDrums
          : Math.max(savedTotalDrums, parseInt(computed.totalDrums, 10) || 0);
      setForm({
        ...editingDoc,
        selectedProducts: selected,
        productDeliveryNotes: editingDoc.productDeliveryNotes || activeMR?.productDeliveryNotes || {},
        ...computed,
        qty: editingDoc.qty,
        totalDrums: resolvedTotalDrums,
        emptyDrums: editingDoc.manualEmptyDrums
          ? (editingDoc.emptyDrums === 0 || editingDoc.emptyDrums == null ? '' : editingDoc.emptyDrums)
          : '',
        value: parseFloat(editingDoc.value) > 0 ? editingDoc.value : (computed.value || ''),
        termsAndConditions: useMrNotes ? mrNotes : (existingNotes === DEFAULT_TERMS ? '' : existingNotes),
        deliveryNotes: useMrNotes ? mrNotes : (existingNotes === DEFAULT_TERMS ? '' : existingNotes)
      });
      return;
    }

    if (selectedPL && activeMR) {
      const dcSerial = data.settings?.serials?.DC || 1;
      const docNo = generateDocNumber('DC', dcSerial, new Date());
      const stillNeeded = getProductsNeedingDC(activeMR, selectedPL, data.deliveryChallans || [], prodOpts);
      const selected = stillNeeded.length
        ? stillNeeded
        : getDCDefaultSelectedProducts(activeMR, selectedPL, prodOpts);
      const computed = buildDCFieldsFromProducts(activeMR, selectedPL, prodOpts, selected);

      setForm({
        ...emptyDCForm(docNo),
        partyDocNo: activeMR.partyDocNo || '',
        partyDocDate: activeMR.partyDocDate || '',
        partyId: activeMR.partyId || '',
        partyName: activeMR.partyName,
        shipName: activeMR.shipName || activeMR.partyName || '',
        billAddress: activeMR.billAddress,
        shipAddress: activeMR.shipAddress,
        gstinBill: activeMR.gstinBill,
        gstinShip: activeMR.gstinShip,
        selectedProducts: selected,
        productDeliveryNotes: activeMR.productDeliveryNotes || {},
        vehicleNo: activeMR.vehicleNo || '',
        termsAndConditions: (activeMR.deliveryNotes || '').trim(),
        deliveryNotes: (activeMR.deliveryNotes || '').trim(),
        ...computed,
        emptyDrums: ''
      });
    }
  }, [formInitKey, isModalOpen]);

  const selectAllProducts = () => {
    if (!activeMR) return;
    const allNames = availableProducts.map(p => p.prodName);
    const computed = buildDCFieldsFromProducts(activeMR, activePL, prodOpts, allNames);
    setForm(prev => ({
      ...prev,
      selectedProducts: allNames,
      ...computed,
      emptyDrums: prev.emptyDrums,
      value: parseFloat(prev.value) > 0 ? prev.value : (computed.value || '')
    }));
  };

  const selectSingleProduct = (prodName) => {
    if (!activeMR) return;
    const next = [prodName];
    const computed = buildDCFieldsFromProducts(activeMR, activePL, prodOpts, next);
    setForm(prev => ({
      ...prev,
      selectedProducts: next,
      ...computed,
      emptyDrums: prev.emptyDrums,
      value: parseFloat(prev.value) > 0 ? prev.value : (computed.value || '')
    }));
  };

  const toggleProductSelection = (prodName) => {
    if (!activeMR) return;
    setForm(prev => {
      const current = prev.selectedProducts || [];
      const isSelected = current.some(p => p.trim().toLowerCase() === prodName.trim().toLowerCase());
      let next;
      if (isSelected) {
        next = current.filter(p => p.trim().toLowerCase() !== prodName.trim().toLowerCase());
        if (next.length === 0) next = [prodName];
      } else {
        next = [...current, prodName];
      }
      const computed = buildDCFieldsFromProducts(activeMR, activePL, prodOpts, next);
      return {
        ...prev,
        selectedProducts: next,
        ...computed,
        emptyDrums: prev.emptyDrums,
        value: parseFloat(prev.value) > 0 ? prev.value : (computed.value || '')
      };
    });
  };

  const handleCreate = (pl) => {
    setDraftId(null);
    setSelectedPL(pl);
    setEditingDoc(null);
    setIsModalOpen(true);
  };

  const handleCreateNew = () => {
    setDraftId(null);
    setSelectedPL(null);
    setEditingDoc(null);
    const dcSerial = data.settings?.serials?.DC || 1;
    const docNo = generateDocNumber('DC', dcSerial, new Date());
    setForm(emptyDCForm(docNo));
    setIsModalOpen(true);
  };

  const handleEdit = (dc) => {
    if (!guardEdit({ moduleKey: 'deliveryChallans', moduleLabel: 'Delivery Challan', record: dc, label: dc?.dcNo, path: '/dc' })) return;
    setDraftId(null);
    setEditingDoc(dc);
    setSelectedPL(null);
    setIsModalOpen(true);
  };

  const deleteDC = (id) => {
    if (window.confirm("Delete this Delivery Challan record?")) {
      deleteItemSoftly('deliveryChallans', id);
    }
  };

  const [holdTarget, setHoldTarget] = useState(null);

  const toggleHoldDC = (dc) => {
    if (staff || !dc) return;
    if (dc.status === 'On Hold') {
      updateItem('deliveryChallans', dc.id, { ...dc, status: 'Pending' });
      return;
    }
    setHoldTarget(dc);
  };

  const confirmHoldDC = (reason, holdSince) => {
    if (!holdTarget) return;
    const dc = holdTarget;
    updateItem('deliveryChallans', dc.id, {
      ...dc,
      status: 'On Hold',
      holdSince: holdSince || dc.holdSince || new Date().toISOString().split('T')[0],
      holdReason: reason || dc.holdReason || ''
    });
    setHoldTarget(null);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const opts = activeMR ? receiptProductOptions(activeMR, data) : {};
    const selectedNames = (form.selectedProducts || []).map((name) => String(name || '').trim()).filter(Boolean);
    const computed = activeMR
      ? buildDCFieldsFromProducts(activeMR, activePL, opts, selectedNames)
      : null;

    const mrNotes = (activeMR?.deliveryNotes || '').trim();
    const dcNotes = (form.deliveryNotes || form.termsAndConditions || '').trim();
    const finalDoc = {
      ...form,
      selectedProducts: selectedNames.length ? selectedNames : (form.selectedProducts || []),
      productSummaries: computed?.productSummaries ?? form.productSummaries,
      productName: selectedNames.join(', ') || computed?.productName || form.productName,
      qty: form.qty,
      totalDrums: form.totalDrums,
      emptyDrums: form.emptyDrums === '' || form.emptyDrums == null ? '' : (parseInt(form.emptyDrums, 10) || 0),
      value: form.value === '' || form.value == null ? '' : form.value,
      receiptId: editingDoc?.receiptId || activeMR?.id || activePL?.receiptId || '',
      deliveryStatus: form.deliveryStatus || editingDoc?.deliveryStatus || 'Dispatched',
      termsAndConditions: dcNotes || mrNotes || DEFAULT_TERMS,
      deliveryNotes: dcNotes || mrNotes
    };

    if (editingDoc) {
      if (!saveLockedEdit('deliveryChallans', editingDoc.id, finalDoc, { moduleLabel: 'Delivery Challan', label: finalDoc.dcNo || editingDoc.dcNo, path: '/dc' })) return;
    } else {
      updateData('deliveryChallans', { ...finalDoc, id: Date.now().toString() });
      incrementSerial('DC');
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setIsModalOpen(false);
  };

  const bprNosForPl = (pl) => {
    const direct = String(pl.bprNo || '').trim();
    if (direct) return direct;
    const names = productsCoveredByDoc(pl);
    const pool = (data.bprs || []).filter(
      (bpr) => !bpr.isDeleted && String(bpr.receiptId) === String(pl.receiptId)
    );
    const matched = names.length
      ? pool.filter((bpr) => names.some((name) => docCoversProduct(bpr, name)))
      : pool;
    const source = matched.length ? matched : pool;
    const values = [...new Set(source.map((bpr) => String(bpr.bprNo || '').trim()).filter(Boolean))];
    return values.join(', ') || '—';
  };

  const partyNameForPl = (pl) => {
    if (pl.partyName) return pl.partyName;
    const mr = (data.materialReceipts || []).find((row) => String(row.id) === String(pl.receiptId));
    return mr?.partyName || '—';
  };

  const plNosForDc = (dc) => {
    const direct = String(dc.plNo || '').trim();
    if (direct) return direct;
    const names = productsCoveredByDoc(dc);
    const lists = (data.packingLists || []).filter(
      (pl) => !pl.isDeleted && String(pl.receiptId) === String(dc.receiptId)
    );
    const matched = names.length
      ? lists.filter((pl) => names.some((name) => docCoversProduct(pl, name)))
      : lists;
    const source = matched.length ? matched : lists;
    const values = [...new Set(source.map((pl) => String(pl.plNo || '').trim()).filter(Boolean))];
    return values.join(', ') || '—';
  };

  const pendingPLs = useMemo(
    () => newestFirst((data.packingLists || []).filter((pl) => {
      if (pl.isDeleted || pl.isDraft || pl.status === 'Draft') return false;
      const mr = (data.materialReceipts || []).find((r) => String(r.id) === String(pl.receiptId));
      if (!mr) {
        const names = productsCoveredByDoc(pl);
        if (!names.length) return false;
        return names.some((name) => !findReceiptDoc(data.deliveryChallans, pl.receiptId, name));
      }
      const opts = receiptProductOptions(mr, data);
      return getProductsNeedingDC(mr, pl, data.deliveryChallans || [], opts).length > 0;
    })),
    [data]
  );

  const dcList = useMemo(
    () => keepStaffWindow(newestFirst((data.deliveryChallans || []).filter((dc) => !dc.isDeleted)), staff),
    [data.deliveryChallans, staff]
  );

  const resolveBatchNumbers = useMemo(() => {
    const mrById = new Map((data.materialReceipts || []).filter((m) => !m.isDeleted).map((m) => [String(m.id), m]));
    const plsByReceipt = new Map();
    (data.packingLists || []).filter((p) => !p.isDeleted).forEach((p) => {
      const k = String(p.receiptId || '');
      if (!k) return;
      if (!plsByReceipt.has(k)) plsByReceipt.set(k, []);
      plsByReceipt.get(k).push(p);
    });
    const bprsByReceipt = new Map();
    (data.bprs || []).filter((b) => !b.isDeleted).forEach((b) => {
      const k = String(b.receiptId || '');
      if (!k) return;
      if (!bprsByReceipt.has(k)) bprsByReceipt.set(k, []);
      bprsByReceipt.get(k).push(b);
    });

    const isDrumOrLinerBatch = (val) =>
      /^(new\s*uma\s*drums?|uma\s*new\s*drums?|party\s*empty\s*drums?|empty\s*drums?|liners?|drums?)$/i.test(String(val || '').trim());

    const isDrumOrLinerRow = (row) =>
      Boolean(row && typeof row === 'object' && (row.isEmptyDrums || row.umaNewDrum || row.partyEmptyDrum || row.liner));

    return (doc, plDoc = null) => {
      const out = [];
      const add = (val) => {
        String(val || '')
          .split(',')
          .map((s) => s.trim())
          .filter((s) => Boolean(s) && !isDrumOrLinerBatch(s))
          .forEach((s) => {
            if (!out.includes(s)) out.push(s);
          });
      };
      add(doc?.batchNo);
      add(doc?.batchNumbers);
      (doc?.productSummaries || []).forEach((p) => {
        add(p?.batchNo);
        if (Array.isArray(p?.batches)) p.batches.forEach((b) => { if (!isDrumOrLinerRow(b)) add(b?.batchNo || b); });
      });
      if (!out.length && plDoc) {
        add(plDoc.batchNo);
        (plDoc.batches || []).forEach((b) => { if (!isDrumOrLinerRow(b)) add(b?.batchNo); });
      }
      const rid = String(doc?.receiptId || plDoc?.receiptId || '');
      if (!out.length && rid) {
        (plsByReceipt.get(rid) || []).forEach((p) => {
          add(p.batchNo);
          (p.batches || []).forEach((b) => { if (!isDrumOrLinerRow(b)) add(b?.batchNo); });
        });
        (bprsByReceipt.get(rid) || []).forEach((b) => {
          add(b.batchNo);
          (b.dispatchedBatches || []).forEach((r) => { if (!isDrumOrLinerRow(r)) add(r?.batchNo); });
          (b.receivedBatches || []).forEach((r) => { if (!isDrumOrLinerRow(r)) add(r?.batchNo); });
        });
        const mr = mrById.get(rid);
        if (mr) {
          add(mr.batchNo);
          (mr.batches || []).forEach((b) => { if (!isDrumOrLinerRow(b)) add(b?.batchNo); });
          (mr.products || []).forEach((p) => {
            (p?.batches || []).forEach((b) => { if (!isDrumOrLinerRow(b)) add(b?.batchNo); });
          });
        }
      }
      return out.join(', ') || '—';
    };
  }, [data.materialReceipts, data.packingLists, data.bprs]);

  const taxInvoices = useMemo(
    () => (data.invoices || []).filter((inv) => !inv.isDeleted && (inv.type === 'Tax Invoice' || String(inv.invoiceNo || '').includes('/IN/'))),
    [data.invoices]
  );

  const isDcInvoiced = (dc) => {
    const dcId = String(dc?.id || '');
    const dcNoNorm = String(dc?.dcNo || '').trim().toLowerCase();
    const rid = String(dc?.receiptId || '');
    return taxInvoices.some((inv) => {
      if (inv.dcId && dcId && String(inv.dcId) === dcId) return true;
      if (Array.isArray(inv.linkedDcIds) && dcId && inv.linkedDcIds.map(String).includes(dcId)) return true;
      if (inv.dcNo && dcNoNorm && String(inv.dcNo).trim().toLowerCase() === dcNoNorm) return true;
      if (rid && inv.receiptId && String(inv.receiptId) === rid) return true;
      return false;
    });
  };

  const allRows = useMemo(() => {
    const awaitingRows = pendingPLs.map((pl) => {
      const date = pl.date || pl.createdAt || '';
      return {
        id: `pl-${pl.id}`,
        rowType: 'awaiting',
        dcNumber: '—',
        date,
        day: toIsoDay(date),
        bprNo: bprNosForPl(pl),
        plNo: pl.plNo || '—',
        partyName: partyNameForPl(pl),
        productName: pl.productName || '—',
        batchNumbers: resolveBatchNumbers(pl, pl),
        qty: toNumber(pl.totalWeight),
        drums: pl.batches?.length ? countPackingDrums(pl.batches) : (parseInt(pl.totalDrums, 10) || 0),
        vehicleNo: pl.vehicleNo || '',
        dispatchStatus: 'Awaiting DC',
        isInvoiced: false,
        invoiceStatus: 'Pending',
        raw: pl
      };
    });

    const dcRows = dcList.map((dc) => {
      const date = dc.date || dc.dcDate || dc.createdAt || '';
      const invoiced = isDcInvoiced(dc);
      const dispatchStatus = dc.deliveryStatus || (invoiced ? 'Delivered' : 'Dispatched');
      const linkedPl = (data.packingLists || []).find((p) => !p.isDeleted && p.receiptId === dc.receiptId);
      const rawDrums = parseInt(dc.totalDrums, 10) || 0;
      const plNonLinerDrums = linkedPl?.batches?.length ? countPackingDrums(linkedPl.batches) : null;
      const plLinerCount = linkedPl?.batches?.length ? linkedPl.batches.filter((r) => isLinerPackingRow(r)).length : 0;
      const cleanDrums = (plNonLinerDrums !== null && plLinerCount > 0 && rawDrums === plNonLinerDrums + plLinerCount)
        ? plNonLinerDrums
        : rawDrums;
      return {
        id: `dc-${dc.id}`,
        rowType: 'dc',
        dcNumber: dc.dcNo || '—',
        date,
        day: toIsoDay(date),
        bprNo: bprNosForPl(dc),
        plNo: plNosForDc(dc),
        partyName: partyNameForPl(dc),
        productName: dc.productName || '—',
        batchNumbers: resolveBatchNumbers(dc),
        qty: toNumber(dc.qty),
        drums: cleanDrums,
        vehicleNo: dc.vehicleNo || '',
        dispatchStatus,
        isInvoiced: invoiced,
        invoiceStatus: invoiced ? 'Invoiced' : 'Pending',
        raw: dc
      };
    });

    return [...awaitingRows, ...dcRows];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPLs, dcList, taxInvoices, resolveBatchNumbers, data.bprs, data.packingLists, data.materialReceipts]);

  const dateScopedRows = useMemo(
    () => allRows.filter((row) => inDateRange(row.day, fromDate, toDate)),
    [allRows, fromDate, toDate]
  );

  const kpiStats = useMemo(() => {
    const dcOnly = dateScopedRows.filter((r) => r.rowType === 'dc');
    const awaitingCount = dateScopedRows.filter((r) => r.rowType === 'awaiting').length;
    const inTransit = dcOnly.filter((r) => r.dispatchStatus === 'Dispatched').length;
    const pendingInvoice = dcOnly.filter((r) => !r.isInvoiced).length;
    const invoiced = dcOnly.filter((r) => r.isInvoiced).length;
    const totalQty = dcOnly.reduce((sum, r) => sum + (r.qty || 0), 0);
    const totalDrums = dcOnly.reduce((sum, r) => sum + (r.drums || 0), 0);
    return {
      totalDc: dcOnly.length,
      inTransit,
      pendingInvoice,
      invoiced,
      awaitingCount,
      totalQty,
      totalDrums
    };
  }, [dateScopedRows]);

  const partyOptions = useMemo(() => uniqueSortedOptions(dateScopedRows.map((r) => r.partyName).filter((n) => n !== '—')), [dateScopedRows]);
  const productOptions = useMemo(() => uniqueSortedOptions(dateScopedRows.map((r) => r.productName).filter((n) => n !== '—')), [dateScopedRows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return dateScopedRows.filter((row) => {
      if (statusTab === 'in_transit' && (row.rowType !== 'dc' || row.dispatchStatus !== 'Dispatched')) return false;
      if (statusTab === 'pending_invoice' && (row.rowType !== 'dc' || row.isInvoiced)) return false;
      if (statusTab === 'invoiced' && (row.rowType !== 'dc' || !row.isInvoiced)) return false;
      if (statusTab === 'awaiting' && row.rowType !== 'awaiting') return false;
      if (partyFilter && (row.partyName || '') !== partyFilter) return false;
      if (productFilter && (row.productName || '') !== productFilter) return false;
      if (!q) return true;
      return (
        (row.dcNumber || '').toLowerCase().includes(q) ||
        (row.bprNo || '').toLowerCase().includes(q) ||
        (row.plNo || '').toLowerCase().includes(q) ||
        (row.partyName || '').toLowerCase().includes(q) ||
        (row.productName || '').toLowerCase().includes(q) ||
        (row.batchNumbers || '').toLowerCase().includes(q) ||
        (row.vehicleNo || '').toLowerCase().includes(q)
      );
    });
  }, [dateScopedRows, statusTab, partyFilter, productFilter, searchTerm]);

  const filteredDCs = useMemo(
    () => filteredRows.filter((r) => r.rowType === 'dc').map((r) => r.raw),
    [filteredRows]
  );

  const tableTotals = useMemo(
    () => filteredRows.reduce(
      (acc, row) => ({
        qty: acc.qty + (row.qty || 0),
        drums: acc.drums + (row.drums || 0)
      }),
      { qty: 0, drums: 0 }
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

  const toggleDeliveryStatus = (row) => {
    if (!row || row.rowType !== 'dc' || staff) return;
    const nextStatus = row.dispatchStatus === 'Delivered' ? 'Dispatched' : 'Delivered';
    const dc = row.raw;
    if (!guardEdit({ moduleKey: 'deliveryChallans', moduleLabel: 'Delivery Challan', record: dc, label: dc?.dcNo, path: '/dc' })) return;
    if (!saveLockedEdit('deliveryChallans', dc.id, { ...dc, deliveryStatus: nextStatus }, { moduleLabel: 'Delivery Challan', label: dc?.dcNo, path: '/dc' })) return;
    setViewRow((prev) => (prev && prev.id === row.id ? { ...prev, dispatchStatus: nextStatus, raw: { ...dc, deliveryStatus: nextStatus } } : prev));
  };

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Delivery Challans</h1>
          <p className="eway-header-sub">Generate transport dispatch delivery challans mapped to packing lists.</p>
        </div>
        <div className="eway-header-actions">
          <ExportButton
            data={filteredDCs}
            columns={[
              { label: 'Delivery Challan Number', key: 'dcNo' },
              { label: 'Customer', key: 'partyName' },
              { label: 'Product', key: 'productName' },
              { label: 'Qty (Net Kg)', key: 'qty', type: 'number', total: true },
              { label: 'Value (₹)', key: 'value', type: 'money', total: true },
              { label: 'Vehicle No', key: 'vehicleNo' }
            ]}
            filename="Delivery_Challans"
            title="Delivery Challans"
            groupBy="partyName"
            docType="DC"
          />
          {!staff && (
          <button type="button" className="btn btn-primary" onClick={() => setShowCreationLog(true)}>
            <List size={18} /> Delivery Challan Log ({dcList.length})
          </button>
          )}
          <button type="button" className="btn btn-primary" onClick={handleCreateNew}>
            <Plus size={18} /> Create New Delivery Challan
          </button>
        </div>
      </header>
      <DraftTray module="deliveryChallans" onOpen={(draft) => {
        const source = draft.sourceId
          ? (data.deliveryChallans || []).find((row) => String(row.id) === String(draft.sourceId) && !row.isDeleted) || null
          : null;
        setSelectedPL(null);
        setEditingDoc(source);
        setForm((prev) => ({ ...prev, ...(draft.payload || {}) }));
        setDraftId(draft.id);
        setIsModalOpen(true);
      }} />

      <DocCreationLogModal
        open={showCreationLog}
        onClose={() => setShowCreationLog(false)}
        title="Delivery Challan Log"
        rows={dcList}
        auditLogs={data.auditLogs}
        module="deliveryChallans"
        searchPlaceholder="Search by Delivery Challan Number, party, product, or done by..."
        getSearchText={(row) => `${row.dcNo || ''} ${row.partyName || ''} ${row.productName || ''} ${row.vehicleNo || ''}`}
        onEdit={(row) => {
          setShowCreationLog(false);
          handleEdit(row);
        }}
        onDelete={(row) => deleteDC(row.id)}
        columns={[
          { key: 'dcNo', label: 'Delivery Challan Number' },
          { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
          { key: 'partyName', label: 'Customer' },
          { key: 'productName', label: 'Product' },
          { key: 'qty', label: 'Qty (Kg)', render: (r) => `${formatQty(r.qty)} Kg` },
          {
            key: 'value',
            label: 'Value (₹)',
            render: (r) => formatMoney(r.value || 0, { grouped: true })
          },
          { key: 'vehicleNo', label: 'Vehicle No' }
        ]}
      />

      {/* 6 KPI Summary Cards */}
      <div className="dc-kpi-strip">
        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-total${statusTab === 'all' ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('all'); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <Layers size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total DC</span>
            <span className="eway-kpi-value">{kpiStats.totalDc}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-transit${statusTab === 'in_transit' ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('in_transit'); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <Truck size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">In Transit</span>
            <span className="eway-kpi-value">{kpiStats.inTransit}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-pending${statusTab === 'pending_invoice' ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('pending_invoice'); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <Clock size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Pending Invoice</span>
            <span className="eway-kpi-value">{kpiStats.pendingInvoice}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-generated${statusTab === 'invoiced' ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('invoiced'); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <CheckCircle2 size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Invoiced</span>
            <span className="eway-kpi-value">{kpiStats.invoiced}</span>
          </span>
        </button>

        <div className="pi-kpi-divider" aria-hidden="true" />

        <div className="eway-kpi-card pi-kpi-card tone-qty" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon">
            <Scale size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Quantity</span>
            <span className="eway-kpi-value">
              {formatQtyGrouped(kpiStats.totalQty) || '0.000'}{' '}
              <span style={{ fontSize: '0.82rem', fontWeight: 700 }}>Kg</span>
            </span>
          </span>
        </div>

        <div className="eway-kpi-card pi-kpi-card tone-drums" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon">
            <Database size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Drums</span>
            <span className="eway-kpi-value">{kpiStats.totalDrums.toLocaleString('en-IN')}</span>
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
            placeholder="Search DC No., BPR No., PL No., Party, Vehicle No...."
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

        <div className="eway-filter-select" style={{ flex: '0 0 155px', minWidth: '140px' }}>
          <SearchableSelect
            className="input-field"
            value={statusTab}
            onChange={(e) => { setStatusTab(e.target.value); setPage(1); }}
          >
            <option value="all">All Status</option>
            <option value="in_transit">In Transit</option>
            <option value="pending_invoice">Pending Invoice</option>
            <option value="invoiced">Invoiced</option>
            {kpiStats.awaitingCount > 0 && <option value="awaiting">Awaiting DC</option>}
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
      <div className="tab-bar" style={{ marginBottom: 0 }}>
        {[
          { id: 'all', label: `All (${dateScopedRows.length})` },
          { id: 'in_transit', label: `In Transit (${kpiStats.inTransit})` },
          { id: 'pending_invoice', label: `Pending Invoice (${kpiStats.pendingInvoice})` },
          { id: 'invoiced', label: `Invoiced (${kpiStats.invoiced})` },
          ...(kpiStats.awaitingCount > 0 ? [{ id: 'awaiting', label: `Awaiting DC (${kpiStats.awaitingCount})` }] : [])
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

      {/* Main Delivery Challans Table Card */}
      <div className="eway-table-card">
        <h2 className="eway-table-title">Delivery Challans</h2>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th style={{ textAlign: 'center' }}>SR.<br />NO.</th>
                <th>DC NUMBER</th>
                <th>DC DATE</th>
                <th>BPR NUMBER</th>
                <th>PL NUMBER(S)</th>
                <th>PARTY / CUSTOMER</th>
                <th>PRODUCT</th>
                <th>BATCH NUMBER(S)</th>
                <th style={{ textAlign: 'right' }}>QTY<br />(Kg)</th>
                <th style={{ textAlign: 'center' }}>DRUMS</th>
                <th>VEHICLE NO.</th>
                <th style={{ textAlign: 'center' }}>STATUS</th>
                <th style={{ textAlign: 'center' }}>INVOICE<br />STATUS</th>
                <th style={{ textAlign: 'center' }}>ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {paginatedRows.length === 0 ? (
                <tr>
                  <td colSpan="14" style={{ padding: '2.25rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    {statusTab === 'awaiting' ? 'No packing lists awaiting dispatch.' : 'No Delivery Challan records found.'}
                  </td>
                </tr>
              ) : (
                <>
                  {paginatedRows.map((row, idx) => {
                    const srNo = (pageSafe - 1) * pageSize + idx + 1;
                    const isAwaiting = row.rowType === 'awaiting';
                    const isDelivered = row.dispatchStatus === 'Delivered';
                    return (
                      <tr key={row.id}>
                        <td style={{ textAlign: 'center', fontWeight: 600 }}>{srNo}</td>
                        <td>
                          {isAwaiting ? (
                            <span style={{ color: 'var(--text-muted)' }}>—</span>
                          ) : (
                            <button
                              type="button"
                              className="eway-doc-link"
                              onClick={() => setViewRow(row)}
                              title="View Delivery Challan Summary"
                            >
                              {row.dcNumber}
                            </button>
                          )}
                        </td>
                        <td>{formatDashDate(row.date)}</td>
                        <td>{row.bprNo}</td>
                        <td>{row.plNo}</td>
                        <td className="eway-wrap-cell" style={{ fontWeight: 600 }}>{row.partyName}</td>
                        <td className="eway-wrap-cell">{row.productName}</td>
                        <td className="eway-wrap-cell" style={{ minWidth: '100px' }}>{row.batchNumbers}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                          {row.qty != null ? formatQty(row.qty) : '—'}
                        </td>
                        <td style={{ textAlign: 'center', fontWeight: 600 }}>{row.drums || '—'}</td>
                        <td>{row.vehicleNo || '—'}</td>
                        <td style={{ textAlign: 'center' }}>
                          {isAwaiting ? (
                            <span className="eway-status-pill is-pending">
                              <Clock size={13} /> Awaiting DC
                            </span>
                          ) : (
                            <span className={`eway-status-pill ${isDelivered ? 'is-generated' : 'is-dispatched'}`}>
                              {isDelivered ? <CheckCircle2 size={13} /> : <Truck size={13} />}
                              {row.dispatchStatus}
                            </span>
                          )}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <span className={`eway-status-pill ${row.isInvoiced ? 'is-generated' : 'is-pending'}`}>
                            {row.isInvoiced ? <CheckCircle2 size={13} /> : <Clock size={13} />}
                            {row.invoiceStatus}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          {isAwaiting ? (
                            <button
                              type="button"
                              className="btn btn-primary"
                              style={{ padding: '0.28rem 0.7rem', fontSize: '0.76rem' }}
                              onClick={() => handleCreate(row.raw)}
                            >
                              Generate DC
                            </button>
                          ) : (
                            <div className="eway-row-actions">
                              <button
                                type="button"
                                className="eway-action-btn"
                                title="View Delivery Challan Details"
                                aria-label="View Delivery Challan Details"
                                onClick={() => setViewRow(row)}
                              >
                                <Eye size={15} />
                              </button>
                              {!staff && (
                                <button
                                  type="button"
                                  className="eway-action-btn"
                                  title="Preview / Print PDF"
                                  aria-label="Preview / Print PDF"
                                  onClick={() => viewPDF('DC', row.raw)}
                                >
                                  <Printer size={15} />
                                </button>
                              )}
                              <button
                                type="button"
                                className="eway-action-btn is-pdf"
                                title="Download PDF"
                                aria-label="Download PDF"
                                onClick={() => downloadDocumentPdf('DC', row.raw, 'Delivery Challan')}
                              >
                                <FileText size={15} />
                              </button>
                              {!staff && (
                                <button
                                  type="button"
                                  className="eway-action-btn"
                                  title="Edit Delivery Challan"
                                  aria-label="Edit Delivery Challan"
                                  onClick={() => handleEdit(row.raw)}
                                >
                                  <Pencil size={14} />
                                </button>
                              )}
                              {!staff && (
                                <button
                                  type="button"
                                  className="eway-action-btn"
                                  title={row.raw?.status === 'On Hold' ? 'Release Hold' : 'Put On Hold'}
                                  aria-label={row.raw?.status === 'On Hold' ? 'Release Hold' : 'Put On Hold'}
                                  onClick={() => toggleHoldDC(row.raw)}
                                  style={row.raw?.status === 'On Hold' ? { color: '#15803d', background: '#f0fdf4' } : { color: '#b45309' }}
                                >
                                  <PauseCircle size={14} />
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="eway-total-row">
                    <td colSpan="8">Total</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {formatQtyGrouped(tableTotals.qty) || '0.000'}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      {tableTotals.drums.toLocaleString('en-IN')}
                    </td>
                    <td colSpan="4" />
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
        title="On Hold / Long Pending Delivery Challans"
        docNoLabel="DC No."
        items={allRows.map((row) => ({
          id: row.id,
          raw: row.raw,
          docNo: row.dcNumber || row.bprNo,
          batchNo: row.batchNumbers === '—' ? '' : (row.batchNumbers || ''),
          customer: row.partyName,
          productName: row.productName,
          quantity: row.netQty ?? row.qty ?? '',
          date: row.date || row.day || '',
          holdSince: row.raw?.holdSince || row.date || row.day || '',
          holdReason: row.raw?.holdReason || row.raw?.remarks || '',
          status: row.raw?.status === 'On Hold' ? 'On Hold' : (row.invoiceStatus === 'Invoiced' ? 'Completed' : 'Pending')
        }))}
        onView={(item) => item.raw && setViewRow(item)}
        onEdit={!staff ? (item) => {
          if (item.raw) handleEdit(item.raw);
        } : undefined}
        onResume={(item) => {
          if (item.raw) toggleHoldDC(item.raw);
        }}
        onDelete={!staff ? (item) => {
          if (item.raw) deleteDC(item.raw.id);
        } : undefined}
      />

      <HoldReasonModal
        open={Boolean(holdTarget)}
        docLabel={holdTarget?.dcNo || 'Delivery Challan'}
        initialReason={holdTarget?.holdReason || holdTarget?.remarks || ''}
        onClose={() => setHoldTarget(null)}
        onConfirm={confirmHoldDC}
      />

      {/* View Delivery Challan Summary Modal */}
      {viewRow && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: '680px', maxWidth: '95%' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', gap: '1rem' }}>
              <h2 style={{ margin: 0 }}>{viewRow.dcNumber}</h2>
              <button type="button" className="btn" onClick={() => setViewRow(null)}>
                <X size={15} /> Close
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
              <div>
                <label>DC Date</label>
                <div style={{ fontWeight: 600 }}>{formatDashDate(viewRow.date)}</div>
              </div>
              <div>
                <label>BPR Number</label>
                <div style={{ fontWeight: 600 }}>{viewRow.bprNo}</div>
              </div>
              <div>
                <label>PL Number(s)</label>
                <div style={{ fontWeight: 600 }}>{viewRow.plNo}</div>
              </div>
              <div>
                <label>Party / Customer</label>
                <div style={{ fontWeight: 600 }}>{viewRow.partyName}</div>
              </div>
              <div>
                <label>Product</label>
                <div style={{ fontWeight: 600 }}>{viewRow.productName}</div>
              </div>
              <div>
                <label>Batch Number(s)</label>
                <div style={{ fontWeight: 600 }}>{viewRow.batchNumbers}</div>
              </div>
              <div>
                <label>Qty (Kg)</label>
                <div style={{ fontWeight: 600 }}>{viewRow.qty != null ? `${formatQty(viewRow.qty)} Kg` : '—'}</div>
              </div>
              <div>
                <label>Drums</label>
                <div style={{ fontWeight: 600 }}>{viewRow.drums || '—'}</div>
              </div>
              <div>
                <label>Vehicle No.</label>
                <div style={{ fontWeight: 600 }}>{viewRow.vehicleNo || '—'}</div>
              </div>
              <div>
                <label>Dispatch Status</label>
                <div>
                  <span className={`eway-status-pill ${viewRow.dispatchStatus === 'Delivered' ? 'is-generated' : 'is-dispatched'}`}>
                    {viewRow.dispatchStatus === 'Delivered' ? <CheckCircle2 size={13} /> : <Truck size={13} />}
                    {viewRow.dispatchStatus}
                  </span>
                </div>
              </div>
              <div>
                <label>Invoice Status</label>
                <div>
                  <span className={`eway-status-pill ${viewRow.isInvoiced ? 'is-generated' : 'is-pending'}`}>
                    {viewRow.isInvoiced ? <CheckCircle2 size={13} /> : <Clock size={13} />}
                    {viewRow.invoiceStatus}
                  </span>
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                {!staff && (
                  <button type="button" className="btn" onClick={() => toggleDeliveryStatus(viewRow)}>
                    {viewRow.dispatchStatus === 'Delivered' ? <Truck size={14} /> : <CheckCircle2 size={14} />}
                    Mark as {viewRow.dispatchStatus === 'Delivered' ? 'Dispatched' : 'Delivered'}
                  </button>
                )}
                {!staff && (
                  <button
                    type="button"
                    className="btn"
                    style={{ color: '#dc2626', borderColor: '#fecaca' }}
                    onClick={() => {
                      const id = viewRow.raw.id;
                      setViewRow(null);
                      deleteDC(id);
                    }}
                  >
                    <Trash2 size={14} /> Delete
                  </button>
                )}
              </div>
              <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap' }}>
                <button type="button" className="btn" onClick={() => downloadDocumentExcel('DC', viewRow.raw, 'Delivery Challan')}>
                  <FileSpreadsheet size={15} color="#9b62c4" /> Excel
                </button>
                <button type="button" className="btn" onClick={() => downloadDocumentWord('DC', viewRow.raw, 'Delivery Challan')}>
                  <FileText size={15} color="#3b82f6" /> Word
                </button>
                <button type="button" className="btn" onClick={() => downloadDocumentPdf('DC', viewRow.raw, 'Delivery Challan')}>
                  <FileText size={15} color="#dc2626" /> PDF
                </button>
                {!staff && (
                  <button type="button" className="btn" onClick={() => viewPDF('DC', viewRow.raw)}>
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
        </div>
      )}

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
                  {editingDoc ? 'Modify Delivery Challan' : 'Create Delivery Challan'}
                </h2>
              </div>
              <div className="erp-doc-badge">
                <span>DC No. :</span>
                <span className="erp-doc-value">{form.dcNo || '—'}</span>
              </div>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <FileText size={14} /> 1. Challan &amp; Customer Details
                  </span>
                </div>

                <div className="erp-grid-4" style={{ marginBottom: '0.85rem' }}>
                  <div className="erp-field">
                    <label>Delivery Challan No</label>
                    <input type="text" className="input-field" value={form.dcNo} onChange={e => setForm({...form, dcNo: e.target.value})} style={{ color: 'var(--accent-primary)', fontWeight: 700 }} />
                  </div>
                  <div className="erp-field">
                    <label>Delivery Challan Date *</label>
                    <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Supplier Document No</label>
                    <input type="text" className="input-field" value={form.partyDocNo} onChange={e => setForm({...form, partyDocNo: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Supplier Doc Date</label>
                    <DateField className="input-field" value={form.partyDocDate} onChange={e => setForm({...form, partyDocDate: e.target.value})} />
                  </div>
                </div>

                {availableProducts.length > 1 && (
                  <div style={{ marginBottom: '0.85rem', background: '#faf7ff', padding: '0.85rem 1rem', borderRadius: '10px', border: '1px solid #e9d5ff' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                      <div>
                        <label style={{ display: 'block', fontWeight: 700, fontSize: '0.85rem', color: '#5b1c85', margin: 0 }}>
                          Dispatch Selection ({form.selectedProducts?.length || 0} of {availableProducts.length} Product{(form.selectedProducts?.length || 0) !== 1 ? 's' : ''} Selected)
                        </label>
                        <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                          {form.selectedProducts?.length === availableProducts.length
                            ? `✓ ${availableProducts.length} Products Selected — Combined Delivery Challan`
                            : `✓ 1 Product Selected — Single Product Delivery Challan (${form.selectedProducts?.[0] || '1 product'})`}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn"
                          style={{
                            padding: '0.28rem 0.65rem',
                            fontSize: '0.76rem',
                            background: (form.selectedProducts || []).length === availableProducts.length ? '#5b1c85' : '#fff',
                            color: (form.selectedProducts || []).length === availableProducts.length ? '#fff' : '#5b1c85',
                            border: '1px solid #5b1c85',
                            fontWeight: 600
                          }}
                          onClick={selectAllProducts}
                        >
                          Dispatch All ({availableProducts.length} Products)
                        </button>
                        {availableProducts.map((p, pIdx) => {
                          const isOnlyThis = (form.selectedProducts || []).length === 1 && (form.selectedProducts || [])[0]?.trim().toLowerCase() === p.prodName.trim().toLowerCase();
                          return (
                            <button
                              key={p.prodName}
                              type="button"
                              className="btn"
                              style={{
                                padding: '0.28rem 0.65rem',
                                fontSize: '0.76rem',
                                background: isOnlyThis ? '#5b1c85' : '#fff',
                                color: isOnlyThis ? '#fff' : 'var(--text-main)',
                                border: '1px solid var(--border-color)',
                                fontWeight: 600
                              }}
                              onClick={() => selectSingleProduct(p.prodName)}
                            >
                              Product {pIdx + 1} Only
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.6rem' }}>
                      {availableProducts.map((p, idx) => {
                        const checked = (form.selectedProducts || []).some(n => n.trim().toLowerCase() === p.prodName.trim().toLowerCase());
                        return (
                          <label
                            key={p.prodName}
                            style={{
                              display: 'flex', alignItems: 'center', gap: '0.65rem', padding: '0.65rem 0.85rem',
                              background: checked ? '#fff' : '#f9fafb',
                              border: `1.5px solid ${checked ? '#7c3aed' : '#e5e7eb'}`,
                              borderRadius: '8px', cursor: 'pointer', fontSize: '0.82rem'
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleProductSelection(p.prodName)}
                              style={{ width: '16px', height: '16px', accentColor: '#5b1c85' }}
                            />
                            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 700, fontSize: '0.73rem', color: '#5b1c85' }}>Product {idx + 1}</span>
                                <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.prodName}</span>
                              </div>
                              <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '0.1rem' }}>
                                {formatQty(p.qty)} Kg · {p.drums || 0} drum{(p.drums || 0) !== 1 ? 's' : ''}
                              </span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="erp-grid-4">
                  <DcPartyBoxes form={form} setForm={setForm} parties={data.parties} />
                </div>
              </div>

              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <Package size={14} /> 2. Product, Drums &amp; Dispatch Details
                  </span>
                </div>

                <div className="erp-grid-5" style={{ marginBottom: '0.75rem' }}>
                  <div className="erp-field">
                    <label>Product Name</label>
                    <input type="text" className="input-field" readOnly={!!activeMR} value={form.productName} onChange={e => setForm({...form, productName: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Received Qty (Kg) *</label>
                    <QtyDecimalInput required value={form.qty} onChange={(qty) => setForm({ ...form, qty })} />
                  </div>
                  <div className="erp-field">
                    <label>Total Drums *</label>
                    <input
                      type="number"
                      className="input-field"
                      disabled
                      readOnly
                      value={form.totalDrums}
                      style={{ backgroundColor: '#f1f5f9', cursor: 'not-allowed', fontWeight: 700 }}
                    />
                  </div>
                  <div className="erp-field">
                    <label>Party Empty Drums</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      className="input-field"
                      placeholder="0"
                      value={form.emptyDrums === 0 || form.emptyDrums === '' || form.emptyDrums == null ? '' : form.emptyDrums}
                      onChange={e => setForm({ ...form, emptyDrums: e.target.value === '' ? '' : (parseInt(e.target.value, 10) || 0), manualEmptyDrums: true })}
                    />
                  </div>
                  <div className="erp-field">
                    <label>Value of Goods (₹)</label>
                    <MoneyDecimalInput allowEmpty placeholder="From Material Receipt" value={form.value} onChange={(v) => setForm({ ...form, value: v })} />
                  </div>
                </div>

                <div className="erp-grid-5">
                  <div className="erp-field">
                    <label>Vehicle No</label>
                    <input type="text" className="input-field" placeholder="e.g. GJ-01-XX-0000" value={form.vehicleNo} onChange={e => setForm({...form, vehicleNo: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Transporter Name</label>
                    <input type="text" className="input-field" placeholder="e.g. ABC Logistics" value={form.transporterName || ''} onChange={e => setForm({...form, transporterName: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Driver Name</label>
                    <input type="text" className="input-field" placeholder="e.g. Ramesh Kumar" value={form.driverName || ''} onChange={e => setForm({...form, driverName: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Driver's Contact</label>
                    <input type="text" className="input-field" placeholder="e.g. 98765 43210" value={form.driverContact || ''} onChange={e => setForm({...form, driverContact: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Dispatch Status</label>
                    <SearchableSelect
                      className="input-field"
                      value={form.deliveryStatus || 'Dispatched'}
                      onChange={e => setForm({ ...form, deliveryStatus: e.target.value })}
                    >
                      <option value="Dispatched">Dispatched (In Transit)</option>
                      <option value="Delivered">Delivered</option>
                    </SearchableSelect>
                  </div>
                </div>
              </div>

              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <Truck size={14} /> 3. Delivery Notes &amp; Remarks
                  </span>
                </div>
                {(() => {
                  const productsForNotes = (form.selectedProducts || []).length > 0
                    ? form.selectedProducts
                    : availableProducts.map(p => p.prodName);
                  if (productsForNotes.length > 1) {
                    return (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '0.85rem' }}>
                        {productsForNotes.map((pName, pIdx) => {
                          const prodNote = (form.productDeliveryNotes && form.productDeliveryNotes[pName] !== undefined)
                            ? form.productDeliveryNotes[pName]
                            : (form.deliveryNotes ?? form.termsAndConditions ?? '');
                          return (
                            <div key={pName || pIdx} className="erp-field" style={{ border: '1px solid #e5e7eb', borderRadius: '8px', padding: '0.7rem', background: '#faf7ff' }}>
                              <label style={{ fontWeight: 700, color: '#5b1c85', marginBottom: '0.35rem' }}>
                                Product {pIdx + 1}: {pName}
                              </label>
                              {(data.dcDeliveryNotes || []).length > 0 && (
                                <SearchableSelect
                                  className="input-field"
                                  value=""
                                  onChange={(e) => {
                                    const picked = e.target.value;
                                    if (picked) {
                                      setForm(prev => ({
                                        ...prev,
                                        productDeliveryNotes: {
                                          ...(prev.productDeliveryNotes || {}),
                                          [pName]: picked
                                        },
                                        deliveryNotes: prev.deliveryNotes || picked,
                                        termsAndConditions: prev.termsAndConditions || picked
                                      }));
                                    }
                                  }}
                                  placeholder="Pick from master…"
                                  style={{ marginBottom: '0.45rem' }}
                                >
                                  <option value="">Pick from master…</option>
                                  {(data.dcDeliveryNotes || []).map((n, idx) => (
                                    <option key={idx} value={n}>{n}</option>
                                  ))}
                                </SearchableSelect>
                              )}
                              <textarea
                                className="input-field"
                                rows="2"
                                placeholder={`This text prints on the Delivery Challan for ${pName}`}
                                value={prodNote}
                                onChange={e => {
                                  const val = e.target.value;
                                  setForm(prev => ({
                                    ...prev,
                                    productDeliveryNotes: {
                                      ...(prev.productDeliveryNotes || {}),
                                      [pName]: val
                                    },
                                    deliveryNotes: val || prev.deliveryNotes,
                                    termsAndConditions: val || prev.termsAndConditions
                                  }));
                                }}
                              />
                            </div>
                          );
                        })}
                      </div>
                    );
                  }
                  return (
                    <div className="erp-field">
                      {(data.dcDeliveryNotes || []).length > 0 && (
                        <SearchableSelect
                          className="input-field"
                          value=""
                          onChange={(e) => {
                            const picked = e.target.value;
                            if (picked) {
                              const singleProd = productsForNotes[0];
                              setForm(prev => ({
                                ...prev,
                                deliveryNotes: picked,
                                termsAndConditions: picked,
                                productDeliveryNotes: singleProd ? { ...(prev.productDeliveryNotes || {}), [singleProd]: picked } : (prev.productDeliveryNotes || {})
                              }));
                            }
                          }}
                          placeholder="Pick from master…"
                          style={{ marginBottom: '0.5rem' }}
                        >
                          <option value="">Pick from master…</option>
                          {(data.dcDeliveryNotes || []).map((n, idx) => (
                            <option key={idx} value={n}>{n}</option>
                          ))}
                        </SearchableSelect>
                      )}
                      <textarea
                        className="input-field"
                        rows="2"
                        placeholder="This text prints on the Delivery Challan"
                        value={form.deliveryNotes ?? form.termsAndConditions ?? ''}
                        onChange={e => {
                          const val = e.target.value;
                          const singleProd = productsForNotes[0];
                          setForm(prev => ({
                            ...prev,
                            deliveryNotes: val,
                            termsAndConditions: val,
                            productDeliveryNotes: singleProd ? { ...(prev.productDeliveryNotes || {}), [singleProd]: val } : (prev.productDeliveryNotes || {})
                          }));
                        }}
                      />
                    </div>
                  );
                })()}
              </div>

              <div className="erp-form-actions">
                <button type="button" className="btn" onClick={() => { setDraftId(null); setIsModalOpen(false); }}>Cancel</button>
                <SaveDraftButton
                  module="deliveryChallans"
                  title={form.partyName || form.dcNo || 'Delivery Challan'}
                  payload={form}
                  draftId={draftId}
                  sourceId={editingDoc?.id || ''}
                  onSaved={() => { setDraftId(null); setIsModalOpen(false); }}
                />
                <button type="submit" className="btn erp-primary-btn">
                  {editingDoc ? 'Update Delivery Challan' : 'Save & Generate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default DeliveryChallan;

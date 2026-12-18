import { formatQty, formatQtyGrouped, toNumber } from '../utils/numberFormat';
import QtyDecimalInput from '../components/QtyDecimalInput';
import { packingBatchIdentity, packingBatchLumpKey } from '../utils/packingListHtml';
import React, { Fragment, useState, useEffect, useMemo, useRef } from 'react';
import { parseOptionalNumber } from '../utils/numberInput';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { generateDocNumber } from '../utils/numbering';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Eye,
  FileSpreadsheet,
  FileText,
  Hourglass,
  Layers,
  List,
  Package,
  Pencil,
  Plus,
  Printer,
  RotateCw,
  Scale,
  Search,
  Settings,
  Trash2
} from 'lucide-react';
import { viewPDF } from '../utils/pdfExport';
import { downloadDocumentPdf, downloadDocumentWord } from '../utils/documentFileExport';
import ExportButton from '../components/ExportButton';
import DocCreationLogModal from '../components/DocCreationLogModal';
import SearchableSelect from '../components/SearchableSelect';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import DateField from '../components/DateField';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { formatDate, getDefaultFiscalYearRange, newestFirst } from '../utils/dateUtils';
import { keepStaffWindow } from '../utils/staffDataWindow';
import { useIsStaff } from '../hooks/useIsStaff';
import {
  getReceiptProductLabel,
  getReceiptProductSummaries,
  getReceiptProductNames,
  receiptProductOptions,
  findReceiptDoc,
  getPLDefaultSelectedProducts,
  getProductsNeedingPL,
  buildPLFieldsFromProducts,
  plBatchRowKey,
  getPLDisplayProductLabel,
  buildPLBatchesFromMR,
  countPackingDrums,
  getProductBatches,
  isLinerPackingRow,
  packingRowStaysWithAnchor,
  plRowMicron
} from '../utils/receiptProducts';

const isUmaDrumName = (value) => /^(new uma drum|uma new drum)$/i.test(String(value || '').trim());
const isPartyEmptyDrumName = (value) => /^party\s*empty\s*drums?$/i.test(String(value || '').trim());
const isLinerName = (value) => /^liners?$/i.test(String(value || '').trim());
const isSpecialDrumName = (value) => isUmaDrumName(value) || isPartyEmptyDrumName(value) || isLinerName(value);

const rowAnchorBatch = (row) => {
  const anchor = String(row?.anchorBatch || '').trim();
  if (anchor && anchor !== '—') return anchor;
  if (row?.umaNewDrum || row?.partyEmptyDrum || row?.liner || isSpecialDrumName(row?.batchNo)) return '';
  return String(row?.batchNo || '').trim();
};

const PL_DEFAULT_RANGE = getDefaultFiscalYearRange();

const toPlIsoDay = (value) => {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const dmyMatch = text.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (dmyMatch) return `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
  return '';
};

const inPlDateRange = (day, from, to) => {
  if (!day) return true;
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
};

const PackingList = () => {
  const { data, updateData, updateItem, incrementSerial, deleteItemSoftly, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [statusTab, setStatusTab] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showBatchDetails, setShowBatchDetails] = useState(true);
  const [groupByParty, setGroupByParty] = useState(false);
  const [fromDate, setFromDate] = useState(PL_DEFAULT_RANGE.from);
  const [toDate, setToDate] = useState(PL_DEFAULT_RANGE.to);
  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [showCreationLog, setShowCreationLog] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingPL, setEditingPL] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [selectedBPR, setSelectedBPR] = useState(null);

  const [form, setForm] = useState({
    plNo: '',
    date: new Date().toISOString().split('T')[0],
    partyName: '',
    receiptNo: '',
    selectedProducts: [],
    productName: '',
    productSummaries: [],
    totalWeight: 0,
    totalDrums: 0,
    sievingLumps: '',
    productSievingLumps: {},
    batchSievingLumps: {},
    batchPartyEmptyDrums: {},
    batches: []
  });

  const activeMR = useMemo(() => {
    const receiptId = editingPL?.receiptId || selectedBPR?.receiptId;
    return receiptId ? (data.materialReceipts || []).find(m => m.id === receiptId) : null;
  }, [editingPL, selectedBPR, data.materialReceipts]);

  const prodOpts = activeMR ? receiptProductOptions(activeMR, data) : {};
  const productNames = activeMR ? getReceiptProductNames(activeMR, prodOpts) : [];
  const availableProducts = activeMR
    ? getReceiptProductSummaries(activeMR, prodOpts).filter(p => p.batchCount > 0 || p.qty > 0)
    : [];
  const allBatchPoolRef = useRef([]);

  const parseWt = (v) => (v === '' || v === undefined || v === null ? 0 : parseFloat(v) || 0);
  const normProd = (s) => (s || '').trim().toLowerCase();
  const isFilledPlRow = (r) => {
    if (!r) return false;
    const hasWeight = parseWt(r.gross) > 0 || parseWt(r.tare) > 0 || parseWt(r.net) > 0;
    const hasId = String(r.batchNo || '').trim() || String(r.drumNo ?? '').trim();
    return hasWeight || !!hasId;
  };

  // Always show a separate batch block (+ Add Row) for every MR product
  const displayProducts = useMemo(() => {
    if (availableProducts.length) return availableProducts.map((p) => p.prodName);
    if (productNames.length) return productNames;
    const fromRows = [...new Set((form.batches || []).map(r => r.productName).filter(Boolean))];
    if (fromRows.length) return fromRows;
    if ((form.selectedProducts || []).length) return form.selectedProducts;
    if (form.productName) {
      return form.productName.includes(',')
        ? form.productName.split(',').map((s) => s.trim()).filter(Boolean)
        : [form.productName];
    }
    return [''];
  }, [availableProducts, productNames, form.batches, form.selectedProducts, form.productName]);

  const formInitKey = editingPL?.id || selectedBPR?.id || (isModalOpen && !editingPL && !selectedBPR ? 'manual' : '');

  const batchLumpKeyFor = (row) => packingBatchLumpKey(
    row?.productName,
    plRowMicron(row, activeMR),
    packingBatchIdentity(row)
  );

  const migrateBatchLumps = (doc, batches) => {
    const existing = doc?.batchSievingLumps;
    if (existing && typeof existing === 'object' && Object.keys(existing).length) return { ...existing };
    const stored = {};
    const groups = [];
    const seen = new Set();
    (batches || []).forEach((row) => {
      const key = batchLumpKeyFor(row);
      if (seen.has(key)) return;
      seen.add(key);
      groups.push({ product: row.productName || '', key });
    });
    const map = doc?.productSievingLumps && typeof doc.productSievingLumps === 'object'
      ? doc.productSievingLumps
      : null;
    const used = new Set();
    if (map) {
      groups.forEach(({ product, key }) => {
        const prodKey = normProd(product);
        if (!prodKey || used.has(prodKey)) return;
        const hit = Object.entries(map).find(([name, value]) => (
          normProd(name) === prodKey && value !== null && typeof value !== 'object'
        ));
        if (!hit) return;
        used.add(prodKey);
        stored[key] = hit[1];
      });
    }
    if (!Object.keys(stored).length && groups.length && doc?.sievingLumps !== '' && doc?.sievingLumps != null) {
      stored[groups[0].key] = doc.sievingLumps;
    }
    return stored;
  };

  const handleBatchLumpsChange = (productName, micron, batchNo, val) => {
    setForm((prev) => {
      const key = packingBatchLumpKey(productName, micron, batchNo);
      const batchSievingLumps = { ...(prev.batchSievingLumps || {}), [key]: val };
      const totalLumps = Object.values(batchSievingLumps).reduce((sum, value) => sum + parseWt(value), 0);
      return {
        ...prev,
        batchSievingLumps,
        sievingLumps: totalLumps || ''
      };
    });
  };

  const handleBatchEmptyDrumsChange = (productName, micron, batchNo, val) => {
    setForm((prev) => {
      const key = packingBatchLumpKey(productName, micron, batchNo);
      return {
        ...prev,
        batchPartyEmptyDrums: { ...(prev.batchPartyEmptyDrums || {}), [key]: val }
      };
    });
  };

  useEffect(() => {
    if (!isModalOpen || draftId) return;

    if (editingPL) {
      const mr = (data.materialReceipts || []).find(m => m.id === editingPL.receiptId);
      const opts = mr ? receiptProductOptions(mr, data) : {};
      const allRows = mr
        ? buildPLBatchesFromMR(data, mr, opts, null)
        : (editingPL.batches || []);
      allBatchPoolRef.current = allRows;
      const selected = editingPL.selectedProducts?.length
        ? editingPL.selectedProducts
        : (editingPL.productName
          ? editingPL.productName.split(',').map((s) => s.trim()).filter(Boolean)
          : []);
      const fields = mr
        ? buildPLFieldsFromProducts(mr, allRows, selected, opts, editingPL.batches || [], editingPL.productSievingLumps || {}, editingPL.omittedBatchKeys || [])
        : {
            selectedProducts: selected,
            productName: editingPL.productName || '',
            productSummaries: editingPL.productSummaries || [],
            batches: (allRows || []).filter(isFilledPlRow),
            productSievingLumps: editingPL.productSievingLumps || {},
            sievingLumps: editingPL.sievingLumps ?? '',
            totalDrums: countPackingDrums(editingPL.batches)
          };
      const batches = (fields.batches || []).filter(isFilledPlRow);
      setForm({
        ...editingPL,
        partyName: editingPL.partyName || mr?.partyName || '',
        receiptNo: editingPL.receiptNo || mr?.receiptNo || '',
        sievingLumps: editingPL.sievingLumps ?? editingPL.sievingLumpsNet ?? fields.sievingLumps,
        ...fields,
        batches,
        batchSievingLumps: migrateBatchLumps(editingPL, batches),
        batchPartyEmptyDrums: { ...(editingPL.batchPartyEmptyDrums || {}) }
      });
      return;
    }

    if (selectedBPR && activeMR) {
      const plSerial = data.settings?.serials?.PL || 1;
      const docNo = generateDocNumber('PL', plSerial, new Date());
      const preferred = selectedBPR.productName || '';
      const selected = getPLDefaultSelectedProducts(activeMR, data.packingLists, prodOpts, preferred);
      const allRows = buildPLBatchesFromMR(data, activeMR, prodOpts);
      allBatchPoolRef.current = allRows;
      const lumpMap = { ...(selectedBPR.productSievingLumps || {}) };
      if (!Object.keys(lumpMap).length && selected.length === 1 && (selectedBPR.lumpsNetWeight || selectedBPR.lumpsNet)) {
        lumpMap[selected[0]] = selectedBPR.lumpsNetWeight || selectedBPR.lumpsNet;
      }
      const fields = buildPLFieldsFromProducts(activeMR, allRows, selected, prodOpts, [], lumpMap);
      const batches = (fields.batches || []).filter(isFilledPlRow);
      setForm({
        plNo: docNo,
        date: new Date().toISOString().split('T')[0],
        partyName: activeMR.partyName || selectedBPR.partyName || '',
        receiptNo: activeMR.receiptNo || '',
        totalWeight: 0,
        ...fields,
        batches,
        batchSievingLumps: migrateBatchLumps(fields, batches),
        batchPartyEmptyDrums: {}
      });
    }
  }, [formInitKey, isModalOpen, draftId]);

  const applyProductSelection = (nextSelected, prevForm) => {
    if (!activeMR) return prevForm;
    const pool = allBatchPoolRef.current.length
      ? allBatchPoolRef.current
      : buildPLBatchesFromMR(data, activeMR, prodOpts);
    const fields = buildPLFieldsFromProducts(
      activeMR,
      pool,
      nextSelected,
      prodOpts,
      prevForm.batches || [],
      prevForm.productSievingLumps || {},
      prevForm.omittedBatchKeys || []
    );
    return { ...prevForm, ...fields };
  };

  const selectAllProducts = () => {
    const allNames = availableProducts.map((p) => p.prodName);
    setForm((prev) => applyProductSelection(allNames, prev));
  };

  const selectSingleProduct = (prodName) => {
    setForm((prev) => applyProductSelection([prodName], prev));
  };

  const toggleProductSelection = (prodName) => {
    setForm((prev) => {
      const current = prev.selectedProducts || [];
      const isSelected = current.some((p) => normProd(p) === normProd(prodName));
      let next;
      if (isSelected) {
        next = current.filter((p) => normProd(p) !== normProd(prodName));
        if (next.length === 0) next = [prodName];
      } else {
        next = [...current, prodName];
      }
      return applyProductSelection(next, prev);
    });
  };

  const grandTotal = useMemo(() => {
    const fromBatches = (form.batches || []).reduce((acc, b) => {
      const net = b.net !== '' && b.net !== undefined ? parseWt(b.net) : Math.max(0, parseWt(b.gross) - parseWt(b.tare));
      return {
        gross: acc.gross + parseWt(b.gross),
        tare: acc.tare + parseWt(b.tare),
        net: acc.net + net,
        drums: acc.drums + 1
      };
    }, { gross: 0, tare: 0, net: 0, drums: 0 });
    const seenLumps = new Set();
    let lumps = 0;
    const batchMap = form.batchSievingLumps || {};
    if (Object.keys(batchMap).length) {
      (form.batches || []).forEach((row) => {
        const key = batchLumpKeyFor(row);
        if (seenLumps.has(key)) return;
        seenLumps.add(key);
        lumps += parseWt(batchMap[key]);
      });
    } else if (form.productSievingLumps && Object.keys(form.productSievingLumps).length > 0) {
      lumps = Object.values(form.productSievingLumps).reduce((acc, v) => acc + parseWt(v), 0);
    } else {
      lumps = parseWt(form.sievingLumps);
    }
    return { ...fromBatches, lumps, net: fromBatches.net + lumps };
  }, [form.batches, form.sievingLumps, form.productSievingLumps, form.batchSievingLumps, activeMR]);

  useEffect(() => {
    setForm(prev => ({ ...prev, totalDrums: countPackingDrums(prev.batches), totalWeight: grandTotal.net }));
  }, [grandTotal.net, form.batches.length]);

  const handleCellChange = (idx, field, val) => {
    setForm(prev => {
      const list = [...prev.batches];
      const item = { ...list[idx] };
      if (field === 'batchNo' || field === 'drumNo' || field === 'productName') {
        item[field] = val;
      } else {
        item[field] = parseOptionalNumber(val);
        if (field === 'gross' || field === 'tare') {
          const g = parseWt(item.gross);
          const t = parseWt(item.tare);
          item.net = (item.gross === '' || item.tare === '') ? '' : Math.max(0, g - t);
        }
      }
      list[idx] = item;
      return { ...prev, batches: list };
    });
  };

  const addCustomRow = (productName = '', batchNo = '', psdReq = '') => {
    const prod = (productName || '').includes(',')
      ? productNames[0] || productName
      : (productName || productNames[0] || form.productName || '');
    setForm(prev => {
      const prodRows = prev.batches.filter(b => normProd(b.productName || prod) === normProd(prod));
      const requested = String(batchNo || '').trim();
      const requestedPsd = String(psdReq || '').trim();
      const scoped = requestedPsd
        ? prodRows.filter((b) => {
          const rowPsd = plRowMicron(b, activeMR);
          return !rowPsd || normProd(rowPsd) === normProd(requestedPsd);
        })
        : prodRows;
      const lastBatch = [...scoped].reverse().find((b) => String(b.batchNo || '').trim())?.batchNo || '';
      const mrBatchNo = activeMR
        ? (getProductBatches(activeMR, prod, prodOpts).find((b) => !requestedPsd || normProd(b.psdReq) === normProd(requestedPsd))?.batchNo || '')
        : '';
      const batch = requested && requested !== '—' ? requested : (lastBatch || mrBatchNo || '');
      const psd = requestedPsd || plRowMicron([...scoped].reverse().find((b) => String(b.batchNo || '').trim() === batch) || {}, activeMR);
      const batchRows = scoped.filter((b) => String(b.batchNo || '').trim() === batch);
      const nextDrum = batchRows.reduce((max, b) => {
        const n = parseInt(b.drumNo, 10);
        return Number.isFinite(n) ? Math.max(max, n) : max;
      }, 0) + 1;
      const selected = prev.selectedProducts || [];
      const nextSelected = !prod
        ? selected
        : (selected.some((p) => normProd(p) === normProd(prod)) ? selected : [...selected, prod]);
      const row = {
        batchNo: batch,
        drumNo: String(nextDrum),
        productName: prod,
        psdReq: psd,
        gross: '',
        tare: '',
        net: ''
      };
      const lastIdx = prev.batches.reduce((found, b, i) => (
        normProd(b.productName || prod) === normProd(prod)
          && String(b.batchNo || '').trim() === batch
          && (!psd || !plRowMicron(b, activeMR) || normProd(plRowMicron(b, activeMR)) === normProd(psd))
          ? i
          : found
      ), -1);
      const batches = [...prev.batches];
      if (lastIdx >= 0) batches.splice(lastIdx + 1, 0, row);
      else batches.push(row);
      return {
        ...prev,
        selectedProducts: nextSelected,
        productName: nextSelected.length ? nextSelected.join(', ') : prev.productName,
        batches
      };
    });
  };

  const addUmaNewDrum = (productName = '', batchNo = '', psdReq = '') => {
    const prod = (productName || '').includes(',')
      ? productNames[0] || productName
      : (productName || productNames[0] || form.productName || '');
    setForm(prev => {
      const prodRows = prev.batches.filter((b) => normProd(b.productName || prod) === normProd(prod));
      const requested = String(batchNo || '').trim();
      const requestedPsd = String(psdReq || '').trim();
      const scoped = requestedPsd
        ? prodRows.filter((b) => {
          const rowPsd = plRowMicron(b, activeMR);
          return !rowPsd || normProd(rowPsd) === normProd(requestedPsd);
        })
        : prodRows;
      const anchor = requested && requested !== '—' && !isSpecialDrumName(requested)
        ? requested
        : ([...scoped].reverse().map(rowAnchorBatch).find(Boolean) || '');
      const psd = requestedPsd || plRowMicron(
        scoped.find((b) => rowAnchorBatch(b) === anchor) || {},
        activeMR
      );
      const inPlace = (b) => {
        const place = anchor
          ? rowAnchorBatch(b) === anchor
          : !!(b.umaNewDrum || isUmaDrumName(b.batchNo));
        if (!place) return false;
        if (!psd) return true;
        const rowPsd = plRowMicron(b, activeMR);
        return !rowPsd || normProd(rowPsd) === normProd(psd);
      };
      const batchRows = prodRows.filter(inPlace);
      const nextDrum = batchRows.reduce((max, b) => {
        const n = parseInt(b.drumNo, 10);
        return Number.isFinite(n) ? Math.max(max, n) : max;
      }, 0) + 1;
      const selected = prev.selectedProducts || [];
      const nextSelected = !prod
        ? selected
        : (selected.some((p) => normProd(p) === normProd(prod)) ? selected : [...selected, prod]);
      const row = {
        batchNo: 'New Uma Drum',
        drumNo: String(nextDrum),
        productName: prod,
        psdReq: psd,
        umaNewDrum: true,
        ...(anchor ? { anchorBatch: anchor } : {}),
        gross: '',
        tare: '',
        net: ''
      };
      const linerInPlace = (b) => {
        if (!isLinerPackingRow(b)) return false;
        const place = anchor ? rowAnchorBatch(b) === anchor : true;
        if (!place) return false;
        if (!psd) return true;
        const rowPsd = plRowMicron(b, activeMR);
        return !rowPsd || normProd(rowPsd) === normProd(psd);
      };
      const nextLiner = prodRows.filter(linerInPlace).reduce((max, b) => {
        const n = parseInt(b.drumNo, 10);
        return Number.isFinite(n) ? Math.max(max, n) : max;
      }, 0) + 1;
      const liners = [0, 1].map((offset) => ({
        batchNo: 'Liners',
        drumNo: String(nextLiner + offset),
        productName: prod,
        psdReq: psd,
        liner: true,
        ...(anchor ? { anchorBatch: anchor } : {}),
        gross: '',
        tare: '',
        net: ''
      }));
      const lastIdx = prev.batches.reduce((found, b, i) => (
        normProd(b.productName || prod) === normProd(prod) && inPlace(b)
          ? i
          : found
      ), -1);
      const batches = [...prev.batches];
      const added = [row, ...liners];
      if (lastIdx >= 0) batches.splice(lastIdx + 1, 0, ...added);
      else batches.push(...added);
      return {
        ...prev,
        selectedProducts: nextSelected,
        productName: nextSelected.length ? nextSelected.join(', ') : prev.productName,
        batches
      };
    });
  };

  const addPartyEmptyDrum = (productName = '', batchNo = '', psdReq = '') => {
    const prod = (productName || '').includes(',')
      ? productNames[0] || productName
      : (productName || productNames[0] || form.productName || '');
    setForm(prev => {
      const prodRows = prev.batches.filter((b) => normProd(b.productName || prod) === normProd(prod));
      const requested = String(batchNo || '').trim();
      const requestedPsd = String(psdReq || '').trim();
      const scoped = requestedPsd
        ? prodRows.filter((b) => {
          const rowPsd = plRowMicron(b, activeMR);
          return !rowPsd || normProd(rowPsd) === normProd(requestedPsd);
        })
        : prodRows;
      const anchor = requested && requested !== '—' && !isSpecialDrumName(requested)
        ? requested
        : ([...scoped].reverse().map(rowAnchorBatch).find(Boolean) || '');
      const psd = requestedPsd || plRowMicron(
        scoped.find((b) => rowAnchorBatch(b) === anchor) || {},
        activeMR
      );
      const inPlace = (b) => {
        const place = anchor
          ? rowAnchorBatch(b) === anchor
          : !!(b.partyEmptyDrum || isPartyEmptyDrumName(b.batchNo));
        if (!place) return false;
        if (!psd) return true;
        const rowPsd = plRowMicron(b, activeMR);
        return !rowPsd || normProd(rowPsd) === normProd(psd);
      };
      const batchRows = prodRows.filter((b) => inPlace(b) && (b.partyEmptyDrum || isPartyEmptyDrumName(b.batchNo)));
      const nextDrum = batchRows.reduce((max, b) => {
        const n = parseInt(b.drumNo, 10);
        return Number.isFinite(n) ? Math.max(max, n) : max;
      }, 0) + 1;
      const selected = prev.selectedProducts || [];
      const nextSelected = !prod
        ? selected
        : (selected.some((p) => normProd(p) === normProd(prod)) ? selected : [...selected, prod]);
      const row = {
        batchNo: 'Party Empty Drums',
        drumNo: String(nextDrum),
        productName: prod,
        psdReq: psd,
        partyEmptyDrum: true,
        ...(anchor ? { anchorBatch: anchor } : {}),
        gross: '',
        tare: '',
        net: ''
      };
      const lastIdx = prev.batches.reduce((found, b, i) => (
        normProd(b.productName || prod) === normProd(prod) && inPlace(b) ? i : found
      ), -1);
      const batches = [...prev.batches];
      if (lastIdx >= 0) batches.splice(lastIdx + 1, 0, row);
      else batches.push(row);
      return {
        ...prev,
        selectedProducts: nextSelected,
        productName: nextSelected.length ? nextSelected.join(', ') : prev.productName,
        batches
      };
    });
  };

  const addLiners = (productName = '', batchNo = '', psdReq = '') => {
    const prod = (productName || '').includes(',')
      ? productNames[0] || productName
      : (productName || productNames[0] || form.productName || '');
    setForm(prev => {
      const prodRows = prev.batches.filter((b) => normProd(b.productName || prod) === normProd(prod));
      const requested = String(batchNo || '').trim();
      const requestedPsd = String(psdReq || '').trim();
      const scoped = requestedPsd
        ? prodRows.filter((b) => {
          const rowPsd = plRowMicron(b, activeMR);
          return !rowPsd || normProd(rowPsd) === normProd(requestedPsd);
        })
        : prodRows;
      const anchor = requested && requested !== '—' && !isSpecialDrumName(requested)
        ? requested
        : ([...scoped].reverse().map(rowAnchorBatch).find(Boolean) || '');
      const psd = requestedPsd || plRowMicron(
        scoped.find((b) => rowAnchorBatch(b) === anchor) || {},
        activeMR
      );
      const inPlace = (b) => {
        const place = anchor
          ? rowAnchorBatch(b) === anchor
          : isLinerPackingRow(b);
        if (!place) return false;
        if (!psd) return true;
        const rowPsd = plRowMicron(b, activeMR);
        return !rowPsd || normProd(rowPsd) === normProd(psd);
      };
      const batchRows = prodRows.filter((b) => inPlace(b) && isLinerPackingRow(b));
      const nextDrum = batchRows.reduce((max, b) => {
        const n = parseInt(b.drumNo, 10);
        return Number.isFinite(n) ? Math.max(max, n) : max;
      }, 0) + 1;
      const selected = prev.selectedProducts || [];
      const nextSelected = !prod
        ? selected
        : (selected.some((p) => normProd(p) === normProd(prod)) ? selected : [...selected, prod]);
      const row = {
        batchNo: 'Liners',
        drumNo: String(nextDrum),
        productName: prod,
        psdReq: psd,
        liner: true,
        ...(anchor ? { anchorBatch: anchor } : {}),
        gross: '',
        tare: '',
        net: ''
      };
      const lastIdx = prev.batches.reduce((found, b, i) => (
        normProd(b.productName || prod) === normProd(prod) && inPlace(b) ? i : found
      ), -1);
      const batches = [...prev.batches];
      if (lastIdx >= 0) batches.splice(lastIdx + 1, 0, row);
      else batches.push(row);
      return {
        ...prev,
        selectedProducts: nextSelected,
        productName: nextSelected.length ? nextSelected.join(', ') : prev.productName,
        batches
      };
    });
  };

  const removeRow = (idx) => {
    setForm((prev) => {
      const row = (prev.batches || [])[idx];
      const key = row ? plBatchRowKey(row) : '';
      const omittedBatchKeys = [...(prev.omittedBatchKeys || [])];
      if (key && !omittedBatchKeys.includes(key)) omittedBatchKeys.push(key);
      return {
        ...prev,
        omittedBatchKeys,
        batches: (prev.batches || []).filter((_, i) => i !== idx)
      };
    });
  };

  const rowMatchesProduct = (row, prodName) => {
    const target = (prodName || form.productName || '').trim().toLowerCase();
    const rowProd = (row.productName || '').trim().toLowerCase();
    if (!target) return !rowProd;
    return rowProd === target;
  };

  const handleCreate = (bpr) => {
    const preferred = bpr.productName || '';
    const existing = preferred
      ? findReceiptDoc(data.packingLists, bpr.receiptId, preferred)
      : null;
    setDraftId(null);
    if (existing) {
      setEditingPL(existing);
      setSelectedBPR(null);
    } else {
      setSelectedBPR(bpr);
      setEditingPL(null);
      setForm({
        plNo: '',
        date: new Date().toISOString().split('T')[0],
        partyName: '',
        receiptNo: '',
        selectedProducts: [],
        productName: '',
        productSummaries: [],
        totalWeight: 0,
        totalDrums: 0,
        sievingLumps: '',
        productSievingLumps: {},
        batchSievingLumps: {},
        batchPartyEmptyDrums: {},
        batches: []
      });
    }
    setIsModalOpen(true);
  };

  const handleCreateNew = () => {
    setDraftId(null);
    setSelectedBPR(null);
    setEditingPL(null);
    allBatchPoolRef.current = [];
    const plSerial = data.settings?.serials?.PL || 1;
    const docNo = generateDocNumber('PL', plSerial, new Date());
    setForm({
      plNo: docNo,
      date: new Date().toISOString().split('T')[0],
      partyName: '',
      receiptNo: '',
      selectedProducts: [],
      productName: '',
      productSummaries: [],
      totalWeight: 0,
      totalDrums: 0,
      sievingLumps: '',
      productSievingLumps: {},
      batchSievingLumps: {},
      batchPartyEmptyDrums: {},
      batches: []
    });
    setIsModalOpen(true);
  };

  const handleEdit = (pl) => {
    if (!guardEdit({ moduleKey: 'packingLists', moduleLabel: 'Packing List', record: pl, label: pl?.plNo, path: '/packing-list' })) return;
    setDraftId(null);
    setEditingPL(pl);
    setSelectedBPR(null);
    setIsModalOpen(true);
  };

  const openPlDraft = (draft) => {
    const source = draft.sourceId
      ? (data.packingLists || []).find((pl) => String(pl.id) === String(draft.sourceId) && !pl.isDeleted) || null
      : null;
    setSelectedBPR(null);
    setEditingPL(source);
    const payload = draft.payload || {};
    setForm((prev) => ({
      ...prev,
      ...payload,
      batchSievingLumps: migrateBatchLumps(payload, payload.batches || []),
      batchPartyEmptyDrums: { ...(payload.batchPartyEmptyDrums || {}) }
    }));
    setDraftId(draft.id);
    setIsModalOpen(true);
  };

  const deletePL = (id) => {
    if (window.confirm("Delete this Packing List record?")) {
      deleteItemSoftly('packingLists', id);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const mr = activeMR;
    const opts = mr ? receiptProductOptions(mr, data) : {};
    const selected = (form.selectedProducts || []).length
      ? form.selectedProducts
      : (mr ? getReceiptProductNames(mr, opts) : []);

    if (mr && availableProducts.length > 1 && !selected.length) {
      alert('Select at least one product for this Packing List.');
      return;
    }

    const fields = mr
      ? buildPLFieldsFromProducts(
          mr,
          allBatchPoolRef.current.length ? allBatchPoolRef.current : (form.batches || []),
          selected.length ? selected : productNames,
          opts,
          form.batches || [],
          form.productSievingLumps || {},
          form.omittedBatchKeys || []
        )
      : {
          selectedProducts: form.selectedProducts || [],
          productName: form.productName,
          productSummaries: form.productSummaries || [],
          batches: form.batches || [],
          productSievingLumps: form.productSievingLumps || {},
          sievingLumps: form.sievingLumps,
          totalDrums: countPackingDrums(form.batches)
        };

    const filledBatches = (fields.batches || form.batches || []).filter(isFilledPlRow);
    const batchSievingLumps = form.batchSievingLumps || {};
    const seenLumpKeys = new Set();
    const productSievingLumps = {};
    let totalLumps = 0;
    filledBatches.forEach((row) => {
      const key = batchLumpKeyFor(row);
      if (seenLumpKeys.has(key)) return;
      seenLumpKeys.add(key);
      const amount = parseWt(batchSievingLumps[key]);
      totalLumps += amount;
      const name = row.productName || '';
      if (!name || !(key in batchSievingLumps)) return;
      productSievingLumps[name] = (productSievingLumps[name] || 0) + amount;
    });

    const finalDoc = {
      ...form,
      ...fields,
      receiptId: editingPL ? editingPL.receiptId : (selectedBPR?.receiptId || ''),
      partyName: form.partyName || mr?.partyName || selectedBPR?.partyName || '',
      receiptNo: form.receiptNo || mr?.receiptNo || '',
      productName: fields.productName || form.productName,
      batches: filledBatches,
      totalDrums: countPackingDrums(filledBatches),
      batchSievingLumps,
      batchPartyEmptyDrums: form.batchPartyEmptyDrums || {},
      sievingLumps: totalLumps || '',
      productSievingLumps,
      totalWeight: grandTotal.net
    };

    if (editingPL) {
      if (!saveLockedEdit('packingLists', editingPL.id, finalDoc, { moduleLabel: 'Packing List', label: finalDoc.plNo || editingPL.plNo, path: '/packing-list' })) return;
    } else {
      const selectedNames = finalDoc.selectedProducts?.length
        ? finalDoc.selectedProducts
        : (finalDoc.productName ? [finalDoc.productName] : []);
      if (finalDoc.receiptId && selectedNames.length) {
        const alreadyCovered = selectedNames.filter((name) =>
          findReceiptDoc(data.packingLists, finalDoc.receiptId, name)
        );
        if (alreadyCovered.length) {
          alert(`A Packing List already exists for ${alreadyCovered.join(', ')}. Unmark those products or edit the existing PL.`);
          return;
        }
      }
      updateData('packingLists', { ...finalDoc, id: Date.now().toString() });
      incrementSerial('PL');
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setIsModalOpen(false);
  };

  const pendingBPRs = newestFirst((data.bprs || []).filter((b) => {
    const mr = (data.materialReceipts || []).find((m) => m.id === b.receiptId);
    if (!mr) return true;
    const opts = receiptProductOptions(mr, data);
    const needing = getProductsNeedingPL(mr, data.packingLists, opts);
    if (!needing.length) return false;
    if (b.productName) {
      return needing.some((n) => normProd(n) === normProd(b.productName));
    }
    return true;
  }));

  const seenPending = new Set();
  const uniquePendingBPRs = pendingBPRs.filter((b) => {
    const key = `${b.receiptId}::${normProd(b.productName || '')}`;
    if (seenPending.has(key)) return false;
    seenPending.add(key);
    return true;
  });

  const plList = keepStaffWindow(newestFirst((data.packingLists || []).filter((pl) => !pl.isDeleted)), staff);

  const getBPRProductLabel = (bpr) => {
    if (bpr.productName) return bpr.productName;
    const mr = (data.materialReceipts || []).find(m => m.id === bpr.receiptId);
    if (mr) return getReceiptProductLabel(mr, receiptProductOptions(mr, data));
    return '';
  };

  const listBatchNumbers = (rows) => {
    const seen = [];
    (rows || []).forEach((row) => {
      const no = String(row?.batchNo || '').trim();
      if (!no || isSpecialDrumName(no) || seen.includes(no)) return;
      seen.push(no);
    });
    return seen;
  };

  const bprForPackingList = (pl) => {
    const pool = (data.bprs || []).filter((b) => b && !b.isDeleted && String(b.receiptId || '') === String(pl?.receiptId || ''));
    const product = normProd(pl?.productName || '');
    if (product) {
      const exact = pool.find((b) => normProd(b.productName) === product);
      if (exact) return exact;
      const partial = pool.find((b) => {
        const name = normProd(b.productName);
        return name && (product.includes(name) || name.includes(product));
      });
      if (partial) return partial;
    }
    return pool[0] || null;
  };

  const packingStatus = (pl) => {
    const expected = listBatchNumbers(bprForPackingList(pl)?.dispatchedBatches);
    const packed = listBatchNumbers(pl?.batches);
    if (expected.length && expected.some((no) => !packed.includes(no))) return 'In Process';
    return 'Completed';
  };

  const listRows = [
    ...uniquePendingBPRs.map((bpr) => {
      const batches = listBatchNumbers(bpr.dispatchedBatches);
      return {
        id: `bpr-${bpr.id}`,
        kind: 'pending',
        status: 'Pending',
        date: bpr.date || bpr.createdAt,
        plNo: '',
        bprNo: bpr.bprNo || '',
        partyName: bpr.partyName || '',
        productName: getBPRProductLabel(bpr),
        batchList: batches,
        batchNumbers: batches.join(', ') || '—',
        totalDrums: bpr.dispatchedBatches?.length || 0,
        totalWeight: toNumber(bpr.totalDispatchedNet) || 0,
        raw: bpr
      };
    }),
    ...plList.map((pl) => {
      const bpr = bprForPackingList(pl);
      const batches = listBatchNumbers(pl.batches);
      return {
        id: pl.id,
        kind: 'pl',
        status: packingStatus(pl),
        date: pl.date || pl.createdAt,
        plNo: pl.plNo || '',
        bprNo: bpr?.bprNo || '',
        partyName: pl.partyName || '',
        productName: getPLDisplayProductLabel(pl, data),
        batchList: batches,
        batchNumbers: batches.join(', ') || '—',
        totalDrums: toNumber(pl.totalDrums) || 0,
        totalWeight: toNumber(pl.totalWeight) || 0,
        raw: pl
      };
    })
  ];

  const partyOptions = useMemo(
    () => uniqueSortedOptions(listRows.map((row) => row.partyName)),
    [listRows]
  );
  const productOptions = useMemo(
    () => uniqueSortedOptions(listRows.map((row) => row.productName)),
    [listRows]
  );

  const activeStatus = statusFilter !== 'all' ? statusFilter : statusTab;
  const filteredRows = listRows.filter((row) => {
    if (partyFilter && row.partyName !== partyFilter) return false;
    if (productFilter && row.productName !== productFilter) return false;
    if (activeStatus === 'pending' && row.status !== 'Pending') return false;
    if (activeStatus === 'completed' && row.kind !== 'pl') return false;
    if (activeStatus === 'in_process' && row.status !== 'In Process') return false;
    const day = toPlIsoDay(row.date);
    if (!inPlDateRange(day, fromDate, toDate)) return false;
    if (!searchTerm) return true;
    const q = searchTerm.toLowerCase();
    return (
      row.plNo.toLowerCase().includes(q) ||
      row.bprNo.toLowerCase().includes(q) ||
      row.partyName.toLowerCase().includes(q) ||
      row.productName.toLowerCase().includes(q) ||
      row.batchNumbers.toLowerCase().includes(q)
    );
  });

  const plCombinedRows = groupByParty
    ? [...filteredRows].sort((a, b) => a.partyName.localeCompare(b.partyName) || String(b.date || '').localeCompare(String(a.date || '')))
    : filteredRows;
  const plTotalPages = Math.max(1, Math.ceil(plCombinedRows.length / pageSize));
  const plSafePage = Math.min(currentPage, plTotalPages);
  const plPagedRows = plCombinedRows.slice((plSafePage - 1) * pageSize, plSafePage * pageSize);

  const savedRows = listRows.filter((row) => row.kind === 'pl');
  const plTotalWeight = savedRows.reduce((s, row) => s + row.totalWeight, 0);
  const plTotalDrums = savedRows.reduce((s, row) => s + row.totalDrums, 0);
  const pendingCount = listRows.filter((row) => row.status === 'Pending').length;
  const completedCount = savedRows.length;
  const pagedPlWeight = plPagedRows.reduce((s, row) => s + row.totalWeight, 0);
  const pagedPlDrums = plPagedRows.reduce((s, row) => s + row.totalDrums, 0);
  const tableColSpan = showBatchDetails ? 10 : 9;

  const setListStatus = (next) => {
    setStatusTab(next === 'in_process' ? 'all' : next);
    setStatusFilter(next);
    setCurrentPage(1);
  };

  const plExportColumns = [
    { label: 'PL No', key: 'plNo' },
    { label: 'BPR No', key: 'bprNo' },
    { label: 'Party Name', key: 'partyName' },
    { label: 'Product', key: 'productName' },
    { label: 'Batch Number(s)', key: 'batchNumbers' },
    { label: 'Total Weight (Kg)', key: 'totalWeight', type: 'number', total: true },
    { label: 'Total Drums', key: 'totalDrums', type: 'int', total: true }
  ];
  const plExportRows = listRows.filter((row) => {
    if (row.kind !== 'pl') return false;
    if (partyFilter && row.partyName !== partyFilter) return false;
    if (productFilter && row.productName !== productFilter) return false;
    if (!inPlDateRange(toPlIsoDay(row.date), fromDate, toDate)) return false;
    if (!searchTerm) return true;
    const q = searchTerm.toLowerCase();
    return (
      row.plNo.toLowerCase().includes(q) ||
      row.bprNo.toLowerCase().includes(q) ||
      row.partyName.toLowerCase().includes(q) ||
      row.productName.toLowerCase().includes(q) ||
      row.batchNumbers.toLowerCase().includes(q)
    );
  }).map((row) => ({
    ...row.raw,
    bprNo: row.bprNo,
    productName: row.productName,
    batchNumbers: row.batchNumbers
  }));

  const resetPlFilters = () => {
    setSearchTerm('');
    setPartyFilter('');
    setProductFilter('');
    setStatusTab('all');
    setStatusFilter('all');
    setFromDate(PL_DEFAULT_RANGE.from);
    setToDate(PL_DEFAULT_RANGE.to);
    setCurrentPage(1);
  };

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Packing Lists (P.L.)</h1>
          <p className="eway-header-sub">Generate batch weight packlists carrying forward dispatched milling data.</p>
        </div>
        <div className="eway-header-actions">
          <ExportButton
            data={plExportRows}
            columns={plExportColumns}
            filename="Packing_Lists"
            title="Packing Lists"
            groupBy="partyName"
            docType="PL"
          />
          <button type="button" className="btn btn-export-pdf" onClick={() => downloadDocumentPdf({ rows: plExportRows, columns: plExportColumns, filename: 'Packing_Lists', title: 'Packing Lists' })}>
            <FileText size={15} /> Export PDF
          </button>
          <button type="button" className="btn btn-export-word" onClick={() => downloadDocumentWord({ rows: plExportRows, columns: plExportColumns, filename: 'Packing_Lists', title: 'Packing Lists' })}>
            <FileSpreadsheet size={15} /> Export Word
          </button>
          {!staff && (
            <button type="button" className="btn bpr-log-pill-btn" onClick={() => setShowCreationLog(true)}>
              <List size={15} /> Packing List Log ({plList.length})
            </button>
          )}
          <button type="button" className="btn bpr-create-pill-btn" onClick={handleCreateNew}>
            <Plus size={15} /> Create New PL
          </button>
        </div>
      </header>
      <DraftTray module="packingLists" onOpen={openPlDraft} />

      <div className="eway-kpi-grid">
        <button type="button" className={`eway-kpi-card tone-total ${activeStatus === 'all' ? 'is-active' : ''}`} onClick={() => setListStatus('all')}>
          <span className="eway-kpi-icon"><Layers size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total PL</span>
            <span className="eway-kpi-value">{listRows.length.toLocaleString('en-IN')}</span>
          </span>
        </button>
        <button type="button" className={`eway-kpi-card tone-transit ${activeStatus === 'pending' ? 'is-active' : ''}`} onClick={() => setListStatus('pending')}>
          <span className="eway-kpi-icon"><Settings size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Pending</span>
            <span className="eway-kpi-value">{pendingCount.toLocaleString('en-IN')}</span>
          </span>
        </button>
        <button type="button" className={`eway-kpi-card tone-generated ${activeStatus === 'completed' ? 'is-active' : ''}`} onClick={() => setListStatus('completed')}>
          <span className="eway-kpi-icon"><CheckCircle2 size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Completed</span>
            <span className="eway-kpi-value">{completedCount.toLocaleString('en-IN')}</span>
          </span>
        </button>
        <div className="eway-kpi-card tone-pending" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><Package size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Drums</span>
            <span className="eway-kpi-value">{plTotalDrums.toLocaleString('en-IN')}</span>
          </span>
        </div>
        <div className="eway-kpi-card tone-qty" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><Scale size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Net Weight</span>
            <span className="eway-kpi-value">{formatQtyGrouped(plTotalWeight) || '0.000'} Kg</span>
          </span>
        </div>
      </div>

      <DocCreationLogModal
        open={showCreationLog}
        onClose={() => setShowCreationLog(false)}
        title="Packing List Log"
        rows={plList}
        auditLogs={data.auditLogs}
        module="packingLists"
        searchPlaceholder="Search by PL no, party, product, or done by..."
        getSearchText={(row) => `${row.plNo || ''} ${row.partyName || ''} ${row.productName || ''}`}
        onEdit={(row) => {
          setShowCreationLog(false);
          handleEdit(row);
        }}
        onDelete={(row) => deletePL(row.id)}
        columns={[
          { key: 'plNo', label: 'PL No' },
          { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
          { key: 'partyName', label: 'Party' },
          { key: 'productName', label: 'Product', render: (r) => getPLDisplayProductLabel(r, data) },
          {
            key: 'totalWeight',
            label: 'Weight (Kg)',
            render: (r) => formatQty(r.totalWeight)
          },
          { key: 'totalDrums', label: 'Drums' }
        ]}
      />

      <div className="eway-filter-bar">
        <div className="eway-search-box">
          <Search size={16} className="eway-search-icon" />
          <input
            type="text"
            className="input-field"
            placeholder="Search PL No., BPR No., Party, Product, Batch No..."
            value={searchTerm}
            onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }}
          />
        </div>
        <div className="eway-filter-select">
          <SearchableSelect className="input-field" value={partyFilter} onChange={(e) => { setPartyFilter(e.target.value); setCurrentPage(1); }} placeholder="All Parties" remember={false}>
            <option value="">All Parties</option>
            {partyOptions.map((p) => <option key={p} value={p}>{p}</option>)}
          </SearchableSelect>
        </div>
        <div className="eway-filter-select">
          <SearchableSelect className="input-field" value={productFilter} onChange={(e) => { setProductFilter(e.target.value); setCurrentPage(1); }} placeholder="All Products" remember={false}>
            <option value="">All Products</option>
            {productOptions.map((p) => <option key={p} value={p}>{p}</option>)}
          </SearchableSelect>
        </div>
        <div className="eway-filter-select">
          <SearchableSelect className="input-field" value={statusFilter} onChange={(e) => setListStatus(e.target.value || 'all')} placeholder="All Status" remember={false}>
            <option value="all">All Status</option>
            <option value="pending">Pending</option>
            <option value="in_process">In Process</option>
            <option value="completed">Completed</option>
          </SearchableSelect>
        </div>
        <div className="eway-date-group">
          <label>From Date</label>
          <DateField className="input-field" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setCurrentPage(1); }} />
        </div>
        <div className="eway-date-group">
          <label>To Date</label>
          <DateField className="input-field" value={toDate} onChange={(e) => { setToDate(e.target.value); setCurrentPage(1); }} />
        </div>
        <div className="eway-filter-actions">
          <button type="button" className="btn btn-primary eway-search-btn" onClick={() => setCurrentPage(1)}>
            <Search size={14} /> Search
          </button>
          <button type="button" className="eway-reset-btn" title="Reset filters" onClick={resetPlFilters}>
            <RotateCw size={15} />
          </button>
        </div>
      </div>

      <div className="pi-tabs">
        <button type="button" className={`pi-tab ${activeStatus === 'all' ? 'is-active' : ''}`} onClick={() => setListStatus('all')}>
          All ({listRows.length})
        </button>
        <button type="button" className={`pi-tab ${activeStatus === 'pending' ? 'is-active' : ''}`} onClick={() => setListStatus('pending')}>
          Pending ({pendingCount})
        </button>
        <button type="button" className={`pi-tab ${activeStatus === 'completed' ? 'is-active' : ''}`} onClick={() => setListStatus('completed')}>
          Completed ({completedCount})
        </button>
      </div>

      <div className="eway-table-card">
        <div className="bpr-table-head-bar">
          <h3 className="eway-table-title">Packing Lists</h3>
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
                onChange={(e) => { setGroupByParty(e.target.checked); setCurrentPage(1); }}
                style={{ width: '16px', height: '16px', accentColor: '#5b1c85', cursor: 'pointer' }}
              />
            </label>
          </div>
        </div>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th style={{ width: '52px', textAlign: 'center' }}>Sr. No.</th>
                <th>PL Number</th>
                <th>BPR Number</th>
                <th>Party / Customer</th>
                <th>Product</th>
                {showBatchDetails && <th>Batch Number(s)</th>}
                <th style={{ textAlign: 'center' }}>Total Drums</th>
                <th style={{ textAlign: 'right' }}>Net Weight (Kg)</th>
                <th>Status</th>
                <th style={{ textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {plPagedRows.length === 0 ? (
                <tr>
                  <td colSpan={tableColSpan} style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    {activeStatus === 'pending' ? 'No BPRs awaiting packing lists.' : 'No Packing List records found.'}
                  </td>
                </tr>
              ) : (
                <>
                  {plPagedRows.map((row, idx) => {
                    const rowNo = (plSafePage - 1) * pageSize + idx + 1;
                    const prevParty = idx > 0 ? plPagedRows[idx - 1].partyName : null;
                    const showGroupHeader = groupByParty && row.partyName !== prevParty;
                    const pl = row.kind === 'pl' ? row.raw : null;
                    return (
                      <Fragment key={row.id}>
                        {showGroupHeader && (
                          <tr className="bpr-group-row">
                            <td colSpan={tableColSpan}>{row.partyName || '—'}</td>
                          </tr>
                        )}
                        <tr>
                          <td style={{ textAlign: 'center', fontWeight: 600 }}>{rowNo}</td>
                          <td>
                            {row.kind === 'pending' ? (
                              <span style={{ color: 'var(--text-muted)' }}>—</span>
                            ) : !staff ? (
                              <button type="button" className="eway-doc-link" onClick={() => viewPDF('PL', pl)}>{row.plNo}</button>
                            ) : (
                              <span style={{ fontWeight: 700, color: 'var(--accent-primary)' }}>{row.plNo}</span>
                            )}
                          </td>
                          <td style={{ fontWeight: 600 }}>{row.bprNo || '—'}</td>
                          <td className="eway-wrap-cell" style={{ fontWeight: 600 }}>{row.partyName || '—'}</td>
                          <td className="eway-wrap-cell">{row.productName || '—'}</td>
                          {showBatchDetails && (
                            <td className="eway-wrap-cell" style={{ minWidth: '120px' }}>{row.batchNumbers}</td>
                          )}
                          <td style={{ textAlign: 'center', fontWeight: 600 }}>{row.totalDrums}</td>
                          <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatQty(row.totalWeight)}</td>
                          <td>
                            {row.status === 'Pending' ? (
                              <span className="eway-status-pill is-pending">
                                <Hourglass size={12} /> Pending
                              </span>
                            ) : row.status === 'In Process' ? (
                              <span className="eway-status-pill is-dispatched">
                                <Settings size={12} /> In Process
                              </span>
                            ) : (
                              <span className="eway-status-pill is-generated">
                                <CheckCircle2 size={12} /> Completed
                              </span>
                            )}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            {row.kind === 'pending' ? (
                              <button type="button" className="btn btn-primary" style={{ padding: '0.28rem 0.7rem', fontSize: '0.75rem' }} onClick={() => handleCreate(row.raw)}>
                                Generate PL
                              </button>
                            ) : (
                              <div className="eway-row-actions">
                                {!staff && (
                                  <button type="button" className="eway-action-btn" title="View PL" onClick={() => viewPDF('PL', pl)}>
                                    <Eye size={14} />
                                  </button>
                                )}
                                {!staff && (
                                  <button type="button" className="eway-action-btn" title="Print PL" onClick={() => viewPDF('PL', pl)}>
                                    <Printer size={14} />
                                  </button>
                                )}
                                <button type="button" className="eway-action-btn is-pdf" title="Download PDF" onClick={() => downloadDocumentPdf('PL', pl, 'Packing List')}>
                                  <FileText size={14} />
                                </button>
                                {!staff && (
                                  <button type="button" className="eway-action-btn" title="Edit PL" onClick={() => handleEdit(pl)}>
                                    <Pencil size={14} />
                                  </button>
                                )}
                                {!staff && (
                                  <button type="button" className="eway-action-btn is-delete" title="Delete PL" onClick={() => deletePL(pl.id)}>
                                    <Trash2 size={14} />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      </Fragment>
                    );
                  })}
                  <tr className="eway-total-row">
                    <td colSpan={showBatchDetails ? 6 : 5} style={{ fontWeight: 700 }}>Total</td>
                    <td style={{ textAlign: 'center', fontWeight: 700 }}>{pagedPlDrums}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatQtyGrouped(pagedPlWeight)}</td>
                    <td colSpan="2"></td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>

        <div className="eway-pagination">
          <div className="eway-page-size">
            <span>Show</span>
            <select className="input-field" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}>
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
            <span>entries</span>
          </div>
          <div className="eway-page-controls">
            <button type="button" className="eway-page-btn" disabled={plSafePage <= 1} onClick={() => setCurrentPage(1)}><ChevronsLeft size={14} /></button>
            <button type="button" className="eway-page-btn" disabled={plSafePage <= 1} onClick={() => setCurrentPage(plSafePage - 1)}><ChevronLeft size={14} /></button>
            {Array.from({ length: plTotalPages }, (_, i) => i + 1)
              .filter((p) => Math.abs(p - plSafePage) <= 2)
              .map((p) => (
                <button key={p} type="button" className={`eway-page-btn ${p === plSafePage ? 'is-active' : ''}`} onClick={() => setCurrentPage(p)}>{p}</button>
              ))}
            <button type="button" className="eway-page-btn" disabled={plSafePage >= plTotalPages} onClick={() => setCurrentPage(plSafePage + 1)}><ChevronRight size={14} /></button>
            <button type="button" className="eway-page-btn" disabled={plSafePage >= plTotalPages} onClick={() => setCurrentPage(plTotalPages)}><ChevronsRight size={14} /></button>
          </div>
        </div>
      </div>

      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="erp-form-shell">
            <div className="erp-form-topbar">
              <div className="erp-form-topbar-left">
                <button type="button" className="erp-back-btn" onClick={() => { setDraftId(null); setIsModalOpen(false); }}>
                  <ArrowLeft size={14} /> Back
                </button>
                <h2 className="erp-form-title">{editingPL ? 'Modify Packing List' : 'Create Packing List (P.L.)'}</h2>
              </div>
              <div className="erp-doc-badge">
                <span>PL No. :</span>
                <span className="erp-doc-value">{form.plNo || '—'}</span>
              </div>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <FileText size={14} /> 1. Packing List &amp; Party Details
                  </span>
                </div>
              <div className="erp-grid-4">
                <div>
                  <label>Packing List No</label>
                  <input type="text" className="input-field" readOnly value={form.plNo} style={{ color: 'var(--accent-primary)', fontWeight: 600 }} />
                </div>
                <div>
                  <label>Packing List Date</label>
                  <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
                </div>
                <div>
                  <label>Party Name</label>
                  <SearchableSelect
                    allowCustom
                    className="input-field"
                    disabled={!!activeMR}
                    placeholder={activeMR ? '' : 'Select or type party name'}
                    value={form.partyName || ''}
                    onChange={e => setForm({ ...form, partyName: e.target.value })}
                  >
                    <option value="">{activeMR ? '' : 'Select or type party name'}</option>
                    {(data.parties || []).filter(p => !p.isDeleted).map(p => (
                      <option key={p.id} value={p.name}>{p.name}</option>
                    ))}
                  </SearchableSelect>
                </div>
                <div>
                  <label>MR No</label>
                  <input type="text" className="input-field" readOnly value={form.receiptNo || activeMR?.receiptNo || '—'} />
                </div>
                <div>
                  <label>Product(s)</label>
                  <input
                    type="text"
                    className="input-field"
                    readOnly={!!activeMR}
                    value={form.productName}
                    onChange={e => setForm({ ...form, productName: e.target.value })}
                    placeholder={activeMR ? '' : 'Enter product name'}
                  />
                  {(form.productSummaries || []).length > 1 && (
                    <div style={{ marginTop: '0.35rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                      {(form.productSummaries || []).map((p, idx) => (
                        <span key={p.prodName || idx} style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {p.prodName} · {formatQty(p.qty)} Kg · {p.drums || 0} drums
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {activeMR && availableProducts.length > 1 && (
                  <div style={{ gridColumn: 'span 3', marginBottom: '0.25rem', background: 'rgba(155, 98, 196, 0.04)', padding: '1rem', borderRadius: '10px', border: '1px solid rgba(155, 98, 196, 0.15)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                      <div>
                        <label style={{ display: 'block', fontWeight: 700, fontSize: '0.9rem', color: 'var(--accent-primary)', margin: 0 }}>
                          Pack Selection ({form.selectedProducts?.length || 0} of {availableProducts.length} Product{(form.selectedProducts?.length || 0) !== 1 ? 's' : ''} Selected)
                        </label>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          Mark which product(s) this Packing List should include
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn"
                          style={{
                            padding: '0.3rem 0.65rem',
                            fontSize: '0.78rem',
                            background: (form.selectedProducts || []).length === availableProducts.length ? 'var(--accent-primary)' : '#fff',
                            color: (form.selectedProducts || []).length === availableProducts.length ? '#fff' : 'var(--accent-primary)',
                            border: '1px solid var(--accent-primary)',
                            fontWeight: 600
                          }}
                          onClick={selectAllProducts}
                        >
                          Pack All ({availableProducts.length} Products)
                        </button>
                        {availableProducts.map((p, pIdx) => {
                          const isOnlyThis = (form.selectedProducts || []).length === 1 && normProd((form.selectedProducts || [])[0]) === normProd(p.prodName);
                          return (
                            <button
                              key={p.prodName}
                              type="button"
                              className="btn"
                              style={{
                                padding: '0.3rem 0.65rem',
                                fontSize: '0.78rem',
                                background: isOnlyThis ? 'var(--accent-primary)' : '#fff',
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
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.65rem' }}>
                      {availableProducts.map((p, idx) => {
                        const checked = (form.selectedProducts || []).some((n) => normProd(n) === normProd(p.prodName));
                        return (
                          <label
                            key={p.prodName}
                            style={{
                              display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.75rem 0.9rem',
                              background: checked ? '#fff' : 'var(--input-bg)',
                              border: `2px solid ${checked ? 'var(--accent-primary)' : 'var(--border-color)'}`,
                              borderRadius: '8px', cursor: 'pointer', fontSize: '0.85rem',
                              boxShadow: checked ? '0 2px 6px rgba(155, 98, 196, 0.12)' : 'none'
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleProductSelection(p.prodName)}
                              style={{ width: '16px', height: '16px', accentColor: 'var(--accent-primary)' }}
                            />
                            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 700, fontSize: '0.75rem', color: 'var(--accent-primary)' }}>Product {idx + 1}</span>
                                <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.prodName}</span>
                              </div>
                              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                                {formatQty(p.qty)} Kg · {p.drums || 0} drum{(p.drums || 0) !== 1 ? 's' : ''}
                              </span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="erp-field">
                  <label>Total Weight (Calculated)</label>
                  <input type="text" className="input-field" readOnly value={`${formatQty(form.totalWeight)} Kg`} style={{ fontWeight: 700, color: '#4c1d95', background: '#faf7ff' }} />
                </div>
                <div className="erp-field">
                  <label>Total Number of Drums</label>
                  <input type="text" className="input-field" readOnly value={`${form.totalDrums} Drums`} style={{ fontWeight: 700, color: '#4c1d95', background: '#faf7ff' }} />
                </div>
              </div>
              </div>

              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <Package size={14} /> 2. Batch-Wise Packing Weight Details
                  </span>
                </div>

                {displayProducts.map((prodName, pIdx) => {
                  const prodRows = (form.batches || []).map((r, idx) => ({ r, idx })).filter(({ r }) =>
                    rowMatchesProduct(r, prodName)
                  );
                  const sectionLabel = prodName || form.productName || `Product ${pIdx + 1}`;

                  const batchGroups = [];
                  const map = {};
                  prodRows.forEach(({ r, idx }, localIdx) => {
                    const micron = plRowMicron(r, activeMR);
                    const anchor = String(r.anchorBatch || '').trim();
                    const batchKey = (packingRowStaysWithAnchor(r) && anchor && anchor !== '—')
                      ? anchor
                      : (String(r.batchNo ?? '').trim() || '—');
                    const key = `${micron.toLowerCase()}|||${batchKey}`;
                    if (!map[key]) {
                      map[key] = { batchNo: batchKey, micron, rows: [], gross: 0, tare: 0, net: 0, drums: 0 };
                      batchGroups.push(map[key]);
                    }
                    const net = r.net !== '' && r.net !== undefined && r.net !== null
                      ? parseWt(r.net)
                      : Math.max(0, parseWt(r.gross) - parseWt(r.tare));
                    map[key].rows.push({ ...r, idx, netVal: net, srNo: localIdx + 1 });
                    map[key].gross += parseWt(r.gross);
                    map[key].tare += parseWt(r.tare);
                    map[key].net += net;
                    if (!isLinerPackingRow(r)) map[key].drums += 1;
                  });

                  const productLumps = batchGroups.reduce((sum, group) => (
                    sum + parseWt(form.batchSievingLumps?.[packingBatchLumpKey(prodName, group.micron, group.batchNo)])
                  ), 0);

                  return (
                    <div key={`${sectionLabel}-${pIdx}`} style={{ marginBottom: '1.25rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <h4 style={{ margin: 0, fontSize: '0.9rem', fontWeight: 700, color: 'var(--accent-primary)' }}>
                          Product {pIdx + 1}: {sectionLabel}
                          <span style={{ marginLeft: '0.75rem', fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-muted)' }}>
                            Product Lumps: {formatQty(productLumps)} Kg
                          </span>
                        </h4>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <button
                            type="button"
                            className="btn"
                            style={{
                              padding: '0.3rem 0.75rem',
                              fontSize: '0.78rem',
                              fontWeight: 600,
                              borderRadius: '999px',
                              border: '1px solid var(--accent-primary)',
                              color: 'var(--accent-primary)',
                              background: '#fff',
                              whiteSpace: 'nowrap'
                            }}
                            onClick={() => addCustomRow(prodName || form.productName)}
                          >
                            + Add Row
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{
                              padding: '0.3rem 0.75rem',
                              fontSize: '0.78rem',
                              fontWeight: 600,
                              borderRadius: '999px',
                              border: '1px solid var(--accent-primary)',
                              color: 'var(--accent-primary)',
                              background: '#fff',
                              whiteSpace: 'nowrap'
                            }}
                            onClick={() => addUmaNewDrum(prodName || form.productName)}
                          >
                            + Add Uma New Drum
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{
                              padding: '0.3rem 0.75rem',
                              fontSize: '0.78rem',
                              fontWeight: 600,
                              borderRadius: '999px',
                              border: '1px solid var(--accent-primary)',
                              color: 'var(--accent-primary)',
                              background: '#fff',
                              whiteSpace: 'nowrap'
                            }}
                            onClick={() => addPartyEmptyDrum(prodName || form.productName)}
                          >
                            + Add Party Empty Drums
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{
                              padding: '0.3rem 0.75rem',
                              fontSize: '0.78rem',
                              fontWeight: 600,
                              borderRadius: '999px',
                              border: '1px solid var(--accent-primary)',
                              color: 'var(--accent-primary)',
                              background: '#fff',
                              whiteSpace: 'nowrap'
                            }}
                            onClick={() => addLiners(prodName || form.productName)}
                          >
                            + Add Liners
                          </button>
                        </div>
                      </div>
                      <div style={{ maxHeight: '350px', overflowY: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                          <thead>
                            <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-muted)' }}>
                              <th style={{ padding: '0.35rem' }}>Sr No</th>
                              <th style={{ padding: '0.35rem' }}>Batch No</th>
                              <th style={{ padding: '0.35rem' }}>Drum No</th>
                              <th style={{ padding: '0.35rem' }}>Gross Wt (Manual)</th>
                              <th style={{ padding: '0.35rem' }}>Tare Wt (Manual)</th>
                              <th style={{ padding: '0.35rem' }}>Net Wt (Auto)</th>
                              <th style={{ padding: '0.35rem', width: '44px' }}>Del</th>
                            </tr>
                          </thead>
                          <tbody>
                            {prodRows.length === 0 ? (
                              <tr>
                                <td colSpan={7} style={{ padding: '1rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                                  No rows yet — click &quot;+ Add Row&quot; to add drum weights for this product.
                                </td>
                              </tr>
                            ) : (() => {
                              const micronBlocks = [];
                              const micronMap = {};
                              batchGroups.forEach((group) => {
                                const id = String(group.micron || '').trim().toLowerCase();
                                if (!micronMap[id]) {
                                  micronMap[id] = { micron: group.micron || '', groups: [] };
                                  micronBlocks.push(micronMap[id]);
                                }
                                micronMap[id].groups.push(group);
                              });
                              const showMicron = micronBlocks.some((block) => block.micron);
                              return micronBlocks.map((block) => (
                              <React.Fragment key={`${sectionLabel}-micron-${block.micron || 'none'}`}>
                                {showMicron && (
                                  <tr>
                                    <td colSpan={7} style={{ padding: '0.45rem 0.35rem', fontWeight: 800, color: 'var(--accent-primary)', background: 'rgba(155, 98, 196, 0.08)' }}>
                                      Micron: {block.micron || '—'}
                                    </td>
                                  </tr>
                                )}
                                {block.groups.map(group => {
                              const batchLumps = form.batchSievingLumps?.[packingBatchLumpKey(prodName, group.micron, group.batchNo)];
                              const batchEmptyDrums = form.batchPartyEmptyDrums?.[packingBatchLumpKey(prodName, group.micron, group.batchNo)];
                              return (
                              <React.Fragment key={`${sectionLabel}-batch-${block.micron}-${group.batchNo}`}>
                                <tr>
                                  <td colSpan={7} style={{ padding: '0.45rem 0.35rem', background: 'rgba(155, 98, 196, 0.06)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                      <span style={{ fontWeight: 800, color: 'var(--accent-primary)', fontSize: '0.8rem' }}>
                                        Batch {group.batchNo}
                                        <span style={{ marginLeft: '0.75rem', fontWeight: 700 }}>
                                          {group.drums} Drum{group.drums === 1 ? '' : 's'} · Net {formatQty(group.net + parseWt(batchLumps))} Kg
                                        </span>
                                      </span>
                                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                                          <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-muted)' }}>Lumps (Kg):</label>
                                          <QtyDecimalInput
                                            allowEmpty
                                            className="input-field"
                                            style={{ padding: '0.25rem 0.4rem', width: '100px', fontSize: '0.8rem' }}
                                            placeholder="0.000"
                                            value={batchLumps}
                                            onChange={(v) => handleBatchLumpsChange(prodName, group.micron, group.batchNo, v === '' ? '' : v)}
                                          />
                                        </span>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                                          <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-muted)' }}>Party Empty Drums:</label>
                                          <QtyDecimalInput
                                            allowEmpty
                                            className="input-field"
                                            style={{ padding: '0.25rem 0.4rem', width: '100px', fontSize: '0.8rem' }}
                                            placeholder="0.000"
                                            value={batchEmptyDrums}
                                            onChange={(v) => handleBatchEmptyDrumsChange(prodName, group.micron, group.batchNo, v === '' ? '' : v)}
                                          />
                                        </span>
                                      </span>
                                    </div>
                                  </td>
                                </tr>
                                {group.rows.map((r) => (
                                  <tr key={r.idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                                    <td style={{ padding: '0.25rem', fontWeight: 600 }}>{r.srNo}</td>
                                    <td style={{ padding: '0.25rem' }}>
                                      <input type="text" className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem' }} value={r.batchNo || ''} onChange={e => handleCellChange(r.idx, 'batchNo', e.target.value)} />
                                    </td>
                                    <td style={{ padding: '0.25rem' }}>
                                      <input type="text" className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem', width: '60px' }} value={r.drumNo || ''} onChange={e => handleCellChange(r.idx, 'drumNo', e.target.value)} />
                                    </td>
                                    <td style={{ padding: '0.25rem' }}>
                                      <QtyDecimalInput allowEmpty className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem' }} placeholder="—" value={r.gross} onChange={(v) => handleCellChange(r.idx, 'gross', v)} />
                                    </td>
                                    <td style={{ padding: '0.25rem' }}>
                                      <QtyDecimalInput allowEmpty className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem' }} placeholder="—" value={r.tare} onChange={(v) => handleCellChange(r.idx, 'tare', v)} />
                                    </td>
                                    <td style={{ padding: '0.25rem', fontWeight: 600, color: 'var(--accent-primary)' }}>
                                      {r.netVal > 0 ? formatQty(r.netVal) : '0.000'}
                                    </td>
                                    <td style={{ padding: '0.25rem' }}>
                                      <button
                                        type="button"
                                        title="Delete row"
                                        onClick={() => removeRow(r.idx)}
                                        style={{ background: 'transparent', border: 'none', color: 'rgba(239, 68, 68, 0.7)', cursor: 'pointer' }}
                                      >
                                        <Trash2 size={14} />
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                                <tr>
                                  <td colSpan={7} style={{ padding: '0.35rem 0.35rem 0.2rem', textAlign: 'right' }}>
                                    <span style={{ display: 'inline-flex', gap: '0.4rem' }}>
                                      <button
                                        type="button"
                                        className="btn"
                                        style={{
                                          padding: '0.25rem 0.7rem',
                                          fontSize: '0.75rem',
                                          fontWeight: 600,
                                          borderRadius: '999px',
                                          border: '1px solid var(--accent-primary)',
                                          color: 'var(--accent-primary)',
                                          background: '#fff'
                                        }}
                                        onClick={() => addCustomRow(prodName || form.productName, group.batchNo, group.micron)}
                                      >
                                        + Add Row
                                      </button>
                                      <button
                                        type="button"
                                        className="btn"
                                        style={{
                                          padding: '0.25rem 0.7rem',
                                          fontSize: '0.75rem',
                                          fontWeight: 600,
                                          borderRadius: '999px',
                                          border: '1px solid var(--accent-primary)',
                                          color: 'var(--accent-primary)',
                                          background: '#fff'
                                        }}
                                        onClick={() => addUmaNewDrum(prodName || form.productName, group.batchNo, group.micron)}
                                      >
                                        + Add Uma New Drum
                                      </button>
                                      <button
                                        type="button"
                                        className="btn"
                                        style={{
                                          padding: '0.25rem 0.7rem',
                                          fontSize: '0.75rem',
                                          fontWeight: 600,
                                          borderRadius: '999px',
                                          border: '1px solid var(--accent-primary)',
                                          color: 'var(--accent-primary)',
                                          background: '#fff',
                                          whiteSpace: 'nowrap'
                                        }}
                                        onClick={() => addPartyEmptyDrum(prodName || form.productName, group.batchNo, group.micron)}
                                      >
                                        + Add Party Empty Drums
                                      </button>
                                      <button
                                        type="button"
                                        className="btn"
                                        style={{
                                          padding: '0.25rem 0.7rem',
                                          fontSize: '0.75rem',
                                          fontWeight: 600,
                                          borderRadius: '999px',
                                          border: '1px solid var(--accent-primary)',
                                          color: 'var(--accent-primary)',
                                          background: '#fff',
                                          whiteSpace: 'nowrap'
                                        }}
                                        onClick={() => addLiners(prodName || form.productName, group.batchNo, group.micron)}
                                      >
                                        + Add Liners
                                      </button>
                                    </span>
                                  </td>
                                </tr>
                                <tr style={{ background: 'rgba(155, 98, 196, 0.1)', borderBottom: '2px solid var(--accent-primary)' }}>
                                  <td colSpan={2} style={{ padding: '0.45rem 0.35rem', textAlign: 'right', fontWeight: 800, color: 'var(--accent-primary)', fontSize: '0.8rem' }}>
                                    TOTAL — Batch {group.batchNo}
                                  </td>
                                  <td style={{ padding: '0.45rem 0.35rem', fontWeight: 800, textAlign: 'center', color: 'var(--accent-primary)', fontSize: '0.8rem' }}>
                                    {group.drums}
                                  </td>
                                  <td style={{ padding: '0.45rem 0.35rem', fontWeight: 700, textAlign: 'center', fontSize: '0.8rem' }}>
                                    {formatQty(group.gross)}
                                  </td>
                                  <td style={{ padding: '0.45rem 0.35rem', fontWeight: 700, textAlign: 'center', fontSize: '0.8rem' }}>
                                    {formatQty(group.tare)}
                                  </td>
                                  <td style={{ padding: '0.45rem 0.35rem', fontWeight: 800, color: 'var(--accent-primary)' }}>
                                    {formatQty(group.net + parseWt(batchLumps))}
                                  </td>
                                  <td />
                                </tr>
                              </React.Fragment>
                              );
                                })}
                              </React.Fragment>
                              ));
                            })()}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}

                {!displayProducts.length && (
                  <p style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem', padding: '1rem' }}>
                    Enter a product name above, then add weight rows.
                  </p>
                )}

                {form.batches.length > 0 && (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', marginTop: '0.25rem', border: '1px solid var(--border-color)' }}>
                    <tbody>
                      {grandTotal.lumps > 0 && (
                        <tr style={{ borderTop: '1px solid var(--border-color)' }}>
                          <td colSpan={3} style={{ padding: '0.5rem' }} />
                          <td style={{ padding: '0.5rem', fontWeight: 700, textAlign: 'center' }}>Lumps</td>
                          <td style={{ padding: '0.5rem' }} />
                          <td style={{ padding: '0.5rem', fontWeight: 700, textAlign: 'center' }}>{formatQty(grandTotal.lumps)}</td>
                        </tr>
                      )}
                      <tr style={{ background: 'rgba(155, 98, 196, 0.1)', borderTop: '2px solid var(--accent-primary)' }}>
                        <td colSpan={3} style={{ padding: '0.65rem 0.5rem', textAlign: 'right', fontWeight: 800, color: 'var(--accent-primary)', fontSize: '0.85rem' }}>
                          GRAND TOTAL
                        </td>
                        <td style={{ padding: '0.65rem 0.5rem', fontWeight: 800, color: 'var(--accent-primary)', textAlign: 'center' }}>
                          {formatQty(grandTotal.gross)}
                        </td>
                        <td style={{ padding: '0.65rem 0.5rem', fontWeight: 800, color: 'var(--accent-primary)', textAlign: 'center' }}>
                          {formatQty(grandTotal.tare)}
                        </td>
                        <td style={{ padding: '0.65rem 0.5rem', fontWeight: 800, color: 'var(--accent-primary)', textAlign: 'center', minWidth: '90px' }}>
                          {formatQty(grandTotal.net)}
                        </td>
                        <td />
                      </tr>
                    </tbody>
                  </table>
                )}
              </div>

              <div className="erp-form-actions">
                <button type="button" className="btn" onClick={() => { setDraftId(null); setIsModalOpen(false); }}>Cancel</button>
                <SaveDraftButton
                  module="packingLists"
                  title={form.partyName || form.plNo || 'Packing List'}
                  payload={form}
                  draftId={draftId}
                  sourceId={editingPL?.id || ''}
                  onSaved={(saved) => { setDraftId(saved?.id || null); setIsModalOpen(false); }}
                />
                <button type="submit" className="btn erp-primary-btn">
                  {editingPL ? 'Update Packing List' : 'Save & Generate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default PackingList;

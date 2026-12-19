import { formatMoney, formatQty } from '../utils/numberFormat';
import { currentLocalDateTime, formatDate, newestFirst } from '../utils/dateUtils';
import { useIsStaff } from '../hooks/useIsStaff';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { generateDocNumber, nextAvailableDocNumber } from '../utils/numbering';
import DateField from '../components/DateField';
import QtyDecimalInput, { MoneyDecimalInput } from '../components/QtyDecimalInput';
import DcPartyBoxes from '../components/DcPartyBoxes';
import TimeField from '../components/TimeField';
import { 
  FileText, Activity, UploadCloud, Package, Truck, 
  FileSpreadsheet, FileCheck, CheckCircle, CheckCircle2, ChevronsRight, Clock, X, Plus, Edit2, Trash2,
  Search, ArrowRightToLine, Hand, Ban, Layers, Settings, Hourglass, Eye, Pencil, MoreVertical, RotateCw
} from 'lucide-react';
import { viewPDF, padBPRBatchRows } from '../utils/pdfExport';
import DocDownloadButtons from '../components/DocDownloadButtons';
import ExportButton from '../components/ExportButton';
import {
  enrichPIForPrint,
  enrichTIForPrint,
  findAnyProformaInvoice,
  findAnyTaxInvoice,
  getFreshMaterialReceipt,
  getLinkedPITermsForTI,
  getMRProductChargeSettings,
  getChargeSlotQty,
  formatChargeSlotLabel,
  initProductChargesFromMR as initProductChargesFromMRShared,
  normalizeProductChargesFromDoc,
  resolveReceiptChargesForDoc,
  resolveTIProductChargesForDoc,
  sanitizeProductCharges,
  applyPackingListCharges,
  resolveProductChargeKey,
  calcProductChargesSubtotal as calcProductChargesSubtotalShared,
  qtyInputValue,
  rateInputValue,
  CHARGE_KEYS,
  STANDARD_CHARGES_LIST
} from '../utils/documentCharges';
import { DEFAULT_INVOICE_TERMS_TEXT, DEFAULT_PI_TERMS_TEXT } from '../utils/printTheme';
import {
  getReceiptProductNames,
  getProductBatches,
  getProductQty,
  getProductDrums,
  getReceiptProductLabel,
  getReceiptProductSummaries,
  getProductDisplayIndex,
  resolveReceiptProductName,
  receiptProductOptions,
  findReceiptDoc,
  findDedicatedReceiptDoc,
  findAnyPackingList,
  buildBprRowsForProduct,
  getPLDisplayProductLabel,
  buildPLProductSummaries,
  getMRReceivedQty,
  buildPLBatchesFromMR,
  buildUnderProcessRows,
  buildDCFieldsFromProducts,
  getDCDefaultSelectedProducts,
  getPLDefaultSelectedProducts,
  getProductsNeedingPL,
  plRowMicron,
  buildPLFieldsFromProducts,
  plBatchRowKey,
  getPartyProductForMR,
  resolveDocNickAndPsd,
  enrichBPRForPrint,
  getProductMicronSlots,
  findBprForProductMicron,
  isProductEwayDone,
  countPackingDrums,
  isLinerPackingRow,
  nextPackingDrumNo,
  packingRowStaysWithAnchor,
  receiptDispatchStatus,
  productsCoveredByDoc
} from '../utils/receiptProducts';
import SearchableSelect from '../components/SearchableSelect';
import GstTaxBlock from '../components/GstTaxBlock';
import { GST_TYPE_CGST_SGST, normalizeGstType } from '../utils/taxInvoiceLayout';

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

const CHARGES_LIST = STANDARD_CHARGES_LIST;

const emptyChargeFlags = () => Object.fromEntries(CHARGE_KEYS.map(k => [k, false]));
const emptyChargeRates = () => Object.fromEntries(CHARGE_KEYS.map(k => [k, 0]));
const emptyChargeQtys = () => Object.fromEntries(CHARGE_KEYS.map(k => [k, '']));

const isMaterialQtyCharge = (key) => ['processing', 'sieving', 'cleaning'].includes(key);

const buildChargeQtys = (settings, materialQty = 0) => {
  const qtys = { ...emptyChargeQtys(), ...(settings?.qtys || {}) };
  CHARGE_KEYS.forEach(k => {
    if (isMaterialQtyCharge(k)) {
      const saved = settings?.qtys?.[k];
      const savedNum = saved === '' || saved == null ? 0 : parseFloat(saved);
      if (!savedNum) {
        qtys[k] = materialQty || '';
      }
    }
  });
  return qtys;
};

const parseChargeNumber = (val, fallback = 0) => {
  if (val === '' || val == null) return fallback;
  const n = parseFloat(val);
  return Number.isNaN(n) ? fallback : n;
};

const parseChargeFieldValue = (val) => {
  if (val === '') return '';
  const n = parseFloat(val);
  return Number.isNaN(n) ? val : n;
};

const formatWeightNet = (val) => formatQty(val);

const getChargeLineQty = (pc, key, materialQty) => {
  const q = pc.qtys?.[key];
  if (isMaterialQtyCharge(key)) return parseChargeNumber(q, materialQty || 0);
  return parseChargeNumber(q, 0);
};

const normalizeProductCharges = (productCharges, legacyDoc, mr, prodOpts, fallbackProductName) =>
  normalizeProductChargesFromDoc(
    productCharges,
    legacyDoc,
    mr,
    prodOpts,
    prodOpts?.party
  ) || (() => {
    const prodName = fallbackProductName || mr?.productName || 'Product';
    const materialQty = getProductQty(mr, prodName, prodOpts);
    return {
      [prodName]: {
        charges: { ...emptyChargeFlags(), ...(legacyDoc?.charges || {}) },
        rates: { ...emptyChargeRates(), ...(legacyDoc?.rates || {}) },
        qtys: buildChargeQtys({ qtys: legacyDoc?.qtys }, materialQty)
      }
    };
  })();

/** Same charge resolution as direct PI (handles productSettings name|||psd keys). */
const getMRProductSettings = (mr, party, prodName) =>
  getMRProductChargeSettings(mr, party, prodName);

const UP_EDIT_LOCK = {
  PI: { moduleKey: 'invoices', moduleLabel: 'Proforma Invoice', path: '/invoices-pi', labelKey: 'invoiceNo' },
  TI: { moduleKey: 'invoices', moduleLabel: 'Tax Invoice', path: '/tax-invoice', labelKey: 'invoiceNo' },
  BPR: { moduleKey: 'bprs', moduleLabel: 'BPR', path: '/bpr', labelKey: 'bprNo' },
  PSD: { moduleKey: 'psds', moduleLabel: 'PSD', path: '/psd', labelKey: 'psdNo' },
  PL: { moduleKey: 'packingLists', moduleLabel: 'Packing List', path: '/packing-list', labelKey: 'plNo' },
  DC: { moduleKey: 'deliveryChallans', moduleLabel: 'Delivery Challan', path: '/dc', labelKey: 'dcNo' },
  PO: { moduleKey: 'purchaseOrders', moduleLabel: 'Purchase Order', path: '/purchase-orders', labelKey: 'poNo' }
};

const processDocLabel = (cellType) => ({
  EWAY: 'E-Way Bill',
  PI: 'Proforma Invoice',
  DC: 'Delivery Challan',
  PO: 'Purchase Order',
  TI: 'Tax Invoice'
}[cellType] || cellType);

const initProductChargesFromMR = (mr, party, productOptions = {}) =>
  initProductChargesFromMRShared(mr, party, { party, ...productOptions });

const calcProductChargesSubtotal = (productCharges, mr, qtyResolver, productOptions = {}) => {
  const names = Object.keys(productCharges || {});
  return names.reduce((sum, prodName) => {
    const pc = productCharges[prodName] || {};
    const qty = qtyResolver
      ? qtyResolver(prodName)
      : getChargeSlotQty(mr, prodName, productOptions);
    return sum + CHARGE_KEYS.reduce((s, key) => {
      if (!pc.charges?.[key]) return s;
      const rate = parseChargeNumber(pc.rates?.[key], 0);
      const lineQty = key === 'processing'
        ? (qty || getChargeLineQty(pc, key, qty))
        : getChargeLineQty(pc, key, qty);
      return s + lineQty * rate;
    }, 0);
  }, 0);
};

const findPI = (data, mrId) => findAnyProformaInvoice(data.invoices, mrId);
const findBPR = (data, mrId, productName = '', psdReq = '') =>
  findBprForProductMicron(data.bprs || [], mrId, productName, psdReq);
const findPSD = (data, mrId, productName = '') =>
  findReceiptDoc(data.psds, mrId, productName);
const findPL = (data, mrId, productName = '') => {
  if (productName) {
    return findReceiptDoc(data.packingLists, mrId, productName);
  }
  return findAnyPackingList(data.packingLists, mrId);
};
const findDC = (data, mrId, productName = '') =>
  findReceiptDoc(data.deliveryChallans, mrId, productName);
const findTI = (data, mrId, productName = '') => {
  const any = findAnyTaxInvoice(data.invoices, mrId);
  if (any) return any;
  return findReceiptDoc(data.invoices, mrId, productName, inv => inv.invoiceNo?.includes('/IN/'));
};

const UP_SHARED_DOC_TYPES = new Set(['PI', 'TI']);
const upProductKey = (productName = '') => String(productName || '_').trim() || '_';

const isMovedToProcessingSheet = (mr, productName = '') => {
  const flag = mr?.movedToProcessingSheet;
  if (flag === true) {
    return !String(mr?.productName || '').includes(',');
  }
  if (!flag || typeof flag !== 'object') return false;
  return !!flag[upProductKey(productName)];
};

const getProcessFlag = (mr, productName = '', type, field) => {
  const map = mr?.[field];
  if (!map || typeof map !== 'object') return false;
  const key = upProductKey(productName);
  if (map[key]?.[type]) return true;
  if (UP_SHARED_DOC_TYPES.has(type)) {
    return Object.values(map).some((bucket) => bucket && bucket[type]);
  }
  return false;
};

const getProcessManualDone = (mr, productName = '', type) =>
  getProcessFlag(mr, productName, type, 'processManualDone');

const getProcessNotRequired = (mr, productName = '', type) =>
  getProcessFlag(mr, productName, type, 'processNotRequired');

const isProcessStepPassed = (mr, productName = '', type) =>
  getProcessManualDone(mr, productName, type) || getProcessNotRequired(mr, productName, type);

/** E-Way is done only for the product whose own Delivery Challan carries the bill. */
const isEwayBillDone = (data, mr, productName = '') =>
  isProductEwayDone(data, mr, productName);

const isUnderProcessRowComplete = (data, mr, productName = '') => {
  const pi = findPI(data, mr.id);
  const microns = productName ? getProductMicronSlots(mr, productName, receiptProductOptions(mr, data)) : [''];
  const bpr = microns.every((m) => findBPR(data, mr.id, productName, m));
  const psd = findPSD(data, mr.id, productName);
  const pl = findPL(data, mr.id, productName);
  const dc = findDC(data, mr.id, productName);
  const ti = findTI(data, mr.id, productName);
  const passed = (type) => isProcessStepPassed(mr, productName, type);
  return Boolean(
    (pi || passed('PI')) &&
    (bpr || passed('BPR')) &&
    (psd || passed('PSD')) &&
    (pl || passed('PL')) &&
    (dc || passed('DC')) &&
    (ti || passed('TI')) &&
    isEwayBillDone(data, mr, productName)
  );
};

const initProductChargesForScope = (mr, party, prodOpts, activeProductName) => {
  if (!activeProductName) return initProductChargesFromMR(mr, party, prodOpts);
  const canonical = resolveReceiptProductName(mr, activeProductName, { party, ...prodOpts });
  const settings = getMRProductSettings(mr, party, canonical);
  const materialQty = getProductQty(mr, canonical, prodOpts);
  return {
    [canonical]: {
      charges: { ...emptyChargeFlags(), ...(settings.charges || {}) },
      rates: { ...emptyChargeRates(), ...(settings.rates || {}) },
      qtys: buildChargeQtys(settings, materialQty)
    }
  };
};

const renderChargeRow = (item, pc, prodName, materialQty, toggleCharge, handleQtyChange, handleRateChange) => (
  <div key={item.key} className="charge-row">
    <label>
      <input type="checkbox" checked={pc.charges[item.key]} onChange={() => toggleCharge(prodName, item.key)} />
      {item.label}
    </label>
    {pc.charges[item.key] && (
      <div className="charge-row-fields">
        <span>Qty:</span>
        <QtyDecimalInput
          allowEmpty
          className="input-field input-compact"
          value={pc.qtys?.[item.key]}
          placeholder="NIL"
          onChange={(v) => handleQtyChange(prodName, item.key, v)}
        />
        <span>Rate: ₹</span>
        <MoneyDecimalInput
          allowEmpty
          className="input-field input-compact"
          style={{ width: '110px' }}
          value={pc.rates[item.key]}
          placeholder="0"
          onChange={(v) => handleRateChange(prodName, item.key, v)}
        />
      </div>
    )}
  </div>
);

const getScopedProductNames = (mr, prodOpts, activeProductName) => {
  if (!activeProductName) return getReceiptProductNames(mr, prodOpts);
  return [resolveReceiptProductName(mr, activeProductName, prodOpts)];
};

const MRProductSummary = ({ mr, party, productOptions = {}, onlyProduct = '' }) => {
  const opts = { party, ...productOptions };
  const allProductNames = getReceiptProductNames(mr, opts);
  let productNames = allProductNames;
  if (onlyProduct) {
    const resolved = resolveReceiptProductName(mr, onlyProduct, opts);
    productNames = allProductNames.filter(p => (p || '').trim().toLowerCase() === (resolved || '').trim().toLowerCase());
    if (!productNames.length && resolved) productNames = [resolved];
  }
  if (!productNames.length) {
    return (
      <div className="product-block">
        <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.85rem' }}>
          Product: {onlyProduct || mr.productName || '—'}
        </p>
      </div>
    );
  }
  return (
    <div style={{ marginBottom: '1.25rem' }}>
      {productNames.map((prodName) => {
        const displayIdx = getProductDisplayIndex(mr, prodName, opts);
        const settings = getMRProductSettings(mr, party, prodName);
        const batches = getProductBatches(mr, prodName, opts);
        const qty = getProductQty(mr, prodName, opts);
        const drums = batches.reduce((s, b) => s + (parseInt(b.drums) || 0), 0);
        const prodConfig = (party?.products || []).find(
          p => (p.name || '').trim().toLowerCase() === (prodName || '').trim().toLowerCase()
        );
        return (
          <div key={prodName} className="product-block">
            <h4>
              Product {displayIdx}: {prodName}
              {settings.nickName ? ` (${settings.nickName})` : ''}
            </h4>
            <p style={{ margin: '0 0 0.5rem', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              PSD: {prodConfig?.psdReq || batches[0]?.psdReq || '—'} · {formatQty(qty)} Kg · {drums} drums · {batches.length} batch{batches.length !== 1 ? 'es' : ''}
            </p>
            {batches.length > 0 && (
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                {batches.map((b, i) => (
                  <span key={i} style={{ display: 'inline-block', marginRight: '0.65rem' }}>
                    {b.batchNo || '—'} ({b.drums} drum{b.drums !== 1 ? 's' : ''}, {formatQty(b.qty || 0)} Kg)
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

const UnderProcess = () => {
  const { data, updateData, updateItem, setData, incrementSerial, deleteItemSoftly } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit } = useEditApproval();
  const [activeModal, setActiveModal] = useState(null);
  const [resumeDraft, setResumeDraft] = useState(null);
  const [activeTab, setActiveTab] = useState('All');
  const [modalContext, setModalContext] = useState(null); // Active M.R. record
  const [editingDoc, setEditingDoc] = useState(null); // If editing an existing doc
  const [showDocPopover, setShowDocPopover] = useState(null); // { cellType, doc, mrId } for blue click
  const [showPendingPopover, setShowPendingPopover] = useState(null); // { cellType, mr, productName, x, y }
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [viewProcessRow, setViewProcessRow] = useState(null);

  useEffect(() => {
    (data.materialReceipts || []).forEach((mr) => {
      if (!mr || mr.isDeleted) return;
      const current = mr.status || 'Pending';
      if (!['', 'Pending', 'Completed', 'Partially Completed'].includes(current)) return;
      const next = receiptDispatchStatus(data, mr);
      if (next === current) return;
      updateItem('materialReceipts', mr.id, { ...mr, status: next });
    });
  }, [data.bprs, data.packingLists, data.deliveryChallans, data.invoices, data.materialReceipts, updateItem]);

  const processRows = useMemo(
    () => newestFirst(
      buildUnderProcessRows(data.materialReceipts, data).filter(
        ({ mr, productName }) => !isMovedToProcessingSheet(mr, productName)
      ),
      (row) => row.mr
    ),
    [data]
  );
  const partyOptions = useMemo(() => (
    [...new Set(processRows.map((r) => r.mr?.partyName).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b))
  ), [processRows]);
  const productOptions = useMemo(() => (
    [...new Set(processRows.map((r) => r.productName || r.mr?.productName).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b))
  ), [processRows]);

  // ----------------------------------------------------
  // Document Search & Helper Helpers
  // ----------------------------------------------------
  const getPI = (mrId) => findPI(data, mrId);
  const getBPR = (mrId, productName = '', psdReq = '') => findBPR(data, mrId, productName, psdReq);
  const getPSD = (mrId, productName = '') => findPSD(data, mrId, productName);
  const getPL = (mrId, productName = '') => findPL(data, mrId, productName);
  const getDC = (mrId, productName = '') => findDC(data, mrId, productName);
  const getTI = (mrId, productName = '') => findTI(data, mrId, productName);

  const upSummary = useMemo(() => {
    const counts = {
      All: processRows.length,
      Pending: 0,
      PendingOnly: 0,
      InProcess: 0,
      PI: 0,
      BPR: 0,
      PSD: 0,
      PL: 0,
      DC: 0,
      EWAY: 0,
      TI: 0,
      Done: 0,
      dcDone: 0
    };
    processRows.forEach(({ mr, productName, prodOpts }) => {
      const passed = (t) => isProcessStepPassed(mr, productName, t);
      const piOk = Boolean(getPI(mr.id) || passed('PI'));
      const slots = getProductMicronSlots(mr, productName, prodOpts);
      const bprOk = slots.every((m) => findBPR(data, mr.id, productName, m) || passed('BPR'));
      const psdOk = Boolean(getPSD(mr.id, productName) || passed('PSD'));
      const plOk = Boolean(getPL(mr.id, productName) || passed('PL'));
      const dcOk = Boolean(getDC(mr.id, productName) || passed('DC'));
      const ewayOk = isEwayBillDone(data, mr, productName);
      const tiOk = Boolean(getTI(mr.id, productName) || passed('TI'));
      const isComplete = piOk && bprOk && psdOk && plOk && dcOk && ewayOk && tiOk;
      const hasAnyDone = piOk || bprOk || psdOk || plOk || dcOk || ewayOk || tiOk;
      if (isComplete) counts.Done += 1;
      else {
        counts.Pending += 1;
        if (hasAnyDone) counts.InProcess += 1;
        else counts.PendingOnly += 1;
      }
      if (!piOk) counts.PI += 1;
      if (!bprOk) counts.BPR += 1;
      if (!psdOk) counts.PSD += 1;
      if (!plOk) counts.PL += 1;
      if (!dcOk) counts.DC += 1;
      else counts.dcDone += 1;
      if (!ewayOk) counts.EWAY += 1;
      if (!tiOk) counts.TI += 1;
    });
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [processRows, data]);

  const filteredProcessRows = useMemo(() => (
    processRows.filter(({ mr, productName, prodOpts }) => {
      const partyName = mr.partyName || '';
      const prodName = productName || mr.productName || '';
      if (partyFilter && partyName !== partyFilter) return false;
      if (productFilter && prodName !== productFilter) return false;
      if (searchTerm) {
        const q = searchTerm.toLowerCase();
        const hay = `${partyName} ${prodName} ${mr.receiptNo || ''} ${mr.partyDocNo || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const pi = getPI(mr.id);
      const psd = getPSD(mr.id, productName);
      const pl = getPL(mr.id, productName);
      const dc = getDC(mr.id, productName);
      const ti = getTI(mr.id, productName);
      const passed = (type) => isProcessStepPassed(mr, productName, type);
      const slots = getProductMicronSlots(mr, productName, prodOpts);
      const bprOk = slots.every((m) => findBPR(data, mr.id, productName, m) || passed('BPR'));
      const isComplete = isUnderProcessRowComplete(data, mr, productName);
      const hasAnyDone = Boolean(
        (pi || passed('PI'))
        || bprOk
        || (psd || passed('PSD'))
        || (pl || passed('PL'))
        || (dc || passed('DC'))
        || isEwayBillDone(data, mr, productName)
        || (ti || passed('TI'))
      );
      if (activeTab === 'Done') return isComplete;
      if (activeTab === 'Pending') return !isComplete;
      if (activeTab === 'PendingOnly') return !isComplete && !hasAnyDone;
      if (activeTab === 'InProcess') return !isComplete && hasAnyDone;
      if (activeTab === 'PI') return !(pi || passed('PI'));
      if (activeTab === 'BPR') return !bprOk;
      if (activeTab === 'PSD') return !(psd || passed('PSD'));
      if (activeTab === 'PL') return !(pl || passed('PL'));
      if (activeTab === 'DC') return !(dc || passed('DC'));
      if (activeTab === 'TI') return !(ti || passed('TI'));
      if (activeTab === 'EWAY' || activeTab === 'EWDC' || activeTab === 'EWTI') {
        return !isEwayBillDone(data, mr, productName);
      }
      return true;
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [processRows, partyFilter, productFilter, searchTerm, activeTab, data]);

  const handlePendingClick = (mr, type, productName = '', e) => {
    if (e) {
      e.stopPropagation();
      setShowPendingPopover({
        cellType: type,
        mr,
        productName: productName || '',
        x: e.clientX,
        y: e.clientY
      });
      return;
    }
    openDocGenerator(mr, type, productName);
  };

  const openDocGenerator = (mr, type, productName = '', psdReq = '') => {
    setResumeDraft(null);
    if (type === 'PI') {
      const existing = findPI(data, mr.id);
      if (existing) {
        setModalContext({ mr, productName });
        setEditingDoc(existing);
        setActiveModal(type);
        return;
      }
    }
    if (type === 'PL') {
      const existing = findPL(data, mr.id, productName);
      if (existing) {
        setModalContext({ mr, productName });
        setEditingDoc(existing);
        setActiveModal(type);
        return;
      }
    }
    if (type === 'TI') {
      const existing = findTI(data, mr.id);
      if (existing) {
        setModalContext({ mr, productName: '' });
        setEditingDoc(existing);
        setActiveModal(type);
        return;
      }
    }
    if (type === 'BPR' && productName) {
      const micron = String(psdReq || '').trim();
      const existing = findBPR(data, mr.id, productName, micron);
      setModalContext({ mr, productName, psdReq: micron });
      setEditingDoc(existing || null);
      setActiveModal(type);
      return;
    }
    setModalContext({ mr, productName, psdReq: psdReq || '' });
    setEditingDoc(null);
    setActiveModal(type);
  };

  const setProcessFlag = (mr, productName, type, field, value) => {
    const key = upProductKey(productName);
    const currentMap = { ...(mr[field] || {}) };
    const bucket = { ...(currentMap[key] || {}) };
    if (value) bucket[type] = true;
    else delete bucket[type];
    if (Object.keys(bucket).length) currentMap[key] = bucket;
    else delete currentMap[key];
    updateItem('materialReceipts', mr.id, {
      ...mr,
      [field]: currentMap
    });
  };

  const setManualDoneFlag = (mr, productName, type, value) => {
    setProcessFlag(mr, productName, type, 'processManualDone', value);
  };

  const setNotRequiredFlag = (mr, productName, type, value) => {
    setProcessFlag(mr, productName, type, 'processNotRequired', value);
  };

  const handleMarkDoneManually = () => {
    if (!showPendingPopover) return;
    const { mr, productName, cellType } = showPendingPopover;
    setManualDoneFlag(mr, productName, cellType, true);
    setShowPendingPopover(null);
  };

  const handleMarkNotRequired = () => {
    if (!showPendingPopover) return;
    const { mr, productName, cellType } = showPendingPopover;
    setNotRequiredFlag(mr, productName, cellType, true);
    setShowPendingPopover(null);
  };

  const handleClearManualDone = (mr, productName, type) => {
    setManualDoneFlag(mr, productName, type, false);
  };

  const handleClearNotRequired = (mr, productName, type) => {
    setNotRequiredFlag(mr, productName, type, false);
  };

  const handleGenerateFromPending = () => {
    if (!showPendingPopover) return;
    const { mr, productName, cellType } = showPendingPopover;
    setShowPendingPopover(null);
    openDocGenerator(mr, cellType, productName);
  };

  const handleMoveToProcessingSheet = (mr, productName = '') => {
    if (!window.confirm('Move this material from Under Process to Processing Sheet?')) return;
    const key = upProductKey(productName);
    const current = mr.movedToProcessingSheet;
    let next;
    if (current === true) return;
    if (current && typeof current === 'object') {
      next = { ...current, [key]: true };
    } else {
      next = { [key]: true };
    }
    updateItem('materialReceipts', mr.id, {
      ...mr,
      movedToProcessingSheet: next,
      movedToProcessingSheetAt: new Date().toISOString()
    });
  };

  const handleBlueClick = (mrId, cellType, doc, productName, e) => {
    e.stopPropagation();
    setShowDocPopover({ cellType, doc, mrId, productName, x: e.clientX, y: e.clientY });
  };

  const handleEditDoc = () => {
    const { cellType, doc, mrId, productName } = showDocPopover;
    const lock = UP_EDIT_LOCK[cellType];
    if (lock && !guardEdit({
      moduleKey: lock.moduleKey,
      moduleLabel: lock.moduleLabel,
      path: lock.path,
      record: doc,
      label: doc?.[lock.labelKey] || processDocLabel(cellType)
    })) return;
    const mr = data.materialReceipts.find(r => r.id === mrId);
    setModalContext({ mr, productName: productName || '' });
    setEditingDoc(doc);
    setShowDocPopover(null);
    setActiveModal(cellType);
  };

  const handleDeleteDoc = () => {
    const { cellType, doc, mrId, productName } = showDocPopover;
    if (window.confirm(`Are you sure you want to delete this ${processDocLabel(cellType)} document?`)) {
      if (cellType === 'PI' || cellType === 'TI') {
        deleteItemSoftly('invoices', doc.id);
      } else if (cellType === 'BPR') {
        deleteItemSoftly('bprs', doc.id);
      } else if (cellType === 'PSD') {
        deleteItemSoftly('psds', doc.id);
      } else if (cellType === 'PL') {
        deleteItemSoftly('packingLists', doc.id);
      } else if (cellType === 'DC') {
        deleteItemSoftly('deliveryChallans', doc.id);
      } else if (cellType === 'EWAY' || cellType === 'EWDC' || cellType === 'EWTI') {
        const dc = getDC(mrId, productName);
        const ti = getTI(mrId, productName);
        if (dc && (!productName || productsCoveredByDoc(dc).some((name) => name.trim().toLowerCase() === String(productName).trim().toLowerCase()))) {
          updateItem('deliveryChallans', dc.id, { ...dc, ewayBillNo: '', ewayBillDate: '', ewayBillPurpose: '' });
        }
        const tiProducts = productsCoveredByDoc(ti);
        const tiIsThisProductOnly = ti && productName && tiProducts.length === 1
          && tiProducts[0].trim().toLowerCase() === String(productName).trim().toLowerCase();
        if (tiIsThisProductOnly) {
          updateItem('invoices', ti.id, { ...ti, ewayBillNo: '', ewayBillDate: '' });
        }
        const mrRow = data.materialReceipts.find((r) => r.id === mrId);
        if (mrRow) setManualDoneFlag(mrRow, productName, 'EWAY', false);
      }
      setShowDocPopover(null);
    }
  };

  const handleViewPDF = () => {
    const { cellType, doc } = showDocPopover;
    const payload = cellType === 'PI' ? enrichPIForPrint(doc, data) : doc;
    viewPDF(cellType, payload);
    setShowDocPopover(null);
  };

  const renderDocCell = (mr, productName, type, doc, { printDoc, disabled = false, eway = false } = {}) => {
    const manual = getProcessManualDone(mr, productName, type);
    const notRequired = getProcessNotRequired(mr, productName, type);
    const generatedDone = eway ? !!(doc && doc.ewayBillNo) : !!doc;

    if (generatedDone) {
      return (
        <td className="center">
          {printDoc ? (
            <div className="doc-done-group">
              <button onClick={() => printDoc()} className="doc-icon-btn" title="View / Print">
                <FileText size={14} />
              </button>
              <button onClick={(e) => handleBlueClick(mr.id, type, doc, productName, e)} className="doc-done">
                <CheckCircle size={12} /> Done
              </button>
            </div>
          ) : (
            <button onClick={(e) => handleBlueClick(mr.id, type, doc, productName, e)} className="doc-done">
              <CheckCircle size={12} /> Done
            </button>
          )}
        </td>
      );
    }

    if (notRequired) {
      return (
        <td className="center">
          <button
            type="button"
            onClick={() => handleClearNotRequired(mr, productName, type)}
            className="doc-done doc-not-required"
            title="Marked not required — click to undo"
          >
            <Ban size={12} /> Not Required
          </button>
        </td>
      );
    }

    if (manual) {
      return (
        <td className="center">
          <button
            type="button"
            onClick={() => handleClearManualDone(mr, productName, type)}
            className="doc-done doc-done-manual"
            title="Marked done manually — click to undo"
          >
            <Hand size={12} /> Done Manually
          </button>
        </td>
      );
    }

    return (
      <td className="center">
        <button
          type="button"
          onClick={(e) => handlePendingClick(mr, type, productName, e)}
          className="doc-pending"
          disabled={disabled}
        >
          <Clock size={12} /> Pending
        </button>
      </td>
    );
  };

  const docStatus = (doc, no) => (doc ? (no || 'Done') : 'Pending');
  const underProcessExport = filteredProcessRows.map(({ mr, productName, prodOpts }) => {
    const pi = getPI(mr.id);
    const bpr = getBPR(mr.id, productName);
    const psd = getPSD(mr.id, productName);
    const pl = getPL(mr.id, productName);
    const dc = getDC(mr.id, productName);
    const ti = getTI(mr.id, productName);
    const rowQty = productName
      ? (getProductQty(mr, productName, prodOpts) || 0)
      : (parseFloat(mr.totalQty) || parseFloat(mr.receivedQty) || 0);
    return {
      date: formatDate(mr.date),
      partyName: mr.partyName || '',
      productName: productName || mr.productName || '',
      qty: rowQty,
      pi: docStatus(pi, pi?.invoiceNo),
      bpr: docStatus(bpr, bpr?.bprNo),
      psd: docStatus(psd, psd?.psdNo),
      pl: docStatus(pl, pl?.plNo),
      dc: docStatus(dc, dc?.dcNo),
      eway: isEwayBillDone(data, mr, productName) ? 'Done' : 'Pending',
      ti: docStatus(ti, ti?.invoiceNo)
    };
  });

  const openNextPendingStep = (mr, productName, prodOpts) => {
    const passed = (t) => isProcessStepPassed(mr, productName, t);
    if (!(getPI(mr.id) || passed('PI'))) return openDocGenerator(mr, 'PI', productName);
    const slots = getProductMicronSlots(mr, productName, prodOpts);
    const pendingMicron = slots.find((m) => !(findBPR(data, mr.id, productName, m) || passed('BPR')));
    if (pendingMicron !== undefined) return openDocGenerator(mr, 'BPR', productName, pendingMicron);
    if (!(getPSD(mr.id, productName) || passed('PSD'))) return openDocGenerator(mr, 'PSD', productName);
    if (!(getPL(mr.id, productName) || passed('PL'))) return openDocGenerator(mr, 'PL', productName);
    if (!(getDC(mr.id, productName) || passed('DC'))) return openDocGenerator(mr, 'DC', productName);
    if (!isEwayBillDone(data, mr, productName)) return openDocGenerator(mr, 'EWAY', productName);
    if (!(getTI(mr.id, productName) || passed('TI'))) return openDocGenerator(mr, 'TI', productName);
    setViewProcessRow({ mr, productName, prodOpts });
    return undefined;
  };

  return (
    <div className="under-process-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Under Process</h1>
          <p className="eway-header-sub">Track document generation status for materials in process.</p>
        </div>
        <div className="eway-header-actions">
          <ExportButton
            data={underProcessExport}
            columns={[
              { label: 'Material Received Date', key: 'date' },
              { label: 'Party Name', key: 'partyName' },
              { label: 'Product', key: 'productName' },
              { label: 'Qty (kg)', key: 'qty' },
              { label: 'Proforma Invoice', key: 'pi' },
              { label: 'BPR', key: 'bpr' },
              { label: 'PSD', key: 'psd' },
              { label: 'Packing List', key: 'pl' },
              { label: 'Delivery Challan', key: 'dc' },
              { label: 'E-Way Bill', key: 'eway' },
              { label: 'Tax Invoice', key: 'ti' }
            ]}
            filename="Under_Process"
            title="Under Process"
          />
        </div>
      </header>
      {['PI', 'BPR', 'PSD', 'PL', 'DC', 'EWAY', 'TI'].map((kind) => (
        <DraftTray
          key={kind}
          module={`underProcess${kind}`}
          onOpen={(draft) => {
            const mr = (data.materialReceipts || []).find((row) => String(row.id) === String(draft.meta?.receiptId) && !row.isDeleted);
            if (!mr) {
              alert('The material receipt for this draft is no longer available.');
              return;
            }
            const lists = {
              PI: data.invoices,
              TI: data.invoices,
              BPR: data.bprs,
              PSD: data.psds,
              PL: data.packingLists,
              DC: data.deliveryChallans
            };
            const existing = draft.sourceId
              ? (lists[kind] || []).find((row) => String(row.id) === String(draft.sourceId) && !row.isDeleted) || null
              : null;
            setResumeDraft(draft);
            setModalContext({
              mr,
              productName: draft.meta?.productName || '',
              psdReq: draft.meta?.psdReq || ''
            });
            setEditingDoc(existing);
            setActiveModal(draft.meta?.modal || kind);
          }}
        />
      ))}

      {/* 8 KPI Summary Cards */}
      <div className="up-kpi-grid">
        <button
          type="button"
          className={`eway-kpi-card up-kpi-card tone-total${activeTab === 'All' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('All')}
        >
          <span className="eway-kpi-icon">
            <Layers size={18} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total M.R.</span>
            <span className="eway-kpi-value">{upSummary.All}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card up-kpi-card tone-transit${activeTab === 'InProcess' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('InProcess')}
        >
          <span className="eway-kpi-icon">
            <Settings size={18} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">In Process</span>
            <span className="eway-kpi-value">{upSummary.InProcess}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card up-kpi-card tone-pending${activeTab === 'PendingOnly' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('PendingOnly')}
        >
          <span className="eway-kpi-icon">
            <Hourglass size={18} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Pending</span>
            <span className="eway-kpi-value">{upSummary.PendingOnly}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card up-kpi-card tone-generated${activeTab === 'Done' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('Done')}
        >
          <span className="eway-kpi-icon">
            <CheckCircle2 size={18} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Completed</span>
            <span className="eway-kpi-value">{upSummary.Done}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card up-kpi-card tone-dc${activeTab === 'DC' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('DC')}
        >
          <span className="eway-kpi-icon">
            <Truck size={18} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Delivery Challan</span>
            <span className="eway-kpi-value">{upSummary.dcDone}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card up-kpi-card tone-advance${activeTab === 'EWAY' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('EWAY')}
        >
          <span className="eway-kpi-icon">
            <FileText size={18} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">E-Way Bill</span>
            <span className="eway-kpi-value">{upSummary.EWAY}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card up-kpi-card tone-ti-alert${activeTab === 'TI' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('TI')}
        >
          <span className="eway-kpi-icon">
            <FileSpreadsheet size={18} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Tax Invoice</span>
            <span className="eway-kpi-value">{upSummary.TI}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card up-kpi-card tone-done-muted${activeTab === 'Done' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('Done')}
        >
          <span className="eway-kpi-icon">
            <CheckCircle size={18} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Done</span>
            <span className="eway-kpi-value">{upSummary.Done}</span>
          </span>
        </button>
      </div>

      <div className="tab-bar" style={{ marginBottom: 0 }}>
        {[
          { id: 'All', label: `All (${upSummary.All})` },
          { id: 'Pending', label: `Pending (${upSummary.Pending})` },
          { id: 'PI', label: `Proforma Invoice (${upSummary.PI})` },
          { id: 'BPR', label: `BPR (${upSummary.BPR})` },
          { id: 'PSD', label: `PSD (${upSummary.PSD})` },
          { id: 'PL', label: `PL (${upSummary.PL})` },
          { id: 'DC', label: `Delivery Challan (${upSummary.DC})` },
          { id: 'EWAY', label: `E-Way Bill (${upSummary.EWAY})` },
          { id: 'TI', label: `Tax Invoice (${upSummary.TI})` },
          { id: 'Done', label: `Done (${upSummary.Done})` }
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`tab-btn${activeTab === tab.id ? ' active' : ''}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <form
        className="eway-filter-bar"
        onSubmit={(e) => e.preventDefault()}
      >
        <div className="eway-search-box">
          <Search size={16} className="eway-search-icon" />
          <input
            type="text"
            className="input-field"
            placeholder="Search party, product or receipt..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <div className="eway-filter-select" style={{ flex: '0 0 210px', minWidth: '170px' }}>
          <SearchableSelect
            className="input-field"
            value={partyFilter}
            onChange={(e) => setPartyFilter(e.target.value)}
          >
            <option value="">All Parties</option>
            {partyOptions.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </SearchableSelect>
        </div>
        <div className="eway-filter-select" style={{ flex: '0 0 210px', minWidth: '170px' }}>
          <SearchableSelect
            className="input-field"
            value={productFilter}
            onChange={(e) => setProductFilter(e.target.value)}
          >
            <option value="">All Products</option>
            {productOptions.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </SearchableSelect>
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
            onClick={() => {
              setSearchTerm('');
              setPartyFilter('');
              setProductFilter('');
              setActiveTab('All');
            }}
          >
            <RotateCw size={16} />
          </button>
        </div>
      </form>

      <div className="premium-card data-table-container under-process-table-card" style={{ padding: '1rem 1rem 0.9rem', background: 'var(--bg-card)' }}>
        <div style={{ marginBottom: '0.9rem', flexShrink: 0 }}>
          <h2 style={{ fontSize: '1.15rem', fontWeight: 750, color: 'var(--brand-purple)', margin: 0 }}>Material Processing Status</h2>
          <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '0.2rem 0 0' }}>View and manage documents generation for each material</p>
        </div>
        <div className="under-process-table-scroll">
        <table className="workflow-table">
          <colgroup>
            <col className="up-col-sr" />
            <col className="up-col-date" />
            <col className="up-col-party" />
            <col className="up-col-product" />
            <col className="up-col-qty" />
            <col className="up-col-doc" />
            <col className="up-col-doc" />
            <col className="up-col-doc" />
            <col className="up-col-doc" />
            <col className="up-col-doc" />
            <col className="up-col-doc" />
            <col className="up-col-doc" />
            <col className="up-col-status" />
            <col className="up-col-action" />
          </colgroup>
          <thead>
            <tr>
              <th className="center">Sr. No.</th>
              <th>Material Received Date</th>
              <th>Party Name</th>
              <th>Product</th>
              <th>Qty (Kg)</th>
              <th className="center">Proforma Invoice</th>
              <th className="center">BPR</th>
              <th className="center">PSD</th>
              <th className="center">Packing List</th>
              <th className="center">Delivery Challan</th>
              <th className="center">E-Way Bill</th>
              <th className="center">Tax Invoice</th>
              <th className="center">Status</th>
              <th className="center">Actions</th>
            </tr>
          </thead>
          <tbody>
            {(data.materialReceipts || []).length === 0 ? (
              <tr>
                <td colSpan="14" style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                  No material receipts yet. Add one from Material Receipt.
                </td>
              </tr>
            ) : filteredProcessRows.length === 0 ? (
              <tr>
                <td colSpan="14" style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                  No materials match this search or filter.
                </td>
              </tr>
            ) : (
              filteredProcessRows.map(({ mr, productName, prodOpts }, idx) => {
                const party = data.parties.find(p => p.id === mr.partyId);
                const settings = productName ? getMRProductSettings(mr, party, productName) : null;
                const pi = getPI(mr.id);
                const bpr = getBPR(mr.id, productName);
                const psd = getPSD(mr.id, productName);
                const pl = getPL(mr.id, productName);
                const dc = getDC(mr.id, productName);
                const ti = getTI(mr.id, productName);
                const passed = (type) => isProcessStepPassed(mr, productName, type);
                const slots = getProductMicronSlots(mr, productName, prodOpts);
                const bprAllDone = slots.every((m) => findBPR(data, mr.id, productName, m) || passed('BPR'));
                const rowComplete = isUnderProcessRowComplete(data, mr, productName);
                const hasAnyDone = Boolean(
                  (pi || passed('PI'))
                  || bprAllDone
                  || (psd || passed('PSD'))
                  || (pl || passed('PL'))
                  || (dc || passed('DC'))
                  || isEwayBillDone(data, mr, productName)
                  || (ti || passed('TI'))
                );
                const rowQty = productName
                  ? (getProductQty(mr, productName, prodOpts)
                    || (getReceiptProductNames(mr, prodOpts).length <= 1
                      ? (parseFloat(mr.totalQty) || parseFloat(mr.receivedQty) || 0)
                      : 0))
                  : (parseFloat(mr.totalQty) || parseFloat(mr.receivedQty) || 0);

                return (
                  <tr key={`${mr.id}_${productName || 'default'}`}>
                    <td className="center" style={{ fontWeight: 600 }}>{idx + 1}</td>
                    <td style={{ fontWeight: 500 }}>{formatDate(mr.date)}</td>
                    <td style={{ fontWeight: 600 }}>{mr.partyName}</td>
                    <td>
                      <span>{productName || mr.productName || '—'}</span>
                      {(settings?.nickName || (productName ? '' : mr.nickName)) && (
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', display: 'block' }}>
                          ({settings?.nickName || mr.nickName})
                        </span>
                      )}
                    </td>
                    <td style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{formatQty(rowQty)}</td>

                    {renderDocCell(mr, productName, 'PI', pi, {
                      printDoc: () => viewPDF('PI', enrichPIForPrint(pi, data))
                    })}
                    {(() => {
                      const micronSlots = productName
                        ? getProductMicronSlots(mr, productName, prodOpts).filter(Boolean)
                        : [];
                      if (micronSlots.length > 1) {
                        return (
                          <td className="center" style={{ minWidth: 140 }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', alignItems: 'stretch' }}>
                              {micronSlots.map((micron) => {
                                const slotBpr = getBPR(mr.id, productName, micron);
                                if (slotBpr) {
                                  return (
                                    <div key={micron} className="doc-done-group" style={{ justifyContent: 'center' }}>
                                      <button
                                        type="button"
                                        onClick={() => viewPDF('BPR', enrichBPRForPrint(slotBpr, data))}
                                        className="doc-icon-btn"
                                        title={`View BPR ${micron}`}
                                      >
                                        <FileText size={14} />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => openDocGenerator(mr, 'BPR', productName, micron)}
                                        className="doc-done"
                                        title={micron}
                                      >
                                        <CheckCircle size={12} /> {micron}
                                      </button>
                                    </div>
                                  );
                                }
                                return (
                                  <button
                                    key={micron}
                                    type="button"
                                    onClick={() => openDocGenerator(mr, 'BPR', productName, micron)}
                                    className="doc-pending"
                                    title={`Create BPR for ${micron}`}
                                  >
                                    <Clock size={12} /> {micron}
                                  </button>
                                );
                              })}
                            </div>
                          </td>
                        );
                      }
                      return renderDocCell(mr, productName, 'BPR', bpr, {
                        printDoc: () => viewPDF('BPR', enrichBPRForPrint(bpr, data))
                      });
                    })()}
                    {renderDocCell(mr, productName, 'PSD', psd, {
                      printDoc: () => viewPDF('PSD', psd)
                    })}
                    {renderDocCell(mr, productName, 'PL', pl, {
                      printDoc: () => viewPDF('PL', pl),
                      disabled: !(
                        getProductMicronSlots(mr, productName, prodOpts).every((m) => getBPR(mr.id, productName, m))
                        || isProcessStepPassed(mr, productName, 'BPR')
                      )
                    })}
                    {renderDocCell(mr, productName, 'DC', dc, {
                      printDoc: () => viewPDF('DC', dc),
                      disabled: !(pl || isProcessStepPassed(mr, productName, 'PL'))
                    })}
                    {(() => {
                      const ewayNotRequired = getProcessNotRequired(mr, productName, 'EWAY');
                      const ewayDone = isEwayBillDone(data, mr, productName);
                      const ewayManual = getProcessManualDone(mr, productName, 'EWAY')
                        || (getProcessManualDone(mr, productName, 'EWDC') && getProcessManualDone(mr, productName, 'EWTI'));
                      const ewayReady = !!(dc || ti
                        || isProcessStepPassed(mr, productName, 'DC')
                        || isProcessStepPassed(mr, productName, 'TI'));
                      if (ewayNotRequired) {
                        return (
                          <td className="center">
                            <button
                              type="button"
                              onClick={() => handleClearNotRequired(mr, productName, 'EWAY')}
                              className="doc-done doc-not-required"
                              title="Marked not required — click to undo"
                            >
                              <Ban size={12} /> Not Required
                            </button>
                          </td>
                        );
                      }
                      if (ewayDone && !ewayManual) {
                        return (
                          <td className="center">
                            <button
                              type="button"
                              onClick={(e) => handleBlueClick(mr.id, 'EWAY', { dc, ti }, productName, e)}
                              className="doc-done"
                            >
                              <CheckCircle size={12} /> Done
                            </button>
                          </td>
                        );
                      }
                      if (ewayManual) {
                        return (
                          <td className="center">
                            <button
                              type="button"
                              onClick={() => handleClearManualDone(mr, productName, 'EWAY')}
                              className="doc-done doc-done-manual"
                              title="Marked done manually — click to undo"
                            >
                              <Hand size={12} /> Done Manually
                            </button>
                          </td>
                        );
                      }
                      return (
                        <td className="center">
                          <button
                            type="button"
                            onClick={(e) => handlePendingClick(mr, 'EWAY', productName, e)}
                            className="doc-pending"
                            disabled={!ewayReady}
                          >
                            <Clock size={12} /> Pending
                          </button>
                        </td>
                      );
                    })()}
                    {renderDocCell(mr, productName, 'TI', ti, {
                      printDoc: () => viewPDF('TI', enrichTIForPrint(ti, data)),
                      disabled: !(pl || isProcessStepPassed(mr, productName, 'PL'))
                    })}

                    <td className="center">
                      {rowComplete ? (
                        <span className="eway-status-pill is-generated">
                          <CheckCircle2 size={12} /> Completed
                        </span>
                      ) : hasAnyDone ? (
                        <span className="eway-status-pill is-dispatched">
                          <Settings size={12} /> In Process
                        </span>
                      ) : (
                        <span className="eway-status-pill is-pending">
                          <Hourglass size={12} /> Pending
                        </span>
                      )}
                    </td>

                    <td className="center">
                      {rowComplete ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.25rem' }}>
                          <button
                            type="button"
                            className="btn-move-sheet"
                            onClick={() => handleMoveToProcessingSheet(mr, productName)}
                            title="Move to Processing Sheet"
                          >
                            <ArrowRightToLine size={13} /> Move to Sheet
                          </button>
                          <button
                            type="button"
                            className="eway-action-btn"
                            title="View Summary"
                            onClick={() => setViewProcessRow({ mr, productName, prodOpts })}
                          >
                            <Eye size={14} />
                          </button>
                        </div>
                      ) : (
                        <div className="eway-row-actions">
                          <button
                            type="button"
                            className="eway-action-btn"
                            title="View Processing Summary"
                            aria-label="View Processing Summary"
                            onClick={() => setViewProcessRow({ mr, productName, prodOpts })}
                          >
                            <Eye size={15} />
                          </button>
                          <button
                            type="button"
                            className="eway-action-btn"
                            title="Open Next Pending Step"
                            aria-label="Open Next Pending Step"
                            onClick={() => openNextPendingStep(mr, productName, prodOpts)}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            className="eway-action-btn"
                            title="Step Actions"
                            aria-label="Step Actions"
                            onClick={() => setViewProcessRow({ mr, productName, prodOpts })}
                          >
                            <MoreVertical size={15} />
                          </button>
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

        <div className="up-legend-bar">
          <div className="up-legend-item">
            <CheckCircle2 size={15} color="#16a34a" />
            <span><strong>Done</strong> — Click to view, edit, or delete</span>
          </div>
          <div className="up-legend-item">
            <Hourglass size={15} color="#d97706" />
            <span><strong>Pending</strong> — Click for Generate, Do Manually, or Not Required</span>
          </div>
          <div className="up-legend-item">
            <Settings size={15} color="#2563eb" />
            <span><strong>In Process</strong> — Material is under processing</span>
          </div>
          <div className="up-legend-item">
            <ChevronsRight size={16} color="#16a34a" />
            <span>When all steps are done — <strong>Move to Processing Sheet</strong></span>
          </div>
        </div>
      </div>

      {/* Row Summary Modal */}
      {viewProcessRow && (() => {
        const { mr, productName, prodOpts } = viewProcessRow;
        const pi = getPI(mr.id);
        const psd = getPSD(mr.id, productName);
        const pl = getPL(mr.id, productName);
        const dc = getDC(mr.id, productName);
        const ti = getTI(mr.id, productName);
        const slots = getProductMicronSlots(mr, productName, prodOpts);
        const bprOk = slots.every((m) => findBPR(data, mr.id, productName, m) || isProcessStepPassed(mr, productName, 'BPR'));
        const rowComplete = isUnderProcessRowComplete(data, mr, productName);
        const steps = [
          { key: 'PI', label: 'Proforma Invoice', done: Boolean(pi || isProcessStepPassed(mr, productName, 'PI')), docNo: pi?.invoiceNo },
          { key: 'BPR', label: 'BPR', done: bprOk, docNo: getBPR(mr.id, productName)?.bprNo },
          { key: 'PSD', label: 'PSD', done: Boolean(psd || isProcessStepPassed(mr, productName, 'PSD')), docNo: psd?.psdNo },
          { key: 'PL', label: 'Packing List', done: Boolean(pl || isProcessStepPassed(mr, productName, 'PL')), docNo: pl?.plNo },
          { key: 'DC', label: 'Delivery Challan', done: Boolean(dc || isProcessStepPassed(mr, productName, 'DC')), docNo: dc?.dcNo },
          { key: 'EWAY', label: 'E-Way Bill', done: isEwayBillDone(data, mr, productName), docNo: dc?.ewayBillNo || ti?.ewayBillNo },
          { key: 'TI', label: 'Tax Invoice', done: Boolean(ti || isProcessStepPassed(mr, productName, 'TI')), docNo: ti?.invoiceNo }
        ];
        return (
          <div className="page-form-overlay">
            <div className="premium-card" style={{ width: '680px', maxWidth: '95%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', gap: '1rem' }}>
                <div>
                  <h2 style={{ margin: 0 }}>{mr.partyName}</h2>
                  <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                    {mr.receiptNo || 'Receipt'} · {productName || mr.productName || '—'} · {formatDate(mr.date)}
                  </p>
                </div>
                <button type="button" className="btn" onClick={() => setViewProcessRow(null)}>
                  <X size={15} /> Close
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem', marginBottom: '1.25rem' }}>
                {steps.map((s) => (
                  <div
                    key={s.key}
                    style={{
                      padding: '0.7rem 0.85rem',
                      borderRadius: '8px',
                      background: 'var(--input-bg)',
                      border: '1px solid var(--border-color)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.5rem'
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '0.78rem', fontWeight: 700 }}>{s.label}</div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>{s.docNo || (s.done ? 'Done' : 'Pending')}</div>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: '0.25rem 0.55rem', fontSize: '0.74rem' }}
                      onClick={() => {
                        setViewProcessRow(null);
                        openDocGenerator(mr, s.key, productName);
                      }}
                    >
                      {s.done ? 'Open' : 'Create'}
                    </button>
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
                {rowComplete && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      setViewProcessRow(null);
                      handleMoveToProcessingSheet(mr, productName);
                    }}
                  >
                    <ArrowRightToLine size={15} /> Move to Processing Sheet
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {showPendingPopover && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 110 }} onClick={() => setShowPendingPopover(null)}>
          <div
            className="context-menu"
            style={{ left: `${showPendingPopover.x}px`, top: `${Math.max(12, showPendingPopover.y - 100)}px` }}
            onClick={(e) => e.stopPropagation()}
          >
            <p className="context-menu-title">
              {processDocLabel(showPendingPopover.cellType)} Actions
            </p>
            <button className="context-menu-item" onClick={handleGenerateFromPending}>
              <Plus size={14} /> Generate
            </button>
            <button className="context-menu-item" onClick={handleMarkDoneManually}>
              <Hand size={14} /> Done Manually
            </button>
            <button className="context-menu-item" onClick={handleMarkNotRequired}>
              <Ban size={14} /> Not Required
            </button>
          </div>
        </div>
      )}

      {showDocPopover && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 110 }} onClick={() => setShowDocPopover(null)}>
          <div
            className="context-menu"
            style={{ left: `${showDocPopover.x}px`, top: `${showDocPopover.y - 120}px` }}
            onClick={e => e.stopPropagation()}
          >
            <p className="context-menu-title">{processDocLabel(showDocPopover.cellType)} Actions</p>
            {showDocPopover.cellType !== 'EWAY' && (
              <>
                {!staff && <button className="context-menu-item" onClick={handleViewPDF}><FileText size={14} /> View / Print</button>}
                <DocDownloadButtons
                  variant="menu"
                  docType={showDocPopover.cellType}
                  title={processDocLabel(showDocPopover.cellType)}
                  getData={() => (showDocPopover.cellType === 'PI' ? enrichPIForPrint(showDocPopover.doc, data) : showDocPopover.doc)}
                  onDone={() => setShowDocPopover(null)}
                />
              </>
            )}
            {!staff && <button className="context-menu-item" onClick={handleEditDoc}><Edit2 size={14} /> Edit</button>}
            {!staff && <button className="context-menu-item danger" onClick={handleDeleteDoc}>
              <Trash2 size={14} /> {showDocPopover.cellType === 'EWAY' ? 'Clear E-Way' : 'Delete'}
            </button>}
          </div>
        </div>
      )}

      {/* ----------------------------------------------------
          EMBEDDED DOCUMENT GENERATION MODALS
      ---------------------------------------------------- */}
      {activeModal && (
        <ModalWrapper 
          title={`${editingDoc ? 'Edit' : 'Create'} ${activeModal === 'EWAY' || activeModal === 'EWDC' || activeModal === 'EWTI' ? 'E-Way Bill' : activeModal}${(modalContext?.productName ? ` — ${modalContext.productName}` : '')}`} 
          onClose={() => setActiveModal(null)}
        >
          {activeModal === 'PI' && (
            <PerformaInvoiceGenerator 
              key={`PI-${modalContext?.mr?.id || modalContext?.id}-${modalContext?.productName || 'all'}-${resumeDraft?.id || 'new'}`}
              mr={modalContext?.mr ?? modalContext} 
              activeProductName={modalContext?.productName || ''}
              editing={editingDoc}
              draftBundle={resumeDraft?.module === 'underProcessPI' ? resumeDraft : null}
              onClose={() => { setResumeDraft(null); setActiveModal(null); }} 
            />
          )}
          {activeModal === 'BPR' && (
            <BPRGenerator 
              key={`BPR-${modalContext?.mr?.id || modalContext?.id}-${modalContext?.productName || 'all'}-${modalContext?.psdReq || ''}`}
              mr={modalContext?.mr ?? modalContext} 
              activeProductName={modalContext?.productName || ''}
              activePsdReq={modalContext?.psdReq || ''}
              editing={editingDoc}
              draftBundle={resumeDraft?.module === 'underProcessBPR' ? resumeDraft : null}
              onClose={() => { setResumeDraft(null); setActiveModal(null); }} 
            />
          )}
          {activeModal === 'PSD' && (
            <PSDGenerator 
              key={`PSD-${modalContext?.mr?.id || modalContext?.id}-${modalContext?.productName || 'all'}-${resumeDraft?.id || 'new'}`}
              mr={modalContext?.mr ?? modalContext} 
              activeProductName={modalContext?.productName || ''}
              editing={editingDoc}
              draftBundle={resumeDraft?.module === 'underProcessPSD' ? resumeDraft : null}
              onClose={() => { setResumeDraft(null); setActiveModal(null); }} 
            />
          )}
          {activeModal === 'PL' && (
            <PLGenerator 
              key={`PL-${modalContext?.mr?.id || modalContext?.id}-${modalContext?.productName || 'all'}-${resumeDraft?.id || 'new'}`}
              mr={modalContext?.mr ?? modalContext} 
              activeProductName={modalContext?.productName || ''}
              editing={editingDoc}
              draftBundle={resumeDraft?.module === 'underProcessPL' ? resumeDraft : null}
              onClose={() => { setResumeDraft(null); setActiveModal(null); }} 
            />
          )}
          {activeModal === 'DC' && (
            <DCGenerator 
              key={`DC-${modalContext?.mr?.id || modalContext?.id}-${modalContext?.productName || 'all'}-${resumeDraft?.id || 'new'}`}
              mr={modalContext?.mr ?? modalContext} 
              activeProductName={modalContext?.productName || ''}
              editing={editingDoc}
              draftBundle={resumeDraft?.module === 'underProcessDC' ? resumeDraft : null}
              onClose={() => { setResumeDraft(null); setActiveModal(null); }} 
            />
          )}
          {(activeModal === 'EWAY' || activeModal === 'EWDC' || activeModal === 'EWTI') && (
            <EWayBillGenerator
              key={`EWAY-${modalContext?.mr?.id || modalContext?.id}-${modalContext?.productName || 'all'}-${resumeDraft?.id || 'new'}`}
              mr={modalContext?.mr ?? modalContext}
              activeProductName={modalContext?.productName || ''}
              editing={editingDoc}
              draftBundle={resumeDraft?.module === 'underProcessEWAY' ? resumeDraft : null}
              onClose={() => { setResumeDraft(null); setActiveModal(null); }}
            />
          )}
          {activeModal === 'TI' && (
            <TaxInvoiceGenerator 
              key={`TI-${modalContext?.mr?.id || modalContext?.id}-${modalContext?.productName || 'all'}-${resumeDraft?.id || 'new'}`}
              mr={modalContext?.mr ?? modalContext} 
              activeProductName={modalContext?.productName || ''}
              editing={editingDoc}
              draftBundle={resumeDraft?.module === 'underProcessTI' ? resumeDraft : null}
              onClose={() => { setResumeDraft(null); setActiveModal(null); }} 
            />
          )}
        </ModalWrapper>
      )}
    </div>
  );
};

// Modal Wrapper Component
const ModalWrapper = ({ title, children, onClose }) => (
  <div className="page-form-overlay">
    <div className="premium-card modal-panel">
      <button onClick={onClose} className="modal-close" aria-label="Close">
        <X size={20} />
      </button>
      <h2 className="modal-title">{title}</h2>
      {children}
    </div>
  </div>
);

// ----------------------------------------------------
// 1. PERFORMA INVOICE GENERATOR FORM (Slide 7 Set A)
// ----------------------------------------------------
const PerformaInvoiceGenerator = ({ mr: mrProp, activeProductName = '', editing, onClose, draftBundle = null }) => {
  const { data, updateData, updateItem, ensureSerialAtLeast, deleteDraft } = useAppContext();
  const { saveLockedEdit } = useEditApproval();
  const mr = getFreshMaterialReceipt(data.materialReceipts, mrProp) || mrProp;
  const party = data.parties.find(p => p.id === mr.partyId);
  const prodOpts = useMemo(() => receiptProductOptions(mr, data), [mr, data]);
  const productNames = getReceiptProductNames(mr, prodOpts);
  const formInitKey = `${mr.id}-combined-${editing?.id || 'new'}-${Object.keys(mr.productSettings || {}).join('|')}`;

  const defaultPiHsn = (() => {
    const want = String(productNames[0] || mr.productName || '').split(',')[0].trim().toLowerCase();
    const prod = (party?.products || []).find((p) => String(p.name || '').trim().toLowerCase() === want);
    return String(prod?.hsn || '').trim();
  })();
  const defaultNickPsd = resolveDocNickAndPsd(mr, party, productNames[0] || mr.productName);

  const [form, setForm] = useState({
    invoiceNo: '',
    date: new Date().toISOString().split('T')[0],
    partyDocNo: mr.partyDocNo || '',
    partyDocDate: mr.partyDocDate || '',
    productName: getReceiptProductLabel(mr, prodOpts),
    nickName: defaultNickPsd.nickName,
    psdReq: defaultNickPsd.psdReq,
    productCharges: initProductChargesFromMR(mr, party, prodOpts),
    hsnCode: defaultPiHsn,
    discount: 0,
    taxRate: 18,
    gstType: GST_TYPE_CGST_SGST,
    terms: DEFAULT_PI_TERMS_TEXT
  });
  const [draftId, setDraftId] = useState(draftBundle?.id || null);

  useEffect(() => {
    if (draftBundle?.id) {
      setDraftId(draftBundle.id);
      setForm((prev) => ({ ...prev, ...(draftBundle.payload || {}) }));
      return;
    }
    if (editing) {
      const nickPsd = resolveDocNickAndPsd(mr, party, productNames[0] || mr.productName, editing);
      setForm({
        ...editing,
        partyDocNo: editing.partyDocNo || editing.poNo || mr.partyDocNo || '',
        partyDocDate: editing.partyDocDate || editing.poDate || mr.partyDocDate || '',
        productName: editing.productName || getReceiptProductLabel(mr, prodOpts),
        nickName: nickPsd.nickName,
        psdReq: nickPsd.psdReq,
        productCharges: normalizeProductChargesFromDoc(
          editing.productCharges,
          editing,
          mr,
          prodOpts,
          party
        ),
        hsnCode: editing.hsnCode || editing.hsn || defaultPiHsn,
        discount: editing.discount || 0,
        taxRate: editing.taxRate ?? 18,
        gstType: normalizeGstType(editing.gstType),
        terms: editing.terms || DEFAULT_PI_TERMS_TEXT
      });
    } else {
      const nickPsd = resolveDocNickAndPsd(mr, party, productNames[0] || mr.productName);
      const scopedCharges = activeProductName
        ? initProductChargesForScope(mr, party, prodOpts, activeProductName)
        : initProductChargesFromMR(mr, party, prodOpts);
      setForm(prev => ({
        ...prev,
        partyDocNo: mr.partyDocNo || '',
        partyDocDate: mr.partyDocDate || '',
        productName: getReceiptProductLabel(mr, prodOpts),
        nickName: nickPsd.nickName,
        psdReq: nickPsd.psdReq,
        productCharges: scopedCharges,
        hsnCode: prev.hsnCode || defaultPiHsn
      }));
    }
  }, [formInitKey, activeProductName]);

  useEffect(() => {
    if (editing) return;
    const piSerial = data.settings?.serials?.PI || 1;
    const docNo = generateDocNumber('PI', piSerial, new Date(form.date));
    setForm(prev => (prev.invoiceNo === docNo ? prev : { ...prev, invoiceNo: docNo }));
  }, [form.date, editing, data.settings?.serials?.PI]);

  const toggleCharge = (prodName, key) => {
    setForm(prev => {
      const pc = prev.productCharges[prodName] || {
        charges: emptyChargeFlags(),
        rates: emptyChargeRates(),
        qtys: emptyChargeQtys()
      };
      const turningOn = !pc.charges[key];
      const materialQty = getProductQty(mr, prodName, prodOpts);
      const qtys = { ...(pc.qtys || emptyChargeQtys()) };
      if (turningOn && (qtys[key] == null || qtys[key] === '' || qtys[key] === 0)) {
        qtys[key] = isMaterialQtyCharge(key) && materialQty ? materialQty : '';
      }
      return {
        ...prev,
        productCharges: {
          ...prev.productCharges,
          [prodName]: {
            ...pc,
            charges: { ...pc.charges, [key]: turningOn },
            qtys
          }
        }
      };
    });
  };

  const handleRateChange = (prodName, key, val) => {
    setForm(prev => ({
      ...prev,
      productCharges: {
        ...prev.productCharges,
        [prodName]: {
          ...prev.productCharges[prodName],
          rates: { ...prev.productCharges[prodName].rates, [key]: parseChargeFieldValue(val) }
        }
      }
    }));
  };

  const handleQtyChange = (prodName, key, val) => {
    setForm(prev => ({
      ...prev,
      productCharges: {
        ...prev.productCharges,
        [prodName]: {
          ...prev.productCharges[prodName],
          qtys: { ...(prev.productCharges[prodName].qtys || emptyChargeQtys()), [key]: parseChargeFieldValue(val) }
        }
      }
    }));
  };

  const getSubtotal = () => calcProductChargesSubtotalShared(form.productCharges, mr, prodOpts);

  const handleSubmit = (e) => {
    e.preventDefault();
    const subtotal = getSubtotal();
    const discountAmount = parseFloat(form.discount) || 0;
    const taxable = Math.max(0, subtotal - discountAmount);
    const taxAmount = taxable * (form.taxRate / 100);
    const total = taxable + taxAmount;
    const sanitizedCharges = sanitizeProductCharges(form.productCharges);
    const productLabel = getReceiptProductLabel(mr, prodOpts);
    const productSummaries = getReceiptProductSummaries(mr, prodOpts).filter(p => p.batchCount > 0 || p.qty > 0);
    const materialQty = getMRReceivedQty(mr, prodOpts)
      || productSummaries.reduce((sum, p) => sum + (parseFloat(p.qty) || 0), 0)
      || 0;
    const chargeSnapshot = resolveReceiptChargesForDoc(mr, party, {
      productName: productLabel,
      materialQty
    });
    const piPool = (data.invoices || []).filter(inv =>
      !inv.isDeleted && (inv.type === 'Proforma Invoice' || inv.invoiceNo?.includes('/PI/'))
    );
    const { docNo, nextSerial } = nextAvailableDocNumber(
      'PI',
      data.settings?.serials?.PI || 1,
      form.date,
      piPool,
      { excludeId: editing?.id }
    );

    const finalDoc = {
      ...form,
      invoiceNo: editing ? form.invoiceNo : docNo,
      productCharges: sanitizedCharges,
      charges: chargeSnapshot.charges,
      rates: chargeSnapshot.rates,
      qtys: buildChargeQtys(chargeSnapshot, materialQty),
      customCharges: chargeSnapshot.customCharges || [],
      receiptId: mr.id,
      partyName: mr.partyName,
      productName: productLabel,
      productSummaries,
      qty: materialQty,
      subtotal,
      taxAmount,
      total,
      type: 'Proforma Invoice'
    };

    if (editing) {
      if (!saveLockedEdit('invoices', editing.id, finalDoc, { moduleLabel: 'Proforma Invoice', label: finalDoc.invoiceNo || editing.invoiceNo, path: '/invoices-pi' })) return;
    } else {
      if (findAnyProformaInvoice(data.invoices, mr.id)) {
        alert('A Proforma Invoice already exists for this Material Receipt.');
        return;
      }
      updateData('invoices', { ...finalDoc, id: Date.now().toString() });
      ensureSerialAtLeast('PI', nextSerial);
    }
    if (draftId) deleteDraft(draftId);
    onClose();
  };

  const totalMaterialQty = getReceiptProductSummaries(mr, prodOpts)
    .filter(p => p.batchCount > 0 || p.qty > 0)
    .reduce((sum, p) => sum + (parseFloat(p.qty) || 0), 0) || (mr.totalQty || mr.receivedQty || 0);

  return (
    <form onSubmit={handleSubmit}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
        <div>
          <label>Proforma Invoice Number</label>
          <input type="text" className="input-field" readOnly value={form.invoiceNo} style={{ color: 'var(--accent-primary)', fontWeight: 600 }} />
        </div>
        <div>
          <label>Proforma Invoice Date *</label>
          <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
        </div>
        <div>
          <label>GSTIN</label>
          <input type="text" className="input-field" readOnly value={mr.gstinBill} />
        </div>
        <div>
          <label>Supplier Doc No</label>
          <input type="text" className="input-field" value={form.partyDocNo} onChange={e => setForm({...form, partyDocNo: e.target.value})} />
        </div>
        <div>
          <label>Supplier Doc Date</label>
          <DateField className="input-field" value={form.partyDocDate} onChange={e => setForm({...form, partyDocDate: e.target.value})} />
        </div>
        <div>
          <label>Total Material Quantity</label>
          <input type="text" className="input-field" readOnly value={`${formatQty(totalMaterialQty)} Kg`} />
        </div>
        <div>
          <label>HSN Code</label>
          <input
            type="text"
            className="input-field"
            placeholder="e.g. 29262000"
            value={form.hsnCode || ''}
            onChange={e => setForm({ ...form, hsnCode: e.target.value })}
          />
        </div>
        <div>
          <label>Product Name</label>
          <input type="text" className="input-field" readOnly value={form.productName || ''} />
        </div>
        <div>
          <label>Nick Name</label>
          <input
            type="text"
            className="input-field"
            placeholder="From party product master"
            value={form.nickName || ''}
            onChange={(e) => setForm({ ...form, nickName: e.target.value })}
          />
        </div>
        <div>
          <label>PSD Req</label>
          <SearchableSelect
            allowCustom
            className="input-field"
            placeholder="Type or select PSD requirement"
            value={form.psdReq || ''}
            onChange={(e) => setForm({ ...form, psdReq: e.target.value })}
            remember={false}
          >
            <option value="">Select PSD Req…</option>
            {(data.psdRequirements || []).map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
            {form.psdReq && !(data.psdRequirements || []).includes(form.psdReq) && (
              <option value={form.psdReq}>{form.psdReq}</option>
            )}
          </SearchableSelect>
        </div>
      </div>

      <MRProductSummary mr={mr} party={party} productOptions={prodOpts} />

      <h3 style={{ fontSize: '1.05rem', fontWeight: 600, marginBottom: '0.75rem', borderBottom: '1px solid var(--border-color)', pb: '0.5rem' }}>Auto-Charges Configuration Panel</h3>
      
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem', marginBottom: '1.5rem' }}>
        <div>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.75rem' }}>Configure charges per product. Toggle standard charges to add them as line items with HSN codes.</p>
          {(Object.keys(form.productCharges || {}).length
            ? Object.keys(form.productCharges)
            : productNames
          ).map((prodName, pIdx) => {
            const baseName = String(prodName).includes('|||')
              ? String(prodName).split('|||')[0]
              : prodName;
            const displayIdx = getProductDisplayIndex(mr, baseName, prodOpts) || (pIdx + 1);
            const materialQty = getChargeSlotQty(mr, prodName, prodOpts);
            const pc = form.productCharges[prodName] || form.productCharges[Object.keys(form.productCharges || {}).find(k =>
              (k || '').trim().toLowerCase() === (prodName || '').trim().toLowerCase()
            )] || {
              charges: emptyChargeFlags(),
              rates: emptyChargeRates(),
              qtys: buildChargeQtys({}, materialQty)
            };
            return (
              <div key={prodName} style={{ marginBottom: '1rem', padding: '1rem', background: 'var(--input-bg)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                <h4 style={{ margin: '0 0 0.75rem', fontSize: '0.95rem', fontWeight: 700, color: 'var(--accent-primary)' }}>
                  Product {displayIdx}: {formatChargeSlotLabel(prodName)} ({formatQty(materialQty)} Kg)
                </h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {CHARGES_LIST.map(item => renderChargeRow(
                    item, pc, prodName, materialQty, toggleCharge, handleQtyChange, handleRateChange
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* Calculation Summary */}
        <div style={{ background: 'var(--input-bg)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <h4 style={{ margin: 0, fontSize: '0.9rem', color: 'var(--accent-primary)' }}>Calculation Invoice Summary</h4>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
            <span>Subtotal:</span>
            <span style={{ fontWeight: 600 }}>₹{formatMoney(getSubtotal())}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem' }}>
            <span>Discount (₹):</span>
            <MoneyDecimalInput className="input-field" style={{ width: '100px', padding: '0.2rem', height: 'auto' }} value={form.discount} onChange={(v) => setForm({ ...form, discount: v || 0 })} />
          </div>
          <GstTaxBlock
            compact
            taxable={Math.max(0, getSubtotal() - form.discount)}
            taxRate={form.taxRate}
            gstType={form.gstType}
            showDiscountInput={false}
            showSubtotal={false}
            onTaxRateChange={(taxRate) => setForm({ ...form, taxRate })}
            onGstTypeChange={(gstType) => setForm({ ...form, gstType })}
          />
          <div style={{ marginTop: '0.5rem' }}>
            <label style={{ fontSize: '0.75rem' }}>Terms & Conditions</label>
            <input type="text" className="input-field" value={form.terms} onChange={e => setForm({...form, terms: e.target.value})} />
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
        <button type="button" className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={onClose}>Cancel</button>
        <SaveDraftButton
          module="underProcessPI"
          title={form.partyName || mr.partyName || 'Proforma Invoice'}
          payload={form}
          draftId={draftId}
          sourceId={editing?.id || ''}
          meta={{ receiptId: mr?.id || '', productName: activeProductName || '', modal: 'PI' }}
          onSaved={onClose}
        />
        <button type="submit" className="btn btn-primary">Save Proforma Invoice</button>
      </div>
    </form>
  );
};

// ----------------------------------------------------
// 2. BPR WEIGHTStwin TABLES FORM (Slide 8 Set A)
// ----------------------------------------------------
const BPRGenerator = ({ mr, activeProductName = '', activePsdReq = '', editing, onClose, draftBundle = null }) => {
  const { data, updateData, updateItem, incrementSerial, deleteDraft } = useAppContext();
  const { saveLockedEdit } = useEditApproval();
  const [draftId, setDraftId] = useState(draftBundle?.id || null);
  const party = (data.parties || []).find(p => p.id === mr.partyId);
  const prodOpts = receiptProductOptions(mr, data);
  const allProductNames = getReceiptProductNames(mr, prodOpts);
  const productNames = getScopedProductNames(mr, prodOpts, activeProductName);
  const lockedProduct = activeProductName
    ? resolveReceiptProductName(mr, activeProductName, prodOpts)
    : '';
  const defaultProduct = (() => {
    if (lockedProduct) return lockedProduct;
    if (editing?.productName && !String(editing.productName).includes(',')) {
      return resolveReceiptProductName(mr, editing.productName, prodOpts) || editing.productName;
    }
    const pending = allProductNames.find((n) => !findBPR(data, mr.id, n));
    return pending || allProductNames[0] || mr.productName || '';
  })();
  const primaryProduct = resolveReceiptProductName(mr, defaultProduct, prodOpts) || defaultProduct;
  const micronSlots = getProductMicronSlots(mr, primaryProduct, prodOpts);
  const lockedPsd = String(
    activePsdReq
    || editing?.psdRequirement
    || (micronSlots.length === 1 ? micronSlots[0] : '')
  ).trim();
  const firstProdConfig = getPartyProductForMR(mr, data, primaryProduct, lockedPsd);
  const scopedBuilt = buildBprRowsForProduct(mr, primaryProduct, { ...prodOpts, psdReq: lockedPsd });
  const scopedQty = scopedBuilt.qty || getProductQty(mr, primaryProduct, prodOpts);
  const scopedDrums = scopedBuilt.drums || getProductDrums(mr, primaryProduct, prodOpts);

  const bprSectionStyle = {
    marginBottom: '1.5rem',
    padding: '1.25rem',
    background: 'var(--input-bg)',
    borderRadius: '10px',
    border: '1px solid var(--border-color)'
  };

  const [form, setForm] = useState({
    bprNo: '',
    date: new Date().toISOString().split('T')[0],
    customerName: mr.partyName,
    productName: primaryProduct,
    totalInputQty: scopedQty,
    batchNo: '',
    totalNoBatch: 0,
    psdRequirement: lockedPsd || firstProdConfig?.psdReq || '90% < 10M',
    psdNote: firstProdConfig?.psdNote || '',
    specialNote: firstProdConfig?.specialNote || '',
    totalDrums: scopedDrums,
    doubleDispatch: false,
    receivedBatches: [], // Array of { batchNo, drumNo, gross, tare, net }
    dispatchedBatches: [], // Array of { batchNo, drumNo, gross, tare, net }
    committedBy: '',
    processingStartDate: currentLocalDateTime().date,
    processingStartTime: currentLocalDateTime().time,
    processingSupervisor: '',
    sizingReportRequired: 'Yes',
    particleSizeResult: '',
    isMicronizerCleaned: false,
    isAreaCleaned: false,
    isFilterBagPackedLabeled: false,
    isBagCleanBlackSpotFree: false,
    pressures: [
      { sp: '', dp: '', tp: '', fp: '', fip: '' },
      { sp: '', dp: '', tp: '', fp: '', fip: '' },
      { sp: '', dp: '', tp: '', fp: '', fip: '' }
    ],
    packingMaterials: { whiteLdBags: '', blackLdBags: '', brownTapes: '', drumUsed: '', otherDetails: '' },
    dispatchQty: { micronizedNet: '', lumpsNet: '', floorDustNet: '', sampleNet: '', netProcessLoss: '', remark: '' },
    processCompletionDate: new Date().toISOString().split('T')[0],
    processCompletionTime: '17:00',
    isFilterBagPackedStoredAfter: false,
    remarks: '',
    operatorSignature: '',
    plantSupervisorSignature: ''
  });

  const scopeBprToProduct = (prev, prodName, extraWeightRows = [], psdReq = lockedPsd) => {
    const name = resolveReceiptProductName(mr, prodName, prodOpts) || prodName;
    const micron = String(psdReq || '').trim();
    const prodConfig = getPartyProductForMR(mr, data, name, micron);
    const built = buildBprRowsForProduct(mr, name, { ...prodOpts, psdReq: micron }, extraWeightRows);
    const drumTotal = built.drums || 0;
    return {
      ...prev,
      productName: built.productName || name,
      totalInputQty: built.qty,
      totalDrums: drumTotal,
      batchNo: built.batchNo,
      totalNoBatch: built.totalNoBatch,
      psdRequirement: micron || built.psdReq || prodConfig?.psdReq || prev.psdRequirement || '90% < 10M',
      psdNote: prodConfig?.psdNote || '',
      specialNote: prodConfig?.specialNote || prev.specialNote || '',
      receivedBatches: padBPRBatchRows(built.receivedRows),
      dispatchedBatches: padBPRBatchRows(built.dispatchedRows),
      packingMaterials: {
        ...(prev.packingMaterials || {}),
        drumUsed: drumTotal ? String(drumTotal) : (prev.packingMaterials?.drumUsed || '')
      }
    };
  };

  useEffect(() => {
    if (draftBundle?.id) {
      setDraftId(draftBundle.id);
      setForm((prev) => ({ ...prev, ...(draftBundle.payload || {}) }));
      return;
    }
    if (editing) {
      const name = primaryProduct || resolveReceiptProductName(mr, editing.productName, prodOpts) || editing.productName;
      const micron = lockedPsd || editing.psdRequirement || '';
      const prodConfig = getPartyProductForMR(mr, data, name, micron);
      const extraReceived = editing.receivedBatches || [];
      const extraDispatched = editing.dispatchedBatches || [];
      const builtReceived = buildBprRowsForProduct(mr, name, { ...prodOpts, psdReq: micron }, extraReceived);
      const builtDispatched = buildBprRowsForProduct(
        mr,
        name,
        { ...prodOpts, psdReq: micron },
        extraDispatched.length ? extraDispatched : extraReceived
      );
      const receivedBatches = padBPRBatchRows(builtReceived.receivedRows);
      const dispatchedBatches = padBPRBatchRows(builtDispatched.dispatchedRows);
      const filledReceived = receivedBatches.filter((r) => r.batchNo || r.drumNo);
      const filledDispatched = dispatchedBatches.filter((r) => r.batchNo || r.drumNo);
      const drumTotal =
        filledDispatched.length ||
        filledReceived.length ||
        builtReceived.drums ||
        editing.totalDrums ||
        0;
      setForm({
        ...editing,
        productName: name,
        totalInputQty: builtReceived.qty || editing.totalInputQty,
        batchNo: builtReceived.batchNo || editing.batchNo,
        totalNoBatch: builtReceived.totalNoBatch || editing.totalNoBatch,
        psdNote: editing.psdNote || prodConfig?.psdNote || '',
        specialNote: editing.specialNote || prodConfig?.specialNote || editing.remarks || '',
        psdRequirement: micron || editing.psdRequirement || prodConfig?.psdReq || '90% < 10M',
        totalDrums: drumTotal,
        receivedBatches,
        dispatchedBatches,
        packingMaterials: {
          whiteLdBags: '',
          blackLdBags: '',
          brownTapes: '',
          drumUsed: '',
          otherDetails: '',
          ...(editing.packingConsumables || {}),
          ...(editing.packingMaterials || {}),
          drumUsed:
            editing.packingMaterials?.drumUsed ||
            editing.packingConsumables?.drumUsed ||
            (drumTotal ? String(drumTotal) : '')
        }
      });
    } else {
      const bprSerial = data.settings?.serials?.BPR || 1;
      const docNo = generateDocNumber('BPR', bprSerial, new Date());
      setForm((prev) => ({
        ...scopeBprToProduct(prev, primaryProduct),
        bprNo: docNo,
        customerName: mr.partyName
      }));
    }
  }, [editing, mr, activeProductName, activePsdReq, primaryProduct, lockedPsd, data.settings?.serials?.BPR]);

  // Handle double dispatch drums expansion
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
      if (field === 'batchNo' || field === 'drumNo' || field === 'productName') {
        item[field] = val;
      } else {
        item[field] = val === '' ? '' : (parseFloat(val) || 0);
        const g = parseFloat(item.gross);
        const t = parseFloat(item.tare);
        if (item.gross === '' || item.tare === '' || isNaN(g) || isNaN(t)) {
          item.net = '';
        } else {
          item.net = Math.max(0, g - t);
        }
      }
      list[idx] = item;
      return { ...prev, [tableKey]: list };
    });
  };

  const addCustomRow = (tableKey, productName = '') => {
    setForm(prev => ({
      ...prev,
      [tableKey]: [...prev[tableKey], { batchNo: 'Custom', drumNo: (prev[tableKey].length + 1).toString(), productName: productName || productNames[0] || '', gross: 0, tare: 0, net: 0 }]
    }));
  };

  const buildBatchGroups = (prodRows) => {
    const batchGroups = [];
    const map = {};
    const parseWt = (v) => (v === '' || v === undefined || v === null ? 0 : parseFloat(v) || 0);
    prodRows.forEach(({ r, idx }) => {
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

  const renderBatchGroupRows = (tableKey, batchGroups) => batchGroups.map(group => (
    <React.Fragment key={`${tableKey}-batch-${group.batchNo}`}>
      {group.rows.map(({ r, idx, netVal }) => (
        <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
          <td style={{ padding: '0.25rem' }}>
            <input type="text" className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem' }} value={r.batchNo || ''} onChange={e => handleCellChange(tableKey, idx, 'batchNo', e.target.value)} />
          </td>
          <td style={{ padding: '0.25rem' }}>
            <input type="text" className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem', width: '60px' }} value={r.drumNo || ''} onChange={e => handleCellChange(tableKey, idx, 'drumNo', e.target.value)} />
          </td>
          <td style={{ padding: '0.25rem' }}>
            <QtyDecimalInput allowEmpty className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem' }} value={r.gross} onChange={(v) => handleCellChange(tableKey, idx, 'gross', v)} />
          </td>
          <td style={{ padding: '0.25rem' }}>
            <QtyDecimalInput allowEmpty className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem' }} value={r.tare} onChange={(v) => handleCellChange(tableKey, idx, 'tare', v)} />
          </td>
          <td style={{ padding: '0.25rem', fontWeight: 600, color: 'var(--accent-primary)' }}>{netVal > 0 ? formatQty(netVal) : formatWeightNet(r.net)}</td>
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
    </React.Fragment>
  ));

  const renderWeightTable = (tableKey, title, totalNet) => {
    const rows = form[tableKey] || [];
    const groupedProducts = productNames.length
      ? productNames
      : [...new Set(rows.map(r => r.productName).filter(Boolean))];
    const totalGross = tableKey === 'receivedBatches' ? totalReceivedGross : totalDispatchedGross;

    return (
      <div style={{ background: 'var(--input-bg)', padding: '0.75rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
          <h4 style={{ margin: 0, fontSize: '0.95rem' }}>{title}</h4>
          <button type="button" className="btn" style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem' }} onClick={() => addCustomRow(tableKey)}>+ Add Row</button>
        </div>
        <div style={{ maxHeight: '350px', overflowY: 'auto' }}>
          {groupedProducts.length <= 1 ? (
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
                {renderBatchGroupRows(tableKey, buildBatchGroups(rows.map((r, idx) => ({ r, idx }))))}
              </tbody>
            </table>
          ) : (
            groupedProducts.map((prodName, pIdx) => {
              const prodRows = rows.map((r, idx) => ({ r, idx })).filter(({ r }) => (r.productName || productNames[0]) === prodName);
              if (!prodRows.length) return null;
              return (
                <div key={prodName} style={{ marginBottom: '1rem' }}>
                  <h5 style={{ margin: '0 0 0.5rem', fontSize: '0.85rem', fontWeight: 700, color: 'var(--accent-primary)' }}>
                    Product {pIdx + 1}: {prodName}
                  </h5>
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
                      {renderBatchGroupRows(tableKey, buildBatchGroups(prodRows))}
                    </tbody>
                  </table>
                </div>
              );
            })
          )}
        </div>
        <div style={{ marginTop: '0.75rem', display: 'flex', justifyContent: 'space-between', gap: '1rem', fontSize: '0.85rem', fontWeight: 'bold', borderTop: '1px solid var(--border-color)', paddingTop: '0.5rem' }}>
          <span>GRAND TOTAL {tableKey === 'receivedBatches' ? 'Received' : 'Dispatched'}:</span>
          <span style={{ display: 'flex', gap: '1rem', color: 'var(--accent-primary)' }}>
            <span>Gross: {formatQty(totalGross)} Kg</span>
            <span>Net: {formatQty(totalNet)} Kg</span>
          </span>
        </div>
      </div>
    );
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const sumRows = (rows, key) => (rows || []).reduce((s, r) => {
      const n = parseFloat(r[key]);
      return s + (!isNaN(n) && r[key] !== '' && r[key] != null ? n : 0);
    }, 0);
    const countDrums = (rows) => (rows || []).filter((r) => r.batchNo || r.drumNo).length;
    const totalReceivedNet = sumRows(form.receivedBatches, 'net');
    const totalDispatchedNet = sumRows(form.dispatchedBatches, 'net');
    const totalReceivedGross = sumRows(form.receivedBatches, 'gross');
    const totalDispatchedGross = sumRows(form.dispatchedBatches, 'gross');
    const filledDrums = Math.max(
      countDrums(form.dispatchedBatches),
      countDrums(form.receivedBatches),
      parseInt(form.totalDrums, 10) || 0
    );
    const packingMaterials = { ...(form.packingMaterials || {}) };
    if (!packingMaterials.drumUsed && filledDrums) packingMaterials.drumUsed = String(filledDrums);
    const packingConsumables = {
      ...(form.packingConsumables || {}),
      whiteLdBags: packingMaterials.whiteLdBags || form.packingConsumables?.whiteLdBags || '',
      blackLdBags: packingMaterials.blackLdBags || form.packingConsumables?.blackLdBags || '',
      brownTapes: packingMaterials.brownTapes || form.packingConsumables?.brownTapes || '',
      drumUsed: packingMaterials.drumUsed || form.packingConsumables?.drumUsed || '',
      otherDetails: packingMaterials.otherDetails || form.packingConsumables?.otherDetails || ''
    };
    const bprProduct = resolveReceiptProductName(mr, form.productName || lockedProduct || primaryProduct, prodOpts)
      || form.productName;
    const finalDoc = {
      ...form,
      productName: bprProduct,
      selectedProducts: bprProduct && !String(bprProduct).includes(',') ? [bprProduct] : (form.selectedProducts || []),
      partyName: form.partyName || form.customerName || mr.partyName,
      receiptId: mr.id,
      totalDrums: filledDrums || form.totalDrums || 0,
      packingMaterials,
      packingConsumables,
      totalReceivedNet,
      totalDispatchedNet,
      totalReceivedGross,
      totalDispatchedGross,
      lumpsNetWeight: form.lumpsNetWeight || form.dispatchQty?.lumpsNet || '',
      sampleNetWeight: form.sampleNetWeight || form.dispatchQty?.sampleNet || '',
      floorDustNetWeight: form.floorDustNetWeight || form.dispatchQty?.floorDustNet || '',
      irrecoverableLoss: form.irrecoverableLoss || form.dispatchQty?.netProcessLoss || form.processLoss || '',
      processLoss: form.processLoss || form.irrecoverableLoss || form.dispatchQty?.netProcessLoss || '',
      remark: form.remark || form.dispatchQty?.remark || '',
      dispatchRemark: form.dispatchRemark || form.remark || form.dispatchQty?.remark || ''
    };

    if (editing) {
      if (!saveLockedEdit('bprs', editing.id, finalDoc, { moduleLabel: 'BPR', label: finalDoc.bprNo || editing.bprNo, path: '/bpr' })) return;
    } else {
      const duplicate = findBPR(data, mr.id, finalDoc.productName, finalDoc.psdRequirement);
      if (duplicate) {
        alert(`A BPR already exists for ${finalDoc.productName}${finalDoc.psdRequirement ? ` (${finalDoc.psdRequirement})` : ''}.`);
        return;
      }
      updateData('bprs', { ...finalDoc, id: Date.now().toString() });
      incrementSerial('BPR');
    }
    if (draftId) deleteDraft(draftId);
    onClose();
  };

  const totalReceivedNet = (form.receivedBatches || []).reduce((s, r) => s + (parseFloat(r.net) || 0), 0);
  const totalDispatchedNet = (form.dispatchedBatches || []).reduce((s, r) => s + (parseFloat(r.net) || 0), 0);
  const totalReceivedGross = (form.receivedBatches || []).reduce((s, r) => s + (parseFloat(r.gross) || 0), 0);
  const totalDispatchedGross = (form.dispatchedBatches || []).reduce((s, r) => s + (parseFloat(r.gross) || 0), 0);
  const formatNet = formatWeightNet;

  return (
    <form onSubmit={handleSubmit}>
      <MRProductSummary mr={mr} party={party} productOptions={prodOpts} onlyProduct={activeProductName} />

      <section style={bprSectionStyle}>
        <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: '0 0 1rem', color: 'var(--accent-primary)', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>Basic Info</h3>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '1rem', marginBottom: '1.25rem' }}>
          <div>
            <label>BPR Number</label>
            <input type="text" className="input-field" readOnly value={form.bprNo} style={{ color: 'var(--accent-primary)', fontWeight: 600 }} />
          </div>
          <div>
            <label>BPR Date *</label>
            <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
          </div>
          <div>
            <label>Customer Name</label>
            <SearchableSelect
              className="input-field"
              value={form.customerName}
              onChange={(e) => setForm({ ...form, customerName: e.target.value })}
            >
              <option value="">Select party</option>
              {form.customerName && !(data.parties || []).some((p) => p.name === form.customerName) && (
                <option value={form.customerName}>{form.customerName}</option>
              )}
              {(data.parties || []).map((p) => (
                <option key={p.id} value={p.name}>{p.name}</option>
              ))}
            </SearchableSelect>
          </div>
          <div>
            <label>Product Name</label>
            <SearchableSelect
              className="input-field"
              value={form.productName}
              disabled={!!lockedProduct}
              onChange={(e) => {
                const next = e.target.value;
                setForm((prev) => scopeBprToProduct(prev, next));
              }}
            >
              <option value="">Select product</option>
              {form.productName && !(lockedProduct ? productNames : allProductNames).includes(form.productName) && (
                <option value={form.productName}>{form.productName}</option>
              )}
              {(lockedProduct ? productNames : allProductNames).map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </SearchableSelect>
          </div>
          <div>
            <label>Total Quantity (kg)</label>
            <QtyDecimalInput allowEmpty value={form.totalInputQty} onChange={(v) => setForm({ ...form, totalInputQty: v })} />
          </div>
          <div>
            <label>Batch No.</label>
            <input type="text" className="input-field" value={form.batchNo} onChange={e => setForm({ ...form, batchNo: e.target.value })} />
          </div>
          <div>
            <label>Total No. Batch</label>
            <input type="number" className="input-field" value={form.totalNoBatch} onChange={e => setForm({ ...form, totalNoBatch: parseInt(e.target.value) || 0 })} />
          </div>
          <div>
            <label>Total Drum</label>
            <input type="number" className="input-field" value={form.totalDrums} onChange={e => setForm({ ...form, totalDrums: parseInt(e.target.value) || 0 })} />
          </div>
          <div>
            <label>PSD Requirement *</label>
            <input type="text" className="input-field" required value={form.psdRequirement} onChange={e => setForm({...form, psdRequirement: e.target.value})} />
          </div>
          <div>
            <label>PSD Note</label>
            <textarea className="input-field" rows={5} value={form.psdNote || ''} onChange={e => setForm({...form, psdNote: e.target.value})} placeholder={'One detail per line'} />
          </div>
          <div>
            <label>Special Note</label>
            <textarea className="input-field" rows={5} value={form.specialNote || ''} onChange={e => setForm({...form, specialNote: e.target.value})} placeholder={'One detail per line'} />
          </div>
        </div>

        <h4 style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0 0 0.75rem' }}>Process Header</h4>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '1rem' }}>
          <div>
            <label>Committed</label>
            <input type="text" className="input-field" value={form.committedBy} onChange={e => setForm({ ...form, committedBy: e.target.value })} />
          </div>
          <div>
            <label>Processing Start (Date)</label>
            <DateField className="input-field" value={form.processingStartDate} onChange={e => setForm({ ...form, processingStartDate: e.target.value })} />
          </div>
          <div>
            <label>Processing Start (Time)</label>
            <TimeField className="input-field" value={form.processingStartTime} onChange={e => setForm({ ...form, processingStartTime: e.target.value })} />
          </div>
          <div>
            <label>Processing Supervisor</label>
            <SearchableSelect
              className="input-field"
              value={form.processingSupervisor}
              onChange={(e) => setForm({ ...form, processingSupervisor: e.target.value })}
            >
              <option value="">Select supervisor</option>
              {form.processingSupervisor && !(data.users || []).some((u) => u.name === form.processingSupervisor) && (
                <option value={form.processingSupervisor}>{form.processingSupervisor}</option>
              )}
              {(data.users || []).filter((u) => u.active !== false).map((u) => (
                <option key={u.id} value={u.name}>{u.name}</option>
              ))}
            </SearchableSelect>
          </div>
          <div>
            <label>Sizing report require</label>
            <SearchableSelect className="input-field" value={form.sizingReportRequired} onChange={e => setForm({ ...form, sizingReportRequired: e.target.value })}>
              <option value="Yes">Yes</option>
              <option value="No">No</option>
            </SearchableSelect>
          </div>
          <div style={{ gridColumn: 'span 3' }}>
            <label>Particle size result</label>
            <input type="text" className="input-field" value={form.particleSizeResult} onChange={e => setForm({ ...form, particleSizeResult: e.target.value })} />
          </div>
        </div>
      </section>

      <section style={bprSectionStyle}>
        <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: '0 0 1rem', color: 'var(--accent-primary)', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>Pressures & Checklist</h3>
        <h4 style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0 0 0.75rem' }}>Cleaning Checklist</h4>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '1.25rem' }}>
          {[
            { key: 'isMicronizerCleaned', label: 'Is the Micronizar cleaned?' },
            { key: 'isAreaCleaned', label: 'Is the processing Area Cleaned?' },
            { key: 'isFilterBagPackedLabeled', label: 'Is the filter Bag before process packed and labeled in LDPE Bag ?' },
            { key: 'isBagCleanBlackSpotFree', label: 'Is the bag is clean and black spot free?' }
          ].map(item => (
            <label key={item.key} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={Boolean(form[item.key])}
                onChange={e => setForm({ ...form, [item.key]: e.target.checked })}
              />
              {item.label}
            </label>
          ))}
        </div>

        <h4 style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0 0 0.75rem' }}>Pressure Log</h4>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--text-muted)', borderBottom: '1px solid var(--border-color)' }}>
                <th style={{ padding: '0.4rem' }}>S.P.</th>
                <th style={{ padding: '0.4rem' }}>D.P.</th>
                <th style={{ padding: '0.4rem' }}>T.P.</th>
                <th style={{ padding: '0.4rem' }}>F.P.</th>
                <th style={{ padding: '0.4rem' }}>Fi.P.</th>
              </tr>
            </thead>
            <tbody>
              {(form.pressures || []).map((row, idx) => (
                <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                  {['sp', 'dp', 'tp', 'fp', 'fip'].map(k => (
                    <td key={k} style={{ padding: '0.3rem' }}>
                      <input
                        className="input-field"
                        style={{ padding: '0.25rem', fontSize: '0.8rem' }}
                        value={row[k]}
                        onChange={e => {
                          const next = [...(form.pressures || [])];
                          next[idx] = { ...next[idx], [k]: e.target.value };
                          setForm({ ...form, pressures: next });
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section style={bprSectionStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>
          <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0, color: 'var(--accent-primary)' }}>Batches & Weights</h3>
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', cursor: 'pointer', color: 'var(--accent-primary)', fontWeight: 600 }}>
            <input type="checkbox" checked={form.doubleDispatch} onChange={toggleDoubleDispatch} />
            Double Dispatch Drums Count (e.g. split micronised batches)
          </label>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
          {renderWeightTable('receivedBatches', 'Received Raw Material Weight', totalReceivedNet)}
          {renderWeightTable('dispatchedBatches', 'Dispatched (Micronised) Material Weight', totalDispatchedNet)}
        </div>
      </section>

      <section style={bprSectionStyle}>
        <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: '0 0 1rem', color: 'var(--accent-primary)', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>Quality & Dispatch</h3>
        <h4 style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0 0 0.75rem' }}>Packing Materials Used</h4>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr 1fr', gap: '0.75rem', marginBottom: '1.25rem' }}>
          <div>
            <label>White LD Bags</label>
            <input className="input-field" value={form.packingMaterials?.whiteLdBags || ''} onChange={e => setForm({ ...form, packingMaterials: { ...form.packingMaterials, whiteLdBags: e.target.value } })} />
          </div>
          <div>
            <label>Black LD Bags</label>
            <input className="input-field" value={form.packingMaterials?.blackLdBags || ''} onChange={e => setForm({ ...form, packingMaterials: { ...form.packingMaterials, blackLdBags: e.target.value } })} />
          </div>
          <div>
            <label>Brow Tapes</label>
            <input className="input-field" value={form.packingMaterials?.brownTapes || ''} onChange={e => setForm({ ...form, packingMaterials: { ...form.packingMaterials, brownTapes: e.target.value } })} />
          </div>
          <div>
            <label>Drum Used</label>
            <input className="input-field" value={form.packingMaterials?.drumUsed || ''} onChange={e => setForm({ ...form, packingMaterials: { ...form.packingMaterials, drumUsed: e.target.value } })} />
          </div>
          <div>
            <label>Other Details</label>
            <input className="input-field" value={form.packingMaterials?.otherDetails || ''} onChange={e => setForm({ ...form, packingMaterials: { ...form.packingMaterials, otherDetails: e.target.value } })} />
          </div>
        </div>

        <h4 style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0 0 0.75rem' }}>Dispatch Material Quantity Details</h4>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '0.75rem', marginBottom: '1.25rem' }}>
          <div>
            <label>Micronized Material Net Weight</label>
            <input className="input-field" value={form.dispatchQty?.micronizedNet || (totalDispatchedNet > 0 ? formatQty(totalDispatchedNet) : '')} onChange={e => setForm({ ...form, dispatchQty: { ...form.dispatchQty, micronizedNet: e.target.value } })} />
          </div>
          <div>
            <label>Lumps Net Weight</label>
            <QtyDecimalInput allowEmpty placeholder="0.000" value={form.dispatchQty?.lumpsNet || form.lumpsNetWeight} onChange={(v) => setForm({ ...form, lumpsNetWeight: v, dispatchQty: { ...form.dispatchQty, lumpsNet: v } })} />
          </div>
          <div>
            <label>Sample Net Weight</label>
            <input className="input-field" value={form.sampleNetWeight || form.dispatchQty?.sampleNet || ''} onChange={e => setForm({ ...form, sampleNetWeight: e.target.value, dispatchQty: { ...form.dispatchQty, sampleNet: e.target.value } })} />
          </div>
          <div>
            <label>Irrecoverable loss</label>
            <input className="input-field" value={form.irrecoverableLoss || form.dispatchQty?.netProcessLoss || ''} onChange={e => setForm({ ...form, irrecoverableLoss: e.target.value, processLoss: e.target.value, dispatchQty: { ...form.dispatchQty, netProcessLoss: e.target.value } })} />
          </div>
          <div style={{ gridColumn: 'span 4' }}>
            <label>Remark</label>
            <input className="input-field" value={form.dispatchQty?.remark || form.remark || ''} onChange={e => setForm({ ...form, remark: e.target.value, dispatchRemark: e.target.value, dispatchQty: { ...form.dispatchQty, remark: e.target.value } })} />
          </div>
        </div>

        <h4 style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0 0 0.75rem' }}>Process Completion</h4>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.75rem', marginBottom: '1rem' }}>
          <div>
            <label>Process Completion Date</label>
            <DateField className="input-field" value={form.processCompletionDate} onChange={e => setForm({ ...form, processCompletionDate: e.target.value })} />
          </div>
          <div>
            <label>Process Completion Time</label>
            <TimeField className="input-field" value={form.processCompletionTime} onChange={e => setForm({ ...form, processCompletionTime: e.target.value })} />
          </div>
          <div>
            <label>Remarks</label>
            <input type="text" className="input-field" value={form.remarks} onChange={e => setForm({ ...form, remarks: e.target.value })} />
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', marginBottom: '1rem' }}>
          <input type="checkbox" checked={form.isFilterBagPackedStoredAfter} onChange={e => setForm({ ...form, isFilterBagPackedStoredAfter: e.target.checked })} />
          Is the filter bag after process packed and labeled and stored safely?
        </label>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
          <div>
            <label>Operator Signature Name</label>
            <input type="text" className="input-field" value={form.operatorSignature} onChange={e => setForm({ ...form, operatorSignature: e.target.value })} />
          </div>
          <div>
            <label>Plant Supervisor Signature Name</label>
            <input type="text" className="input-field" value={form.plantSupervisorSignature} onChange={e => setForm({ ...form, plantSupervisorSignature: e.target.value })} />
          </div>
        </div>
      </section>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
        <button type="button" className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={onClose}>Cancel</button>
        <SaveDraftButton
          module="underProcessBPR"
          title={form.productName || mr.partyName || 'BPR'}
          payload={form}
          draftId={draftId}
          sourceId={editing?.id || ''}
          meta={{ receiptId: mr?.id || '', productName: activeProductName || '', psdReq: activePsdReq || '', modal: 'BPR' }}
          onSaved={onClose}
        />
        <button type="submit" className="btn btn-primary">Save BPR Document</button>
      </div>
    </form>
  );
};

// ----------------------------------------------------
// 3. PSD UPLOADER & RESULTS FORM (Slide 9 Set A)
// ----------------------------------------------------
const PSDGenerator = ({ mr, activeProductName = '', editing, onClose, draftBundle = null }) => {
  const { data, updateData, updateItem, incrementSerial, deleteDraft } = useAppContext();
  const { saveLockedEdit } = useEditApproval();
  const [draftId, setDraftId] = useState(draftBundle?.id || null);
  const party = data.parties.find(p => p.id === mr.partyId);
  const prodOpts = receiptProductOptions(mr, data);
  const productNames = getScopedProductNames(mr, prodOpts, activeProductName);

  const makeDefaultReport = (prodName, batchNo = '') => {
    const prodConfig = (party?.products || []).find(p => p.name === prodName);
    const batches = getProductBatches(mr, prodName, prodOpts);
    const batch = batches.find(b => b.batchNo === batchNo) || batches[0];
    return {
      productName: prodName,
      batchNo: batchNo || batch?.batchNo || '',
      method: batch?.psdMethod || prodConfig?.psdMethodDefault || 'Dry',
      requirement: batch?.psdReq || prodConfig?.psdReq || '90% < 10M',
      result: '',
      fileName: '',
      fileSize: ''
    };
  };

  const buildInitialReports = () => {
    const reports = [];
    productNames.forEach(prodName => {
      const batches = getProductBatches(mr, prodName, prodOpts).filter(b => b.batchNo);
      if (batches.length) {
        batches.forEach(b => reports.push(makeDefaultReport(prodName, b.batchNo)));
      } else {
        reports.push(makeDefaultReport(prodName));
      }
    });
    return reports.length ? reports : [makeDefaultReport(mr.productName || '')];
  };

  const [form, setForm] = useState({
    psdNo: '',
    date: new Date().toISOString().split('T')[0],
    reports: buildInitialReports(),
    notes: ''
  });

  useEffect(() => {
    if (draftBundle?.id) {
      setDraftId(draftBundle.id);
      setForm((prev) => ({ ...prev, ...(draftBundle.payload || {}) }));
      return;
    }
    if (editing) {
      setForm({
        ...editing,
        reports: (editing.reports || []).map(r => ({
          ...r,
          productName: r.productName || productNames[0] || mr.productName || ''
        })),
        notes: editing.notes || ''
      });
    } else {
      const psdSerial = data.settings?.serials?.PSD || 1;
      const docNo = generateDocNumber('PSD', psdSerial, new Date(form.date));
      setForm(prev => ({
        ...prev,
        psdNo: docNo,
        reports: buildInitialReports()
      }));
    }
  }, [form.date, editing, data.settings?.serials?.PSD]);

  const handleFileUpload = (e, index) => {
    const file = e.target.files[0];
    if (file) {
      setForm(prev => ({
        ...prev,
        reports: (prev.reports || []).map((r, idx) => idx === index ? ({
          ...r,
          fileName: file.name,
          fileSize: `${(file.size / 1024).toFixed(1)} KB`
        }) : r)
      }));
    }
  };

  const addReportForProduct = (prodName) => {
    setForm(prev => ({
      ...prev,
      reports: [...(prev.reports || []), makeDefaultReport(prodName)]
    }));
  };

  const removeReport = (idx) => {
    setForm(prev => ({ ...prev, reports: (prev.reports || []).filter((_, i) => i !== idx) }));
  };

  const updateReport = (idx, patch) => {
    setForm(prev => {
      const next = [...(prev.reports || [])];
      next[idx] = { ...next[idx], ...patch };
      return { ...prev, reports: next };
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();

    const counts = (form.reports || []).reduce((acc, r) => {
      const k = `${r.productName || ''}::${r.batchNo || ''}`;
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {});
    const tooMany = Object.entries(counts).find(([batch, c]) => batch && c > 3);
    if (tooMany) {
      alert(`Max 3 PSD reports allowed for batch "${tooMany[0].split('::')[1]}".`);
      return;
    }

    const finalDoc = {
      ...form,
      receiptId: mr.id,
      partyName: mr.partyName,
      productName: activeProductName || getReceiptProductLabel(mr, prodOpts),
      uploadedAt: new Date().toLocaleString()
    };

    if (editing) {
      if (!saveLockedEdit('psds', editing.id, finalDoc, { moduleLabel: 'PSD', label: finalDoc.psdNo || editing.psdNo, path: '/psd' })) return;
    } else {
      updateData('psds', { ...finalDoc, id: Date.now().toString() });
      incrementSerial('PSD');
    }
    if (draftId) deleteDraft(draftId);
    onClose();
  };

  const displayProducts = productNames.length ? productNames : [mr.productName].filter(Boolean);

  return (
    <form onSubmit={handleSubmit}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
        <div>
          <label>PSD Document No</label>
          <input type="text" className="input-field" readOnly value={form.psdNo} style={{ color: 'var(--accent-primary)', fontWeight: 600 }} />
        </div>
        <div>
          <label>PSD Date</label>
          <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
        </div>
        <div>
          <label>Customer Party</label>
          <input type="text" className="input-field" readOnly value={mr.partyName} />
        </div>
        <div>
          <label>Products</label>
          <input type="text" className="input-field" readOnly value={getReceiptProductLabel(mr, prodOpts)} />
        </div>
      </div>

      <MRProductSummary mr={mr} party={party} productOptions={prodOpts} onlyProduct={activeProductName} />

      <div style={{ marginBottom: '1.5rem' }}>
        {displayProducts.map((prodName, pIdx) => {
          const prodReports = (form.reports || []).map((r, idx) => ({ r, idx })).filter(({ r }) => (r.productName || displayProducts[0]) === prodName);
          const prodBatches = getProductBatches(mr, prodName, prodOpts).filter(b => b.batchNo);
          return (
            <div key={prodName} style={{ border: '1px solid var(--border-color)', borderRadius: '10px', padding: '1rem', marginBottom: '1rem', background: 'var(--input-bg)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--accent-primary)' }}>Product {pIdx + 1}: {prodName}</h3>
                <button type="button" className="btn btn-secondary" style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem' }} onClick={() => addReportForProduct(prodName)}>+ Add Report</button>
              </div>
              {prodReports.length === 0 ? (
                <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', margin: 0 }}>No reports yet for this product.</p>
              ) : (
                prodReports.map(({ r, idx }, repIdx) => (
                  <div key={idx} style={{ background: 'var(--glass-bg)', border: '1px solid rgba(255,255,255,0.06)', padding: '1rem', borderRadius: '10px', marginBottom: '0.75rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                      <h4 style={{ margin: 0 }}>Report {repIdx + 1}</h4>
                      {(form.reports || []).length > 1 && (
                        <button type="button" className="btn" style={{ padding: '0.25rem 0.5rem', background: 'rgba(239,68,68,0.1)', color: '#ef4444', border: 'none' }} onClick={() => removeReport(idx)}>
                          Remove
                        </button>
                      )}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                      <div>
                        <label>Batch No *</label>
                        <SearchableSelect className="input-field" required value={r.batchNo} onChange={e => updateReport(idx, { batchNo: e.target.value })}>
                          <option value="">-- Select Batch --</option>
                          {prodBatches.map((b, bIdx) => (
                            <option key={bIdx} value={b.batchNo}>{b.batchNo}</option>
                          ))}
                        </SearchableSelect>
                      </div>
                      <div>
                        <label>Method</label>
                        <SearchableSelect className="input-field" value={r.method} onChange={e => updateReport(idx, { method: e.target.value })}>
                          <option value="Dry">Dry</option>
                          <option value="Wet">Wet</option>
                          <option value="N/A">N/A</option>
                        </SearchableSelect>
                      </div>
                      <div>
                        <label>PSD Requirement *</label>
                        <input className="input-field" required value={r.requirement} onChange={e => updateReport(idx, { requirement: e.target.value })} />
                      </div>
                      <div>
                        <label>PSD Result *</label>
                        <input className="input-field" required value={r.result} onChange={e => updateReport(idx, { result: e.target.value })} />
                      </div>
                      <div style={{ gridColumn: 'span 2' }}>
                        <label>Upload PDF</label>
                        <div style={{ background: 'var(--input-bg)', border: '2px dashed var(--border-color)', padding: '1rem', borderRadius: '8px', textAlign: 'center' }}>
                          <UploadCloud size={28} style={{ color: 'var(--accent-primary)', marginBottom: '0.5rem' }} />
                          <input type="file" accept=".pdf" onChange={(e) => handleFileUpload(e, idx)} style={{ fontSize: '0.8rem' }} />
                          {r.fileName && (
                            <div style={{ marginTop: '0.5rem', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                              {r.fileName} ({r.fileSize})
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          );
        })}
      </div>

      <div style={{ marginBottom: '1.5rem' }}>
        <label>Note</label>
        <textarea className="input-field" rows="3" value={form.notes || ''} onChange={e => setForm({ ...form, notes: e.target.value })} />
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
        <button type="button" className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={onClose}>Cancel</button>
        <SaveDraftButton
          module="underProcessPSD"
          title={form.psdNo || mr.partyName || 'PSD'}
          payload={form}
          draftId={draftId}
          sourceId={editing?.id || ''}
          meta={{ receiptId: mr?.id || '', productName: activeProductName || '', modal: 'PSD' }}
          onSaved={onClose}
        />
        <button type="submit" className="btn btn-primary">Save PSD Report(s)</button>
      </div>
    </form>
  );
};

// ----------------------------------------------------
// 4. PACKING LIST GENERATOR FORM (Slide 10 Set A)
// ----------------------------------------------------
const PLGenerator = ({ mr, activeProductName = '', editing, onClose, draftBundle = null }) => {
  const { data, updateData, updateItem, incrementSerial, deleteDraft } = useAppContext();
  const { saveLockedEdit } = useEditApproval();
  const [draftId, setDraftId] = useState(draftBundle?.id || null);
  const draftSaveLockRef = useRef(false);
  const party = data.parties.find(p => p.id === mr.partyId);
  const prodOpts = receiptProductOptions(mr, data);
  const productNames = getReceiptProductNames(mr, prodOpts);
  const availableProducts = getReceiptProductSummaries(mr, prodOpts).filter(p => p.batchCount > 0 || p.qty > 0);
  const plFormInitKey = `${mr.id}-${editing?.id || 'new'}-${activeProductName || 'all'}`;
  const allBatchPoolRef = useRef([]);

  const [form, setForm] = useState({
    plNo: generateDocNumber('PL', data.settings?.serials?.PL || 1, new Date()),
    date: new Date().toISOString().split('T')[0],
    partyName: mr.partyName || '',
    receiptId: mr.id || '',
    receiptNo: mr.receiptNo || '',
    selectedProducts: getPLDefaultSelectedProducts(mr, data.packingLists, prodOpts, activeProductName),
    productName: '',
    productSummaries: [],
    totalWeight: 0,
    totalDrums: 0,
    sievingLumps: '',
    productSievingLumps: {},
    batches: []
  });

  const parseWt = (v) => (v === '' || v === undefined || v === null ? 0 : parseFloat(v) || 0);
  const normProd = (s) => (s || '').trim().toLowerCase();

  // Always show a separate batch block (+ Add Row) for every MR product
  const displayProducts = useMemo(() => {
    if (availableProducts.length) return availableProducts.map((p) => p.prodName);
    if (productNames.length) return productNames;
    const fromRows = [...new Set((form.batches || []).map(r => r.productName).filter(Boolean))];
    if (fromRows.length) return fromRows;
    if ((form.selectedProducts || []).length) return form.selectedProducts;
    return [mr.productName].filter(Boolean);
  }, [availableProducts, productNames, form.batches, form.selectedProducts, mr.productName]);

  const getProductSievingLumps = (prodName) => {
    if (form.productSievingLumps?.[prodName] !== undefined) {
      return form.productSievingLumps[prodName];
    }
    if (displayProducts.length === 1) {
      return form.sievingLumps ?? '';
    }
    return '';
  };

  const handleProductSievingLumpsChange = (prodName, val) => {
    setForm(prev => {
      const nextMap = { ...(prev.productSievingLumps || {}), [prodName]: val };
      const totalLumps = Object.values(nextMap).reduce((sum, v) => sum + parseWt(v), 0);
      return {
        ...prev,
        productSievingLumps: nextMap,
        sievingLumps: totalLumps || ''
      };
    });
  };

  const grandTotal = useMemo(() => {
    const fromBatches = (form.batches || []).reduce((acc, b) => {
      const net = b.net !== '' && b.net !== undefined && b.net !== null
        ? parseWt(b.net)
        : Math.max(0, parseWt(b.gross) - parseWt(b.tare));
      return {
        gross: acc.gross + parseWt(b.gross),
        tare: acc.tare + parseWt(b.tare),
        net: acc.net + net
      };
    }, { gross: 0, tare: 0, net: 0 });
    let lumps = 0;
    if (form.productSievingLumps && Object.keys(form.productSievingLumps).length > 0) {
      lumps = Object.values(form.productSievingLumps).reduce((acc, v) => acc + parseWt(v), 0);
    } else {
      lumps = parseWt(form.sievingLumps);
    }
    return { ...fromBatches, lumps, net: fromBatches.net + lumps };
  }, [form.batches, form.sievingLumps, form.productSievingLumps]);

  useEffect(() => {
    if (draftBundle?.id) {
      setDraftId(draftBundle.id);
      setForm((prev) => ({ ...prev, ...(draftBundle.payload || {}) }));
      return;
    }
    // Full MR drum pool so product marks can be changed while editing
    const allRows = buildPLBatchesFromMR(data, mr, prodOpts, null);
    allBatchPoolRef.current = allRows;

    if (editing) {
      const selected = editing.selectedProducts?.length
        ? editing.selectedProducts
        : (editing.productName
          ? editing.productName.split(',').map((s) => s.trim()).filter(Boolean)
          : getPLDefaultSelectedProducts(mr, data.packingLists, prodOpts, activeProductName));
      const fields = buildPLFieldsFromProducts(
        mr,
        allRows,
        selected,
        prodOpts,
        editing.batches || [],
        editing.productSievingLumps || {},
        editing.omittedBatchKeys || []
      );
      setForm({
        ...editing,
        partyName: editing.partyName || mr.partyName || '',
        receiptNo: editing.receiptNo || mr.receiptNo || '',
        sievingLumps: editing.sievingLumps ?? editing.sievingLumpsNet ?? fields.sievingLumps,
        ...fields,
        productSievingLumps: Object.keys(fields.productSievingLumps || {}).length
          ? fields.productSievingLumps
          : (editing.productSievingLumps || {})
      });
      return;
    }

    const plSerial = data.settings?.serials?.PL || 1;
    const docNo = generateDocNumber('PL', plSerial, new Date());
    const selected = getPLDefaultSelectedProducts(mr, data.packingLists, prodOpts, activeProductName);
    const linkedBpr = findBPR(data, mr.id, activeProductName || selected[0] || '');
    const lumpMap = { ...(linkedBpr?.productSievingLumps || {}) };
    if (!Object.keys(lumpMap).length && selected.length === 1 && (linkedBpr?.lumpsNetWeight || linkedBpr?.lumpsNet)) {
      lumpMap[selected[0]] = linkedBpr.lumpsNetWeight || linkedBpr.lumpsNet;
    }
    const fields = buildPLFieldsFromProducts(mr, allRows, selected, prodOpts, [], lumpMap);
    setForm({
      plNo: docNo,
      date: new Date().toISOString().split('T')[0],
      partyName: mr.partyName || '',
      receiptNo: mr.receiptNo || '',
      totalWeight: 0,
      ...fields
    });
  }, [plFormInitKey]);

  const applyProductSelection = (nextSelected, prevForm) => {
    const fields = buildPLFieldsFromProducts(
      mr,
      allBatchPoolRef.current.length ? allBatchPoolRef.current : buildPLBatchesFromMR(data, mr, prodOpts),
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

  useEffect(() => {
    const drumsNet = form.batches.reduce((s, r) => {
      const net = r.net !== '' && r.net !== undefined ? parseWt(r.net) : Math.max(0, parseWt(r.gross) - parseWt(r.tare));
      return s + net;
    }, 0);
    let lumps = 0;
    if (form.productSievingLumps && Object.keys(form.productSievingLumps).length > 0) {
      lumps = Object.values(form.productSievingLumps).reduce((acc, v) => acc + parseWt(v), 0);
    } else {
      lumps = parseWt(form.sievingLumps);
    }
    setForm(prev => ({
      ...prev,
      totalDrums: countPackingDrums(prev.batches),
      totalWeight: drumsNet + lumps
    }));
  }, [form.batches, form.sievingLumps, form.productSievingLumps]);

  const handleCellChange = (idx, field, val) => {
    setForm(prev => {
      const list = [...prev.batches];
      const item = { ...list[idx] };
      if (field === 'batchNo' || field === 'drumNo' || field === 'productName') {
        item[field] = val;
      } else {
        item[field] = val === '' ? '' : (parseFloat(val) || '');
        const g = parseWt(item.gross);
        const t = parseWt(item.tare);
        item.net = (item.gross === '' || item.tare === '') ? '' : Math.max(0, g - t);
      }
      list[idx] = item;
      return { ...prev, batches: list };
    });
  };

  const addCustomRow = (productName = '', batchNo = '', psdReq = '') => {
    const prod = productName || productNames[0] || mr.productName || '';
    setForm(prev => {
      const prodRows = prev.batches.filter(b => normProd(b.productName || prod) === normProd(prod));
      const requested = String(batchNo || '').trim();
      const requestedPsd = String(psdReq || '').trim();
      const scoped = requestedPsd
        ? prodRows.filter((b) => {
          const rowPsd = plRowMicron(b, mr);
          return !rowPsd || normProd(rowPsd) === normProd(requestedPsd);
        })
        : prodRows;
      const lastBatch = [...scoped].reverse().find((b) => String(b.batchNo || '').trim())?.batchNo || '';
      const mrBatchNo = getProductBatches(mr, prod, prodOpts).find((b) => !requestedPsd || normProd(b.psdReq) === normProd(requestedPsd))?.batchNo || '';
      const batch = requested && requested !== '—' ? requested : (lastBatch || mrBatchNo || '');
      const psd = requestedPsd || plRowMicron([...scoped].reverse().find((b) => String(b.batchNo || '').trim() === batch) || {}, mr);
      const batchRows = scoped.filter((b) => {
        if (isLinerPackingRow(b)) return false;
        const rowBatch = String(b.batchNo || '').trim();
        const anchor = String(b.anchorBatch || '').trim();
        return rowBatch === batch || (anchor && anchor === batch);
      });
      const nextDrum = nextPackingDrumNo(batchRows);
      const selected = prev.selectedProducts || [];
      const nextSelected = selected.some((p) => normProd(p) === normProd(prod))
        ? selected
        : [...selected, prod];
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
          && (!psd || !plRowMicron(b, mr) || normProd(plRowMicron(b, mr)) === normProd(psd))
          ? i
          : found
      ), -1);
      const batches = [...prev.batches];
      if (lastIdx >= 0) batches.splice(lastIdx + 1, 0, row);
      else batches.push(row);
      return {
        ...prev,
        selectedProducts: nextSelected,
        productName: nextSelected.join(', '),
        batches
      };
    });
  };

  const addUmaNewDrum = (productName = '', batchNo = '', psdReq = '') => {
    const prod = productName || productNames[0] || mr.productName || '';
    setForm(prev => {
      const prodRows = prev.batches.filter((b) => normProd(b.productName || prod) === normProd(prod));
      const requested = String(batchNo || '').trim();
      const requestedPsd = String(psdReq || '').trim();
      const scoped = requestedPsd
        ? prodRows.filter((b) => {
          const rowPsd = plRowMicron(b, mr);
          return !rowPsd || normProd(rowPsd) === normProd(requestedPsd);
        })
        : prodRows;
      const anchor = requested && requested !== '—' && !isSpecialDrumName(requested)
        ? requested
        : ([...scoped].reverse().map(rowAnchorBatch).find(Boolean) || '');
      const psd = requestedPsd || plRowMicron(
        scoped.find((b) => rowAnchorBatch(b) === anchor) || {},
        mr
      );
      const inPlace = (b) => {
        const place = anchor
          ? rowAnchorBatch(b) === anchor
          : !!(b.umaNewDrum || isUmaDrumName(b.batchNo));
        if (!place) return false;
        if (!psd) return true;
        const rowPsd = plRowMicron(b, mr);
        return !rowPsd || normProd(rowPsd) === normProd(psd);
      };
      const batchRows = prodRows.filter((b) => inPlace(b) && !isLinerPackingRow(b));
      const nextDrum = nextPackingDrumNo(batchRows);
      const selected = prev.selectedProducts || [];
      const nextSelected = selected.some((p) => normProd(p) === normProd(prod))
        ? selected
        : [...selected, prod];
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
        if (!(b.liner || isLinerName(b.batchNo))) return false;
        const place = anchor ? rowAnchorBatch(b) === anchor : true;
        if (!place) return false;
        if (!psd) return true;
        const rowPsd = plRowMicron(b, mr);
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
        productName: nextSelected.join(', '),
        batches
      };
    });
  };

  const addPartyEmptyDrum = (productName = '', batchNo = '', psdReq = '') => {
    const prod = productName || productNames[0] || mr.productName || '';
    setForm(prev => {
      const prodRows = prev.batches.filter((b) => normProd(b.productName || prod) === normProd(prod));
      const requested = String(batchNo || '').trim();
      const requestedPsd = String(psdReq || '').trim();
      const scoped = requestedPsd
        ? prodRows.filter((b) => {
          const rowPsd = plRowMicron(b, mr);
          return !rowPsd || normProd(rowPsd) === normProd(requestedPsd);
        })
        : prodRows;
      const anchor = requested && requested !== '—' && !isSpecialDrumName(requested)
        ? requested
        : ([...scoped].reverse().map(rowAnchorBatch).find(Boolean) || '');
      const psd = requestedPsd || plRowMicron(
        scoped.find((b) => rowAnchorBatch(b) === anchor) || {},
        mr
      );
      const inPlace = (b) => {
        const place = anchor
          ? rowAnchorBatch(b) === anchor
          : !!(b.partyEmptyDrum || isPartyEmptyDrumName(b.batchNo));
        if (!place) return false;
        if (!psd) return true;
        const rowPsd = plRowMicron(b, mr);
        return !rowPsd || normProd(rowPsd) === normProd(psd);
      };
      const batchRows = prodRows.filter((b) => inPlace(b) && !isLinerPackingRow(b));
      const nextDrum = nextPackingDrumNo(batchRows);
      const selected = prev.selectedProducts || [];
      const nextSelected = selected.some((p) => normProd(p) === normProd(prod))
        ? selected
        : [...selected, prod];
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
        productName: nextSelected.join(', '),
        batches
      };
    });
  };

  const removeRow = (idx) => {
    setForm((prev) => {
      const rows = prev.batches || [];
      const row = rows[idx];
      const drop = new Set([idx]);
      if (row && (row.umaNewDrum || isUmaDrumName(row.batchNo))) {
        const anchor = String(row.anchorBatch || '').trim();
        const prod = String(row.productName || '').trim().toLowerCase();
        const psd = String(row.psdReq || '').trim().toLowerCase();
        let removedLiners = 0;
        for (let i = rows.length - 1; i >= 0 && removedLiners < 2; i -= 1) {
          if (i === idx || !isLinerPackingRow(rows[i])) continue;
          const liner = rows[i];
          if (String(liner.productName || '').trim().toLowerCase() !== prod) continue;
          if (anchor && String(liner.anchorBatch || '').trim() !== anchor) continue;
          const linerPsd = String(liner.psdReq || '').trim().toLowerCase();
          if (psd && linerPsd && linerPsd !== psd) continue;
          drop.add(i);
          removedLiners += 1;
        }
      }
      const omittedBatchKeys = [...(prev.omittedBatchKeys || [])];
      drop.forEach((i) => {
        const key = rows[i] ? plBatchRowKey(rows[i]) : '';
        if (key && !omittedBatchKeys.includes(key)) omittedBatchKeys.push(key);
      });
      return {
        ...prev,
        omittedBatchKeys,
        batches: rows.filter((_, i) => !drop.has(i))
      };
    });
  };

  const rowMatchesProduct = (row, prodName) => {
    const target = (prodName || '').trim().toLowerCase();
    const rowProd = (row.productName || '').trim().toLowerCase();
    if (!target) return !rowProd;
    return rowProd === target;
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (draftSaveLockRef.current) return;
    if (!editing && !String(form.plNo || '').trim()) return;
    const selected = (form.selectedProducts || []).length
      ? form.selectedProducts
      : productNames;
    if (!selected.length) {
      alert('Select at least one product for this Packing List.');
      return;
    }
    const fields = buildPLFieldsFromProducts(
      mr,
      allBatchPoolRef.current.length ? allBatchPoolRef.current : (form.batches || []),
      selected,
      prodOpts,
      form.batches || [],
      form.productSievingLumps || {},
      form.omittedBatchKeys || []
    );
    const totalLumps = fields.productSievingLumps && Object.keys(fields.productSievingLumps).length > 0
      ? Object.values(fields.productSievingLumps).reduce((sum, v) => sum + parseWt(v), 0)
      : parseWt(form.sievingLumps);
    const finalDoc = {
      ...form,
      ...fields,
      receiptId: mr.id,
      partyName: form.partyName || mr.partyName || '',
      receiptNo: form.receiptNo || mr.receiptNo || '',
      sievingLumps: totalLumps || '',
      productSievingLumps: fields.productSievingLumps || {}
    };

    if (editing) {
      if (!saveLockedEdit('packingLists', editing.id, finalDoc, { moduleLabel: 'Packing List', label: finalDoc.plNo || editing.plNo, path: '/packing-list' })) return;
    } else {
      const alreadyCovered = selected.filter((name) =>
        findReceiptDoc(data.packingLists, mr.id, name)
      );
      if (alreadyCovered.length === selected.length) {
        alert(`A Packing List already exists for ${alreadyCovered.join(', ')}. Please edit the existing PL.`);
        return;
      }
      if (alreadyCovered.length) {
        alert(`A Packing List already exists for ${alreadyCovered.join(', ')}. Unmark those products or edit the existing PL.`);
        return;
      }
      updateData('packingLists', { ...finalDoc, id: Date.now().toString() });
      incrementSerial('PL');
    }
    if (draftId) deleteDraft(draftId);
    onClose();
  };

  return (
    <form onSubmit={handleSubmit}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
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
          <input type="text" className="input-field" readOnly value={form.partyName || mr.partyName || ''} />
        </div>
        <div>
          <label>MR No</label>
          <input type="text" className="input-field" readOnly value={form.receiptNo || mr.receiptNo || '—'} />
        </div>
        <div>
          <label>Product(s)</label>
          <input type="text" className="input-field" readOnly value={form.productName} />
        </div>

        {availableProducts.length > 1 && (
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
        {displayProducts.length > 1 ? (
          displayProducts.map((pName, pIdx) => (
            <div key={`lump-top-gen-${pName}-${pIdx}`}>
              <label>Product {pIdx + 1} ({pName}) Lumps (Kg)</label>
              <QtyDecimalInput
                allowEmpty
                placeholder="0.000"
                value={getProductSievingLumps(pName)}
                onChange={(v) => handleProductSievingLumpsChange(pName, v)}
              />
            </div>
          ))
        ) : (
          <div>
            <label>Lumps (Kg)</label>
            <QtyDecimalInput
              allowEmpty
              placeholder="0.000"
              value={form.sievingLumps}
              onChange={(val) => {
                const pName = displayProducts[0] || 'default';
                setForm({
                  ...form,
                  sievingLumps: val,
                  productSievingLumps: { ...(form.productSievingLumps || {}), [pName]: val }
                });
              }}
            />
          </div>
        )}
        <div>
          <label>Total Quantity (Calculated)</label>
          <input type="text" className="input-field" readOnly value={`${formatQty(form.totalWeight)} Kg`} style={{ fontWeight: 600 }} />
        </div>
        <div>
          <label>Total Number of Drums</label>
          <input type="text" className="input-field" readOnly value={`${form.totalDrums} Drums`} style={{ fontWeight: 600 }} />
        </div>
      </div>

      <MRProductSummary mr={mr} party={party} productOptions={prodOpts} />

      <div style={{ background: 'var(--input-bg)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)', marginBottom: '1.5rem' }}>
        <h3 style={{ fontSize: '0.95rem', margin: '0 0 0.75rem' }}>Batch-Wise Packing Weight Details</h3>

        {displayProducts.map((prodName, pIdx) => {
          const prodRows = form.batches.map((r, idx) => ({ r, idx })).filter(({ r }) =>
            rowMatchesProduct(r, prodName) && !isLinerPackingRow(r)
          );
          const sectionLabel = prodName || form.productName || `Product ${pIdx + 1}`;
          const batchGroups = [];
          const map = {};
          prodRows.forEach(({ r, idx }, localIdx) => {
            const micron = plRowMicron(r, mr);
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
            if (!isLinerName(r.drumNo) && !isLinerName(r.batchNo)) map[key].drums += 1;
          });
          return (
            <div key={`${sectionLabel}-${pIdx}`} style={{ marginBottom: '1.25rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                <h4 style={{ margin: 0, fontSize: '0.9rem', fontWeight: 700, color: 'var(--accent-primary)' }}>Product {pIdx + 1}: {sectionLabel}</h4>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-muted)' }}>Lumps (Kg):</label>
                  <QtyDecimalInput
                    allowEmpty
                    className="input-field"
                    style={{ padding: '0.25rem 0.4rem', width: '100px', fontSize: '0.8rem' }}
                    placeholder="0.000"
                    value={getProductSievingLumps(prodName)}
                    onChange={(v) => handleProductSievingLumpsChange(prodName, v)}
                  />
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
                      background: '#fff'
                    }}
                    onClick={() => addCustomRow(prodName)}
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
                    onClick={() => addUmaNewDrum(prodName)}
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
                    onClick={() => addPartyEmptyDrum(prodName)}
                  >
                    + Add Party Empty Drums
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
                        {block.groups.map(group => (
                      <React.Fragment key={`${sectionLabel}-batch-${block.micron}-${group.batchNo}`}>
                        <tr>
                          <td colSpan={7} style={{ padding: '0.45rem 0.35rem', background: 'rgba(155, 98, 196, 0.06)', fontWeight: 800, color: 'var(--accent-primary)', fontSize: '0.8rem' }}>
                            Batch {group.batchNo}
                            <span style={{ marginLeft: '0.75rem', fontWeight: 700 }}>
                              {group.drums} Drum{group.drums === 1 ? '' : 's'} · Net {formatQty(group.net)} Kg
                            </span>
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
                                onClick={() => addCustomRow(prodName, group.batchNo, group.micron)}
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
                                onClick={() => addUmaNewDrum(prodName, group.batchNo, group.micron)}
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
                                onClick={() => addPartyEmptyDrum(prodName, group.batchNo, group.micron)}
                              >
                                + Add Party Empty Drums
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
                            {formatQty(group.net)}
                          </td>
                          <td />
                        </tr>
                      </React.Fragment>
                        ))}
                      </React.Fragment>
                      ));
                    })()}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}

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
              </tr>
            </tbody>
          </table>
        )}
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
        <button type="button" className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={onClose}>Cancel</button>
        <SaveDraftButton
          module="underProcessPL"
          title={form.plNo || mr.partyName || 'Packing List'}
          payload={{ ...form, receiptId: form.receiptId || mr?.id || '' }}
          draftId={draftId}
          sourceId={editing?.id || ''}
          meta={{ receiptId: mr?.id || '', productName: activeProductName || '', modal: 'PL' }}
          onSaveStart={() => { draftSaveLockRef.current = true; }}
          onSaved={() => {
            draftSaveLockRef.current = true;
            onClose();
          }}
        />
        <button type="submit" className="btn btn-primary">Save Packing List</button>
      </div>
    </form>
  );
};

// ----------------------------------------------------
// 5. DELIVERY CHALLAN GENERATOR FORM (Slide 11)
// ----------------------------------------------------
const DCGenerator = ({ mr, activeProductName = '', editing, onClose, draftBundle = null }) => {
  const { data, updateData, updateItem, incrementSerial, deleteDraft } = useAppContext();
  const { saveLockedEdit } = useEditApproval();
  const [draftId, setDraftId] = useState(draftBundle?.id || null);
  const prodOpts = receiptProductOptions(mr, data);
  const pl = findPL(data, mr.id, activeProductName);
  const availableProducts = getReceiptProductSummaries(mr, prodOpts).filter(p => p.batchCount > 0 || p.qty > 0);
  const dcFormInitKey = `${mr.id}-${editing?.id || 'new'}-${activeProductName || 'all'}`;

  const initialSelected = getDCDefaultSelectedProducts(mr, pl, prodOpts, activeProductName);
  const initialComputed = buildDCFieldsFromProducts(mr, pl, prodOpts, initialSelected);

  const [form, setForm] = useState({
    dcNo: '',
    date: new Date().toISOString().split('T')[0],
    partyDocNo: mr.partyDocNo || '',
    partyDocDate: mr.partyDocDate || '',
    partyName: mr.partyName || '',
    shipName: mr.shipName || mr.partyName || '',
    billAddress: mr.billAddress || '',
    shipAddress: mr.shipAddress || '',
    gstinBill: mr.gstinBill || '',
    gstinShip: mr.gstinShip || '',
    selectedProducts: initialSelected,
    productName: initialComputed.productName,
    productSummaries: initialComputed.productSummaries,
    qty: initialComputed.qty,
    totalDrums: initialComputed.totalDrums,
    emptyDrums: initialComputed.emptyDrums || 0,
    value: initialComputed.value === 0 || initialComputed.value == null ? '' : initialComputed.value,
    vehicleNo: mr.vehicleNo || '',
    transporterName: '',
    driverName: '',
    driverContact: '',
    termsAndConditions: (mr.deliveryNotes || '').trim(),
    deliveryNotes: (mr.deliveryNotes || '').trim(),
    productDeliveryNotes: mr.productDeliveryNotes || {}
  });

  useEffect(() => {
    if (draftBundle?.id) {
      setDraftId(draftBundle.id);
      setForm((prev) => ({ ...prev, ...(draftBundle.payload || {}) }));
      return;
    }
    if (editing) {
      const selected = editing.selectedProducts?.length
        ? editing.selectedProducts
        : (editing.productSummaries || []).map(p => p.prodName).filter(Boolean);
      const computed = buildDCFieldsFromProducts(mr, pl, prodOpts, selected);
      setForm({
        ...editing,
        selectedProducts: selected,
        productDeliveryNotes: editing.productDeliveryNotes || mr.productDeliveryNotes || {},
        ...computed,
        qty: editing.qty,
        totalDrums: editing.totalDrums,
        emptyDrums: editing.emptyDrums != null && editing.emptyDrums !== ''
          ? editing.emptyDrums
          : (computed.emptyDrums || ''),
        value: parseFloat(editing.value) > 0 ? editing.value : (computed.value || ''),
        transporterName: editing.transporterName || '',
        driverContact: editing.driverContact || ''
      });
      return;
    }
    const dcSerial = data.settings?.serials?.DC || 1;
    const docNo = generateDocNumber('DC', dcSerial, new Date());
    const selected = getDCDefaultSelectedProducts(mr, pl, prodOpts, activeProductName);
    const computed = buildDCFieldsFromProducts(mr, pl, prodOpts, selected);
    setForm(prev => ({
      ...prev,
      dcNo: docNo,
      partyDocNo: mr.partyDocNo || '',
      partyDocDate: mr.partyDocDate || '',
      partyName: mr.partyName || '',
      selectedProducts: selected,
      productDeliveryNotes: mr.productDeliveryNotes || prev.productDeliveryNotes || {},
      ...computed,
      value: computed.value === 0 || computed.value == null ? '' : computed.value,
      vehicleNo: mr.vehicleNo || prev.vehicleNo,
      termsAndConditions: (mr.deliveryNotes || '').trim() || prev.termsAndConditions,
      deliveryNotes: (mr.deliveryNotes || '').trim() || prev.deliveryNotes || prev.termsAndConditions
    }));
  }, [dcFormInitKey]);

  const selectAllProducts = () => {
    const allNames = availableProducts.map(p => p.prodName);
    const computed = buildDCFieldsFromProducts(mr, pl, prodOpts, allNames);
    setForm(prev => ({
      ...prev,
      selectedProducts: allNames,
      ...computed,
      value: parseFloat(prev.value) > 0 ? prev.value : (computed.value || '')
    }));
  };

  const selectSingleProduct = (prodName) => {
    const next = [prodName];
    const computed = buildDCFieldsFromProducts(mr, pl, prodOpts, next);
    setForm(prev => ({
      ...prev,
      selectedProducts: next,
      ...computed,
      value: parseFloat(prev.value) > 0 ? prev.value : (computed.value || '')
    }));
  };

  const toggleProductSelection = (prodName) => {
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
      const computed = buildDCFieldsFromProducts(mr, pl, prodOpts, next);
      return {
        ...prev,
        selectedProducts: next,
        ...computed,
        value: parseFloat(prev.value) > 0 ? prev.value : (computed.value || '')
      };
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const selectedNames = (form.selectedProducts || []).map((name) => String(name || '').trim()).filter(Boolean);
    const computed = buildDCFieldsFromProducts(mr, pl, prodOpts, selectedNames);
    const mrNotes = (mr.deliveryNotes || '').trim();
    const dcNotes = (form.deliveryNotes || form.termsAndConditions || '').trim();
    const finalDoc = {
      ...form,
      selectedProducts: selectedNames,
      productSummaries: computed.productSummaries,
      productName: selectedNames.join(', ') || computed.productName || form.productName,
      qty: form.qty,
      totalDrums: form.totalDrums,
      emptyDrums: form.emptyDrums === '' || form.emptyDrums == null ? '' : (parseInt(form.emptyDrums, 10) || 0),
      value: form.value === '' || form.value == null ? '' : form.value,
      receiptId: mr.id,
      termsAndConditions: dcNotes || mrNotes || form.termsAndConditions,
      deliveryNotes: dcNotes || mrNotes
    };

    if (editing) {
      if (!saveLockedEdit('deliveryChallans', editing.id, finalDoc, { moduleLabel: 'Delivery Challan', label: finalDoc.dcNo || editing.dcNo, path: '/dc' })) return;
    } else {
      updateData('deliveryChallans', { ...finalDoc, id: Date.now().toString() });
      incrementSerial('DC');
    }
    if (draftId) deleteDraft(draftId);
    onClose();
  };

  return (
    <form onSubmit={handleSubmit}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
        <div>
          <label>Delivery Challan No</label>
          <input type="text" className="input-field" value={form.dcNo} onChange={e => setForm({...form, dcNo: e.target.value})} style={{ color: 'var(--accent-primary)', fontWeight: 600 }} />
        </div>
        <div>
          <label>Delivery Challan Date</label>
          <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
        </div>
        <div>
          <label>Supplier Document No</label>
          <input type="text" className="input-field" value={form.partyDocNo} onChange={e => setForm({...form, partyDocNo: e.target.value})} />
        </div>
        <div>
          <label>Supplier Doc Date</label>
          <DateField className="input-field" value={form.partyDocDate} onChange={e => setForm({...form, partyDocDate: e.target.value})} />
        </div>

        <div style={{ gridColumn: 'span 4', borderTop: '1px solid var(--border-color)', margin: '0.5rem 0' }}></div>

        {availableProducts.length > 1 && (
          <div style={{ gridColumn: 'span 4', marginBottom: '0.75rem', background: 'rgba(155, 98, 196, 0.04)', padding: '1rem', borderRadius: '10px', border: '1px solid rgba(155, 98, 196, 0.15)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
              <div>
                <label style={{ display: 'block', fontWeight: 700, fontSize: '0.9rem', color: 'var(--accent-primary)', margin: 0 }}>
                  Dispatch Selection ({form.selectedProducts?.length || 0} of {availableProducts.length} Product{(form.selectedProducts?.length || 0) !== 1 ? 's' : ''} Selected)
                </label>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  {form.selectedProducts?.length === availableProducts.length
                    ? `✓ ${availableProducts.length} Products Selected — Generating Combined Delivery Challan for all products`
                    : `✓ 1 Product Selected — Generating Single Product Delivery Challan for ${form.selectedProducts?.[0] || '1 product'}`}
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
                const checked = (form.selectedProducts || []).some(n => n.trim().toLowerCase() === p.prodName.trim().toLowerCase());
                return (
                  <label
                    key={p.prodName}
                    style={{
                      display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.75rem 0.9rem',
                      background: checked ? '#fff' : 'var(--input-bg)',
                      border: `2px solid ${checked ? 'var(--accent-primary)' : 'var(--border-color)'}`,
                      borderRadius: '8px', cursor: 'pointer', fontSize: '0.85rem',
                      boxShadow: checked ? '0 2px 6px rgba(155, 98, 196, 0.12)' : 'none',
                      transition: 'all 0.15s ease'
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

        <DcPartyBoxes form={form} setForm={setForm} parties={data.parties} />

        <div>
          <label>Product Name</label>
          <SearchableSelect
            className="input-field"
            value={form.productName}
            onChange={(e) => setForm({ ...form, productName: e.target.value })}
          >
            <option value="">Select product</option>
            {form.productName && !availableProducts.some((p) => p.prodName === form.productName) && (
              <option value={form.productName}>{form.productName}</option>
            )}
            {availableProducts.map((p) => (
              <option key={p.prodName} value={p.prodName}>{p.prodName}</option>
            ))}
          </SearchableSelect>
        </div>
        <div>
          <label>Received Qty (Kg)</label>
          <QtyDecimalInput required value={form.qty} onChange={(qty) => setForm({ ...form, qty })} />
        </div>
        <div>
          <label>Total Drums *</label>
          <input type="number" className="input-field" required value={form.totalDrums} onChange={e => setForm({...form, totalDrums: parseInt(e.target.value, 10) || 0})} />
        </div>
        <div>
          <label>Party Empty Drums</label>
          <input
            type="number"
            min="0"
            step="1"
            className="input-field"
            placeholder="0"
            value={form.emptyDrums === 0 || form.emptyDrums === '' || form.emptyDrums == null ? '' : form.emptyDrums}
            onChange={e => setForm({ ...form, emptyDrums: e.target.value === '' ? '' : (parseInt(e.target.value, 10) || 0) })}
          />
        </div>
        <div>
          <label>Value of Goods (₹)</label>
          <MoneyDecimalInput allowEmpty placeholder="Taken from Material Receipt" value={form.value} onChange={(v) => setForm({ ...form, value: v })} />
        </div>
        <div>
          <label>Vehicle No</label>
          <input type="text" className="input-field" placeholder="e.g. GJ-01-XX-0000" value={form.vehicleNo} onChange={e => setForm({...form, vehicleNo: e.target.value})} />
        </div>
        <div>
          <label>Transporter Name</label>
          <input type="text" className="input-field" placeholder="e.g. ABC Logistics" value={form.transporterName || ''} onChange={e => setForm({...form, transporterName: e.target.value})} />
        </div>
        <div>
          <label>Driver Name</label>
          <input type="text" className="input-field" placeholder="e.g. Ramesh Kumar" value={form.driverName || ''} onChange={e => setForm({...form, driverName: e.target.value})} />
        </div>
        <div>
          <label>Driver's Contact</label>
          <input type="text" className="input-field" placeholder="e.g. 98765 43210" value={form.driverContact || ''} onChange={e => setForm({...form, driverContact: e.target.value})} />
        </div>

        {(() => {
          const productsForNotes = (form.selectedProducts || []).length > 0
            ? form.selectedProducts
            : availableProducts.map(p => p.prodName);
          if (productsForNotes.length > 1) {
            return (
              <div style={{ gridColumn: 'span 4' }}>
                <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--accent-primary)', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span>Delivery Notes</span>
                  <span style={{ fontSize: '0.8rem', fontWeight: 400, color: 'var(--text-muted)' }}>(Separate note for each product)</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1rem' }}>
                  {productsForNotes.map((pName, pIdx) => {
                    const prodNote = (form.productDeliveryNotes && form.productDeliveryNotes[pName] !== undefined)
                      ? form.productDeliveryNotes[pName]
                      : (form.deliveryNotes ?? form.termsAndConditions ?? '');
                    return (
                      <div key={pName || pIdx} style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.75rem', background: 'var(--bg-card)' }}>
                        <label style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--accent-primary)', marginBottom: '0.4rem', display: 'block' }}>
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
              </div>
            );
          }
          return (
            <div style={{ gridColumn: 'span 4' }}>
              <label>Delivery Notes</label>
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

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
        <button type="button" className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={onClose}>Cancel</button>
        <SaveDraftButton
          module="underProcessDC"
          title={form.dcNo || mr.partyName || 'Delivery Challan'}
          payload={form}
          draftId={draftId}
          sourceId={editing?.id || ''}
          meta={{ receiptId: mr?.id || '', productName: activeProductName || '', modal: 'DC' }}
          onSaved={onClose}
        />
        <button type="submit" className="btn btn-primary">Save Delivery Challan</button>
      </div>
    </form>
  );
};

// ----------------------------------------------------
// 6. UNIFIED E-WAY BILL (DC + TI)
// ----------------------------------------------------
const EWayBillGenerator = ({ mr, activeProductName = '', editing, onClose, draftBundle = null }) => {
  const { data, updateItem, deleteDraft } = useAppContext();
  const dc = editing?.dc || findDC(data, mr.id, activeProductName);
  const ti = editing?.ti || findTI(data, mr.id, activeProductName);

  const [form, setForm] = useState({
    dcEwayBillNo: dc?.ewayBillNo || '',
    dcEwayBillDate: dc?.ewayBillDate || new Date().toISOString().split('T')[0],
    ewayBillPurpose: dc?.ewayBillPurpose || 'Others - Job Work',
    tiEwayBillNo: ti?.ewayBillNo || '',
    tiEwayBillDate: ti?.ewayBillDate || new Date().toISOString().split('T')[0]
  });
  const [draftId, setDraftId] = useState(draftBundle?.id || null);

  useEffect(() => {
    if (!draftBundle?.id) return;
    setDraftId(draftBundle.id);
    setForm((prev) => ({ ...prev, ...(draftBundle.payload || {}) }));
  }, [draftBundle?.id]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!dc && !ti) {
      alert('Create a Delivery Challan or Tax Invoice before linking an E-Way Bill.');
      return;
    }
    if (dc) {
      if (!form.dcEwayBillNo.trim()) {
        alert('Enter E-Way Bill number for Delivery Challan.');
        return;
      }
      updateItem('deliveryChallans', dc.id, {
        ...dc,
        ewayBillNo: form.dcEwayBillNo.trim(),
        ewayBillDate: form.dcEwayBillDate,
        ewayBillPurpose: form.ewayBillPurpose
      });
    }
    if (ti) {
      if (!form.tiEwayBillNo.trim()) {
        alert('Enter E-Way Bill number for Tax Invoice.');
        return;
      }
      updateItem('invoices', ti.id, {
        ...ti,
        ewayBillNo: form.tiEwayBillNo.trim(),
        ewayBillDate: form.tiEwayBillDate
      });
    }
    if (draftId) deleteDraft(draftId);
    onClose();
  };

  return (
    <form onSubmit={handleSubmit}>
      {dc ? (
        <div style={{ marginBottom: '1.25rem' }}>
          <h4 style={{ margin: '0 0 0.75rem', color: '#9b62c4', fontSize: '0.95rem' }}>Delivery Challan E-Way</h4>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
            <div style={{ gridColumn: 'span 2' }}>
              <label>Delivery Challan</label>
              <input type="text" className="input-field" readOnly value={dc.dcNo || '—'} style={{ fontWeight: 600 }} />
            </div>
            <div style={{ gridColumn: 'span 2' }}>
              <label>E-Way Bill Purpose *</label>
              <SearchableSelect
                className="input-field"
                value={form.ewayBillPurpose}
                onChange={(e) => setForm({ ...form, ewayBillPurpose: e.target.value })}
              >
                <option value="Others - Job Work">Others - Job Work</option>
                <option value="Supply">Supply</option>
                <option value="Export">Export</option>
              </SearchableSelect>
            </div>
            <div>
              <label>E-Way Bill Number *</label>
              <input
                type="text"
                className="input-field"
                required
                placeholder="12 digit number"
                value={form.dcEwayBillNo}
                onChange={(e) => setForm({ ...form, dcEwayBillNo: e.target.value })}
              />
            </div>
            <div>
              <label>E-Way Bill Date *</label>
              <DateField
                className="input-field"
                required
                value={form.dcEwayBillDate}
                onChange={(e) => setForm({ ...form, dcEwayBillDate: e.target.value })}
              />
            </div>
          </div>
        </div>
      ) : (
        <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
          No Delivery Challan yet — Delivery Challan E-Way will appear after a Delivery Challan is created.
        </p>
      )}

      {ti ? (
        <div style={{ marginBottom: '1.25rem' }}>
          <h4 style={{ margin: '0 0 0.75rem', color: '#9b62c4', fontSize: '0.95rem' }}>Tax Invoice E-Way</h4>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
            <div>
              <label>Tax Invoice</label>
              <input type="text" className="input-field" readOnly value={ti.invoiceNo || '—'} style={{ fontWeight: 600 }} />
            </div>
            <div>
              <label>Material Qty</label>
              <input type="text" className="input-field" readOnly value={`${formatQty(ti.qty || mr.totalQty || 0)} Kg`} />
            </div>
            <div>
              <label>E-Way Bill Number *</label>
              <input
                type="text"
                className="input-field"
                required={!!ti}
                placeholder="12 digit number"
                value={form.tiEwayBillNo}
                onChange={(e) => setForm({ ...form, tiEwayBillNo: e.target.value })}
              />
            </div>
            <div>
              <label>E-Way Bill Date *</label>
              <DateField
                className="input-field"
                required={!!ti}
                value={form.tiEwayBillDate}
                onChange={(e) => setForm({ ...form, tiEwayBillDate: e.target.value })}
              />
            </div>
          </div>
        </div>
      ) : (
        <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
          No Tax Invoice yet — Tax Invoice E-Way will appear after a Tax Invoice is created.
        </p>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
        <button type="button" className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={onClose}>Cancel</button>
        <SaveDraftButton
          module="underProcessEWAY"
          title={mr.partyName || 'E-Way Bill'}
          payload={form}
          draftId={draftId}
          sourceId={editing?.id || ''}
          meta={{ receiptId: mr?.id || '', productName: activeProductName || '', modal: 'EWAY' }}
          onSaved={onClose}
        />
        <button type="submit" className="btn btn-primary" disabled={!dc && !ti}>Save E-Way Bill</button>
      </div>
    </form>
  );
};

// ----------------------------------------------------
// 7. TAX INVOICE GENERATOR FORM (Slide 13)
// ----------------------------------------------------
const TaxInvoiceGenerator = ({ mr, activeProductName = '', editing, onClose, draftBundle = null }) => {
  const { data, updateData, updateItem, incrementSerial, deleteDraft } = useAppContext();
  const { saveLockedEdit } = useEditApproval();
  const [draftId, setDraftId] = useState(draftBundle?.id || null);
  const party = (data.parties || []).find(p => p.id === mr.partyId);
  const prodOpts = useMemo(() => receiptProductOptions(mr, data), [mr, data]);
  const dc = findDC(data, mr.id, activeProductName);
  const pl = findPL(data, mr.id);
  const productNames = getReceiptProductNames(mr, prodOpts);
  const formInitKey = `${mr.id}-${editing?.id || 'new'}`;

  const resolveProductQty = (prodName) => getProductQty(mr, prodName, prodOpts);

  const defaultTiNickPsd = resolveDocNickAndPsd(mr, party, productNames[0] || mr.productName);

  const [form, setForm] = useState({
    invoiceNo: '',
    date: new Date().toISOString().split('T')[0],
    dcNo: dc?.dcNo || 'N/A',
    dcDate: dc?.date || 'N/A',
    partyDocNo: mr.partyDocNo || '',
    partyDocDate: mr.partyDocDate || '',
    productName: getReceiptProductLabel(mr, prodOpts),
    nickName: defaultTiNickPsd.nickName,
    psdReq: defaultTiNickPsd.psdReq,
    productSummaries: [],
    productCharges: applyPackingListCharges(
      normalizeProductCharges(
        resolveTIProductChargesForDoc(mr, party, data.invoices, prodOpts),
        null,
        mr,
        prodOpts
      ),
      {
        batches: pl?.batches || [],
        party,
        stockItems: data.stockItems,
        fallbackName: productNames[0] || mr.productName
      }
    ),
    customCharges: getLinkedPITermsForTI(data.invoices, mr.id)?.customCharges || [],
    discount: getLinkedPITermsForTI(data.invoices, mr.id)?.discount ?? 0,
    taxRate: getLinkedPITermsForTI(data.invoices, mr.id)?.taxRate ?? 18,
    gstType: normalizeGstType(getLinkedPITermsForTI(data.invoices, mr.id)?.gstType),
    terms: DEFAULT_INVOICE_TERMS_TEXT
  });

  useEffect(() => {
    if (draftBundle?.id) {
      setDraftId(draftBundle.id);
      setForm((prev) => ({ ...prev, ...(draftBundle.payload || {}) }));
      return;
    }
    if (editing) {
      const summaries = buildPLProductSummaries(pl, mr, prodOpts);
      const productLabel = editing.productName?.includes(',')
        ? editing.productName
        : getReceiptProductLabel(mr, prodOpts);
      const nickPsd = resolveDocNickAndPsd(mr, party, productNames[0] || productLabel, editing);
      // Prefer saved TI values so direct edits stick (do not re-pull from PI)
      setForm({
        ...editing,
        productName: productLabel,
        nickName: nickPsd.nickName,
        psdReq: nickPsd.psdReq,
        productSummaries: editing.productSummaries?.length ? editing.productSummaries : summaries,
        productCharges: (() => {
          const saved = editing.productCharges && Object.keys(editing.productCharges).length
            ? sanitizeProductCharges(editing.productCharges)
            : normalizeProductCharges(
              editing.productCharges,
              editing,
              mr,
              prodOpts,
              party
            );
          return applyPackingListCharges(saved, {
            batches: pl?.batches || [],
            party,
            stockItems: data.stockItems,
            fallbackName: productNames[0] || productLabel
          });
        })(),
        customCharges: editing.customCharges || [],
        discount: editing.discount || 0,
        taxRate: editing.taxRate ?? 18,
        gstType: normalizeGstType(editing.gstType),
        terms: editing.terms || DEFAULT_INVOICE_TERMS_TEXT
      });
    } else {
      const summaries = buildPLProductSummaries(pl, mr, prodOpts);
      const productLabel = getReceiptProductLabel(mr, prodOpts);
      const nickPsd = resolveDocNickAndPsd(mr, party, productNames[0] || productLabel);
      const piTerms = getLinkedPITermsForTI(data.invoices, mr.id);
      setForm(prev => ({
        ...prev,
        productName: productLabel,
        nickName: nickPsd.nickName,
        psdReq: nickPsd.psdReq,
        productSummaries: summaries,
        productCharges: applyPackingListCharges(
          normalizeProductCharges(
            piTerms?.productCharges || resolveTIProductChargesForDoc(mr, party, data.invoices, prodOpts),
            piTerms,
            mr,
            prodOpts
          ),
          {
            batches: pl?.batches || [],
            party,
            stockItems: data.stockItems,
            fallbackName: productNames[0] || productLabel
          }
        ),
        customCharges: piTerms?.customCharges || [],
        discount: piTerms?.discount ?? 0,
        taxRate: piTerms?.taxRate ?? 18,
        gstType: normalizeGstType(piTerms?.gstType),
        dcNo: dc?.dcNo || 'N/A',
        dcDate: dc?.date || 'N/A'
      }));
    }
  }, [formInitKey, pl?.id, data.invoices]);

  useEffect(() => {
    if (editing) return;
    const tiSerial = data.settings?.serials?.TI || 1;
    const docNo = generateDocNumber('IN', tiSerial, new Date(form.date));
    setForm(prev => (prev.invoiceNo === docNo ? prev : { ...prev, invoiceNo: docNo }));
  }, [form.date, editing, data.settings?.serials?.TI]);

  const toggleCharge = (prodName, key) => {
    setForm(prev => {
      const chargeKey = resolveProductChargeKey(prev.productCharges, prodName);
      const pc = prev.productCharges[chargeKey] || {
        charges: emptyChargeFlags(),
        rates: emptyChargeRates(),
        qtys: emptyChargeQtys()
      };
      const turningOn = !pc.charges[key];
      const materialQty = resolveProductQty(prodName);
      const qtys = { ...(pc.qtys || emptyChargeQtys()) };
      if (turningOn && (qtys[key] == null || qtys[key] === '' || qtys[key] === 0)) {
        qtys[key] = isMaterialQtyCharge(key) && materialQty ? materialQty : '';
      }
      return {
        ...prev,
        productCharges: {
          ...prev.productCharges,
          [chargeKey]: {
            ...pc,
            charges: { ...pc.charges, [key]: turningOn },
            qtys
          }
        }
      };
    });
  };

  const handleRateChange = (prodName, key, val) => {
    setForm(prev => {
      const chargeKey = resolveProductChargeKey(prev.productCharges, prodName);
      const pc = prev.productCharges[chargeKey] || {
        charges: emptyChargeFlags(),
        rates: emptyChargeRates(),
        qtys: emptyChargeQtys()
      };
      return {
        ...prev,
        productCharges: {
          ...prev.productCharges,
          [chargeKey]: {
            ...pc,
            rates: { ...pc.rates, [key]: parseChargeFieldValue(val) }
          }
        }
      };
    });
  };

  const handleQtyChange = (prodName, key, val) => {
    setForm(prev => {
      const chargeKey = resolveProductChargeKey(prev.productCharges, prodName);
      const pc = prev.productCharges[chargeKey] || {
        charges: emptyChargeFlags(),
        rates: emptyChargeRates(),
        qtys: emptyChargeQtys()
      };
      return {
        ...prev,
        productCharges: {
          ...prev.productCharges,
          [chargeKey]: {
            ...pc,
            qtys: { ...(pc.qtys || emptyChargeQtys()), [key]: parseChargeFieldValue(val) }
          }
        }
      };
    });
  };

  const getSubtotal = () => {
    const productSum = calcProductChargesSubtotal(form.productCharges, mr, resolveProductQty, prodOpts);
    const customSum = (form.customCharges || []).reduce((sum, charge) => {
      if (charge.checked === false) return sum;
      return sum + ((parseFloat(charge.qty) || 0) * (parseFloat(charge.rate) || 0));
    }, 0);
    return productSum + customSum;
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const subtotal = getSubtotal();
    const discountAmount = parseFloat(form.discount) || 0;
    const taxable = Math.max(0, subtotal - discountAmount);
    const taxAmount = taxable * (form.taxRate / 100);
    const total = taxable + taxAmount;
    const summaries = buildPLProductSummaries(pl, mr, prodOpts);
    const firstProd = productNames[0] || mr.productName;
    const sanitizedCharges = sanitizeProductCharges(form.productCharges);
    const legacyCharges = sanitizedCharges[firstProd]?.charges || emptyChargeFlags();
    const legacyRates = sanitizedCharges[firstProd]?.rates || emptyChargeRates();
    const legacyQtys = sanitizedCharges[firstProd]?.qtys || emptyChargeQtys();
    const totalQty = getMRReceivedQty(mr, prodOpts) || 0;

    const finalDoc = {
      ...form,
      productCharges: sanitizedCharges,
      productSummaries: summaries.length ? summaries : (form.productSummaries || []),
      charges: legacyCharges,
      rates: legacyRates,
      qtys: legacyQtys,
      receiptId: mr.id,
      partyName: mr.partyName,
      productName: getReceiptProductLabel(mr, prodOpts),
      qty: totalQty,
      subtotal,
      taxAmount,
      total,
      type: 'Tax Invoice',
      ewayBillNo: editing?.ewayBillNo || '',
      ewayBillDate: editing?.ewayBillDate || ''
    };

    // Keep form values as saved — do not overwrite with PI on submit.
    if (editing) {
      if (!saveLockedEdit('invoices', editing.id, { ...finalDoc, preserveFinancials: true }, { moduleLabel: 'Tax Invoice', label: finalDoc.invoiceNo || editing.invoiceNo, path: '/tax-invoice' })) return;
    } else {
      if (findAnyTaxInvoice(data.invoices, mr.id)) {
        alert('A Tax Invoice already exists for this Material Receipt. Please edit the existing Tax Invoice.');
        return;
      }
      updateData('invoices', { ...finalDoc, id: Date.now().toString(), preserveFinancials: true });
      incrementSerial('TI');
    }
    if (draftId) deleteDraft(draftId);
    onClose();
  };

  const chargeProductNames = productNames.length ? productNames : [mr.productName].filter(Boolean);
  const scopedReceivedQty = getMRReceivedQty(mr, prodOpts) || 0;

  return (
    <form onSubmit={handleSubmit}>
      <div className="form-grid-4">
        <div>
          <label>Invoice Number</label>
          <input type="text" className="input-field" readOnly value={form.invoiceNo} style={{ color: 'var(--accent-primary)', fontWeight: 600 }} />
        </div>
        <div>
          <label>Invoice Date *</label>
          <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
        </div>
        <div>
          <label>Delivery Challan No</label>
          <input type="text" className="input-field" readOnly value={form.dcNo} />
        </div>
        <div>
          <label>Delivery Challan Date</label>
          <input type="text" className="input-field" readOnly value={form.dcDate} />
        </div>
        <div>
          <label>Supplier Doc No</label>
          <input type="text" className="input-field" readOnly value={form.partyDocNo} />
        </div>
        <div>
          <label>Supplier Doc Date</label>
          <input type="text" className="input-field" readOnly value={form.partyDocDate} />
        </div>
        <div>
          <label>GSTIN</label>
          <input type="text" className="input-field" readOnly value={mr.gstinBill} />
        </div>
        <div>
          <label>Received Qty (Kg)</label>
          <input type="text" className="input-field" readOnly value={`${formatQty(scopedReceivedQty)} Kg`} />
        </div>
        <div style={{ gridColumn: 'span 2' }}>
          <label>Product(s)</label>
          <input type="text" className="input-field" readOnly value={form.productName} />
        </div>
        <div>
          <label>Nick Name</label>
          <input
            type="text"
            className="input-field"
            placeholder="From party product master"
            value={form.nickName || ''}
            onChange={(e) => setForm({ ...form, nickName: e.target.value })}
          />
        </div>
        <div>
          <label>PSD Req</label>
          <SearchableSelect
            allowCustom
            className="input-field"
            placeholder="Type or select PSD requirement"
            value={form.psdReq || ''}
            onChange={(e) => setForm({ ...form, psdReq: e.target.value })}
            remember={false}
          >
            <option value="">Select PSD Req…</option>
            {(data.psdRequirements || []).map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
            {form.psdReq && !(data.psdRequirements || []).includes(form.psdReq) && (
              <option value={form.psdReq}>{form.psdReq}</option>
            )}
          </SearchableSelect>
        </div>
      </div>

      <MRProductSummary mr={mr} party={party} productOptions={prodOpts} />

      <h3 className="form-section-title">Tax Invoice Charges</h3>
      
      <div className="form-grid-2">
        <div>
          {chargeProductNames.map((prodName) => {
            const displayIdx = getProductDisplayIndex(mr, prodName, prodOpts);
            const materialQty = resolveProductQty(prodName);
            const chargeKey = resolveProductChargeKey(form.productCharges, prodName);
            const pc = form.productCharges[chargeKey] || {
              charges: emptyChargeFlags(),
              rates: emptyChargeRates(),
              qtys: buildChargeQtys({}, materialQty)
            };
            return (
              <div key={prodName} className="product-block">
                <h4>
                  Product {displayIdx}: {prodName} ({formatQty(materialQty)} Kg)
                </h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                  {CHARGES_LIST.map(item => renderChargeRow(
                    item, pc, prodName, materialQty, toggleCharge, handleQtyChange, handleRateChange
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <div className="summary-box">
          <h4 style={{ margin: 0, fontSize: '0.88rem', color: 'var(--accent-primary)' }}>Billing Summary</h4>
          <div className="summary-row">
            <span>Subtotal</span>
            <span style={{ fontWeight: 600 }}>₹{formatMoney(getSubtotal())}</span>
          </div>
          <div className="summary-row" style={{ alignItems: 'center' }}>
            <span>Discount (₹)</span>
            <MoneyDecimalInput className="input-field input-compact" style={{ width: '100px' }} value={form.discount} onChange={(v) => setForm({ ...form, discount: v || 0 })} />
          </div>
          <GstTaxBlock
            compact
            taxable={Math.max(0, getSubtotal() - form.discount)}
            taxRate={form.taxRate}
            gstType={form.gstType}
            showDiscountInput={false}
            showSubtotal={false}
            onTaxRateChange={(taxRate) => setForm({ ...form, taxRate })}
            onGstTypeChange={(gstType) => setForm({ ...form, gstType })}
          />
        </div>
      </div>

      <div className="form-actions">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <SaveDraftButton
          module="underProcessTI"
          title={form.invoiceNo || mr.partyName || 'Tax Invoice'}
          payload={form}
          draftId={draftId}
          sourceId={editing?.id || ''}
          meta={{ receiptId: mr?.id || '', productName: activeProductName || '', modal: 'TI' }}
          onSaved={onClose}
        />
        <button type="submit" className="btn btn-primary">Save Tax Invoice</button>
      </div>
    </form>
  );
};

export default UnderProcess;

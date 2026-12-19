import { formatMoney, formatQty, formatQtyGrouped, toNumber } from '../utils/numberFormat';
import QtyDecimalInput, { MoneyDecimalInput } from '../components/QtyDecimalInput';
import { formatTime, getDefaultFiscalYearRange, newestFirst } from '../utils/dateUtils';
import { getCurrentFYKey, getFYKeysThroughCurrent } from '../utils/financialYear';
import { useIsStaff } from '../hooks/useIsStaff';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { formatVendorCode, generateDocNumber } from '../utils/numbering';
import ExportButton from '../components/ExportButton';
import { downloadDocumentExcel, downloadDocumentPdf, downloadDocumentWord } from '../utils/documentFileExport';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Hourglass,
  Layers,
  MoreVertical,
  Package,
  PauseCircle,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Settings,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import DateField from '../components/DateField';
import TimeField from '../components/TimeField';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import {
  getReceiptProductNames,
  syncReceiptProductSummary,
  receiptProductOptions,
  getReceiptTotals,
  isEmptyDrumsBatch
} from '../utils/receiptProducts';
import { CHARGE_KEYS, STANDARD_CHARGES_LIST, flattenMRChargeSnapshot } from '../utils/documentCharges';
import SearchableSelect from '../components/SearchableSelect';
const emptyChargeFlags = () =>
  Object.fromEntries(CHARGE_KEYS.map(k => [k, false]));

const emptyChargeRates = () =>
  Object.fromEntries(CHARGE_KEYS.map(k => [k, '']));

const emptyChargeQtys = () =>
  Object.fromEntries(CHARGE_KEYS.map(k => [k, '']));

const normSlot = (s) => String(s || '').trim().toLowerCase();
const looseMicron = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, '');

/** Distinct settings key when same product name has multiple PSD / charge rows. */
const productSlotKey = (name, micron = '') => {
  const n = String(name || '').trim();
  const m = String(micron || '').trim();
  if (!n) return '';
  return m ? `${n}|||${m}` : n;
};

const parseProductSlotKey = (key) => {
  const raw = String(key || '');
  if (raw.includes('|||')) {
    const [n, ...rest] = raw.split('|||');
    return { name: String(n || '').trim(), micron: rest.join('|||').trim() };
  }
  return { name: raw.trim(), micron: '' };
};

/** Prefer master row matching both product name and PSD (processing charge differs per PSD). */
const findPartyProdConfig = (party, name, micron = '') => {
  const products = party?.products || [];
  const n = normSlot(name);
  if (!n) return null;
  const named = products.filter((p) => normSlot(p.name) === n);
  if (!named.length) return null;
  const want = looseMicron(micron);
  if (want) {
    const hit = named.find((p) => looseMicron(p.psdReq) === want);
    if (hit) return hit;
    // Same name, different micron: do not borrow the other row's notes or rates.
    if (named.length > 1) return null;
  }
  return named[0];
};

const batchMatchesSlot = (batch, name, micron = '') => {
  if (!batch || batch.isEmptyDrums) return false;
  if (normSlot(batch.productName) !== normSlot(name)) return false;
  if (!looseMicron(micron)) return true;
  return looseMicron(batch.psdReq) === looseMicron(micron);
};

const buildProductSettingsFromParty = (prodConfig) => {
  if (!prodConfig) {
    return {
      nickName: '',
      micronSize: '',
      value: '',
      rates: emptyChargeRates(),
      charges: emptyChargeFlags(),
      qtys: emptyChargeQtys(),
      chargeNotes: emptyChargeNotes(),
      customCharges: []
    };
  }
  const c = prodConfig.charges || {};
  const psdRate = prodConfig.psdMethodDefault === 'Wet'
    ? (c.psdReportWet ?? c.psdReport ?? 0)
    : (c.psdReportDry ?? c.psdReport ?? 0);
  const rates = {
    cleaning: c.cleaning || 0,
    filterBag: c.filterBag || 0,
    processing: c.processing || 0,
    sieving: c.sieving || 0,
    psdReport: psdRate,
    liner: c.liner || 0,
    courier: c.courier || 0,
    fiberDrum: c.fiberDrum || 0,
    transportation: c.transportation || 0,
    hdpeDrum: c.hdpeDrum || 0,
    batchChangeover: c.batchChangeover || 0
  };
  // Rates come from the party master. Applicable stays unticked until the user checks it.
  const charges = emptyChargeFlags();
  return {
    nickName: prodConfig.nickname || '',
    micronSize: prodConfig.psdReq || '',
    value: '',
    rates,
    charges,
    qtys: emptyChargeQtys(),
    chargeNotes: chargeNotesFromProduct(prodConfig),
    customCharges: (prodConfig.customCharges || []).map(cc => ({
      ...cc,
      checked: cc.checked !== false,
      qty: cc.qty || 0
    }))
  };
};

const CHARGE_NOTE_LABELS = {
  cleaning: 'Minimum Cleaning Charge',
  filterBag: 'Filter Bag',
  processing: 'Processing Charge',
  sieving: 'Sieving Charge',
  psdReport: 'PSD Report',
  psdReportDry: 'PSD Report Dry',
  psdReportWet: 'PSD Report Wet',
  liner: 'Liner',
  courier: 'Courier',
  fiberDrum: 'Fiber Drum',
  transportation: 'Transportation',
  hdpeDrum: 'HDPE Drum',
  batchChangeover: 'Batch Changeover'
};

/** Print notes saved on one party product. Empty keys stay blank so another product's note is not copied in. */
const chargeNotesFromProduct = (prodConfig) => {
  const notes = emptyChargeNotes();
  if (!prodConfig) return notes;
  const raw = prodConfig.chargeNotes || {};
  Object.entries(raw).forEach(([key, value]) => {
    const text = String(value || '').trim();
    if (text) notes[key] = text;
  });
  if (!String(notes.psdReport || '').trim()) {
    const method = String(prodConfig.psdMethodDefault || 'Dry').trim().toLowerCase();
    const picked = method === 'wet'
      ? (notes.psdReportWet || notes.psdReportDry || '')
      : (notes.psdReportDry || notes.psdReportWet || '');
    const text = String(picked || '').trim();
    if (text) notes.psdReport = text;
  }
  if (!notes.sieving && String(notes.sleeving || raw.sleeving || '').trim()) {
    notes.sieving = String(notes.sleeving || raw.sleeving).trim();
  }
  return notes;
};

const noteLinesForCharge = (party, products, chargeKey, qtyForProduct) => (products || []).map((prod) => {
  const micron = prod.micron || prod.psdReq || '';
  if (typeof qtyForProduct === 'function' && qtyForProduct(prod.name, micron) > 500) return null;
  const text = String(chargeNotesFromProduct(findPartyProdConfig(party, prod.name, micron))[chargeKey] || '').trim();
  if (!text) return null;
  const label = micron ? `${prod.name} (${micron})` : prod.name;
  return { label, text };
}).filter(Boolean);

const notesSignature = (notes) => CHARGE_KEYS.map((key) => String(notes?.[key] || '').trim()).join('\u0001');

/**
 * Each receipt product keeps the notes from its own master row.
 * Older receipts stored one shared note on every product; those are replaced from master.
 */
const withMasterChargeNotes = (productSettings, slots, party, receiptChargeNotes) => {
  const next = { ...(productSettings || {}) };
  const signatures = (slots || []).map(({ name, micron, key }) => {
    const block = next[key] || (!micron && next[name]) || {};
    return notesSignature(block.chargeNotes);
  });
  const sharedStamp = slots.length > 1
    && signatures.every((sig) => sig === signatures[0] && sig === notesSignature(receiptChargeNotes));
  (slots || []).forEach(({ name, micron, key }) => {
    const blockKey = next[key] ? key : (!micron && next[name] ? name : (key || name));
    const block = next[blockKey] || {};
    const master = chargeNotesFromProduct(findPartyProdConfig(party, name, micron));
    let chargeNotes = master;
    if (!sharedStamp && block.chargeNotes) {
      chargeNotes = { ...master };
      CHARGE_KEYS.forEach((noteKey) => {
        const saved = String(block.chargeNotes?.[noteKey] || '').trim();
        if (saved) chargeNotes[noteKey] = saved;
      });
    }
    next[blockKey] = { ...block, chargeNotes };
  });
  return next;
};

const sumDeclaredValues = (productSettings = {}) =>
  Object.values(productSettings).reduce((sum, block) => {
    const v = parseFloat(block?.value);
    return sum + (Number.isFinite(v) && v > 0 ? v : 0);
  }, 0);

const CHARGE_ITEMS = STANDARD_CHARGES_LIST;

const parseChargeMeta = (label) => {
  const m = String(label).match(/^(.*?)\s*\((\d+)\)\s*$/);
  return m ? { name: m[1].trim(), code: m[2] } : { name: label, code: '' };
};

const COMMON_CHARGE_KEYS = CHARGE_KEYS.filter((k) => k !== 'processing');
const COMMON_CHARGE_ITEMS = CHARGE_ITEMS
  .filter((i) => i.key !== 'processing')
  .map((i) => ({ ...i, ...parseChargeMeta(i.label) }));

const emptyChargeNotes = () => Object.fromEntries(CHARGE_KEYS.map((k) => [k, '']));

const CHARGE_NOTE_SUGGESTIONS = [
  'Nil',
  'Nil if Qty is more than 500kg',
  'if applicable',
  'If Required',
  'Dry Method',
  'Wet Method',
  'Each',
  'Lump Sum'
];

const applyCommonChargesToProductSettings = (productSettings, charges, rates, qtys) => {
  const next = { ...(productSettings || {}) };
  Object.keys(next).forEach((name) => {
    const block = next[name] || {};
    next[name] = {
      ...block,
      charges: { ...emptyChargeFlags(), ...(block.charges || {}), ...Object.fromEntries(COMMON_CHARGE_KEYS.map((k) => [k, !!charges?.[k]])) },
      rates: { ...emptyChargeRates(), ...(block.rates || {}), ...Object.fromEntries(COMMON_CHARGE_KEYS.map((k) => [k, parseFloat(rates?.[k]) || 0])) },
      qtys: { ...emptyChargeQtys(), ...(block.qtys || {}), ...Object.fromEntries(COMMON_CHARGE_KEYS.map((k) => [k, parseFloat(qtys?.[k]) || 0])) }
    };
    // Keep per-product processing
    next[name].charges.processing = block.charges?.processing || false;
    next[name].rates.processing = parseFloat(block.rates?.processing) || 0;
    next[name].qtys.processing = parseFloat(block.qtys?.processing) || 0;
  });
  return next;
};

const getProductSettings = (formData, party, prodName, micron = '') => {
  const map = formData.productSettings || {};
  const key = productSlotKey(prodName, micron);
  if (key && map[key]) return map[key];
  if (micron) {
    const match = Object.entries(map).find(([k, v]) => {
      const parsed = parseProductSlotKey(k);
      return normSlot(parsed.name || k) === normSlot(prodName)
        && (normSlot(parsed.micron) === normSlot(micron) || normSlot(v?.micronSize) === normSlot(micron));
    });
    if (match) return match[1];
  }
  const plain = map[prodName];
  if (plain) {
    const plainMicron = String(plain.micronSize || '').trim();
    if (!micron || !plainMicron || normSlot(plainMicron) === normSlot(micron)) return plain;
  }
  return buildProductSettingsFromParty(findPartyProdConfig(party, prodName, micron));
};

const makeDefaultBatch = (prodName, party, productSettings = {}, micronOverride = '') => {
  const micronHint = String(micronOverride || '').trim();
  const key = productSlotKey(prodName, micronHint);
  const prodConfig = findPartyProdConfig(party, prodName, micronHint);
  const settings = (key && productSettings[key])
    || (!micronHint ? productSettings[prodName] : null)
    || buildProductSettingsFromParty(prodConfig);
  const micronSize = micronHint || settings.micronSize || prodConfig?.psdReq || '90% < 10M';
  return {
    batchNo: '',
    drums: '',
    qty: '',
    productName: prodName,
    nickName: settings.nickName || prodConfig?.nickname || '',
    psdReq: micronSize,
    psdReport: 'Yes',
    psdMethod: prodConfig?.psdMethodDefault || 'Dry',
    isEmptyDrums: false
  };
};

const prepareReceiptEditData = (mr, parties) => {
  const party = parties.find(p => p.id === mr.partyId);
  const summaryNames = mr.productName?.includes(',')
    ? mr.productName.split(',').map(s => s.trim()).filter(Boolean)
    : mr.productName ? [mr.productName] : [];

  const batches = (mr.batches || []).map(b => {
    if (b.isEmptyDrums) return b;
    let pName = b.productName || '';
    if (!pName && summaryNames.length === 1) {
      pName = summaryNames[0];
    }
    const micron = String(b.psdReq || '').trim();
    const slotKey = productSlotKey(pName, micron);
    const prodConfig = findPartyProdConfig(party, pName, micron);
    const settings = mr.productSettings?.[slotKey]
      || mr.productSettings?.[pName]
      || buildProductSettingsFromParty(prodConfig);
    return {
      ...b,
      productName: pName,
      nickName: b.nickName || settings.nickName || prodConfig?.nickname || '',
      psdReq: b.psdReq || settings.micronSize || prodConfig?.psdReq || ''
    };
  });

  let productSettings = { ...(mr.productSettings || {}) };
  const productNames = getReceiptProductNames({ ...mr, batches }, { party });
  productNames.forEach(pName => {
    const sample = batches.find((b) => !b.isEmptyDrums && normSlot(b.productName) === normSlot(pName));
    const micron = String(sample?.psdReq || '').trim();
    const slotKey = productSlotKey(pName, micron);
    if (!productSettings[slotKey] && !productSettings[pName]) {
      const prodConfig = findPartyProdConfig(party, pName, micron);
      productSettings[slotKey || pName] = buildProductSettingsFromParty(prodConfig);
    }
  });

  const firstProduct = productNames[0] || mr.productName?.split(',')[0]?.trim() || '';
  if (firstProduct && !productSettings[firstProduct] && mr.rates) {
    productSettings[firstProduct] = {
      nickName: mr.nickName || '',
      value: '',
      rates: { ...mr.rates },
      charges: { ...mr.charges },
      qtys: { ...(mr.qtys || emptyChargeQtys()) },
      customCharges: JSON.parse(JSON.stringify(mr.customCharges || []))
    };
  }

  // Migrate legacy single MR value onto product settings when none are set
  const legacyValue = parseFloat(mr.value);
  const anyProductValue = productNames.some((n) => parseFloat(productSettings[n]?.value) > 0);
  if (!anyProductValue && Number.isFinite(legacyValue) && legacyValue > 0 && productNames.length) {
    if (productNames.length === 1) {
      productSettings[productNames[0]] = {
        ...(productSettings[productNames[0]] || {}),
        value: legacyValue
      };
    } else {
      // Keep top-level mr.value as fallback via getMRMaterialValue until user splits per product
    }
  }

  return {
    baseForm: { ...mr, batches, productSettings },
    party
  };
};

const DEFAULT_RANGE = getDefaultFiscalYearRange();
const CURRENT_FY = getCurrentFYKey();

const fyDateBounds = (fyKey) => {
  if (!fyKey || fyKey === 'ALL') return { from: '', to: '' };
  const [startTwo] = String(fyKey).split('-');
  const startYear = 2000 + (parseInt(startTwo, 10) || 26);
  return { from: `${startYear}-04-01`, to: `${startYear + 1}-03-31` };
};

const formatFyLabel = (fyKey) => {
  const [a, b] = String(fyKey || '').split('-');
  if (!a || !b) return fyKey;
  return `FY 20${a} - ${b}`;
};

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

const calcAgingDays = (dateStr) => {
  const iso = toIsoDay(dateStr);
  if (!iso) return 0;
  const [y, m, d] = iso.split('-').map(Number);
  const start = new Date(y, m - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.floor((today.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(0, diff);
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

const MaterialReceipt = () => {
  const { data, updateData, updateItem, deleteItemSoftly, setData, incrementSerial, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const navigate = useNavigate();
  const importInputRef = useRef(null);
  const { guardEdit, ensureEditGrant, consumeEditGrant } = useEditApproval();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [fyFilter, setFyFilter] = useState(CURRENT_FY);
  const [dateType, setDateType] = useState('mr');
  const [fromDate, setFromDate] = useState(DEFAULT_RANGE.rangeFrom);
  const [toDate, setToDate] = useState(DEFAULT_RANGE.rangeTo);
  const [statusTab, setStatusTab] = useState('all');
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [viewMr, setViewMr] = useState(null);
  const [pendingProductName, setPendingProductName] = useState('');
  const [pendingMicronSize, setPendingMicronSize] = useState('');

  // Primary MR Form State
  const [formData, setFormData] = useState({
    receiptNo: '',
    date: new Date().toISOString().split('T')[0],
    time: new Date().toTimeString().slice(0, 5),
    partyDocNo: '',
    partyDocDate: new Date().toISOString().split('T')[0],
    partyId: '',
    partyName: '',
    billAddress: '',
    gstinBill: '',
    shipAddress: '',
    gstinShip: '',
    productName: '',
    nickName: '',
    value: '', // Editable value of the material
    deliveryNotes: '', // Shown on linked Delivery Challan print
    productDeliveryNotes: {}, // Per-product delivery notes { [prodName]: noteText }
    batches: [], // Array of { batchNo, drums: 0, qty: 0, psdReq: '', psdReport: 'No', psdMethod: '', isEmptyDrums: false }
    totalDrums: 0,
    totalQty: 0,
    charges: { cleaning: false, filterBag: false, processing: false, sieving: false, psdReport: false, liner: false, courier: false, fiberDrum: false, transportation: false, hdpeDrum: false, batchChangeover: false },
    rates: { cleaning: '', filterBag: '', processing: '', sieving: '', psdReport: '', liner: '', courier: '', fiberDrum: '', transportation: '', hdpeDrum: '', batchChangeover: '' },
    qtys: { cleaning: 0, filterBag: 0, processing: 0, sieving: 0, psdReport: 0, liner: 0, courier: 0, fiberDrum: 0, transportation: 0, hdpeDrum: 0, batchChangeover: 0 },
    customCharges: [],
    productSettings: {},
    chargeNotes: emptyChargeNotes()
  });

  // Keep serial code synced on open modal or date changes
  useEffect(() => {
    if (isModalOpen && !isEditing) {
      const mrSerial = data.settings?.serials?.MR || 1;
      const code = generateDocNumber('MR', mrSerial, new Date(formData.date));
      setFormData(prev => ({ ...prev, receiptNo: code }));
    }
  }, [formData.date, isModalOpen, isEditing, data.settings?.serials?.MR]);

  // Recalculate totals in real time whenever batches change
  useEffect(() => {
    const totalDrums = formData.batches.reduce((sum, b) => sum + (parseInt(b.drums) || 0), 0);
    const totalQty = formData.batches.reduce((sum, b) => sum + (b.isEmptyDrums ? 0 : (parseFloat(b.qty) || 0)), 0);
    setFormData(prev => ({ ...prev, totalDrums, totalQty }));
  }, [formData.batches]);

  // Triggered when Party selection changes
  const handlePartyChange = (e) => {
    const name = e.target.value || '';
    const party = (data.parties || []).find(p =>
      !p.isDeleted && (p.name || '').trim().toLowerCase() === name.trim().toLowerCase()
    );
    setPendingMicronSize('');
    if (!party) {
      setFormData(prev => ({
        ...prev,
        partyId: '',
        partyName: name,
        ...(name ? {} : {
          billAddress: '',
          gstinBill: '',
          shipAddress: '',
          gstinShip: '',
          deliveryNotes: '',
          productName: '',
          nickName: '',
          batches: [],
          productSettings: {}
        })
      }));
      return;
    }

    setFormData(prev => {
      if (prev.partyId === party.id) {
        return { ...prev, partyId: party.id, partyName: party.name };
      }
      return {
        ...prev,
        partyId: party.id,
        partyName: party.name,
        billAddress: party.billAddress || '',
        gstinBill: party.gstinBill || '',
        shipAddress: party.shipAddress || '',
        gstinShip: party.gstinShip || '',
        deliveryNotes: party.deliveryNote || '',
        productName: '',
        nickName: '',
        batches: [],
        productSettings: {}
      };
    });
  };

  const patchProductSettings = (prodName, updater, micron = '') => {
    setFormData(prev => {
      const party = data.parties.find(p => p.id === prev.partyId);
      const current = getProductSettings(prev, party, prodName, micron);
      const next = typeof updater === 'function' ? updater(current) : { ...current, ...updater };
      const key = productSlotKey(prodName, micron || next.micronSize || '');
      return {
        ...prev,
        productSettings: { ...prev.productSettings, [key || prodName]: next }
      };
    });
  };

  const patchCommonCharges = (patch) => {
    setFormData(prev => {
      const charges = { ...emptyChargeFlags(), ...(prev.charges || {}), ...(patch.charges || {}) };
      const rates = { ...emptyChargeRates(), ...(prev.rates || {}), ...(patch.rates || {}) };
      const qtys = { ...emptyChargeQtys(), ...(prev.qtys || {}), ...(patch.qtys || {}) };
      const chargeNotes = { ...emptyChargeNotes(), ...(prev.chargeNotes || {}), ...(patch.chargeNotes || {}) };
      return {
        ...prev,
        charges,
        rates,
        qtys,
        chargeNotes,
        productSettings: applyCommonChargesToProductSettings(prev.productSettings, charges, rates, qtys)
      };
    });
  };

  const handleRemoveAllReceivedProducts = () => {
    if (!formData.batches.some(b => !b.isEmptyDrums)) return;
    if (!window.confirm('Remove all received products and their batches from this receipt?')) return;
    setFormData(prev => ({
      ...prev,
      batches: prev.batches.filter(b => b.isEmptyDrums)
    }));
  };

  const handleAddBatchForProduct = (prodName, micronOverride = '') => {
    setFormData(prev => {
      const party = data.parties.find(p => p.id === prev.partyId);
      const productSettings = { ...(prev.productSettings || {}) };
      const micronSize = String(micronOverride || '').trim();
      const slotKey = productSlotKey(prodName, micronSize);
      const prodConfig = findPartyProdConfig(party, prodName, micronSize);
      const seeded = {
        ...buildProductSettingsFromParty(prodConfig),
        micronSize: micronSize || prodConfig?.psdReq || ''
      };
      productSettings[slotKey || prodName] = seeded;
      const defaultBatch = makeDefaultBatch(prodName, party, productSettings, micronSize);
      const hasCommon = COMMON_CHARGE_KEYS.some(k => prev.charges?.[k] || (parseFloat(prev.rates?.[k]) || 0) > 0);
      let charges = { ...emptyChargeFlags(), ...(prev.charges || {}) };
      let rates = { ...emptyChargeRates(), ...(prev.rates || {}) };
      let qtys = { ...emptyChargeQtys(), ...(prev.qtys || {}) };
      if (!hasCommon) {
        COMMON_CHARGE_KEYS.forEach((k) => {
          charges[k] = false;
          rates[k] = parseFloat(seeded.rates?.[k]) || 0;
          qtys[k] = parseFloat(seeded.qtys?.[k]) || 0;
        });
      }
      return {
        ...prev,
        charges,
        rates,
        qtys,
        productSettings: applyCommonChargesToProductSettings(productSettings, charges, rates, qtys),
        batches: [...prev.batches, defaultBatch]
      };
    });
  };

  const handleProductMicronSizeChange = (prodName, micronSize, prevMicron = '') => {
    const value = String(micronSize || '').trim();
    setFormData(prev => {
      const party = data.parties.find(p => p.id === prev.partyId);
      const current = getProductSettings(prev, party, prodName, prevMicron);
      const master = findPartyProdConfig(party, prodName, value);
      const fromMaster = buildProductSettingsFromParty(master);
      const nextBlock = {
        ...fromMaster,
        nickName: current.nickName || fromMaster.nickName,
        value: current.value,
        customCharges: fromMaster.customCharges?.length ? fromMaster.customCharges : (current.customCharges || []),
        chargeNotes: fromMaster.chargeNotes || chargeNotesFromProduct(master),
        micronSize: value
      };
      const oldKey = productSlotKey(prodName, prevMicron || current.micronSize || '');
      const newKey = productSlotKey(prodName, value);
      const productSettings = { ...(prev.productSettings || {}) };
      if (oldKey && oldKey !== newKey && productSettings[oldKey]) delete productSettings[oldKey];
      if (!prevMicron && productSettings[prodName] && oldKey !== prodName) {
        const plainMic = String(productSettings[prodName]?.micronSize || '').trim();
        if (!plainMic || normSlot(plainMic) === normSlot(prevMicron || current.micronSize)) {
          delete productSettings[prodName];
        }
      }
      productSettings[newKey || prodName] = nextBlock;
      return {
        ...prev,
        productSettings: applyCommonChargesToProductSettings(
          productSettings,
          prev.charges,
          prev.rates,
          prev.qtys
        ),
        batches: prev.batches.map((b) => (
          batchMatchesSlot(b, prodName, prevMicron || current.micronSize)
            ? { ...b, psdReq: value }
            : b
        ))
      };
    });
  };

  const handleAddEmptyDrumsRow = () => {
    setFormData(prev => ({
      ...prev,
      batches: [
        ...prev.batches,
        { 
          batchNo: 'Empty Drums', 
          drums: 1, 
          qty: 0, 
          psdReq: '', 
          psdReport: 'No', 
          psdMethod: '', 
          isEmptyDrums: true 
        }
      ]
    }));
  };

  const handleRemoveBatchRow = (idx) => {
    setFormData(prev => ({
      ...prev,
      batches: prev.batches.filter((_, i) => i !== idx)
    }));
  };

  const handleBatchCellChange = (idx, field, val) => {
    setFormData(prev => ({
      ...prev,
      batches: prev.batches.map((b, i) => i === idx ? { ...b, [field]: val } : b)
    }));
  };

  const handleProductQtyChange = (prodName, raw, micron = '') => {
    setFormData((prev) => {
      const idxs = prev.batches
        .map((b, i) => ({ b, i }))
        .filter(({ b }) => batchMatchesSlot(b, prodName, micron))
        .map(({ i }) => i);
      if (!idxs.length) return prev;
      const next = [...prev.batches];
      if (raw === '') {
        idxs.forEach((i, n) => {
          next[i] = { ...next[i], qty: n === 0 ? '' : 0 };
        });
        return { ...prev, batches: next };
      }
      const n = parseFloat(raw);
      if (!Number.isFinite(n)) return prev;
      if (idxs.length === 1) {
        next[idxs[0]] = { ...next[idxs[0]], qty: raw };
        return { ...prev, batches: next };
      }
      const others = idxs.slice(0, -1).reduce((s, i) => s + (parseFloat(next[i].qty) || 0), 0);
      if (n < others) {
        idxs.forEach((i, k) => {
          next[i] = { ...next[i], qty: k === 0 ? raw : 0 };
        });
      } else {
        next[idxs[idxs.length - 1]] = { ...next[idxs[idxs.length - 1]], qty: raw === '' ? '' : (n - others) };
      }
      return { ...prev, batches: next };
    });
  };

  const handleEdit = (mr) => {
    if (!guardEdit({ moduleKey: 'materialReceipts', moduleLabel: 'Material Receipt', record: mr, label: mr?.receiptNo, path: '/material-receipt' })) return;
    const prepared = prepareReceiptEditData(mr, data.parties);
    // Keep settings for product+PSD slots that have batches on this receipt
    const receivedSlots = [];
    (prepared.baseForm.batches || []).forEach((b) => {
      if (b.isEmptyDrums || !b.productName) return;
      const name = b.productName.trim();
      const micron = String(b.psdReq || '').trim();
      const key = productSlotKey(name, micron);
      if (receivedSlots.some((s) => s.key === key)) return;
      receivedSlots.push({ name, micron, key });
    });
    const receivedNames = new Set(receivedSlots.map((s) => s.name.toLowerCase()));
    const productSettings = {};
    Object.entries(prepared.baseForm.productSettings || {}).forEach(([name, settings]) => {
      const parsed = parseProductSlotKey(name);
      const base = parsed.name || name;
      if (
        receivedNames.has(base.trim().toLowerCase())
        || receivedSlots.some((s) => s.key === name || normSlot(s.name) === normSlot(name))
      ) {
        productSettings[name] = settings;
      }
    });
    receivedSlots.forEach(({ name, micron, key }) => {
      if (productSettings[key] || (!micron && productSettings[name])) return;
      const prod = findPartyProdConfig(prepared.party, name, micron);
      if (prod) productSettings[key || name] = buildProductSettingsFromParty(prod);
    });
    const notedSettings = withMasterChargeNotes(
      productSettings,
      receivedSlots,
      prepared.party,
      prepared.baseForm.chargeNotes
    );
    const firstSettings = Object.values(notedSettings)[0];
    const seededCharges = { ...emptyChargeFlags(), ...(prepared.baseForm.charges || {}) };
    const seededRates = { ...emptyChargeRates(), ...(prepared.baseForm.rates || {}) };
    const seededQtys = { ...emptyChargeQtys(), ...(prepared.baseForm.qtys || {}) };
    const hasCommon = COMMON_CHARGE_KEYS.some(k => seededCharges[k] || (parseFloat(seededRates[k]) || 0) > 0);
    if (!hasCommon && firstSettings) {
      COMMON_CHARGE_KEYS.forEach((k) => {
        seededCharges[k] = false;
        seededRates[k] = parseFloat(firstSettings.rates?.[k]) || 0;
        seededQtys[k] = parseFloat(firstSettings.qtys?.[k]) || 0;
      });
    }
    setFormData({
      ...prepared.baseForm,
      productDeliveryNotes: prepared.baseForm.productDeliveryNotes || {},
      productSettings: applyCommonChargesToProductSettings(notedSettings, seededCharges, seededRates, seededQtys),
      productName: prepared.baseForm.productName || '',
      nickName: '',
      totalDrums: prepared.baseForm.totalDrums || 0,
      totalQty: prepared.baseForm.totalQty || 0,
      charges: seededCharges,
      rates: seededRates,
      qtys: seededQtys,
      customCharges: prepared.baseForm.customCharges || [],
      chargeNotes: emptyChargeNotes()
    });
    setIsEditing(mr.id);
    setDraftId(null);
    setPendingMicronSize('');
    setIsModalOpen(true);
  };

  const closeReceiptModal = () => {
    setIsModalOpen(false);
    setIsEditing(null);
    setDraftId(null);
    setPendingMicronSize('');
  };

  const openReceiptDraft = (draft) => {
    const source = draft.sourceId && (data.materialReceipts || []).some((mr) => String(mr.id) === String(draft.sourceId) && !mr.isDeleted)
      ? draft.sourceId
      : null;
    setFormData((prev) => ({ ...prev, ...(draft.payload || {}) }));
    setIsEditing(source);
    setDraftId(draft.id);
    setPendingMicronSize('');
    setIsModalOpen(true);
  };

  const deleteReceipt = (id) => {
    if (window.confirm("Delete this material receipt? This will delete stock entries and affect downstream tracking.")) {
      deleteItemSoftly('materialReceipts', id);
    }
  };

  const handleOpenModal = () => {
    setFormData({
      receiptNo: '',
      date: new Date().toISOString().split('T')[0],
      time: new Date().toTimeString().slice(0, 5),
      partyDocNo: '',
      partyDocDate: new Date().toISOString().split('T')[0],
      partyId: '',
      partyName: '',
      billAddress: '',
      gstinBill: '',
      shipAddress: '',
      gstinShip: '',
      productName: '',
      nickName: '',
      value: '',
      deliveryNotes: '',
      productDeliveryNotes: {},
      batches: [],
    totalDrums: 0,
    totalQty: 0,
    charges: { cleaning: false, filterBag: false, processing: false, sieving: false, psdReport: false, liner: false, courier: false, fiberDrum: false, transportation: false, hdpeDrum: false, batchChangeover: false },
    rates: { cleaning: '', filterBag: '', processing: '', sieving: '', psdReport: '', liner: '', courier: '', fiberDrum: '', transportation: '', hdpeDrum: '', batchChangeover: '' },
    qtys: { cleaning: 0, filterBag: 0, processing: 0, sieving: 0, psdReport: 0, liner: 0, courier: 0, fiberBag: 0, transportation: 0, hdpeDrum: 0, batchChangeover: 0 },
    customCharges: [],
    productSettings: {},
    chargeNotes: emptyChargeNotes()
    });
    setIsEditing(null);
    setDraftId(null);
    setPendingMicronSize('');
    setIsModalOpen(true);
  };

  const buildPlansFromReceipt = (receipt) => {
    const party = data.parties.find(p => p.id === receipt.partyId)
      || data.parties.find(p => p.name === receipt.partyName);

    return (receipt.batches || [])
      .filter((b) => !isEmptyDrumsBatch(b))
      .map((batch, idx) => {
        const batchProduct = batch.productName || receipt.productName?.split(',')[0]?.trim() || '';
        const prodConfig = findPartyProdConfig(party, batchProduct, batch.psdReq);
        return {
          id: `${receipt.id}_batch_${idx}`,
          receiptId: receipt.id,
          createdAt: receipt.createdAt || new Date().toISOString(),
          customer: receipt.partyName || party?.name || '',
          productName: batchProduct,
          productNickName: batch.nickName || prodConfig?.nickname || receipt.nickName || '',
          psdReq: batch.psdReq || prodConfig?.psdReq || '',
          psdNote: prodConfig?.psdNote || '',
          specialNote: prodConfig?.specialNote || '',
          batchNo: batch.batchNo || '',
          qty: batch.qty ?? '',
          priorityLevel: '',
          specialInstructions: '',
          status: '',
          startDate: '',
          startTime: '',
          endDate: '',
          endTime: '',
          hours: '',
          notes: '',
          supervisor: '',
          delayReason: '',
          partyId: receipt.partyId || party?.id || '',
          partyCode: formatVendorCode(party?.vendorCode || '')
        };
      });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    try {
      if (!formData.partyName?.trim()) {
        alert("Please select or enter a Party name.");
        return;
      }
      const hasProductBatch = formData.batches.some(b => !b.isEmptyDrums && b.productName);
      if (!hasProductBatch) {
        alert("Please add at least one batch row for any product.");
        return;
      }
      if (formData.batches.length === 0) {
        alert("Please add at least one batch details row.");
        return;
      }
      const missingProductBatch = formData.batches.find(b => !b.isEmptyDrums && !b.productName);
      if (missingProductBatch) {
        alert("Please assign a product to every active batch row.");
        return;
      }

      const missingDeclared = receivedProducts.filter((prod) => {
        const slotMicron = prod.micron || prod.psdReq || '';
        const settings = getProductSettings(formData, selectedPartyObj, prod.name, slotMicron);
        let declared = settings.value;
        if ((declared === '' || declared == null) && receivedProducts.length === 1) {
          declared = formData.value;
        }
        const amount = parseFloat(declared);
        return !(Number.isFinite(amount) && amount > 0);
      });
      if (missingDeclared.length) {
        const names = missingDeclared
          .map((prod) => prod.name + (prod.micron ? ` (${prod.micron})` : ''))
          .join(', ');
        alert(`Material Declared Value is required for: ${names}`);
        return;
      }

      const productSummary = syncReceiptProductSummary(
        formData.batches,
        selectedPartyObj,
        formData,
        data.productionPlans || []
      );

      const syncedProductSettings = {};
      const saveSlots = [];
      (formData.batches || []).forEach((b) => {
        if (b.isEmptyDrums) return;
        const name = String(b.productName || '').trim();
        if (!name) return;
        const micron = String(b.psdReq || '').trim();
        if (saveSlots.some((s) => normSlot(s.name) === normSlot(name) && normSlot(s.micron) === normSlot(micron))) return;
        saveSlots.push({ name, micron, key: productSlotKey(name, micron) });
      });
      saveSlots.forEach(({ name, micron, key }) => {
        const live = getProductSettings(formData, selectedPartyObj, name, micron);
        const declared = live.value === '' || live.value == null ? '' : (parseFloat(live.value) || '');
        const settingsKey = key || name;
        syncedProductSettings[settingsKey] = {
          nickName: live.nickName || '',
          micronSize: micron || live.micronSize || '',
          value: declared,
          charges: {
            ...emptyChargeFlags(),
            ...(formData.charges || {}),
            processing: live.charges?.processing || false
          },
          rates: {
            ...emptyChargeRates(),
            ...(formData.rates || {}),
            processing: parseFloat(live.rates?.processing) || 0
          },
          qtys: {
            ...emptyChargeQtys(),
            ...(formData.qtys || {}),
            processing: parseFloat(live.qtys?.processing) || 0
          },
          customCharges: JSON.parse(JSON.stringify(live.customCharges || [])),
          productNote: String(live.productNote ?? findPartyProdConfig(selectedPartyObj, name, micron)?.notes ?? '').trim(),
          chargeNotes: (() => {
            const masterNotes = chargeNotesFromProduct(findPartyProdConfig(selectedPartyObj, name, micron));
            const savedNotes = live.chargeNotes || {};
            const chargeNotes = { ...masterNotes };
            CHARGE_KEYS.forEach((key) => {
              const saved = String(savedNotes[key] || '').trim();
              if (saved) chargeNotes[key] = saved;
            });
            return chargeNotes;
          })()
        };
      });

      const declaredTotal = sumDeclaredValues(syncedProductSettings);
      const receiptPayload = isEditing
        ? { ...formData, ...productSummary, productSettings: syncedProductSettings, value: declaredTotal || formData.value || '', id: isEditing }
        : { ...formData, ...productSummary, productSettings: syncedProductSettings, value: declaredTotal || formData.value || '', id: Date.now().toString(), status: 'Pending', createdAt: new Date().toISOString() };

      const chargeFlatten = flattenMRChargeSnapshot(receiptPayload, selectedPartyObj);
      if (chargeFlatten) {
        receiptPayload.charges = chargeFlatten.charges;
        receiptPayload.rates = chargeFlatten.rates;
        // Keep user-entered common qtys (cleaning etc.) — do not sum per product (2 → 4)
        receiptPayload.qtys = {
          ...emptyChargeQtys(),
          ...(chargeFlatten.qtys || {}),
          ...(formData.qtys || {})
        };
        receiptPayload.customCharges = chargeFlatten.customCharges;
      }
      receiptPayload.chargeNotes = emptyChargeNotes();

      const processingFields = ['startDate', 'startTime', 'endDate', 'endTime', 'hours', 'supervisor', 'delayReason', 'delayHistory', 'appliedDelayMinutes', 'partyId', 'partyCode', 'status', 'priorityLevel', 'specialInstructions', 'notes'];
      const isAutoFilledProcessing = (plan) => {
        const hoursNum = parseFloat(plan?.hours);
        return plan?.startTime === '09:00'
          && plan?.endTime === '17:00'
          && (hoursNum === 8 || plan?.hours === '8.00');
      };

      if (isEditing && !ensureEditGrant('materialReceipts', isEditing, {
        moduleLabel: 'Material Receipt',
        label: formData.receiptNo || 'Material Receipt',
        path: '/material-receipt'
      })) return;

      setData(prev => {
        const existingLinked = (prev.productionPlans || []).filter(p => p.receiptId === receiptPayload.id);
        const linkedPlans = buildPlansFromReceipt(receiptPayload).map(plan => {
          const existing = existingLinked.find(p => p.id === plan.id);
          if (!existing || isAutoFilledProcessing(existing)) return plan;
          const preserved = {};
          processingFields.forEach(key => {
            if (existing[key]) preserved[key] = existing[key];
          });
          return { ...plan, ...preserved };
        });
        const otherPlans = (prev.productionPlans || []).filter(p => p.receiptId !== receiptPayload.id);
        const materialReceipts = isEditing
          ? (prev.materialReceipts || []).map(mr => mr.id === isEditing ? receiptPayload : mr)
          : [...(prev.materialReceipts || []), receiptPayload];

        return {
          ...prev,
          materialReceipts,
          productionPlans: [...otherPlans, ...linkedPlans]
        };
      });

      if (isEditing) consumeEditGrant('materialReceipts', isEditing);
      if (!isEditing) {
        incrementSerial('MR');
      }
      if (draftId) deleteDraft(draftId);
      closeReceiptModal();
    } catch (error) {
      console.error("Failed to save receipt:", error);
      alert("Error saving material receipt.");
    }
  };

  // Get active products for selected party
  const selectedPartyObj = data.parties.find(p => p.id === formData.partyId);
  const partyProducts = selectedPartyObj?.products || [];
  const micronsForProduct = (productName) => {
    const target = String(productName || '').trim().toLowerCase();
    if (!target) return [];
    const seen = new Set();
    const list = [];
    (partyProducts || []).forEach((p) => {
      if (String(p.name || '').trim().toLowerCase() !== target) return;
      const saved = String(p.psdReq || '').trim();
      if (!saved) return;
      const key = saved.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push(saved);
    });
    return list;
  };

  // Products on this receipt — same name + different PSD count as separate slots
  const receivedProducts = (() => {
    const slots = [];
    (formData.batches || []).forEach((b) => {
      if (b.isEmptyDrums) return;
      const name = String(b.productName || '').trim();
      if (!name) return;
      const micron = String(
        b.psdReq
        || getProductSettings(formData, selectedPartyObj, name, b.psdReq).micronSize
        || ''
      ).trim();
      if (slots.some((s) => normSlot(s.name) === normSlot(name) && normSlot(s.micron) === normSlot(micron))) {
        return;
      }
      const partyProd = findPartyProdConfig(selectedPartyObj, name, micron);
      slots.push({
        name,
        micron,
        key: productSlotKey(name, micron),
        ...(partyProd || { name, psdReq: micron, charges: {} }),
        psdReq: micron || partyProd?.psdReq || ''
      });
    });
    return slots;
  })();

  // One dropdown row per master product; same-name rows stay distinct via micron label.
  // Do not merge remembered custom products from other parties into this list.
  const productsAvailableToAdd = (() => {
    const nameCounts = {};
    (partyProducts || []).forEach((prod) => {
      const key = String(prod?.name || '').trim().toLowerCase();
      if (!key) return;
      nameCounts[key] = (nameCounts[key] || 0) + 1;
    });
    return (partyProducts || [])
      .filter((prod) => {
        const name = String(prod?.name || '').trim();
        if (!name) return false;
        const micron = String(prod.psdReq || '').trim();
        return !receivedProducts.some((r) =>
          normSlot(r.name) === normSlot(name)
          && normSlot(r.micron || r.psdReq) === normSlot(micron)
        );
      })
      .map((prod, idx) => {
        const name = String(prod.name || '').trim();
        const micron = String(prod.psdReq || '').trim();
        const dup = (nameCounts[name.toLowerCase()] || 0) > 1;
        const label = dup ? `${name}${micron ? ` (${micron})` : ''}` : name;
        // Unique value so duplicate master names both appear in the select
        const optionValue = dup ? `${name}|||${micron}|||${idx}` : name;
        return {
          ...prod,
          _optionLabel: label,
          _optionValue: optionValue,
          _optionKey: `${name}::${micron}::${idx}`
        };
      });
  })();

  const chooseProductToAdd = (rawName) => {
    const typed = String(rawName || '').trim();
    if (!typed) {
      setPendingProductName('');
      setPendingMicronSize('');
      return;
    }
    const fromEncoded = typed.includes('|||')
      ? (() => {
          const [n, m] = typed.split('|||');
          return { name: String(n || '').trim(), micron: String(m || '').trim() };
        })()
      : null;
    const labeled = productsAvailableToAdd.find((p) =>
      String(p._optionValue || '').trim().toLowerCase() === typed.toLowerCase()
    ) || productsAvailableToAdd.find((p) =>
      String(p._optionLabel || '').trim().toLowerCase() === typed.toLowerCase()
    ) || productsAvailableToAdd.find((p) =>
      String(p.name || '').trim().toLowerCase() === typed.toLowerCase()
    );
    const name = labeled?.name || fromEncoded?.name || typed.replace(/\s*\([^)]*\)\s*$/, '').trim() || typed;
    const micron = labeled?.psdReq || fromEncoded?.micron || '';
    if (receivedProducts.some((p) =>
      normSlot(p.name) === normSlot(name)
      && (!micron || normSlot(p.micron || p.psdReq) === normSlot(micron))
    )) return;
    // Master option already carries PSD — add immediately with that row's charges
    if (micron && (labeled || fromEncoded)) {
      handleAddBatchForProduct(name, micron);
      setPendingProductName('');
      setPendingMicronSize('');
      return;
    }
    setPendingProductName(name);
    setPendingMicronSize(micron || micronsForProduct(name)[0] || '');
  };

  const confirmProductMicron = (micron) => {
    const name = String(pendingProductName || '').trim();
    const value = String(micron || '').trim();
    if (!name || !value) return;
    if (receivedProducts.some((p) =>
      normSlot(p.name) === normSlot(name)
      && normSlot(p.micron || p.psdReq) === normSlot(value)
    )) return;
    handleAddBatchForProduct(name, value);
    setPendingProductName('');
    setPendingMicronSize('');
  };

  // Filtered List
  const mrList = useMemo(
    () => newestFirst((data.materialReceipts || []).filter((mr) => !mr.isDeleted)),
    [data.materialReceipts]
  );

  const fyOptions = useMemo(() => getFYKeysThroughCurrent().slice().reverse(), []);

  const enrichedRows = useMemo(() => {
    const plansByReceipt = new Map();
    (data.productionPlans || []).filter((p) => !p.isDeleted).forEach((p) => {
      const k = String(p.receiptId || '');
      if (!k) return;
      if (!plansByReceipt.has(k)) plansByReceipt.set(k, []);
      plansByReceipt.get(k).push(p);
    });

    return mrList.map((mr) => {
      const prodOpts = receiptProductOptions(mr, data);
      const productNames = getReceiptProductNames(mr, prodOpts);
      const totals = getReceiptTotals(mr, prodOpts);
      const activeBatches = (mr.batches || []).filter((b) => !isEmptyDrumsBatch(b));
      const batchNos = [...new Set(activeBatches.map((b) => String(b?.batchNo || '').trim()).filter(Boolean))].join(', ') || '—';
      const psdList = [
        ...activeBatches.map((b) => String(b?.psdReq || '').trim()),
        ...Object.values(mr.productSettings || {}).map((s) => String(s?.micronSize || '').trim())
      ].filter(Boolean);
      const psdRequirement = [...new Set(psdList)].join(', ') || '—';
      const plans = plansByReceipt.get(String(mr.id)) || [];

      let currentStatus = 'Pending Plan';
      if (mr.status === 'Completed') {
        currentStatus = 'Completed';
      } else if (mr.status === 'On Hold' || plans.some((p) => p.status === 'On Hold')) {
        currentStatus = 'On Hold';
      } else if (
        mr.status === 'Partially Completed'
        || plans.some((p) => p.status === 'In Progress' || p.status === 'Completed' || (p.startDate && p.endDate))
      ) {
        currentStatus = 'In Process';
      } else if (plans.some((p) => p.startDate || p.priorityLevel || p.supervisor)) {
        currentStatus = 'Under Planning';
      }

      const displayDate = dateType === 'party' ? (mr.partyDocDate || mr.date) : mr.date;
      const filterDay = toIsoDay(displayDate);
      const agingDays = calcAgingDays(mr.date);

      return {
        id: mr.id,
        mr,
        prodOpts,
        productNames,
        productLabel: productNames.join(', ') || mr.productName || '—',
        batchNos,
        psdRequirement,
        qty: toNumber(totals.qty) ?? 0,
        totals,
        displayDate,
        filterDay,
        currentStatus,
        agingDays
      };
    });
  }, [mrList, data, dateType]);

  const dateScopedRows = useMemo(
    () => enrichedRows.filter((row) => inDateRange(row.filterDay, fromDate, toDate)),
    [enrichedRows, fromDate, toDate]
  );

  const partyOptions = useMemo(() => uniqueSortedOptions(dateScopedRows.map((r) => r.mr.partyName)), [dateScopedRows]);

  const kpiStats = useMemo(() => {
    let pendingPlan = 0;
    let inProcess = 0;
    let onHold = 0;
    let completed = 0;
    dateScopedRows.forEach((r) => {
      if (r.currentStatus === 'Completed') completed += 1;
      else if (r.currentStatus === 'On Hold') onHold += 1;
      else if (r.currentStatus === 'In Process') inProcess += 1;
      else pendingPlan += 1;
    });
    return {
      total: dateScopedRows.length,
      pendingPlan,
      inProcess,
      onHold,
      completed
    };
  }, [dateScopedRows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return dateScopedRows.filter((row) => {
      if (statusTab === 'pending' && row.currentStatus !== 'Pending Plan' && row.currentStatus !== 'Under Planning') return false;
      if (statusTab === 'in_process' && row.currentStatus !== 'In Process') return false;
      if (statusTab === 'on_hold' && row.currentStatus !== 'On Hold') return false;
      if (statusTab === 'completed' && row.currentStatus !== 'Completed') return false;
      if (partyFilter && (row.mr.partyName || '') !== partyFilter) return false;
      if (!q) return true;
      return (
        (row.mr.receiptNo || '').toLowerCase().includes(q) ||
        (row.mr.partyName || '').toLowerCase().includes(q) ||
        (row.productLabel || '').toLowerCase().includes(q) ||
        (row.batchNos || '').toLowerCase().includes(q) ||
        (row.mr.partyDocNo || '').toLowerCase().includes(q)
      );
    });
  }, [dateScopedRows, statusTab, partyFilter, searchTerm]);

  const filteredReceipts = useMemo(() => filteredRows.map((r) => r.mr), [filteredRows]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const pageSafe = Math.min(page, totalPages);
  const paginatedRows = useMemo(
    () => filteredRows.slice((pageSafe - 1) * pageSize, pageSafe * pageSize),
    [filteredRows, pageSafe, pageSize]
  );
  const pageItems = useMemo(() => buildPageNumbers(pageSafe, totalPages), [pageSafe, totalPages]);

  const handleReleaseHold = (mr) => {
    if (staff || !mr) return;
    setData((prev) => ({
      ...prev,
      materialReceipts: (prev.materialReceipts || []).map((item) => (
        item.id === mr.id ? { ...item, status: 'Pending' } : item
      )),
      productionPlans: (prev.productionPlans || []).map((plan) => (
        String(plan.receiptId) === String(mr.id) && plan.status === 'On Hold'
          ? { ...plan, status: '' }
          : plan
      ))
    }));
    setViewMr((prev) => (prev && prev.id === mr.id ? { ...prev, status: 'Pending' } : prev));
  };

  const handlePutOnHold = (mr) => {
    if (staff || !mr) return;
    updateItem('materialReceipts', mr.id, { ...mr, status: 'On Hold' });
    setViewMr((prev) => (prev && prev.id === mr.id ? { ...prev, status: 'On Hold' } : prev));
  };

  const handleResetFilters = () => {
    setSearchTerm('');
    setPartyFilter('');
    setFyFilter(CURRENT_FY);
    setDateType('mr');
    setFromDate(DEFAULT_RANGE.rangeFrom);
    setToDate(DEFAULT_RANGE.rangeTo);
    setStatusTab('all');
    setPage(1);
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      let importedRows = [];
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(await file.text());
        importedRows = Array.isArray(parsed) ? parsed : (parsed?.materialReceipts || []);
      } else {
        const buffer = await file.arrayBuffer();
        const wb = XLSX.read(buffer, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        importedRows = XLSX.utils.sheet_to_json(ws);
      }
      if (!importedRows.length) {
        alert('No rows found in the selected file.');
        return;
      }
      let added = 0;
      importedRows.forEach((raw, idx) => {
        const partyName = String(raw.partyName || raw['Supplier / Party'] || raw['Party Name'] || raw.Customer || '').trim();
        const productName = String(raw.productName || raw['Product Name'] || raw.Product || '').trim();
        if (!partyName && !productName) return;
        const qty = parseFloat(raw.totalQty ?? raw['Qty (Kg)'] ?? raw.Qty ?? raw.qty) || 0;
        const batchNo = String(raw.batchNo || raw['Batch No.'] || raw['Batch No'] || '').trim();
        const psdReq = String(raw.psdReq || raw['PSD Requirement'] || '').trim();
        const date = toIsoDay(raw.date || raw['M.R. Date'] || raw['Received Date']) || new Date().toISOString().split('T')[0];
        const receiptNo = String(raw.receiptNo || raw['M.R. No.'] || raw['M.R. Number'] || '').trim()
          || generateDocNumber('MR', (data.settings?.serials?.MR || 1) + added, new Date(date));
        updateData('materialReceipts', {
          id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          receiptNo,
          date,
          time: '09:00',
          partyName,
          productName,
          totalQty: qty,
          totalDrums: parseInt(raw.totalDrums || raw.Drums || 0, 10) || 0,
          batches: productName || batchNo ? [{
            batchNo: batchNo || `IMP-${idx + 1}`,
            drums: parseInt(raw.totalDrums || raw.Drums || 1, 10) || 1,
            qty,
            productName,
            psdReq: psdReq || '90% < 10M',
            psdReport: 'Yes',
            psdMethod: 'Dry',
            isEmptyDrums: false
          }] : [],
          status: 'Pending',
          createdAt: new Date().toISOString()
        });
        added += 1;
      });
      if (added > 0) {
        alert(`Imported ${added} Material Receipt record${added === 1 ? '' : 's'}.`);
      } else {
        alert('No valid Material Receipt rows found. Ensure Party Name or Product Name columns exist.');
      }
    } catch (err) {
      alert(`Import failed: ${err?.message || err}`);
    }
  };

  // Active batch count (excluding Empty Drums)
  const activeBatchCount = formData.batches.filter(b => !b.isEmptyDrums).length;
  const activeProductCount = new Set(
    formData.batches
      .filter(b => !b.isEmptyDrums && b.productName)
      .map(b => productSlotKey(b.productName, b.psdReq || ''))
  ).size;

  const renderProductBatchRow = (batch, idx, rowNum) => (
    <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
      <td style={{ padding: '0.5rem', fontWeight: 600 }}>{rowNum}</td>
      <td style={{ padding: '0.5rem' }}>
        <input
          type="text"
          className="input-field"
          style={{ padding: '0.3rem', fontSize: '0.825rem', width: '100%', boxSizing: 'border-box' }}
          value={batch.batchNo}
          onChange={e => handleBatchCellChange(idx, 'batchNo', e.target.value)}
        />
      </td>
      <td style={{ padding: '0.5rem' }}>
        <input
          type="number"
          className="input-field"
          style={{ padding: '0.3rem', fontSize: '0.825rem', width: '100%', boxSizing: 'border-box' }}
          value={batch.drums === 0 || batch.drums === '' ? '' : batch.drums}
          onChange={e => handleBatchCellChange(idx, 'drums', e.target.value === '' ? '' : parseInt(e.target.value, 10) || '')}
        />
      </td>
      <td style={{ padding: '0.5rem' }}>
        <QtyDecimalInput
          allowEmpty
          className="input-field"
          style={{ padding: '0.3rem', fontSize: '0.825rem', width: '100%', boxSizing: 'border-box' }}
          value={batch.qty}
          onChange={(v) => handleBatchCellChange(idx, 'qty', v)}
        />
      </td>
      <td style={{ padding: '0.5rem' }}>
        <SearchableSelect
          allowCustom
          className="input-field"
          style={{ padding: '0.3rem', fontSize: '0.825rem' }}
          value={batch.psdReq || ''}
          onChange={e => handleBatchCellChange(idx, 'psdReq', e.target.value)}
          placeholder="Type micron size"
          remember={false}
        >
          <option value="">Select…</option>
          {micronsForProduct(batch.productName).map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </SearchableSelect>
      </td>
      <td style={{ padding: '0.5rem' }}>
        <SearchableSelect
          className="input-field"
          style={{ padding: '0.3rem', fontSize: '0.825rem' }}
          value={batch.psdReport}
          onChange={e => handleBatchCellChange(idx, 'psdReport', e.target.value)}
        >
          <option value="Yes">Yes</option>
          <option value="No">No</option>
        </SearchableSelect>
      </td>
      <td style={{ padding: '0.5rem' }}>
        <SearchableSelect
          className="input-field"
          style={{ padding: '0.3rem', fontSize: '0.825rem' }}
          value={batch.psdMethod}
          onChange={e => handleBatchCellChange(idx, 'psdMethod', e.target.value)}
        >
          <option value="Dry">Dry</option>
          <option value="Wet">Wet</option>
          <option value="N/A">N/A</option>
          <option value="">None</option>
        </SearchableSelect>
      </td>
      <td style={{ padding: '0.5rem', textAlign: 'center' }}>
        <button type="button" style={{ background: 'transparent', border: 'none', color: 'rgba(239, 68, 68, 0.6)', cursor: 'pointer' }} onClick={() => handleRemoveBatchRow(idx)}>
          <Trash2 size={14} />
        </button>
      </td>
    </tr>
  );

  const tableCols = [
    { key: 'receiptNo', label: 'M.R. Number' },
    { key: 'date', label: 'Received Date' },
    { key: 'partyName', label: 'Party Name' },
    { key: 'productName', label: 'Product Name' },
    { key: 'totalDrums', label: 'Batches / Drums' },
    { key: 'totalQty', label: 'Total Qty' },
    { key: 'status', label: 'Status' }
  ];

  const thStyle = { padding: '0.45rem 0.4rem', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', whiteSpace: 'nowrap', textAlign: 'left', borderBottom: '1px solid var(--border-color)' };
  const tdStyle = { padding: '0.4rem 0.35rem', fontSize: '0.8rem', verticalAlign: 'middle', borderBottom: '1px solid var(--border-color)' };
  const renderCommonChargeTable = (items, startIndex) => (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '720px' }}>
        <thead>
          <tr>
            <th style={{ ...thStyle, width: '36px' }}>#</th>
            <th style={thStyle}>Material / Service Name</th>
            <th style={{ ...thStyle, width: '88px' }}>Code</th>
            <th style={{ ...thStyle, width: '78px', textAlign: 'center' }}>Applicable</th>
            <th style={{ ...thStyle, width: '120px' }}>Qty</th>
            <th style={{ ...thStyle, width: '120px' }}>Rate (₹)</th>
            <th style={{ ...thStyle, width: '100px' }}>Amount (₹)</th>
            <th style={{ ...thStyle, minWidth: '180px' }}>Note</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => {
            const applicable = !!formData.charges?.[item.key];
            const qty = parseFloat(formData.qtys?.[item.key]) || 0;
            const rate = parseFloat(formData.rates?.[item.key]) || 0;
            const amount = applicable ? qty * rate : 0;
            return (
              <tr key={item.key}>
                <td style={tdStyle}>{startIndex + idx}</td>
                <td style={{ ...tdStyle, fontWeight: 600 }}>{item.name}</td>
                <td style={tdStyle}>{item.code || '—'}</td>
                <td style={{ ...tdStyle, textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    checked={applicable}
                    onChange={() => patchCommonCharges({ charges: { [item.key]: !applicable } })}
                    style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: 'var(--accent-primary)' }}
                  />
                </td>
                <td style={tdStyle}>
                  <QtyDecimalInput
                    allowEmpty
                    placeholder="NIL"
                    value={formData.qtys?.[item.key]}
                    onChange={(v) => patchCommonCharges({ qtys: { [item.key]: v } })}
                    style={{ padding: '0.45rem 0.55rem', fontSize: '0.88rem', width: '100%', minHeight: '38px', boxSizing: 'border-box' }}
                  />
                </td>
                <td style={tdStyle}>
                  <MoneyDecimalInput
                    allowEmpty
                    value={formData.rates?.[item.key]}
                    onChange={(v) => patchCommonCharges({ rates: { [item.key]: v } })}
                    placeholder="0"
                    style={{ padding: '0.45rem 0.55rem', fontSize: '0.88rem', width: '100%', minHeight: '38px', boxSizing: 'border-box' }}
                  />
                </td>
                <td style={{ ...tdStyle, fontWeight: 600 }}>
                  {applicable ? formatMoney(amount, { grouped: true }) : '—'}
                </td>
                <td style={{ ...tdStyle, whiteSpace: 'pre-line' }}>
                  {(() => {
                    const lines = noteLinesForCharge(selectedPartyObj, receivedProducts, item.key, (name, micron) => (
                      (formData.batches || [])
                        .filter((batch) => !batch.isEmptyDrums && batchMatchesSlot(batch, name, micron))
                        .reduce((sum, batch) => sum + (parseFloat(batch.qty) || 0), 0)
                    ));
                    if (!lines.length) return '—';
                    if (lines.length === 1) return lines[0].text;
                    return lines.map((line) => `${line.label}: ${line.text}`).join('\n');
                  })()}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="eway-page">
      {/* Purple Banner Header */}
      <header className="purple-banner-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
          <Package size={21} />
          <h1 style={{ fontSize: '1.3rem', fontWeight: 800, margin: 0 }}>Material Received Data (M.R.)</h1>
        </div>
        <div className="mr-banner-actions">
          <button type="button" className="mr-banner-btn" onClick={handleOpenModal}>
            <Plus size={15} /> Add M.R.
          </button>
          {!staff && (
            <>
              <input
                ref={importInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.json"
                hidden
                onChange={handleImportFile}
              />
              <button type="button" className="mr-banner-btn" onClick={() => importInputRef.current?.click()}>
                <Upload size={15} /> Import
              </button>
            </>
          )}
          <button type="button" className="mr-banner-btn" onClick={() => setShowExportMenu((v) => !v)}>
            <Download size={15} /> Export
          </button>
          <button type="button" className="mr-banner-btn" onClick={() => navigate('/reports')}>
            <FileText size={15} /> Reports
          </button>

          {showExportMenu && (
            <div className="mr-export-dropdown" onMouseLeave={() => setShowExportMenu(false)}>
              <ExportButton
                data={filteredReceipts}
                columns={tableCols}
                filename="Material_Receipts"
                title="Material Receipts Log"
                groupBy="partyName"
                docType="MR"
              />
            </div>
          )}
        </div>
      </header>

      <DraftTray module="materialReceipts" onOpen={openReceiptDraft} />

      {/* Subtitle + Tabs on Left, 5 KPI Cards on Right */}
      <div className="mr-sub-row">
        <div className="mr-sub-left">
          <p className="eway-header-sub" style={{ margin: 0 }}>
            Log incoming supplier raw materials, batches, and PSD method specifications.
          </p>
          <div className="tab-bar" style={{ marginBottom: 0 }}>
            {[
              { id: 'all', label: `ALL (${kpiStats.total})` },
              { id: 'pending', label: `Pending (${kpiStats.pendingPlan})` },
              { id: 'in_process', label: `In Process (${kpiStats.inProcess})` },
              { id: 'on_hold', label: `On Hold (${kpiStats.onHold})` },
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
        </div>

        <div className="mr-kpi-row">
          <button
            type="button"
            className={`eway-kpi-card mr-kpi-card tone-total${statusTab === 'all' ? ' is-active' : ''}`}
            onClick={() => { setStatusTab('all'); setPage(1); }}
          >
            <span className="eway-kpi-icon">
              <Package size={18} />
            </span>
            <span className="eway-kpi-body">
              <span className="eway-kpi-label">Total M.R.</span>
              <span className="eway-kpi-value">{kpiStats.total}</span>
            </span>
          </button>

          <button
            type="button"
            className={`eway-kpi-card mr-kpi-card tone-transit${statusTab === 'pending' ? ' is-active' : ''}`}
            onClick={() => { setStatusTab('pending'); setPage(1); }}
          >
            <span className="eway-kpi-icon">
              <Hourglass size={18} />
            </span>
            <span className="eway-kpi-body">
              <span className="eway-kpi-label">Pending Plan</span>
              <span className="eway-kpi-value">{kpiStats.pendingPlan}</span>
            </span>
          </button>

          <button
            type="button"
            className={`eway-kpi-card mr-kpi-card tone-generated${statusTab === 'in_process' ? ' is-active' : ''}`}
            onClick={() => { setStatusTab('in_process'); setPage(1); }}
          >
            <span className="eway-kpi-icon">
              <Settings size={18} />
            </span>
            <span className="eway-kpi-body">
              <span className="eway-kpi-label">In Process</span>
              <span className="eway-kpi-value">{kpiStats.inProcess}</span>
            </span>
          </button>

          <button
            type="button"
            className={`eway-kpi-card mr-kpi-card tone-pending${statusTab === 'on_hold' ? ' is-active' : ''}`}
            onClick={() => { setStatusTab('on_hold'); setPage(1); }}
          >
            <span className="eway-kpi-icon">
              <PauseCircle size={18} />
            </span>
            <span className="eway-kpi-body">
              <span className="eway-kpi-label">On Hold</span>
              <span className="eway-kpi-value">{kpiStats.onHold}</span>
            </span>
          </button>

          <button
            type="button"
            className={`eway-kpi-card mr-kpi-card tone-done-muted${statusTab === 'completed' ? ' is-active' : ''}`}
            onClick={() => { setStatusTab('completed'); setPage(1); }}
          >
            <span className="eway-kpi-icon">
              <CheckCircle2 size={18} />
            </span>
            <span className="eway-kpi-body">
              <span className="eway-kpi-label">Completed</span>
              <span className="eway-kpi-value">{kpiStats.completed}</span>
            </span>
          </button>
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
            placeholder="Search by M.R. No., Supplier, Party or Product..."
            value={searchTerm}
            onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
          />
        </div>

        <div className="qtn-labeled-select" style={{ flex: '0 0 140px' }}>
          <label>Financial Year</label>
          <SearchableSelect
            className="input-field"
            value={fyFilter}
            onChange={(e) => {
              const nextFy = e.target.value;
              setFyFilter(nextFy);
              const bounds = fyDateBounds(nextFy);
              setFromDate(bounds.from);
              setToDate(bounds.to);
              setPage(1);
            }}
          >
            <option value="ALL">All Years</option>
            {fyOptions.map((fy) => (
              <option key={fy} value={fy}>{formatFyLabel(fy)}</option>
            ))}
          </SearchableSelect>
        </div>

        <div className="qtn-labeled-select" style={{ flex: '0 0 135px' }}>
          <label>Date Type</label>
          <SearchableSelect
            className="input-field"
            value={dateType}
            onChange={(e) => { setDateType(e.target.value); setPage(1); }}
          >
            <option value="mr">M.R. Date</option>
            <option value="party">Supplier Doc Date</option>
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

        <div className="qtn-labeled-select" style={{ flex: '0 0 175px' }}>
          <label>Customer</label>
          <SearchableSelect
            className="input-field"
            value={partyFilter}
            onChange={(e) => { setPartyFilter(e.target.value); setPage(1); }}
          >
            <option value="">-- Select --</option>
            {partyOptions.map((p) => (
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
            onClick={handleResetFilters}
          >
            <RotateCw size={16} />
          </button>
        </div>
      </form>

      {/* Main Material Receipts Table */}
      <div className="eway-table-card" style={{ padding: '0.75rem' }}>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th style={{ textAlign: 'center' }}>Sr. No.</th>
                <th>M.R. No.</th>
                <th>{dateType === 'party' ? 'Doc Date' : 'M.R. Date'}</th>
                <th>Supplier / Party</th>
                <th>Product Name</th>
                <th>Batch No.</th>
                <th style={{ textAlign: 'right' }}>Qty (Kg)</th>
                <th>PSD Requirement</th>
                <th style={{ textAlign: 'center' }}>Current Status</th>
                <th style={{ textAlign: 'center' }}>Aging (Days)</th>
                <th style={{ textAlign: 'center' }}>Next Action</th>
                <th style={{ textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginatedRows.length === 0 ? (
                <tr>
                  <td colSpan="12" style={{ padding: '2.25rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    No receipts found.
                  </td>
                </tr>
              ) : (
                paginatedRows.map((row, idx) => {
                  const { mr } = row;
                  const srNo = (pageSafe - 1) * pageSize + idx + 1;
                  const statusSlug =
                    row.currentStatus === 'Completed' ? 'completed'
                    : row.currentStatus === 'On Hold' ? 'on-hold'
                    : row.currentStatus === 'In Process' ? 'in-process'
                    : row.currentStatus === 'Under Planning' ? 'under-planning'
                    : 'pending-plan';
                  const nextLabel =
                    row.currentStatus === 'Completed' ? 'View Processing'
                    : row.currentStatus === 'On Hold' ? 'Release Hold'
                    : row.currentStatus === 'In Process' ? 'View Processing'
                    : row.currentStatus === 'Under Planning' ? 'Finalize Plan'
                    : 'Add Production Plan';
                  const handleNextAction = () => {
                    if (row.currentStatus === 'On Hold') {
                      handleReleaseHold(mr);
                    } else if (row.currentStatus === 'Pending Plan' || row.currentStatus === 'Under Planning') {
                      navigate('/production-planning');
                    } else if (row.currentStatus === 'Completed') {
                      navigate('/processing-sheet');
                    } else {
                      navigate('/under-process');
                    }
                  };
                  return (
                    <tr key={row.id}>
                      <td style={{ textAlign: 'center', fontWeight: 600 }}>{srNo}</td>
                      <td>
                        <button
                          type="button"
                          className="eway-doc-link"
                          onClick={() => setViewMr(mr)}
                          title="View Material Receipt Details"
                        >
                          {mr.receiptNo}
                        </button>
                      </td>
                      <td>{formatDashDate(row.displayDate)}</td>
                      <td className="eway-wrap-cell" style={{ fontWeight: 600 }}>{mr.partyName || '—'}</td>
                      <td className="eway-wrap-cell">{row.productLabel}</td>
                      <td className="eway-wrap-cell" style={{ minWidth: '95px' }}>{row.batchNos}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                        {formatQtyGrouped(row.qty) || '0.000'}
                      </td>
                      <td className="eway-wrap-cell" style={{ minWidth: '100px' }}>{row.psdRequirement}</td>
                      <td style={{ textAlign: 'center' }}>
                        <span className={`mr-status-pill is-${statusSlug}`}>{row.currentStatus}</span>
                      </td>
                      <td className={`mr-aging-cell${row.agingDays >= 30 ? ' is-overdue' : ''}`}>
                        {row.agingDays}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          className={`mr-next-btn is-${statusSlug}`}
                          onClick={handleNextAction}
                        >
                          {nextLabel}
                        </button>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <div className="eway-row-actions">
                          <button
                            type="button"
                            className="eway-action-btn"
                            title="View Material Receipt Details"
                            aria-label="View Material Receipt Details"
                            onClick={() => setViewMr(mr)}
                          >
                            <Eye size={15} />
                          </button>
                          {!staff && (
                            <button
                              type="button"
                              className="eway-action-btn"
                              title="Edit Material Receipt"
                              aria-label="Edit Material Receipt"
                              onClick={() => handleEdit(mr)}
                            >
                              <Pencil size={14} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="eway-action-btn"
                            title="More Actions"
                            aria-label="More Actions"
                            onClick={() => setViewMr(mr)}
                          >
                            <MoreVertical size={15} />
                          </button>
                        </div>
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

      {/* View M.R. Summary Modal */}
      {viewMr && (() => {
        const prodOpts = receiptProductOptions(viewMr, data);
        const totals = getReceiptTotals(viewMr, prodOpts);
        const batches = (viewMr.batches || []).filter((b) => !isEmptyDrumsBatch(b));
        return (
          <div className="page-form-overlay">
            <div className="premium-card" style={{ width: '740px', maxWidth: '95%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', gap: '1rem' }}>
                <div>
                  <h2 style={{ margin: 0 }}>{viewMr.receiptNo}</h2>
                  <p style={{ margin: '0.2rem 0 0', fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                    {viewMr.partyName} · {formatDashDate(viewMr.date)} {viewMr.time ? formatTime(viewMr.time) : ''}
                  </p>
                </div>
                <button type="button" className="btn" onClick={() => setViewMr(null)}>
                  <X size={15} /> Close
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '1rem', marginBottom: '1.25rem' }}>
                <div>
                  <label>Supplier Doc No</label>
                  <div style={{ fontWeight: 600 }}>{viewMr.partyDocNo || '—'}</div>
                </div>
                <div>
                  <label>Supplier Doc Date</label>
                  <div style={{ fontWeight: 600 }}>{formatDashDate(viewMr.partyDocDate)}</div>
                </div>
                <div>
                  <label>Total Qty</label>
                  <div style={{ fontWeight: 700 }}>{formatQty(totals.qty)} Kg</div>
                </div>
                <div>
                  <label>Total Drums</label>
                  <div style={{ fontWeight: 600 }}>{totals.drums}</div>
                </div>
                <div>
                  <label>Declared Value</label>
                  <div style={{ fontWeight: 600 }}>{viewMr.value ? `₹ ${formatMoney(viewMr.value, { grouped: true })}` : '—'}</div>
                </div>
              </div>

              {batches.length > 0 && (
                <div className="eway-table-wrap" style={{ marginBottom: '1.25rem' }}>
                  <table className="eway-table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>Batch No.</th>
                        <th style={{ textAlign: 'center' }}>Drums</th>
                        <th style={{ textAlign: 'right' }}>Qty (Kg)</th>
                        <th>PSD Req</th>
                        <th>Method</th>
                      </tr>
                    </thead>
                    <tbody>
                      {batches.map((b, bIdx) => (
                        <tr key={bIdx}>
                          <td>{b.productName || viewMr.productName || '—'}</td>
                          <td style={{ fontWeight: 600 }}>{b.batchNo || '—'}</td>
                          <td style={{ textAlign: 'center' }}>{b.drums || 0}</td>
                          <td style={{ textAlign: 'right' }}>{formatQty(b.qty)}</td>
                          <td>{b.psdReq || '—'}</td>
                          <td>{b.psdMethod || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
                {!staff ? (
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    {viewMr.status === 'On Hold' ? (
                      <button type="button" className="btn" onClick={() => handleReleaseHold(viewMr)}>
                        Release Hold
                      </button>
                    ) : (
                      <button type="button" className="btn" onClick={() => handlePutOnHold(viewMr)}>
                        Put On Hold
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn"
                      style={{ color: '#dc2626', borderColor: '#fecaca' }}
                      onClick={() => {
                        const id = viewMr.id;
                        setViewMr(null);
                        deleteReceipt(id);
                      }}
                    >
                      <Trash2 size={14} /> Delete
                    </button>
                  </div>
                ) : <div />}

                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button type="button" className="btn" onClick={() => downloadDocumentExcel('Material Receipt', viewMr, 'Material Receipt')}>
                    <FileSpreadsheet size={15} color="#16a34a" /> Excel
                  </button>
                  <button type="button" className="btn" onClick={() => downloadDocumentWord('Material Receipt', viewMr, 'Material Receipt')}>
                    <FileText size={15} color="#3b82f6" /> Word
                  </button>
                  <button type="button" className="btn" onClick={() => downloadDocumentPdf('Material Receipt', viewMr, 'Material Receipt')}>
                    <FileText size={15} color="#dc2626" /> PDF
                  </button>
                  {!staff && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => {
                        const target = viewMr;
                        setViewMr(null);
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
        );
      })()}

      {/* Main Material Receipt Modal */}
      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="erp-form-shell">
            <div className="erp-form-topbar">
              <div className="erp-form-topbar-left">
                <button type="button" className="erp-back-btn" onClick={closeReceiptModal}>
                  <ArrowLeft size={14} /> Back
                </button>
                <h2 className="erp-form-title">
                  {isEditing ? 'Modify Material Receipt' : 'Register Material Receipt'}
                </h2>
              </div>
              <div className="erp-doc-badge">
                <span>M.R. No. :</span>
                <span className="erp-doc-value">{formData.receiptNo || '—'}</span>
              </div>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <FileText size={14} /> 1. Receipt, Party &amp; Declared Details
                  </span>
                </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '0.85rem' }}>
                <div>
                  <label>M.R. Date *</label>
                  <DateField className="input-field" required value={formData.date} onChange={e => setFormData({...formData, date: e.target.value})} />
                </div>
                <div>
                  <label>M.R. Time *</label>
                  <TimeField className="input-field" required value={formData.time} onChange={e => setFormData({...formData, time: e.target.value})} />
                </div>
                <div>
                  <label>Supplier Document No *</label>
                  <input type="text" className="input-field" required placeholder="Challan / Invoice No" value={formData.partyDocNo} onChange={e => setFormData({...formData, partyDocNo: e.target.value})} />
                </div>
                <div>
                  <label>Supplier Doc Date *</label>
                  <DateField className="input-field" required value={formData.partyDocDate} onChange={e => setFormData({...formData, partyDocDate: e.target.value})} />
                </div>

                <div style={{ gridColumn: 'span 4', borderTop: '1px solid var(--border-color)', margin: '0.5rem 0' }}></div>

                {/* Party Selection */}
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Party Name *</label>
                  <SearchableSelect
                    allowCustom
                    className="input-field"
                    required
                    placeholder="Select or type party name"
                    value={formData.partyName}
                    onChange={handlePartyChange}
                  >
                    <option value="">Select or type party name</option>
                    {(data.parties || []).filter(p => !p.isDeleted).map(p => (
                      <option key={p.id} value={p.name}>{p.name}{p.vendorCode ? ` (${formatVendorCode(p.vendorCode)})` : ''}</option>
                    ))}
                  </SearchableSelect>
                </div>

                {/* Addresses */}
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Bill To Address</label>
                  <textarea className="input-field" rows="2" value={formData.billAddress} onChange={e => setFormData({...formData, billAddress: e.target.value})} style={{ background: 'var(--glass-bg)', opacity: 0.8 }} />
                  <label style={{ marginTop: '0.5rem' }}>Bill To GSTIN</label>
                  <input type="text" className="input-field" value={formData.gstinBill} onChange={e => setFormData({...formData, gstinBill: e.target.value})} style={{ background: 'var(--glass-bg)', opacity: 0.8 }} />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Ship To Address</label>
                  <textarea className="input-field" rows="2" value={formData.shipAddress} onChange={e => setFormData({...formData, shipAddress: e.target.value})} style={{ background: 'var(--glass-bg)', opacity: 0.8 }} />
                  <label style={{ marginTop: '0.5rem' }}>Ship To GSTIN</label>
                  <input type="text" className="input-field" value={formData.gstinShip} onChange={e => setFormData({...formData, gstinShip: e.target.value})} style={{ background: 'var(--glass-bg)', opacity: 0.8 }} />
                </div>

                {receivedProducts.length > 1 ? (
                  <div style={{ gridColumn: 'span 4' }}>
                    <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--accent-primary)', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <span>Material Declared Value (₹) *</span>
                      <span style={{ fontSize: '0.8rem', fontWeight: 400, color: 'var(--text-muted)' }}>(Separate value for each product)</span>
                      {sumDeclaredValues(formData.productSettings) > 0 && (
                        <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)', marginLeft: 'auto' }}>
                          Total: ₹ {formatMoney(sumDeclaredValues(formData.productSettings), { grouped: true })}
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem' }}>
                      {receivedProducts.map((prod, pIdx) => {
                        const slotMicron = prod.micron || prod.psdReq || '';
                        const settings = getProductSettings(formData, selectedPartyObj, prod.name, slotMicron);
                        const settingsKey = prod.key || productSlotKey(prod.name, slotMicron) || prod.name;
                        return (
                          <div key={`declared-${settingsKey || pIdx}`} style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.75rem', background: 'var(--bg-card)' }}>
                            <label style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--accent-primary)', marginBottom: '0.4rem', display: 'block' }}>
                              Product {pIdx + 1}: {prod.name}{slotMicron ? ` (${slotMicron})` : ''}
                            </label>
                            <MoneyDecimalInput
                              allowEmpty
                              required
                              placeholder="Required"
                              value={settings.value}
                              onChange={(nextVal) => {
                                setFormData((prev) => {
                                  const current = getProductSettings(prev, selectedPartyObj, prod.name, slotMicron);
                                  const productSettings = {
                                    ...(prev.productSettings || {}),
                                    [settingsKey]: { ...current, value: nextVal, micronSize: slotMicron || current.micronSize }
                                  };
                                  return {
                                    ...prev,
                                    productSettings,
                                    value: sumDeclaredValues(productSettings) || ''
                                  };
                                });
                              }}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div>
                    <label>Material Declared Value (₹) *</label>
                    <MoneyDecimalInput
                      allowEmpty
                      required
                      placeholder="Required"
                      value={(() => {
                        const only = receivedProducts[0];
                        if (only?.name) {
                          const settings = getProductSettings(
                            formData,
                            selectedPartyObj,
                            only.name,
                            only.micron || only.psdReq || ''
                          );
                          if (settings.value !== '' && settings.value != null) return settings.value;
                        }
                        return formData.value;
                      })()}
                      onChange={(nextVal) => {
                        const only = receivedProducts[0];
                        if (!only?.name) {
                          setFormData({ ...formData, value: nextVal });
                          return;
                        }
                        const slotMicron = only.micron || only.psdReq || '';
                        const settingsKey = only.key || productSlotKey(only.name, slotMicron) || only.name;
                        setFormData((prev) => {
                          const current = getProductSettings(prev, selectedPartyObj, only.name, slotMicron);
                          const productSettings = {
                            ...(prev.productSettings || {}),
                            [settingsKey]: { ...current, value: nextVal, micronSize: slotMicron || current.micronSize }
                          };
                          return {
                            ...prev,
                            productSettings,
                            value: nextVal
                          };
                        });
                      }}
                    />
                  </div>
                )}

                {receivedProducts.length > 1 ? (
                  <div style={{ gridColumn: 'span 4' }}>
                    <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--accent-primary)', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span>Delivery Notes</span>
                      <span style={{ fontSize: '0.8rem', fontWeight: 400, color: 'var(--text-muted)' }}>(Separate note for each product)</span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1rem' }}>
                      {receivedProducts.map((prod, pIdx) => {
                        const prodNote = (formData.productDeliveryNotes && formData.productDeliveryNotes[prod.name] !== undefined)
                          ? formData.productDeliveryNotes[prod.name]
                          : (formData.deliveryNotes || '');
                        return (
                          <div key={prod.name || pIdx} style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.75rem', background: 'var(--bg-card)' }}>
                            <label style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--accent-primary)', marginBottom: '0.4rem', display: 'block' }}>
                              Product {pIdx + 1}: {prod.name}
                            </label>
                            {(data.dcDeliveryNotes || []).length > 0 && (
                              <SearchableSelect
                                className="input-field"
                                value=""
                                onChange={(e) => {
                                  const picked = e.target.value;
                                  if (picked) {
                                    setFormData(prev => ({
                                      ...prev,
                                      productDeliveryNotes: {
                                        ...(prev.productDeliveryNotes || {}),
                                        [prod.name]: picked
                                      },
                                      deliveryNotes: prev.deliveryNotes || picked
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
                              list="dcDeliveryNoteOptions"
                              placeholder={`Shown on Delivery Challan print for ${prod.name}`}
                              value={prodNote}
                              onChange={e => {
                                const val = e.target.value;
                                setFormData(prev => ({
                                  ...prev,
                                  productDeliveryNotes: {
                                    ...(prev.productDeliveryNotes || {}),
                                    [prod.name]: val
                                  },
                                  deliveryNotes: val || prev.deliveryNotes
                                }));
                              }}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div style={{ gridColumn: 'span 4' }}>
                    <label>Delivery Notes</label>
                    {(data.dcDeliveryNotes || []).length > 0 && (
                      <SearchableSelect
                        className="input-field"
                        value=""
                        onChange={(e) => {
                          const picked = e.target.value;
                          if (picked) {
                            const singleProd = receivedProducts[0]?.name;
                            setFormData(prev => ({
                              ...prev,
                              deliveryNotes: picked,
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
                      list="dcDeliveryNoteOptions"
                      placeholder="Shown on Delivery Challan print (e.g. Material sent for Micronisation on Job Work basis.)"
                      value={formData.deliveryNotes || ''}
                      onChange={e => {
                        const val = e.target.value;
                        const singleProd = receivedProducts[0]?.name;
                        setFormData(prev => ({
                          ...prev,
                          deliveryNotes: val,
                          productDeliveryNotes: singleProd ? { ...(prev.productDeliveryNotes || {}), [singleProd]: val } : (prev.productDeliveryNotes || {})
                        }));
                      }}
                    />
                  </div>
                )}
              </div>
              </div>

              <datalist id="psdReqOptions">
                {(data.psdRequirements || []).map((r, idx) => (
                  <option key={idx} value={r} />
                ))}
                {!(data.psdRequirements || []).some((r) => String(r).trim().toUpperCase() === 'N/A') && (
                  <option value="N/A" />
                )}
              </datalist>
              <datalist id="dcDeliveryNoteOptions">
                {(data.dcDeliveryNotes || []).map((n, idx) => (
                  <option key={idx} value={n} />
                ))}
              </datalist>
              <datalist id="mr-charge-note-options">
                {CHARGE_NOTE_SUGGESTIONS.map((opt) => (
                  <option key={opt} value={opt} />
                ))}
              </datalist>

              {formData.partyId && (
                <div className="erp-section-card">
                  <div className="erp-section-header">
                    <span className="erp-section-pill">
                      <Layers size={14} /> 2. Products, Batches &amp; Charges ({receivedProducts.length})
                    </span>
                  </div>
                  <div style={{ marginBottom: '0.75rem' }}>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                      Choose a product first. The micron size list opens after that product is selected.
                    </div>
                  </div>

                  {receivedProducts.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                      {receivedProducts.map((prod, pIdx) => {
                        const slotMicron = prod.micron || prod.psdReq || '';
                        const settings = getProductSettings(formData, selectedPartyObj, prod.name, slotMicron);
                        const productBatchEntries = formData.batches
                          .map((batch, idx) => ({ batch, idx }))
                          .filter(({ batch }) => batchMatchesSlot(batch, prod.name, slotMicron));
                        const productDrums = productBatchEntries.reduce((sum, { batch }) => sum + (parseInt(batch.drums) || 0), 0);
                        const productQty = productBatchEntries.reduce((sum, { batch }) => sum + (parseFloat(batch.qty) || 0), 0);
                        const patchSlot = (updater) => patchProductSettings(prod.name, updater, slotMicron);

                        return (
                          <div key={prod.key || `${prod.name}::${slotMicron}::${pIdx}`} style={{ border: '1px solid var(--border-color)', borderRadius: '10px', background: 'var(--bg-card)', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', padding: '0.7rem 0.9rem', background: 'rgba(155, 98, 196, 0.08)', borderBottom: '1px solid var(--border-color)' }}>
                              <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--accent-primary)', minWidth: 0 }}>
                                {pIdx + 1}. Product: {prod.name}{slotMicron ? ` (${slotMicron})` : ''}
                              </div>
                              <button
                                type="button"
                                style={{ background: 'transparent', border: 'none', color: 'rgba(239, 68, 68, 0.95)', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 600, padding: 0, flexShrink: 0 }}
                                onClick={() => {
                                  const label = slotMicron ? `${prod.name} (${slotMicron})` : prod.name;
                                  if (!window.confirm(`Remove all batches for "${label}" from this receipt?`)) return;
                                  const removeKey = productSlotKey(prod.name, slotMicron);
                                  setFormData(prev => {
                                    const nextSettings = { ...(prev.productSettings || {}) };
                                    if (removeKey && nextSettings[removeKey]) delete nextSettings[removeKey];
                                    return {
                                      ...prev,
                                      productSettings: nextSettings,
                                      batches: prev.batches.filter(
                                        (b) => b.isEmptyDrums || !batchMatchesSlot(b, prod.name, slotMicron)
                                      )
                                    };
                                  });
                                }}
                              >
                                Remove
                              </button>
                            </div>

                            <div style={{ padding: '0.9rem 1.1rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                              <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>
                                Cleaning ₹{settings.rates?.cleaning ?? prod.charges?.cleaning ?? 0} · Processing ₹{settings.rates?.processing ?? prod.charges?.processing ?? 0} · Filter Bag ₹{settings.rates?.filterBag ?? prod.charges?.filterBag ?? 0}
                              </p>
                              {(() => {
                                const masterProduct = findPartyProdConfig(selectedPartyObj, prod.name, slotMicron);
                                const masterNotes = chargeNotesFromProduct(masterProduct);
                                const rows = Object.entries(masterNotes)
                                  .filter(([key, text]) => String(text || '').trim() && key !== 'sleeving' && key !== 'psdReportDry' && key !== 'psdReportWet')
                                  .map(([key, text]) => ({
                                    key,
                                    label: CHARGE_NOTE_LABELS[key] || key,
                                    text: String(text).trim()
                                  }));
                                if (productQty > 500) return null;
                                if (!rows.length && !String(masterProduct?.psdNote || '').trim() && !String(masterProduct?.specialNote || '').trim()) return null;
                                return (
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', fontSize: '0.8rem' }}>
                                    {String(masterProduct?.psdNote || '').trim() ? <div><strong>PSD Note:</strong> {masterProduct.psdNote}</div> : null}
                                    {String(masterProduct?.specialNote || '').trim() ? <div><strong>Special Note:</strong> {masterProduct.specialNote}</div> : null}
                                    {rows.map((row) => (
                                      <div key={row.key}><strong>{row.label}:</strong> {row.text}</div>
                                    ))}
                                  </div>
                                );
                              })()}
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem' }}>
                              <div>
                                <label>Nick Name</label>
                                <input type="text" className="input-field" value={settings.nickName || ''} onChange={e => patchSlot(s => ({ ...s, nickName: e.target.value }))} />
                              </div>
                              <div>
                                <label>Micron Size</label>
                                <SearchableSelect
                                  allowCustom
                                  className="input-field"
                                  value={settings.micronSize || prod.psdReq || ''}
                                  onChange={(e) => handleProductMicronSizeChange(prod.name, e.target.value, slotMicron)}
                                  placeholder="Type or select micron size"
                                  remember={false}
                                >
                                  <option value="">Select micron size…</option>
                                  {micronsForProduct(prod.name).map((r) => (
                                    <option key={r} value={r}>{r}</option>
                                  ))}
                                </SearchableSelect>
                              </div>
                              <div>
                                <label>Processing Charges (₹)</label>
                                <MoneyDecimalInput
                                  allowEmpty
                                  value={settings.rates?.processing}
                                  onChange={(nextRate) => patchSlot(s => ({
                                    ...s,
                                    rates: { ...s.rates, processing: nextRate },
                                    charges: { ...s.charges, processing: parseFloat(nextRate) > 0 ? true : s.charges.processing }
                                  }))}
                                  placeholder="0"
                                />
                                {productQty > 500 ? null : (
                                  <input
                                    type="text"
                                    className="input-field"
                                    list="mr-charge-note-options"
                                    placeholder="Note e.g. Nil if Qty is more than 500kg"
                                    value={String(settings.chargeNotes?.processing || '').trim() || chargeNotesFromProduct(findPartyProdConfig(selectedPartyObj, prod.name, slotMicron)).processing || ''}
                                    onChange={e => patchSlot(s => ({
                                      ...s,
                                      chargeNotes: {
                                        ...chargeNotesFromProduct(findPartyProdConfig(selectedPartyObj, prod.name, slotMicron)),
                                        ...(s.chargeNotes || {}),
                                        processing: e.target.value
                                      }
                                    }))}
                                    style={{ marginTop: '0.35rem', padding: '0.3rem 0.4rem', fontSize: '0.75rem' }}
                                  />
                                )}
                              </div>
                              <div>
                                <label>Quantity</label>
                                <div style={{ position: 'relative' }}>
                                  <QtyDecimalInput
                                    allowEmpty
                                    placeholder="NIL"
                                    value={productQty}
                                    onChange={(v) => handleProductQtyChange(prod.name, v, slotMicron)}
                                    style={{ paddingRight: '2.5rem' }}
                                  />
                                  <span style={{ position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)', fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600, pointerEvents: 'none' }}>Kg</span>
                                </div>
                              </div>
                              <div>
                                <label>Material Declared Value (₹)</label>
                                <MoneyDecimalInput
                                  allowEmpty
                                  placeholder="Editable"
                                  value={settings.value}
                                  onChange={(nextVal) => {
                                    setFormData((prev) => {
                                      const current = getProductSettings(prev, selectedPartyObj, prod.name, slotMicron);
                                      const key = productSlotKey(prod.name, slotMicron) || prod.name;
                                      const productSettings = {
                                        ...(prev.productSettings || {}),
                                        [key]: { ...current, value: nextVal, micronSize: slotMicron || current.micronSize }
                                      };
                                      return {
                                        ...prev,
                                        productSettings,
                                        value: sumDeclaredValues(productSettings) || ''
                                      };
                                    });
                                  }}
                                />
                              </div>
                              </div>

                              {productQty > 500 ? null : (() => {
                                const masterProduct = findPartyProdConfig(selectedPartyObj, prod.name, slotMicron);
                                const masterNotes = chargeNotesFromProduct(masterProduct);
                                const savedNotes = settings.chargeNotes || {};
                                const chargeNoteRows = CHARGE_ITEMS.map((item) => {
                                  const saved = String(savedNotes[item.key] || '').trim();
                                  const master = String(masterNotes[item.key] || '').trim();
                                  const text = saved || master || (productQty > 0 ? '' : 'Nil');
                                  return { key: item.key, label: parseChargeMeta(item.label).name || item.label, text };
                                });
                                const productNote = String(settings.productNote ?? masterProduct?.notes ?? prod.notes ?? '').trim();
                                return (
                                  <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                                    <div style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--accent-primary)' }}>Notes below this product</div>
                                    {String(masterProduct?.psdNote || prod.psdNote || '').trim() ? (
                                      <div><strong>PSD Note:</strong> {masterProduct?.psdNote || prod.psdNote}</div>
                                    ) : null}
                                    {String(masterProduct?.specialNote || prod.specialNote || '').trim() ? (
                                      <div><strong>Special Note:</strong> {masterProduct?.specialNote || prod.specialNote}</div>
                                    ) : null}
                                    <div>
                                      <label style={{ fontSize: '0.75rem' }}>Notes</label>
                                      <input
                                        type="text"
                                        className="input-field"
                                        list="mr-charge-note-options"
                                        placeholder="(Notes)"
                                        value={productNote}
                                        onChange={(e) => patchSlot((s) => ({ ...s, productNote: e.target.value }))}
                                      />
                                    </div>
                                    {chargeNoteRows.map((row) => (
                                      <div key={row.key}>
                                        <label style={{ fontSize: '0.75rem' }}>{row.label} note</label>
                                        <input
                                          type="text"
                                          className="input-field"
                                          list="mr-charge-note-options"
                                          value={row.text}
                                          onChange={(e) => patchSlot((s) => ({
                                            ...s,
                                            chargeNotes: {
                                              ...masterNotes,
                                              ...(s.chargeNotes || {}),
                                              [row.key]: e.target.value
                                            }
                                          }))}
                                        />
                                      </div>
                                    ))}
                                  </div>
                                );
                              })()}

                    <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '0.75rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                        <label style={{ margin: 0, color: 'var(--accent-primary)', fontSize: '0.85rem', fontWeight: 600 }}>Manual Custom Charges</label>
                        <button type="button" className="btn" style={{ padding: '0.25rem 0.75rem', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }} onClick={() => patchSlot(s => ({ ...s, customCharges: [...(s.customCharges || []), { id: Date.now() + Math.random(), name: '', hsn: '', rate: '', qty: '', checked: true }] }))}>
                          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg> Add Row
                        </button>
                      </div>
                      {(settings.customCharges || []).map((charge, cIdx) => (
                        <div key={charge.id || cIdx} style={{ display: 'grid', gridTemplateColumns: 'auto minmax(140px, 1.4fr) minmax(70px, 0.6fr) 110px 110px minmax(120px, 1fr) 28px', gap: '0.4rem', marginBottom: '0.5rem', alignItems: 'center' }}>
                          <input type="checkbox" checked={charge.checked !== false} onChange={e => patchSlot(s => {
                            const newC = [...(s.customCharges || [])];
                            newC[cIdx] = { ...newC[cIdx], checked: e.target.checked };
                            return { ...s, customCharges: newC };
                          })} style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: 'var(--accent-primary)' }} />
                          <input type="text" className="input-field" placeholder="Description" value={charge.name} onChange={e => patchSlot(s => {
                            const newC = [...(s.customCharges || [])];
                            newC[cIdx] = { ...newC[cIdx], name: e.target.value };
                            return { ...s, customCharges: newC };
                          })} />
                          <input type="text" className="input-field" placeholder="HSN" value={charge.hsn} onChange={e => patchSlot(s => {
                            const newC = [...(s.customCharges || [])];
                            newC[cIdx] = { ...newC[cIdx], hsn: e.target.value };
                            return { ...s, customCharges: newC };
                          })} />
                          <QtyDecimalInput allowEmpty className="input-field" placeholder="NIL" value={charge.qty} onChange={(v) => patchSlot(s => {
                            const newC = [...(s.customCharges || [])];
                            newC[cIdx] = { ...newC[cIdx], qty: v };
                            return { ...s, customCharges: newC };
                          })} />
                          <MoneyDecimalInput allowEmpty className="input-field" placeholder="Rate" value={charge.rate} onChange={(v) => patchSlot(s => {
                            const newC = [...(s.customCharges || [])];
                            newC[cIdx] = { ...newC[cIdx], rate: v };
                            return { ...s, customCharges: newC };
                          })} />
                          <input type="text" className="input-field" list="mr-charge-note-options" placeholder="Note" value={charge.note || ''} onChange={e => patchSlot(s => {
                            const newC = [...(s.customCharges || [])];
                            newC[cIdx] = { ...newC[cIdx], note: e.target.value };
                            return { ...s, customCharges: newC };
                          })} />
                          <button type="button" style={{ background: 'transparent', border: 'none', color: 'rgba(239, 68, 68, 0.8)', cursor: 'pointer', padding: '0.25rem', display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => patchSlot(s => ({ ...s, customCharges: (s.customCharges || []).filter((_, i) => i !== cIdx) }))}>
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                          </button>
                        </div>
                      ))}
                      {(settings.customCharges || []).length === 0 && (
                        <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>No manual charges added.</div>
                      )}
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                      <h4 style={{ fontSize: '0.95rem', fontWeight: 600, margin: 0 }}>Batch Details</h4>
                      <button type="button" className="btn btn-primary" style={{ padding: '0.35rem 0.75rem', fontSize: '0.8rem' }} onClick={() => handleAddBatchForProduct(prod.name, slotMicron)}>
                        <Plus size={14} /> Add Batch Row
                      </button>
                    </div>
                    <div style={{ overflowX: 'auto', background: 'var(--glass-bg)', padding: '0.5rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                      <table style={{ width: '100%', minWidth: '820px', borderCollapse: 'collapse', fontSize: '0.85rem', tableLayout: 'auto' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-muted)' }}>
                            <th style={{ padding: '0.5rem', width: '60px' }}>Sr No</th>
                            <th style={{ padding: '0.5rem' }}>Batch Number</th>
                            <th style={{ padding: '0.5rem', width: '120px' }}>No of Drums</th>
                            <th style={{ padding: '0.5rem', width: '150px' }}>Quantity (Kg)</th>
                            <th style={{ padding: '0.5rem' }}>Micron Size</th>
                            <th style={{ padding: '0.5rem', width: '120px' }}>PSD Report</th>
                            <th style={{ padding: '0.5rem', width: '120px' }}>PSD Method</th>
                            <th style={{ padding: '0.5rem', width: '60px' }}>Del</th>
                          </tr>
                        </thead>
                        <tbody>
                          {productBatchEntries.length === 0 ? (
                            <tr>
                              <td colSpan="8" style={{ padding: '1rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                                No batches yet. Click &quot;Add Batch Row&quot; to add batches for Product {pIdx + 1}.
                              </td>
                            </tr>
                          ) : (
                            productBatchEntries.map(({ batch, idx }, rowIdx) => renderProductBatchRow(batch, idx, rowIdx + 1))
                          )}
                        </tbody>
                        {productBatchEntries.length > 0 && (
                          <tfoot>
                            <tr style={{ background: 'var(--glass-bg)', fontWeight: 'bold' }}>
                              <td style={{ padding: '0.5rem' }}>Subtotal</td>
                              <td style={{ padding: '0.5rem' }}>{productBatchEntries.length} batch{productBatchEntries.length !== 1 ? 'es' : ''}</td>
                              <td style={{ padding: '0.5rem' }}>{productDrums} Drums</td>
                              <td style={{ padding: '0.5rem' }}>{formatQty(productQty)} Kg</td>
                              <td colSpan="4"></td>
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '0.75rem', marginTop: '0.75rem', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '0.45rem' }}>
                    <SearchableSelect
                      allowCustom
                      remember={false}
                      className="input-field"
                      style={{ width: '220px', maxWidth: '100%', padding: '0.35rem 0.6rem', fontSize: '0.82rem' }}
                      value={pendingProductName}
                      onCommit={chooseProductToAdd}
                      placeholder="Type or add product"
                    >
                      <option value="">Type or add product</option>
                      {productsAvailableToAdd.map((prod) => (
                        <option key={prod._optionKey} value={prod._optionValue || prod.name}>
                          {prod._optionLabel || prod.name}
                        </option>
                      ))}
                    </SearchableSelect>
                    {pendingProductName ? (
                      <SearchableSelect
                        allowCustom
                        className="input-field"
                        style={{ width: '220px', maxWidth: '100%', padding: '0.35rem 0.6rem', fontSize: '0.82rem' }}
                        value={pendingMicronSize}
                        onCommit={confirmProductMicron}
                        placeholder="Type or select micron size"
                        remember={false}
                      >
                        <option value="">Type or select micron size</option>
                        {micronsForProduct(pendingProductName).map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </SearchableSelect>
                    ) : null}
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ padding: '0.45rem 0.85rem', fontSize: '0.8rem', alignSelf: 'flex-end' }}
                      disabled={receivedProducts.length === 0}
                      onClick={handleRemoveAllReceivedProducts}
                    >
                      Remove All
                    </button>
                  </div>

                  {receivedProducts.length > 0 && (
                    <div style={{ marginTop: '1.25rem', border: '1px solid var(--border-color)', borderRadius: '10px', overflow: 'hidden', background: 'var(--bg-card)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.7rem 1rem', background: 'rgba(155, 98, 196, 0.08)', borderBottom: '1px solid var(--border-color)' }}>
                        <FileText size={16} color="var(--accent-primary)" />
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>Applicable Charges (Common for All Products except Processing)</div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>The note column shows the print note saved on that product in master data. A product with no note stays blank.</div>
                        </div>
                      </div>
                      <div style={{ padding: '0.85rem' }}>
                        {renderCommonChargeTable(COMMON_CHARGE_ITEMS, 1)}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {formData.partyId && (
                <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1.5rem', marginBottom: '1.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <h3 style={{ fontSize: '1.1rem', fontWeight: 600, margin: 0 }}>Empty Drums (All Products)</h3>
                    <button type="button" className="btn btn-secondary" style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }} onClick={handleAddEmptyDrumsRow}>
                      + Add Empty Drums Row
                    </button>
                  </div>
                  {formData.batches.filter(b => b.isEmptyDrums).length === 0 ? (
                    <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>No empty drum rows added.</p>
                  ) : (
                    <div style={{ overflowX: 'auto', background: 'var(--input-bg)', padding: '0.5rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-muted)' }}>
                            <th style={{ padding: '0.5rem' }}>Batch</th>
                            <th style={{ padding: '0.5rem' }}>Drums</th>
                            <th style={{ padding: '0.5rem' }}>Del</th>
                          </tr>
                        </thead>
                        <tbody>
                          {formData.batches.map((batch, idx) => batch.isEmptyDrums ? (
                            <tr key={idx}>
                              <td style={{ padding: '0.5rem' }}>{batch.batchNo}</td>
                              <td style={{ padding: '0.5rem' }}>
                                <input type="number" className="input-field" style={{ padding: '0.3rem', width: '80px' }} min="1" value={batch.drums} onChange={e => handleBatchCellChange(idx, 'drums', parseInt(e.target.value) || 0)} />
                              </td>
                              <td style={{ padding: '0.5rem' }}>
                                <button type="button" style={{ background: 'transparent', border: 'none', color: 'rgba(239, 68, 68, 0.6)', cursor: 'pointer' }} onClick={() => handleRemoveBatchRow(idx)}><Trash2 size={14} /></button>
                              </td>
                            </tr>
                          ) : null)}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {formData.partyId && partyProducts.length > 0 && (
                <div style={{ padding: '0.85rem 1rem', background: '#f5f3ff', borderRadius: '10px', border: '1px solid #ddd6fe', marginBottom: '0.9rem', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                  <span style={{ fontWeight: 700, color: '#5b1c85' }}>Receipt Grand Total</span>
                  <span style={{ fontWeight: 700, color: '#3b0764' }}>{activeProductCount} Product{activeProductCount !== 1 ? 's' : ''} · {activeBatchCount} Active Batch{activeBatchCount !== 1 ? 'es' : ''} · {formData.totalDrums || 0} Drums · {formatQty(formData.totalQty)} Kg</span>
                </div>
              )}

              <div className="erp-form-actions">
                <button type="button" className="btn" onClick={closeReceiptModal}>Cancel</button>
                <SaveDraftButton
                  module="materialReceipts"
                  title={formData.partyName || formData.receiptNo || 'Material Receipt'}
                  payload={formData}
                  draftId={draftId}
                  sourceId={isEditing || ''}
                  onSaved={(saved) => { setDraftId(saved?.id || null); closeReceiptModal(); }}
                />
                <button type="submit" className="btn erp-primary-btn" disabled={!formData.batches.some(b => !b.isEmptyDrums && b.productName)}>{isEditing ? 'Apply Updates' : 'Confirm & Save'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default MaterialReceipt;

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { Eye, Plus, Trash2, Edit2, GripVertical, Copy } from 'lucide-react';
import { nextAvailableDocNumber } from '../utils/numbering';
import { viewPDF } from '../utils/pdfExport';
import DocDownloadButtons from '../components/DocDownloadButtons';
import ExportButton from '../components/ExportButton';
import { formatDate, newestFirst } from '../utils/dateUtils';
import { useIsStaff } from '../hooks/useIsStaff';
import SearchableSelect from '../components/SearchableSelect';
import ListFilterBar, { uniqueSortedOptions } from '../components/ListFilterBar';
import StatusTabBar, { DocStatusPill } from '../components/StatusTabBar';
import DateField from '../components/DateField';
import {
  RATE_UNIT_OPTIONS,
  emptyRateUnits,
  mergeRateUnits,
  defaultRateUnit,
  formatQuotedRate
} from '../utils/quotationRates';
import { parseChargeFieldValue } from '../utils/documentCharges';
import QtyDecimalInput, { MoneyDecimalInput } from '../components/QtyDecimalInput';
import { MASTER_CHARGE_DEFS } from '../utils/masterCharges';
import ChargeNoteInput, { collectChargeNoteTexts, rememberQuotePrintNotes } from '../components/ChargeNoteInput';
import {
  isMandatoryMainCharge,
  lockMandatoryChargeSection,
  sortChargesByPriority
} from '../utils/chargePriority';

const defaultValidityDate = () => {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return d.toISOString().split('T')[0];
};

const formatValidityLabel = (isoDate) => {
  if (!isoDate) return '';
  const [y, m, day] = isoDate.split('-');
  return `${day}/${m}/${y}`;
};

const syncValidityInTerms = (terms, isoDate) => {
  const label = formatValidityLabel(isoDate);
  if (!label) return terms || '';
  if (/Validity:\s*[^\n]*/i.test(terms || '')) {
    return (terms || '').replace(/Validity:\s*[^\n]*/i, `Validity: ${label}`);
  }
  return `${terms || ''}\nValidity: ${label}`.trim();
};

const MAIN_CHARGES = [
  { key: 'cleaning', label: 'Minimum Cleaning Charges (998842)', isQtyRate: true },
  { key: 'processing', label: 'Processing Charges (998842)', isQtyRate: true }
];

const OPTIONAL_SERVICE_CHARGES = [
  { key: 'filterBag', label: 'Filter Bag Charges (591190)', isQtyRate: false },
  { key: 'fiberDrum', label: 'Fiber Drum (7310)', isQtyRate: false },
  { key: 'transportation', label: 'Transportation (996511)', isQtyRate: false },
  { key: 'hdpeDrum', label: 'HDPE Drum (39233090)', isQtyRate: false },
  { key: 'batchChangeover', label: 'Batch Changeover (998842)', isQtyRate: false }
];

const ALL_CHARGE_DEFS = [...MAIN_CHARGES, ...OPTIONAL_SERVICE_CHARGES];
const ALL_CHARGE_KEYS = ALL_CHARGE_DEFS.map((item) => item.key);

const defaultChargeSection = (key) => {
  if (isMandatoryMainCharge(key)) return 'main';
  return MAIN_CHARGES.some((item) => item.key === key) ? 'main' : 'optional';
};

const getChargeSection = (chargeSection, key) => {
  if (isMandatoryMainCharge(key)) return 'main';
  return chargeSection?.[key] || defaultChargeSection(key);
};

const customDefsOf = (form) =>
  (Array.isArray(form?.customChargeDefs) ? form.customChargeDefs : [])
    .filter((def) => def?.key && String(def.label || '').trim() && !/sleeving\s*charges?/i.test(def.label))
    .map((def) => ({ key: def.key, label: String(def.label).trim(), isQtyRate: false, section: def.section === 'main' ? 'main' : 'optional', custom: true }));

const chargeDefsOf = (form) => [...ALL_CHARGE_DEFS, ...customDefsOf(form)];

const sectionOfDef = (chargeSection, item) => {
  if (isMandatoryMainCharge(item?.key)) return 'main';
  return chargeSection?.[item.key] || item.section || defaultChargeSection(item.key);
};

const mergeChargeDefs = (catalog = [], own = []) => {
  const byKey = new Map();
  [...(own || []), ...(catalog || [])].forEach((def) => {
    if (def?.key && !byKey.has(def.key)) byKey.set(def.key, def);
  });
  return [...byKey.values()];
};

/** Same blocks as Master Data. Display order comes from chargePriority.js. */
const COMPANY_SECTION_CHARGES = MASTER_CHARGE_DEFS.map((item) => ({
  key: item.key,
  field: item.field,
  label: item.label,
  hint: item.hint,
  header: Boolean(item.header)
}));

const COMPANY_SECTION_KEYS = new Set(COMPANY_SECTION_CHARGES.map((item) => item.key));

const emptyChargeNotes = () => Object.fromEntries(
  [...new Set([...ALL_CHARGE_KEYS, ...COMPANY_SECTION_CHARGES.map((item) => item.key), 'psdReport'])].map((key) => [key, ''])
);

const RateUnitSelect = ({ chargeKey, value, onChange }) => (
  <SearchableSelect
    allowCustom
    className="input-field"
    style={{ padding: '0.25rem 0.35rem', width: '96px', fontSize: '0.75rem' }}
    value={value ?? defaultRateUnit(chargeKey)}
    onChange={(e) => onChange(chargeKey, e.target.value)}
    placeholder="Type unit"
    memoryKey="quote-rate-unit"
    title="Printed after the rate (e.g. /Each, / Kg, /No)"
  >
    {RATE_UNIT_OPTIONS.map((opt) => (
      <option key={opt.value || 'amount'} value={opt.value}>{opt.label === 'Amount only' ? '—' : opt.label}</option>
    ))}
  </SearchableSelect>
);

/** Quotation only: nothing selected until the user checks a charge. */
const DEFAULT_CHARGES = {
  cleaning: false, filterBag: false, processing: false, sieving: false,
  psdReport: false, psdReportDry: false, psdReportWet: false,
  liner: false, courier: false,
  fiberDrum: false,
  transportation: false, hdpeDrum: false, batchChangeover: false
};

const DEFAULT_RATES = {
  cleaning: 0, filterBag: 0, processing: 0, sieving: 0,
  psdReport: 0, psdReportDry: 0, psdReportWet: 0,
  liner: 0, courier: 0,
  fiberDrum: 0, transportation: 0, hdpeDrum: 0, batchChangeover: 0
};

const masterCharge = (products, key) => {
  const filled = (products || []).find((prod) => {
    const amount = parseFloat(prod?.charges?.[key]);
    return Number.isFinite(amount) && amount !== 0;
  });
  if (filled) return filled.charges[key];
  const fallback = parseFloat(products?.[0]?.charges?.[key]);
  return Number.isFinite(fallback) ? products[0].charges[key] : 0;
};

const ratesFromMaster = (products = []) => {
  const cleaning = masterCharge(products, 'cleaning');
  return {
    minimum: cleaning,
    filterBag: masterCharge(products, 'filterBag'),
    sieving: masterCharge(products, 'sieving'),
    processing: masterCharge(products, 'processing'),
    cleaning
  };
};

const OPTIONAL_MASTER_RATE_KEYS = COMPANY_SECTION_CHARGES
  .map((item) => item.key)
  .filter((key) => !isMandatoryMainCharge(key));

const optionalRatesFromMaster = (products = []) => Object.fromEntries(
  OPTIONAL_MASTER_RATE_KEYS.map((key) => [key, masterCharge(products, key)])
);

const chargeNumber = (value) => {
  const amount = parseFloat(value);
  return Number.isFinite(amount) ? amount : 0;
};

const isSleevingChargeText = (value) => /sleeving\s*charges?/i.test(String(value || ''));

/** Saved Sleeving Charges become the Sieving Charge section. */
const migrateSleevingCharge = (data = {}) => {
  const defaultRates = { ...(data.defaultRates || {}) };
  const rates = { ...(data.rates || {}) };
  const chargeNotes = { ...(data.chargeNotes || {}) };
  const chargeSection = { ...(data.chargeSection || {}) };
  const charges = { ...(data.charges || {}) };
  if (!chargeNumber(defaultRates.sieving) && chargeNumber(defaultRates.other)) {
    defaultRates.sieving = defaultRates.other;
  }
  if (!chargeNumber(rates.sieving) && chargeNumber(rates.other)) {
    rates.sieving = rates.other;
  }
  if (!String(chargeNotes.sieving || '').trim() && String(chargeNotes.other || '').trim()) {
    chargeNotes.sieving = chargeNotes.other;
  }
  if (!chargeSection.sieving && chargeSection.other) chargeSection.sieving = chargeSection.other;
  if (charges.other) charges.sieving = true;
  delete defaultRates.other;
  delete rates.other;
  delete chargeNotes.other;
  delete chargeSection.other;
  delete charges.other;
  const dropSleevingRows = (rows) => (rows || []).filter((row) => !isSleevingChargeText(row?.description));
  const legacyPsdOn = charges.psdReport === true;
  const legacyPsdRate = chargeNumber(rates.psdReport) || chargeNumber(defaultRates.psdReport);
  const legacyPsdNote = String(chargeNotes.psdReport || '').trim();
  const dryHasOwn = charges.psdReportDry === true || chargeNumber(rates.psdReportDry) > 0 || String(chargeNotes.psdReportDry || '').trim();
  const wetHasOwn = charges.psdReportWet === true || chargeNumber(rates.psdReportWet) > 0 || String(chargeNotes.psdReportWet || '').trim();
  if ((legacyPsdOn || legacyPsdRate || legacyPsdNote || chargeSection.psdReport) && !dryHasOwn && !wetHasOwn) {
    if (legacyPsdOn) charges.psdReportDry = true;
    if (legacyPsdRate && !chargeNumber(rates.psdReportDry)) rates.psdReportDry = legacyPsdRate;
    if (legacyPsdNote && !String(chargeNotes.psdReportDry || '').trim()) chargeNotes.psdReportDry = legacyPsdNote;
    if (chargeSection.psdReport === 'main') chargeSection.psdReportDry = 'main';
    charges.psdReport = false;
  }
  return {
    ...data,
    defaultRates,
    rates,
    chargeNotes,
    chargeSection,
    charges,
    mainCharges: dropSleevingRows(data.mainCharges),
    optionalCharges: dropSleevingRows(data.optionalCharges)
  };
};

const getDefaultForm = () => ({
  quotationNo: '',
  date: new Date().toISOString().split('T')[0],
  partyId: '',
  partyName: '',
  partyAddress: '',
  gstNumber: '',
  contactPerson: '',
  contactNumber: '',
  emailId: '',
  subject: 'Quotation for Micronization Services.',
  description: '',
  productName: '',
  qty: '',
  psdRequirement: '',
  charges: { ...DEFAULT_CHARGES },
  rates: { ...DEFAULT_RATES },
  chargeNotes: emptyChargeNotes(),
  chargeSection: {},
  rateUnits: emptyRateUnits(),
  customChargeDefs: [],
  mainCharges: [],
  optionalCharges: [],
  productSettings: {},
  validityDate: defaultValidityDate(),
  terms: 'Tax: GST will charge extra.\nLoss: Loss occurs during Processing is on your account.\nSame Batch: Same materials requirement of micronization separately batch wise of different specification of same materials then change over charge @ Rs. 500/- batch or per specification will be applicable.\nCharges: This is only processing charges, all other charges like Transportation, Insurance, Repacking material charges will be extra.\nPayment: 100% Advance against Proforma Invoice\nValidity: ' + formatValidityLabel(defaultValidityDate()) + '\nNote: If properties of material change then rate will be change and PSD will change then rate will be change.',
  notes: '',
  signatoryName: 'Amit Patel'
});

const formatChargeRateLabel = (item, rate, unit) => {
  if (!(parseFloat(rate) > 0)) return 'NIL';
  return formatQuotedRate(rate, unit ?? defaultRateUnit(item.key));
};

const customChargeRows = (rows = []) =>
  (rows || []).filter((row) => !row.sourceKey && String(row.description || '').trim());

const buildAutoChargeRows = (section, charges, rates, qty, psdRequirement, chargeNotes = {}, chargeSection = {}, rateUnits = {}, defs = ALL_CHARGE_DEFS) => {
  const rows = [];
  sortChargesByPriority(defs).forEach((item) => {
    if (sectionOfDef(chargeSection, item) !== section) return;
    if (!charges?.[item.key]) return;
    const rate = rates?.[item.key] || 0;
    const unit = rateUnits[item.key] ?? defaultRateUnit(item.key);
    if (section === 'main') {
      rows.push({
        description: item.label,
        psdRequirement: item.key === 'processing' ? (psdRequirement || '') : '',
        qty: item.isQtyRate ? (qty === '' || qty == null ? '' : (parseFloat(qty) || 0)) : '',
        rate: rate > 0 ? formatChargeRateLabel(item, rate, unit) : 'NIL',
        dryRate: rate > 0 ? formatChargeRateLabel(item, rate, unit) : 'NIL',
        wetRate: '',
        sourceKey: item.key,
        note: chargeNotes?.[item.key] || ''
      });
    } else {
      rows.push({
        description: item.label,
        qty: item.isQtyRate ? (qty === '' || qty == null ? '' : (parseFloat(qty) || 0)) : '',
        rate: rate > 0 ? formatChargeRateLabel(item, rate, unit) : 'NIL',
        sourceKey: item.key,
        selected: true,
        note: chargeNotes?.[item.key] || ''
      });
    }
  });
  return rows;
};

const rebuildChargeTables = (
  charges,
  rates,
  qty,
  psdRequirement,
  existingOptional = [],
  chargeNotes = {},
  chargeSection = {},
  existingMain = [],
  rateUnits = {},
  defs = ALL_CHARGE_DEFS
) => ({
  mainCharges: [
    ...buildAutoChargeRows('main', charges, rates, qty, psdRequirement, chargeNotes, chargeSection, rateUnits, defs),
    ...customChargeRows(existingMain)
  ],
  optionalCharges: [
    ...buildAutoChargeRows('optional', charges, rates, qty, psdRequirement, chargeNotes, chargeSection, rateUnits, defs),
    ...customChargeRows(existingOptional)
  ]
});

const tablesFromForm = (form, patch = {}) => {
  const next = { ...form, ...patch };
  return rebuildChargeTables(
    next.charges,
    next.rates,
    next.qty,
    next.psdRequirement,
    next.optionalCharges,
    next.chargeNotes,
    next.chargeSection,
    next.mainCharges,
    next.rateUnits,
    chargeDefsOf(next)
  );
};

const inferChargeSection = (saved) => {
  const section = { ...(saved?.chargeSection || {}) };
  (saved?.mainCharges || []).forEach((row) => {
    if (row?.sourceKey && defaultChargeSection(row.sourceKey) === 'optional' && !isMandatoryMainCharge(row.sourceKey)) {
      section[row.sourceKey] = 'main';
    }
  });
  (saved?.optionalCharges || []).forEach((row) => {
    if (row?.sourceKey && defaultChargeSection(row.sourceKey) === 'main' && !isMandatoryMainCharge(row.sourceKey)) {
      section[row.sourceKey] = 'optional';
    }
  });
  return lockMandatoryChargeSection(section);
};

const buildChargesFromPartyProduct = (prodConfig) => {
  const defaultRates = prodConfig?.charges || {};
  // Load rates from party master, but do not auto-select any charge for quotation print.
  return {
    charges: { ...DEFAULT_CHARGES },
    rates: { ...DEFAULT_RATES, ...defaultRates },
    psdRequirement: prodConfig?.psdReq || ''
  };
};

const snapshotCurrentProductSettings = (form) => {
  if (!form.productName) return form.productSettings || {};
  return {
    ...(form.productSettings || {}),
    [form.productName]: {
      qty: form.qty,
      psdRequirement: form.psdRequirement || '',
      charges: { ...form.charges },
      rates: { ...form.rates },
      chargeNotes: { ...emptyChargeNotes(), ...(form.chargeNotes || {}) },
      chargeSection: { ...(form.chargeSection || {}) },
      rateUnits: mergeRateUnits(form.rateUnits),
      mainCharges: JSON.parse(JSON.stringify(form.mainCharges || [])),
      optionalCharges: JSON.parse(JSON.stringify(form.optionalCharges || []))
    }
  };
};

const normQuote = (value) => String(value || '').trim().toLowerCase();

const partyProductMicron = (prod) => String(prod?.psdReq || prod?.psdRequirement || '').trim();

const quoteProductValue = (prod, index) => `${index}:::${String(prod?.name || '').trim()}|||${partyProductMicron(prod)}`;

const quoteProductLabel = (prod) => {
  const name = String(prod?.name || '').trim();
  const micron = partyProductMicron(prod);
  return micron ? `${name} — ${micron}` : name;
};

const findPartyProduct = (products, name, micron = '') => {
  const named = (products || []).filter((prod) => normQuote(prod?.name) === normQuote(name));
  if (!named.length) return null;
  const wanted = normQuote(micron);
  if (!wanted) return named[0];
  return named.find((prod) => normQuote(partyProductMicron(prod)) === wanted) || null;
};

const partyProductFromSelectValue = (products, value) => {
  const raw = String(value || '');
  const sep = raw.indexOf(':::');
  if (sep > -1) {
    const index = Number(raw.slice(0, sep));
    if (Number.isInteger(index) && products?.[index]) return products[index];
  }
  const marker = raw.indexOf('|||');
  if (marker > -1) return findPartyProduct(products, raw.slice(0, marker), raw.slice(marker + 3));
  return findPartyProduct(products, raw, '');
};

const applyProductToQuotation = (baseForm, productName, party, micron = '') => {
  const productSettings = snapshotCurrentProductSettings(baseForm);
  const saved = productSettings[productName];
  const savedMicron = String(saved?.psdRequirement || '').trim();
  const useSaved = Boolean(saved) && (!micron || !savedMicron || normQuote(savedMicron) === normQuote(micron));

  if (useSaved) {
    const charges = { ...DEFAULT_CHARGES, ...saved.charges };
    const rates = { ...DEFAULT_RATES, ...saved.rates };
    const notesFromRows = {};
    [...(saved.mainCharges || []), ...(saved.optionalCharges || [])].forEach((row) => {
      if (row?.sourceKey && row.note) notesFromRows[row.sourceKey] = row.note;
    });
    const partyProduct = findPartyProduct(party?.products, productName, micron || savedMicron);
    const chargeNotes = { ...emptyChargeNotes(), ...(partyProduct?.chargeNotes || {}) };
    Object.entries({ ...(saved.chargeNotes || {}), ...notesFromRows }).forEach(([key, value]) => {
      if (String(value || '').trim()) chargeNotes[key] = value;
    });
    const chargeSection = inferChargeSection(saved);
    const rateUnits = mergeRateUnits({ ...(baseForm.rateUnits || {}), ...(saved.rateUnits || {}) });
    const tables = rebuildChargeTables(
      charges,
      rates,
      saved.qty,
      saved.psdRequirement,
      saved.optionalCharges,
      chargeNotes,
      chargeSection,
      saved.mainCharges,
      rateUnits,
      chargeDefsOf(baseForm)
    );
    return {
      ...baseForm,
      productName,
      productSettings,
      qty: saved.qty ?? '',
      psdRequirement: saved.psdRequirement || '',
      charges,
      rates,
      chargeNotes,
      chargeSection,
      rateUnits,
      mainCharges: tables.mainCharges.length ? tables.mainCharges : (saved.mainCharges || []),
      optionalCharges: tables.optionalCharges.length ? tables.optionalCharges : (saved.optionalCharges || [])
    };
  }

  const prodConfig = findPartyProduct(party?.products, productName, micron);
  const { charges, rates, psdRequirement: partyPsd } = buildChargesFromPartyProduct(prodConfig);
  const psdRequirement = partyProductMicron(prodConfig) || micron || partyPsd;
  const qty = baseForm.productName === productName ? (baseForm.qty ?? '') : '';
  const chargeNotes = { ...emptyChargeNotes(), ...(prodConfig?.chargeNotes || {}) };
  const tables = rebuildChargeTables(charges, rates, qty, psdRequirement, [], chargeNotes, {}, [], emptyRateUnits(), chargeDefsOf(baseForm));
  return {
    ...baseForm,
    productName,
    productSettings,
    qty,
    psdRequirement,
    charges,
    rates,
    chargeNotes,
    chargeSection: {},
    rateUnits: emptyRateUnits(),
    ...tables
  };
};

const quoteHasProduct = (q, productName) => {
  const name = String(productName || '').trim();
  if (!q || !name) return false;
  if (q.productSettings?.[name]) return true;
  return String(q.productName || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .includes(name);
};

const primaryProductName = (q) => {
  const current = String(q?.productName || '').split(',')[0]?.trim();
  if (current) return current;
  return Object.keys(q?.productSettings || {})[0] || '';
};

const quoteListMicron = (q) => {
  const seen = new Set();
  const microns = [];
  const add = (value) => {
    const text = String(value || '').trim();
    const key = text.toLowerCase();
    if (!text || seen.has(key)) return;
    seen.add(key);
    microns.push(text);
  };
  (Array.isArray(q?.quoteLines) ? q.quoteLines : []).forEach((line) => {
    add(line?.psdReq || line?.psdRequirement);
  });
  Object.values(q?.productSettings || {}).forEach((item) => add(item?.psdRequirement));
  add(q?.psdRequirement);
  return microns.join(', ') || '—';
};

const Quotations = () => {
  const { data, setData, updateData, updateItem, deleteItemSoftly, ensureSerialAtLeast, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [draftId, setDraftId] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [statusTab, setStatusTab] = useState('all');
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [pendingEditData, setPendingEditData] = useState(null);
  
  const [formData, setFormData] = useState(getDefaultForm());
  const [dropTarget, setDropTarget] = useState(null);
  const [dragChargeKey, setDragChargeKey] = useState(null);
  const dragChargeKeyRef = useRef(null);
  const [quotePage, setQuotePage] = useState(0);
  const [newCharge, setNewCharge] = useState(null);

  const chargeCatalog = data.settings?.quoteChargeCatalog;

  useEffect(() => {
    if (!isModalOpen) return;
    const catalog = Array.isArray(chargeCatalog) ? chargeCatalog : [];
    setFormData((prev) => {
      const own = prev.customChargeDefs || [];
      const merged = mergeChargeDefs(catalog, own);
      const added = merged.filter((def) => !own.some((item) => item.key === def.key));
      if (!added.length) return prev;
      const rates = { ...(prev.rates || {}) };
      const rateUnits = { ...(prev.rateUnits || {}) };
      added.forEach((def) => {
        if (rates[def.key] == null && def.rate != null) rates[def.key] = def.rate;
        if (rateUnits[def.key] == null && def.unit != null) rateUnits[def.key] = def.unit;
      });
      return { ...prev, customChargeDefs: merged, rates, rateUnits };
    });
  }, [isModalOpen, chargeCatalog]);

  const quotationsList = newestFirst(data.quotations?.filter(q => !q.isDeleted) || []);

  const nextQuoteNumber = (date, excludeId = null) => nextAvailableDocNumber(
    'QTN',
    data.settings?.serials?.QT || 1,
    date,
    data.quotations || [],
    { numberKey: 'quotationNo', excludeId }
  );

  useEffect(() => {
    if (isModalOpen && !formData.id) {
      const { docNo } = nextQuoteNumber(formData.date);
      setFormData(prev => (prev.id ? prev : { ...prev, quotationNo: docNo }));
    }
  }, [isModalOpen, data.settings?.serials?.QT, formData.date, formData.id]);

  const handlePartySelect = (e) => {
    const name = e.target.value || '';
    const party = (data.parties || []).find(p =>
      !p.isDeleted && (p.name || '').trim().toLowerCase() === name.trim().toLowerCase()
    );
    if (party) {
      setFormData(prev => {
        const products = party.products || [];
        const defaults = prev.companyQuoteMode
          ? ratesFromMaster(products)
          : (prev.defaultRates || ratesFromMaster(products));
        const quoteLines = prev.companyQuoteMode
          ? (prev.sameCompanyCopy
            ? (products.length ? products : [{}]).map((prod, index) => ({
              ...blankCompanyLine(prod, defaults),
              id: `ql-${Date.now()}-${index}`
            }))
            : [])
          : prev.quoteLines;
        return {
          ...prev,
          partyId: party.id,
          partyName: party.name,
          partyAddress: party.billAddress || '',
          gstNumber: party.gstinBill || '',
          contactPerson: prev.contactPerson || party.contactPerson || '',
          contactNumber: party.phone1 || party.mobile || prev.contactNumber || '',
          emailId: party.email1 || party.email || prev.emailId || '',
          productName: prev.companyQuoteMode
            ? (quoteLines || []).map((line) => line.name).filter(Boolean).join(', ')
            : '',
          psdRequirement: '',
          productSettings: {},
          chargeNotes: emptyChargeNotes(),
          chargeSection: {},
          defaultRates: prev.companyQuoteMode ? defaults : prev.defaultRates,
          rates: prev.companyQuoteMode
            ? { ...DEFAULT_RATES, ...optionalRatesFromMaster(products) }
            : prev.rates,
          quoteLines
        };
      });
      setQuotePage(0);
      return;
    }
    setFormData(prev => ({
      ...prev,
      partyId: '',
      partyName: name
    }));
  };

  const loadProduct = (productName, baseForm = formData, micron = '') => {
    const party = data.parties.find(p => p.id === baseForm.partyId);
    let next = applyProductToQuotation(baseForm, productName, party, micron);
    // Switching to a product this saved quote did not cover must not overwrite it.
    if (baseForm.id && !quoteHasProduct(baseForm, productName)) {
      const { docNo } = nextQuoteNumber(next.date, baseForm.id);
      const { id, createdAt, ...rest } = next;
      next = { ...rest, quotationNo: docNo };
    }
    setFormData(next);
  };

  const handleProductSelect = (e) => {
    const picked = partyProductFromSelectValue(
      (data.parties || []).find((p) => p.id === formData.partyId)?.products,
      e.target.value
    );
    if (!picked) return;
    loadProduct(picked.name, formData, partyProductMicron(picked));
  };

  const handleSelectProductFromTable = (productName, micron = '') => loadProduct(productName, formData, micron);

  const toggleMaterialCharge = (key) => {
    setFormData(prev => {
      const nextCharges = { ...prev.charges, [key]: !prev.charges[key] };
      return {
        ...prev,
        charges: nextCharges,
        ...tablesFromForm(prev, { charges: nextCharges })
      };
    });
  };

  const handleMaterialRateChange = (key, val) => {
    setFormData(prev => {
      const nextRates = { ...prev.rates, [key]: parseChargeFieldValue(val) };
      return {
        ...prev,
        rates: nextRates,
        ...tablesFromForm(prev, { rates: nextRates })
      };
    });
  };

  const handleRateUnitChange = (key, val) => {
    setFormData(prev => {
      const nextUnits = { ...emptyRateUnits(), ...(prev.rateUnits || {}), [key]: val };
      return {
        ...prev,
        rateUnits: nextUnits,
        ...tablesFromForm(prev, { rateUnits: nextUnits })
      };
    });
  };

  const handleChargeNoteChange = (key, val) => {
    setFormData(prev => {
      const chargeNotes = { ...emptyChargeNotes(), ...(prev.chargeNotes || {}), [key]: val };
      return {
        ...prev,
        chargeNotes,
        ...tablesFromForm(prev, { chargeNotes })
      };
    });
  };

  const handleQtyChange = (val) => {
    setFormData(prev => ({
      ...prev,
      qty: val,
      ...tablesFromForm(prev, { qty: val })
    }));
  };

  const quotationPrintData = (q) => {
    const editingThis = isModalOpen && formData && (!q?.id || !formData.id || q.id === formData.id);
    const source = editingThis ? { ...formData, ...tablesFromForm(formData) } : q;
    return source;
  };

  const previewQuotation = (q) => viewPDF('QUOTATION', quotationPrintData(q));

  const selectedParty = data.parties.find(p => p.id === formData.partyId);
  const partyProducts = selectedParty?.products || [];
  /** Same as Material Receipt: only microns configured on that party product. */
  const micronsForProduct = (productName) => {
    const seen = new Set();
    const microns = [];
    (partyProducts || []).forEach((prod) => {
      if (normQuote(prod?.name) !== normQuote(productName)) return;
      const micron = partyProductMicron(prod);
      if (!micron || seen.has(normQuote(micron))) return;
      seen.add(normQuote(micron));
      microns.push(micron);
    });
    return microns;
  };
  const quoteLines = formData.quoteLines || [];
  const quotePageSize = 6;
  const quotePageCount = Math.max(1, Math.ceil(quoteLines.length / quotePageSize));
  const safeQuotePage = Math.min(quotePage, quotePageCount - 1);
  const visibleQuoteLines = quoteLines.slice(safeQuotePage * quotePageSize, safeQuotePage * quotePageSize + quotePageSize);
  const partyProductsAvailableForLine = (lineId) => {
    const used = new Set(
      (quoteLines || [])
        .filter((line) => line.id !== lineId && String(line.name || '').trim())
        .map((line) => `${normQuote(line.name)}|||${normQuote(line.psdReq)}`)
    );
    return partyProducts.filter((prod) => !used.has(`${normQuote(prod.name)}|||${normQuote(partyProductMicron(prod))}`));
  };

  const patchCompanyQuote = (updater) => {
    setFormData((prev) => {
      const next = updater(prev);
      const lines = next.quoteLines || prev.quoteLines || [];
      return {
        ...prev,
        ...next,
        productName: lines.map((line) => line.name).filter(Boolean).join(', ')
      };
    });
  };

  const setDefaultCharge = (key, value) => {
    patchCompanyQuote((prev) => {
      const previous = prev.defaultRates?.[key];
      const defaultRates = { ...(prev.defaultRates || {}), [key]: value };
      // Minimum and cleaning are the same charge — keep both fields aligned.
      if (key === 'minimum' || key === 'cleaning') {
        defaultRates.minimum = value;
        defaultRates.cleaning = value;
      }
      const column = (key === 'minimum' || key === 'cleaning') ? 'cleaning' : key;
      if (!column || column === 'other') return { defaultRates };
      const quoteLinesNext = (prev.quoteLines || []).map((line) => {
        const current = line.rates?.[column];
        if (current === '' || current == null || String(current) === String(previous ?? '')) {
          return { ...line, rates: { ...(line.rates || {}), [column]: value } };
        }
        return line;
      });
      return { defaultRates, quoteLines: quoteLinesNext };
    });
  };

  const setQuoteLineField = (id, field, value) => {
    patchCompanyQuote((prev) => ({
      quoteLines: (prev.quoteLines || []).map((line) => {
        if (line.id !== id) return line;
        if (field.startsWith('rate.')) {
          const rateKey = field.slice(5);
          return { ...line, rates: { ...(line.rates || {}), [rateKey]: value } };
        }
        return { ...line, [field]: value };
      })
    }));
  };

  const addCompanyProduct = () => {
    patchCompanyQuote((prev) => {
      const defaults = prev.defaultRates || {};
      const line = blankCompanyLine({}, defaults);
      const quoteLinesNext = [...(prev.quoteLines || []), line];
      setQuotePage(Math.floor((quoteLinesNext.length - 1) / quotePageSize));
      return { quoteLines: quoteLinesNext };
    });
  };

  const removeCompanyProduct = (id) => {
    patchCompanyQuote((prev) => ({
      quoteLines: (prev.quoteLines || []).filter((line) => line.id !== id)
    }));
  };

  const handleSubmit = (e, statusOverride) => {
    e.preventDefault();
    const currentProduct = String(formData.productName || '').trim();
    const synced = tablesFromForm(formData);
    const currentSettings = currentProduct
      ? {
          qty: formData.qty,
          psdRequirement: formData.psdRequirement || '',
          charges: { ...formData.charges },
          rates: { ...formData.rates },
          chargeNotes: { ...emptyChargeNotes(), ...(formData.chargeNotes || {}) },
          chargeSection: { ...(formData.chargeSection || {}) },
                rateUnits: mergeRateUnits(formData.rateUnits),
          mainCharges: synced.mainCharges,
          optionalCharges: synced.optionalCharges
        }
      : null;
    const productSettings = {
      ...(formData.productSettings || {}),
      ...(currentProduct ? { [currentProduct]: currentSettings } : {})
    };
    let payload = {
      ...formData,
      ...synced,
      productSettings,
      productName: currentProduct
    };
    if (formData.companyQuoteMode) {
      const lines = (formData.quoteLines || []).filter((line) => String(line.name || '').trim());
      const companySettings = {};
      lines.forEach((line) => {
        companySettings[line.name] = {
          qty: '',
          psdRequirement: line.psdReq || '',
          charges: { ...DEFAULT_CHARGES, cleaning: true, filterBag: true, processing: true },
          rates: { ...DEFAULT_RATES, ...(line.rates || {}) },
          chargeNotes: emptyChargeNotes(),
          chargeSection: {},
          rateUnits: mergeRateUnits(formData.rateUnits),
          mainCharges: [],
          optionalCharges: []
        };
      });
      const first = lines[0] || {};
      payload = {
        ...payload,
        status: statusOverride || 'generated',
        quoteLines: lines,
        defaultRates: { ...(formData.defaultRates || {}) },
        productSettings: companySettings,
        productName: lines.map((line) => line.name).join(', '),
        psdRequirement: first.psdReq || '',
        rates: { ...DEFAULT_RATES, ...(formData.rates || {}), ...(first.rates || {}) }
      };
    }

    payload = {
      ...payload,
      chargeSection: lockMandatoryChargeSection(payload.chargeSection)
    };

    if (formData.id) {
      if (!saveLockedEdit('quotations', formData.id, payload, { moduleLabel: 'Quotation', label: payload.quotationNo || formData.quotationNo, path: '/quotations' })) return;
    } else {
      const usedNos = new Set((data.quotations || []).map((q) => q.quotationNo).filter(Boolean));
      const { docNo, nextSerial } = nextQuoteNumber(payload.date);
      const quotationNo = payload.quotationNo && !usedNos.has(payload.quotationNo)
        ? payload.quotationNo
        : docNo;
      updateData('quotations', {
        ...payload,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        quotationNo,
        createdAt: new Date().toISOString()
      });
      ensureSerialAtLeast('QT', nextSerial);
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    rememberQuotePrintNotes(setData, collectChargeNoteTexts(payload));
    const usedCustom = customDefsOf(formData).filter((def) => formData.charges?.[def.key]);
    if (usedCustom.length) {
      saveChargeCatalog((list) => list.map((def) => {
        if (!usedCustom.some((item) => item.key === def.key)) return def;
        return { ...def, rate: formData.rates?.[def.key] ?? def.rate, unit: formData.rateUnits?.[def.key] ?? def.unit };
      }));
    }
    closeQuotationModal();
  };

  const openQuotationForm = (data) => {
    const migrated = migrateSleevingCharge(data);
    setFormData({
      ...migrated,
      chargeSection: lockMandatoryChargeSection(migrated.chargeSection)
    });
    setIsModalOpen(true);
  };

  const closeQuotationModal = () => {
    setDraftId(null);
    setIsModalOpen(false);
    setProductPickerOpen(false);
    setPendingEditData(null);
    setNewCharge(null);
  };

  const handleEdit = (q) => {
    if (!guardEdit({ moduleKey: 'quotations', moduleLabel: 'Quotation', record: q, label: q?.quotationNo, path: '/quotations' })) return;
    setDraftId(null);
    const party = data.parties.find(p => p.id === q.partyId);
    const baseForm = {
      ...getDefaultForm(),
      ...q,
      charges: { ...DEFAULT_CHARGES, ...(q.charges || {}) },
      rates: { ...DEFAULT_RATES, ...(q.rates || {}) },
      chargeNotes: { ...emptyChargeNotes(), ...(q.chargeNotes || {}) },
      chargeSection: inferChargeSection(q),
      rateUnits: mergeRateUnits(q.rateUnits),
      productSettings: { ...(q.productSettings || {}) }
    };

    if (q.companyQuoteMode) {
      openQuotationForm({
        ...baseForm,
        companyQuoteMode: true,
        quoteLines: Array.isArray(q.quoteLines) ? q.quoteLines : []
      });
      return;
    }

    if (q.productName && !baseForm.productSettings[q.productName?.split(',')[0]?.trim()]) {
      const firstProduct = q.productName.split(',')[0]?.trim();
      if (firstProduct) {
        baseForm.productSettings[firstProduct] = {
          qty: q.qty,
          psdRequirement: q.psdRequirement || '',
          charges: baseForm.charges,
          rates: baseForm.rates,
          chargeNotes: baseForm.chargeNotes,
          chargeSection: baseForm.chargeSection || {},
          rateUnits: mergeRateUnits(baseForm.rateUnits),
          mainCharges: q.mainCharges || [],
          optionalCharges: q.optionalCharges || []
        };
      }
    }

    const configuredProducts = Object.keys(baseForm.productSettings || {});
    if (configuredProducts.length > 1) {
      setPendingEditData({
        baseForm,
        party,
        partyProducts: configuredProducts.map((name) =>
          (party?.products || []).find((p) => p.name === name) || { name }
        )
      });
      setProductPickerOpen(true);
      return;
    }

    const productName = primaryProductName(baseForm) || party?.products?.[0]?.name || '';
    openQuotationForm(applyProductToQuotation(baseForm, productName, party));
  };

  const handleConfirmProductEdit = (productName) => {
    if (!pendingEditData) return;
    const { baseForm, party } = pendingEditData;
    openQuotationForm(applyProductToQuotation(baseForm, productName, party));
    setProductPickerOpen(false);
    setPendingEditData(null);
  };

  const blankCompanyLine = (prod, defaults = {}) => ({
  id: `ql-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  name: prod?.name || '',
  nickname: prod?.nickname || '',
  psdReq: prod?.psdReq || prod?.psdRequirement || '',
  rates: {
    cleaning: prod?.charges?.cleaning ?? prod?.rates?.cleaning ?? defaults.cleaning ?? 0,
    filterBag: prod?.charges?.filterBag ?? prod?.rates?.filterBag ?? defaults.filterBag ?? 0,
    processing: prod?.charges?.processing ?? prod?.rates?.processing ?? defaults.processing ?? 0,
    sieving: prod?.charges?.sieving ?? prod?.rates?.sieving ?? defaults.sieving ?? 0
  }
});

const handleSameCompanyQuote = (q) => {
  const party = data.parties.find((p) => p.id === q.partyId);
  const savedLines = Array.isArray(q.quoteLines) ? q.quoteLines : [];
  const partyProducts = party?.products || [];
  const sourceProducts = savedLines.length ? savedLines : partyProducts;
  const master = ratesFromMaster(partyProducts);
  const defaults = {
    minimum: master.minimum || q.defaultRates?.minimum || q.rates?.cleaning || 0,
    filterBag: master.filterBag || q.defaultRates?.filterBag || q.rates?.filterBag || 0,
    sieving: master.sieving || q.defaultRates?.sieving || q.rates?.sieving || q.defaultRates?.other || 0,
    processing: master.processing || q.defaultRates?.processing || q.rates?.processing || 0,
    cleaning: master.cleaning || q.defaultRates?.cleaning || q.rates?.cleaning || 0
  };
  const quoteLines = (sourceProducts.length ? sourceProducts : [{ name: primaryProductName(q) }])
    .map((prod, index) => ({ ...blankCompanyLine(prod, defaults), id: `ql-${Date.now()}-${index}` }));
  const { id, createdAt, quotationNo, isDeleted, deletedAt, ...rest } = q;
  const { docNo } = nextQuoteNumber(q.date);
  setQuotePage(0);
  openQuotationForm({
    ...getDefaultForm(),
    ...rest,
    id: undefined,
    quotationNo: docNo,
    charges: { ...DEFAULT_CHARGES, ...(q.charges || {}) },
    rates: { ...DEFAULT_RATES, ...(q.rates || {}) },
    chargeNotes: { ...emptyChargeNotes(), ...(q.chargeNotes || {}) },
    companyQuoteMode: true,
    sameCompanyCopy: true,
    defaultRates: defaults,
    quoteLines,
    productName: quoteLines.map((line) => line.name).filter(Boolean).join(', '),
    productSettings: {}
  });
};

  const handleNewQuotation = () => {
    setDraftId(null);
    setProductPickerOpen(false);
    setPendingEditData(null);
    setQuotePage(0);
    setFormData({
      ...getDefaultForm(),
      companyQuoteMode: true,
      defaultRates: { minimum: 0, filterBag: 0, sieving: 0, processing: 0, cleaning: 0 },
      quoteLines: []
    });
    setIsModalOpen(true);
  };

  const addChargeRow = (type) => {
    setFormData(prev => ({
      ...prev,
      [type]: [
        ...prev[type],
        type === 'mainCharges'
          ? { description: '', psdRequirement: '', qty: '', rate: '', dryRate: '', wetRate: '', note: '' }
          : { description: '', qty: '', rate: '', selected: true, note: '' }
      ]
    }));
  };

  const updateChargeRow = (type, index, field, value) => {
    setFormData(prev => {
      const newCharges = [...prev[type]];
      const row = { ...newCharges[index], [field]: value };
      if (field === 'dryRate') row.rate = value;
      newCharges[index] = row;
      const next = { ...prev, [type]: newCharges };
      if (field === 'note' && row.sourceKey) {
        next.chargeNotes = { ...emptyChargeNotes(), ...(prev.chargeNotes || {}), [row.sourceKey]: value };
      }
      // Keep rates[] in sync so print can resolve amount when row text was previously NIL.
      if ((field === 'rate' || field === 'dryRate') && row.sourceKey) {
        const cleaned = String(value || '')
          .replace(/₹/g, '')
          .replace(/rs\.?/ig, '')
          .replace(/,/g, '')
          .replace(/\s*per\s*process.*$/i, '')
          .replace(/\/.*$/, '')
          .trim();
        const n = parseFloat(cleaned);
        if (Number.isFinite(n) && n >= 0) {
          next.rates = { ...(prev.rates || {}), [row.sourceKey]: n };
        }
      }
      return next;
    });
  };

  const removeChargeRow = (type, index) => {
    setFormData(prev => {
      const row = prev[type]?.[index];
      if (row?.sourceKey && isMandatoryMainCharge(row.sourceKey)) return prev;
      return { ...prev, [type]: prev[type].filter((_, i) => i !== index) };
    });
  };

  const parseChargeDrag = (e) => {
    try {
      return JSON.parse(e.dataTransfer.getData('text/plain') || '');
    } catch {
      return null;
    }
  };

  const startChargeDrag = (e, payload) => {
    const key = payload?.key || '';
    dragChargeKeyRef.current = key || null;
    setDragChargeKey(key || null);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', JSON.stringify(payload));
  };

  const endChargeDrag = () => {
    dragChargeKeyRef.current = null;
    setDropTarget(null);
    setDragChargeKey(null);
  };

  const zoneSection = (zone) => (
    zone === 'mainCatalog' || zone === 'mainTable' || zone === 'companyMain' ? 'main' : 'optional'
  );

  const allowChargeDrop = (e, zone) => {
    const section = zoneSection(zone);
    if (section === 'optional' && isMandatoryMainCharge(dragChargeKeyRef.current || dragChargeKey)) {
      e.dataTransfer.dropEffect = 'none';
      if (dropTarget) setDropTarget(null);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dropTarget !== zone) setDropTarget(zone);
  };

  const moveCatalogCharge = (key, section) => {
    if (!key || (section !== 'main' && section !== 'optional')) return;
    if (isMandatoryMainCharge(key) && section !== 'main') return;
    setFormData((prev) => {
      const chargeSection = lockMandatoryChargeSection({ ...(prev.chargeSection || {}), [key]: section });
      return {
        ...prev,
        chargeSection,
        ...tablesFromForm(prev, { chargeSection })
      };
    });
  };

  const moveTableCharge = (fromType, fromIndex, toType) => {
    if (!fromType || fromIndex == null || !toType) return;
    setFormData((prev) => {
      const fromList = [...(prev[fromType] || [])];
      const item = fromList[fromIndex];
      if (!item) return prev;
      if (fromType === toType) return prev;
      if (item.sourceKey) {
        const section = toType === 'mainCharges' ? 'main' : 'optional';
        if (isMandatoryMainCharge(item.sourceKey) && section !== 'main') return prev;
        const chargeSection = lockMandatoryChargeSection({
          ...(prev.chargeSection || {}),
          [item.sourceKey]: section
        });
        return {
          ...prev,
          chargeSection,
          ...tablesFromForm(prev, { chargeSection })
        };
      }
      fromList.splice(fromIndex, 1);
      const converted = toType === 'mainCharges'
        ? {
            description: item.description || '',
            psdRequirement: item.psdRequirement || '',
            rate: item.rate || item.dryRate || '',
            dryRate: item.dryRate || item.rate || '',
            wetRate: item.wetRate || '',
            note: item.note || ''
          }
        : {
            description: item.description || '',
            rate: item.dryRate || item.rate || '',
            selected: true,
            note: item.note || ''
          };
      const toList = [...(prev[toType] || []), converted];
      return {
        ...prev,
        [fromType]: fromList,
        [toType]: toList
      };
    });
  };

  const handleChargeDrop = (e, zone) => {
    e.preventDefault();
    endChargeDrag();
    const payload = parseChargeDrag(e);
    if (!payload) return;
    const section = zoneSection(zone);
    if (isMandatoryMainCharge(payload.key) && section !== 'main') return;
    if (payload.kind === 'catalog') {
      moveCatalogCharge(payload.key, section);
      return;
    }
    if (payload.kind === 'row') {
      const toType = section === 'main' ? 'mainCharges' : 'optionalCharges';
      moveTableCharge(payload.from, payload.index, toType);
    }
  };

  const catalogItemsFor = (section) =>
    sortChargesByPriority(chargeDefsOf(formData).filter((item) => (
      sectionOfDef(formData.chargeSection, item) === section
      && !isSleevingChargeText(item.label)
    )));

  const saveChargeCatalog = (updater) => {
    setData((prev) => ({
      ...prev,
      settings: {
        ...(prev.settings || {}),
        quoteChargeCatalog: updater(Array.isArray(prev.settings?.quoteChargeCatalog) ? prev.settings.quoteChargeCatalog : [])
      }
    }));
  };

  const addCustomCharge = (section, rawLabel) => {
    const label = String(rawLabel || '').trim();
    if (!label) return;
    const existing = chargeDefsOf(formData).find((item) => item.label.toLowerCase() === label.toLowerCase());
    const key = existing?.key || `custom_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    if (!existing) {
      saveChargeCatalog((list) => [...list, { key, label, section }]);
    }
    setFormData((prev) => {
      const customChargeDefs = existing
        ? (prev.customChargeDefs || [])
        : mergeChargeDefs([], [...(prev.customChargeDefs || []), { key, label, section }]);
      const charges = { ...(prev.charges || {}), [key]: true };
      const chargeSection = { ...(prev.chargeSection || {}), [key]: section };
      const patch = { customChargeDefs, charges, chargeSection };
      return { ...prev, ...patch, ...tablesFromForm(prev, patch) };
    });
    setNewCharge(null);
  };

  const removeCustomCharge = (key, label) => {
    if (!window.confirm(`Remove "${label}" from the charge list? It will no longer show on new quotations.`)) return;
    saveChargeCatalog((list) => list.filter((def) => def.key !== key));
    setFormData((prev) => {
      const customChargeDefs = (prev.customChargeDefs || []).filter((def) => def.key !== key);
      const charges = { ...(prev.charges || {}) };
      delete charges[key];
      const patch = { customChargeDefs, charges };
      return { ...prev, ...patch, ...tablesFromForm(prev, patch) };
    });
  };

  const dropZoneStyle = (zone) => ({
    borderRadius: '8px',
    border: dropTarget === zone ? '2px dashed var(--accent-primary)' : '2px dashed transparent',
    background: dropTarget === zone ? 'rgba(155, 98, 196, 0.06)' : 'transparent',
    padding: dropTarget === zone ? '0.5rem' : '0',
    minHeight: '48px',
    transition: 'border-color 0.15s ease, background 0.15s ease'
  });

  const companyChargeCards = (section) => {
    const standard = COMPANY_SECTION_CHARGES
      .filter((item) => getChargeSection(formData.chargeSection, item.key) === section)
      .map((item) => (
        item.header
          ? { ...item, kind: 'header', id: `h-${item.field}`, sectionKey: item.key }
          : { ...item, kind: 'catalog', id: item.key, sectionKey: item.key }
      ));
    const standardLabels = new Set(COMPANY_SECTION_CHARGES.map((item) => item.label.toLowerCase()));
    const custom = chargeDefsOf(formData)
      .filter((item) =>
        !COMPANY_SECTION_KEYS.has(item.key)
        && !standardLabels.has(String(item.label || '').trim().toLowerCase())
        && !isSleevingChargeText(item.label)
        && !/^psd report charges?$/i.test(String(item.label || '').trim())
        && sectionOfDef(formData.chargeSection, item) === section
      )
      .map((item) => ({ ...item, kind: 'catalog', id: item.key, sectionKey: item.key }));
    return sortChargesByPriority([...standard, ...custom]);
  };

  const renderCompanyChargeCard = (card) => {
    const isHeader = card.kind === 'header';
    const section = getChargeSection(formData.chargeSection, card.key || card.sectionKey);
    const isMain = section === 'main';
    const on = isHeader && isMain ? true : Boolean(formData.charges?.[card.key]);
    return (
      <div
        key={card.id}
        style={{
          border: `1px solid ${on ? '#c4b5fd' : 'var(--border-color)'}`,
          background: on ? '#f5f3ff' : '#fff',
          borderRadius: '8px',
          padding: '0.45rem 0.55rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.35rem',
          minWidth: 0,
          overflow: 'hidden',
          boxShadow: dropTarget ? 'none' : '0 1px 2px rgba(0,0,0,0.04)'
        }}
      >
        <div
          draggable
          title={isMandatoryMainCharge(card.sectionKey) ? 'Minimum Cleaning and Processing stay in Main Charges' : 'Drag to move between Main Charges and Optional Charges'}
          onDragStart={(e) => startChargeDrag(e, { kind: 'catalog', key: card.sectionKey })}
          onDragEnd={endChargeDrag}
          style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', cursor: 'grab' }}
        >
          <GripVertical size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          {isMain && isHeader ? (
            <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#5b1c85', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {card.label}
            </span>
          ) : (
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.4rem', cursor: 'pointer', fontSize: '0.75rem', fontWeight: 600, margin: 0, flex: 1, minWidth: 0 }}>
              <input type="checkbox" checked={on} onChange={() => toggleMaterialCharge(card.key)} style={{ marginTop: '0.15rem' }} />
              <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{card.label}</span>
                {card.hint && <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', fontWeight: 500 }}>{card.hint}</span>}
              </span>
            </label>
          )}
          {card.custom && (
            <button
              type="button"
              className="btn"
              title="Remove this charge from the list"
              style={{ padding: '0.1rem', color: '#ef4444', background: 'transparent', flexShrink: 0 }}
              onClick={() => removeCustomCharge(card.key, card.label)}
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
        {isHeader && isMain ? (
          <>
            <MoneyDecimalInput
              allowEmpty
              className="input-field"
              style={{ padding: '0.3rem 0.45rem', fontSize: '0.8rem' }}
              value={
                card.field === 'minimum'
                  ? (formData.defaultRates?.minimum ?? formData.defaultRates?.cleaning ?? '')
                  : (formData.defaultRates?.[card.field] ?? '')
              }
              onChange={(v) => setDefaultCharge(card.field, v)}
            />
            {card.hint && <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>{card.hint}</span>}
            <div>
              <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.15rem' }}>Print note</span>
              <ChargeNoteInput
                value={formData.chargeNotes?.[card.sectionKey] || ''}
                onChange={(val) => handleChargeNoteChange(card.sectionKey, val)}
              />
            </div>
          </>
        ) : on && (
          <>
          <div className="quote-charge-rate">
            <span className="quote-charge-rupee">₹</span>
            <MoneyDecimalInput
              allowEmpty
              className="input-field quote-charge-rate-input"
              value={
                isHeader
                  ? (card.field === 'minimum'
                    ? (formData.defaultRates?.minimum ?? formData.defaultRates?.cleaning ?? '')
                    : (formData.defaultRates?.[card.field] ?? ''))
                  : formData.rates?.[card.key]
              }
              placeholder="0"
              onChange={(v) => isHeader ? setDefaultCharge(card.field, v) : handleMaterialRateChange(card.key, v)}
            />
            {!isHeader && (
              <RateUnitSelect
                chargeKey={card.key}
                value={formData.rateUnits?.[card.key]}
                onChange={handleRateUnitChange}
              />
            )}
          </div>
          <div>
            <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.15rem' }}>Print note</span>
            <ChargeNoteInput
              value={formData.chargeNotes?.[card.key || card.sectionKey] || ''}
              onChange={(val) => handleChargeNoteChange(card.key || card.sectionKey, val)}
              placeholder="Note e.g. Nil if Qty is more than 500kg"
            />
          </div>
          </>
        )}
      </div>
    );
  };

  const renderCompanyChargeZone = (section) => {
    const zone = section === 'main' ? 'companyMain' : 'companyOptional';
    const cards = companyChargeCards(section);
    const adding = newCharge?.section === section;
    const submitNewCharge = () => addCustomCharge(section, newCharge?.label);
    return (
      <div
        style={{
          padding: '0.65rem 1rem 0.85rem',
          borderTop: section === 'optional' ? '1px solid #ede9fe' : 'none',
          background: dropTarget === zone ? 'rgba(155, 98, 196, 0.04)' : 'transparent',
          transition: 'background 0.2s ease'
        }}
        onDragOver={(e) => allowChargeDrop(e, zone)}
        onDrop={(e) => handleChargeDrop(e, zone)}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem', gap: '0.5rem' }}>
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#5b1c85', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <span>{section === 'main' ? 'Main Charges' : 'Optional Charges'}</span>
            <span style={{ fontWeight: 400, color: 'var(--text-muted)', fontSize: '0.72rem' }}>
              {section === 'main'
                ? '— applied once & printed in Main Charges'
                : '— tick to print in Optional Services table'}
            </span>
          </div>
          <button
            type="button"
            className="btn"
            style={{
              padding: '0.25rem 0.6rem',
              fontSize: '0.75rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.25rem',
              border: '1px solid #c4b5fd',
              color: '#5b1c85',
              background: '#fff',
              fontWeight: 600
            }}
            onClick={() => setNewCharge({ section, label: '' })}
          >
            <Plus size={13} /> Add Charge
          </button>
        </div>
        {adding && (
          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', marginBottom: '0.5rem', background: '#f5f3ff', padding: '0.4rem 0.6rem', borderRadius: '8px', border: '1px solid #c4b5fd' }}>
            <input
              autoFocus
              type="text"
              className="input-field"
              style={{ padding: '0.3rem 0.5rem', fontSize: '0.8rem', flex: 1 }}
              placeholder="Enter charge name (e.g. Loading Charge, Packaging, etc.)"
              value={newCharge.label}
              onChange={(e) => setNewCharge({ section, label: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); submitNewCharge(); }
                if (e.key === 'Escape') { e.preventDefault(); setNewCharge(null); }
              }}
            />
            <button type="button" className="btn btn-primary" style={{ padding: '0.3rem 0.75rem', fontSize: '0.78rem' }} disabled={!String(newCharge.label || '').trim()} onClick={submitNewCharge}>
              Add &amp; Save
            </button>
            <button type="button" className="btn" style={{ padding: '0.3rem 0.75rem', fontSize: '0.78rem', background: 'transparent', border: '1px solid var(--border-color)' }} onClick={() => setNewCharge(null)}>
              Cancel
            </button>
          </div>
        )}
        <div style={dropZoneStyle(zone)}>
          <div className="quote-charge-grid">
            {cards.map(renderCompanyChargeCard)}
          </div>
          {!cards.length && (
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', padding: '0.8rem', textAlign: 'center', border: '1px dashed #c4b5fd', borderRadius: '8px', background: '#fff' }}>
              Drag charges here to move them to {section === 'main' ? 'Main Charges' : 'Optional Charges'}.
            </div>
          )}
        </div>
      </div>
    );
  };

  const partyOptions = useMemo(() => uniqueSortedOptions(quotationsList.map((q) => q.partyName)), [quotationsList]);
  const productOptions = useMemo(() => uniqueSortedOptions(quotationsList.map((q) => q.productName)), [quotationsList]);

  const isQuotePending = (q) => {
    const status = String(q.status || '').trim();
    if (status) {
      const s = status.toLowerCase();
      if (s === 'accepted' || s === 'closed' || s === 'generated') return false;
      return true;
    }
    if (q.accepted === true || q.converted) return false;
    return !String(q.partyName || '').trim() || !String(q.productName || '').trim();
  };
  const isQuoteCompleted = (q) => !isQuotePending(q);

  const pendingCount = quotationsList.filter(isQuotePending).length;
  const completedCount = quotationsList.filter(isQuoteCompleted).length;

  const filtered = quotationsList.filter((q) => {
    if (statusTab === 'pending' && !isQuotePending(q)) return false;
    if (statusTab === 'completed' && !isQuoteCompleted(q)) return false;
    if (partyFilter && (q.partyName || '') !== partyFilter) return false;
    if (productFilter && (q.productName || '') !== productFilter) return false;
    if (!searchTerm) return true;
    const term = searchTerm.toLowerCase();
    return (
      (q.partyName || '').toLowerCase().includes(term) ||
      (q.quotationNo || '').toLowerCase().includes(term) ||
      (q.productName || '').toLowerCase().includes(term)
    );
  });

  const existingQuotesForCurrentProduct = quotationsList.filter((q) =>
    q.partyId === formData.partyId &&
    q.id !== formData.id &&
    quoteHasProduct(q, formData.productName)
  );

  return (
    <div>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem' }}>
        <div>
          <h1 style={{ fontSize: '2rem', fontWeight: 700 }}>Quotations</h1>
          <p style={{ color: 'var(--text-muted)' }}>Create and manage commercial proposals.</p>
        </div>
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <ExportButton
            data={filtered}
            columns={[
              { label: 'Date', key: 'date' },
              { label: 'Quotation No', key: 'quotationNo' },
              { label: 'Party Name', key: 'partyName' },
              { label: 'Product', key: 'productName' },
              { label: 'Subject', key: 'subject' }
            ]}
            filename="Quotations"
            title="Quotations"
            groupBy="partyName"
            docType="QUOTATION"
          />
          <button className="btn btn-primary" onClick={handleNewQuotation}>
            <Plus size={18} /> New Quotation
          </button>
        </div>
      </header>
      <DraftTray module="quotations" onOpen={(draft) => {
        setDraftId(draft.id);
        openQuotationForm(draft.payload || {});
      }} />

      <StatusTabBar
        value={statusTab}
        onChange={setStatusTab}
        allCount={quotationsList.length}
        pendingCount={pendingCount}
        completedCount={completedCount}
      />

      <ListFilterBar
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        placeholder="Search quotations..."
        partyFilter={partyFilter}
        onPartyChange={setPartyFilter}
        partyOptions={partyOptions}
        productFilter={productFilter}
        onProductChange={setProductFilter}
        productOptions={productOptions}
      />

      <div className="premium-card">
        <div className="data-table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Sr. No</th>
                <th>Date</th>
                <th>Quotation No</th>
                <th>Party Name</th>
                <th>Product</th>
                <th>Micron</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((q, idx) => (
                <tr key={q.id}>
                  <td>{idx + 1}</td>
                  <td>{formatDate(q.date)}</td>
                  <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{q.quotationNo}</td>
                  <td>{q.partyName}</td>
                  <td>{primaryProductName(q) || '—'}</td>
                  <td>{quoteListMicron(q)}</td>
                  <td><DocStatusPill status={isQuotePending(q) ? 'Pending' : 'Completed'} /></td>
                  <td>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      {!staff && <button className="btn" style={{ padding: '0.25rem 0.5rem', background: 'rgba(59, 130, 246, 0.1)', color: '#3b82f6' }} onClick={() => previewQuotation(q)} title="Preview PDF">
                        <Eye size={14} /> Preview
                      </button>}
                      <DocDownloadButtons docType="QUOTATION" title="Quotation" getData={() => quotationPrintData(q)} size={14} />
                      {!staff && <button type="button" className="btn" style={{ padding: '0.25rem 0.5rem', background: 'rgba(155, 98, 196, 0.1)', color: 'var(--accent-primary)' }} onClick={() => handleSameCompanyQuote(q)} title="Same quotation for same company">
                        <Copy size={14} />
                      </button>}
                      {!staff && <button className="btn" style={{ padding: '0.25rem 0.5rem', background: 'transparent', color: 'var(--text-muted)' }} onClick={() => handleEdit(q)} title="Edit this quotation">
                        <Edit2 size={14} />
                      </button>}
                      {!staff && <button className="btn" style={{ padding: '0.25rem 0.5rem', background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444' }} onClick={() => deleteItemSoftly('quotations', q.id)}>
                        <Trash2 size={14} />
                      </button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Product picker — shown when editing a quotation with multiple party products */}
      {productPickerOpen && pendingEditData && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: '560px', maxWidth: '95%', maxHeight: '85vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '0.35rem', fontSize: '1.25rem' }}>Select Product on this Quotation</h2>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginBottom: '1.25rem' }}>
              This quotation has more than one product saved. Choose which product to edit. To quote the company again, use Same quotation for same company.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '1.5rem' }}>
              {pendingEditData.partyProducts.map(prod => {
                const settings = pendingEditData.baseForm.productSettings?.[prod.name];
                const isCurrent = pendingEditData.baseForm.productName?.includes(prod.name);
                const displayRates = settings?.rates || prod.charges || {};
                return (
                  <button
                    key={prod.name}
                    type="button"
                    className="btn"
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '0.85rem 1rem',
                      background: isCurrent ? 'rgba(155, 98, 196, 0.06)' : 'var(--input-bg)',
                      border: isCurrent ? '1px solid var(--accent-primary)' : '1px solid var(--border-color)',
                      borderRadius: '8px',
                      textAlign: 'left',
                      cursor: 'pointer'
                    }}
                    onClick={() => handleConfirmProductEdit(prod.name)}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.95rem' }}>{prod.name}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                        Nick: {prod.nickname || 'N/A'} · PSD: {prod.psdReq || '—'}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                        Cleaning ₹{displayRates.cleaning ?? prod.charges?.cleaning ?? 0} · Processing ₹{displayRates.processing ?? prod.charges?.processing ?? 0}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', fontSize: '0.8rem', color: 'var(--accent-primary)', fontWeight: 600 }}>
                      {settings ? 'Configured' : 'Party default'}
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 400, marginTop: '0.15rem' }}>Click to edit</div>
                    </div>
                  </button>
                );
              })}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={closeQuotationModal}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: formData.companyQuoteMode ? '1100px' : '900px', maxWidth: '95%', maxHeight: '90vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '1.5rem' }}>{formData.sameCompanyCopy ? 'Same Quotation for Same Company' : (formData.id ? 'Edit Quotation' : 'Create Quotation')}</h2>
            <form onSubmit={(e) => handleSubmit(e, formData.companyQuoteMode ? 'generated' : undefined)}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
                <div>
                  <label>Quotation No</label>
                  <input type="text" className="input-field" value={formData.quotationNo} onChange={e => setFormData({ ...formData, quotationNo: e.target.value })} style={{ color: 'var(--accent-primary)', fontWeight: 600 }} />
                </div>
                <div>
                  <label>Date</label>
                  <DateField className="input-field" value={formData.date} onChange={e => setFormData({...formData, date: e.target.value})} />
                </div>
                <div>
                  <label>Validity Date *</label>
                  <DateField
                    className="input-field"
                    required
                    value={formData.validityDate || ''}
                    onChange={e => {
                      const validityDate = e.target.value;
                      setFormData({ ...formData, validityDate, terms: syncValidityInTerms(formData.terms, validityDate) });
                    }}
                  />
                </div>
                <div>
                  <label>Party Name *</label>
                  <SearchableSelect
                    allowCustom
                    className="input-field"
                    required
                    placeholder="Select or type party name"
                    value={formData.partyName}
                    onChange={handlePartySelect}
                  >
                    <option value="">Select or type party name</option>
                    {data.parties.filter(p => !p.isDeleted && p.type === 'Customer').map(p => (
                      <option key={p.id} value={p.name}>{p.name}</option>
                    ))}
                  </SearchableSelect>
                </div>
                <div>
                  <label>Contact Person / Attn</label>
                  <input type="text" className="input-field" placeholder="e.g. Mr. Sharma" value={formData.contactPerson} onChange={e => setFormData({...formData, contactPerson: e.target.value})} />
                </div>
                <div>
                  <label>Contact Number</label>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="e.g. 98765 43210"
                    value={formData.contactNumber || ''}
                    onChange={e => setFormData({ ...formData, contactNumber: e.target.value })}
                  />
                </div>
                <div>
                  <label>Email Id</label>
                  <input
                    type="email"
                    className="input-field"
                    placeholder="e.g. name@company.com"
                    value={formData.emailId || ''}
                    onChange={e => setFormData({ ...formData, emailId: e.target.value })}
                  />
                </div>
                <div style={{ gridColumn: 'span 3' }}>
                  <label>Party Address</label>
                  <textarea className="input-field" rows="2" value={formData.partyAddress} onChange={e => setFormData({...formData, partyAddress: e.target.value})}></textarea>
                </div>
                <div style={{ gridColumn: 'span 3' }}>
                  <label>GST Number</label>
                  <input type="text" className="input-field" value={formData.gstNumber} onChange={e => setFormData({...formData, gstNumber: e.target.value})} />
                </div>
                <div style={{ gridColumn: 'span 3' }}>
                  <label>Subject</label>
                  <input type="text" className="input-field" value={formData.subject} onChange={e => setFormData({...formData, subject: e.target.value})} />
                </div>
                <div style={{ gridColumn: 'span 3' }}>
                  <label>Description</label>
                  <textarea className="input-field" rows="2" value={formData.description} onChange={e => setFormData({...formData, description: e.target.value})}></textarea>
                </div>
              </div>

              {formData.companyQuoteMode && (
                <div style={{ border: '1px solid #ddd6fe', borderRadius: '12px', overflow: 'hidden', marginBottom: '1.25rem', background: '#fff' }}>
                  <div style={{ background: '#5b1c85', color: '#fff', padding: '0.75rem 1rem', fontWeight: 700, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>Products &amp; Default Charges</span>
                    <span style={{ fontSize: '0.75rem', fontWeight: 400, opacity: 0.9 }}>
                      Drag &amp; drop charges between Main and Optional
                    </span>
                  </div>
                  <p style={{ margin: 0, padding: '0.55rem 1rem', fontSize: '0.75rem', color: '#6d28d9', background: '#f5f3ff' }}>
                    Minimum cleaning charge, filter charge, processing charge, sieving charge and other common charges are applied once for the entire quotation (all products). Drag charges between Main and Optional. Main Charges always sort into the fixed HSN order. Minimum Cleaning and Processing stay in Main Charges.
                  </p>
                  {renderCompanyChargeZone('main')}
                  {renderCompanyChargeZone('optional')}
                  <p style={{ margin: '0 1rem 0.5rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    Choose a product first (party products only). Micron / PSD options open after that product is selected.
                  </p>
                  <div style={{ overflowX: 'auto', padding: '0 1rem 0.75rem' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                      <thead>
                        <tr style={{ textAlign: 'left', color: 'var(--text-muted)', borderBottom: '1px solid var(--border-color)' }}>
                          <th style={{ padding: '0.45rem' }}>Sr.</th>
                          <th style={{ padding: '0.45rem' }}>Product Name</th>
                          <th style={{ padding: '0.45rem' }}>Nick Name</th>
                          <th style={{ padding: '0.45rem' }}>PSD Range</th>
                          <th style={{ padding: '0.45rem' }}>Processing Charges</th>
                          <th style={{ padding: '0.45rem' }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleQuoteLines.map((line, index) => {
                          const productOptions = partyProductsAvailableForLine(line.id);
                          const micronOptions = micronsForProduct(line.name);
                          const hasProduct = Boolean(String(line.name || '').trim());
                          const selectedIndex = partyProducts.findIndex((prod) => (
                            normQuote(prod.name) === normQuote(line.name)
                            && normQuote(partyProductMicron(prod)) === normQuote(line.psdReq)
                          ));
                          const selectedValue = selectedIndex >= 0
                            ? quoteProductValue(partyProducts[selectedIndex], selectedIndex)
                            : (line.name || '');
                          const applyLineProduct = (row, match, micronText = '') => {
                            if (!match) return { ...row, name: row.name, nickname: row.nickname || '', psdReq: micronText };
                            return {
                              ...row,
                              name: match.name,
                              nickname: match.nickname || '',
                              psdReq: partyProductMicron(match) || micronText,
                              rates: {
                                ...(row.rates || {}),
                                processing: match.charges?.processing ?? row.rates?.processing ?? ''
                              }
                            };
                          };
                          return (
                          <tr key={line.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                            <td style={{ padding: '0.35rem' }}>{safeQuotePage * quotePageSize + index + 1}</td>
                            <td style={{ padding: '0.35rem', minWidth: '160px' }}>
                              <SearchableSelect
                                allowCustom={false}
                                className="input-field"
                                style={{ width: '220px', padding: '0.3rem 0.4rem', fontSize: '0.78rem' }}
                                value={selectedValue}
                                onChange={(e) => {
                                  const match = partyProductFromSelectValue(partyProducts, e.target.value);
                                  patchCompanyQuote((prev) => ({
                                    quoteLines: (prev.quoteLines || []).map((row) => {
                                      if (row.id !== line.id) return row;
                                      if (!match) return { ...row, name: '', nickname: '', psdReq: '' };
                                      return applyLineProduct(row, match);
                                    })
                                  }));
                                }}
                                placeholder={formData.partyId ? 'Select party product' : 'Select party first'}
                                remember={false}
                                disabled={!formData.partyId}
                              >
                                <option value="">{formData.partyId ? 'Select party product' : 'Select party first'}</option>
                                {productOptions.map((prod) => {
                                  const optionIndex = partyProducts.indexOf(prod);
                                  return (
                                    <option key={quoteProductValue(prod, optionIndex)} value={quoteProductValue(prod, optionIndex)}>
                                      {quoteProductLabel(prod)}
                                    </option>
                                  );
                                })}
                                {line.name && selectedIndex < 0 && (
                                  <option value={line.name}>{quoteProductLabel({ name: line.name, psdReq: line.psdReq })}</option>
                                )}
                              </SearchableSelect>
                            </td>
                            <td style={{ padding: '0.35rem' }}>
                              <input className="input-field" style={{ padding: '0.3rem 0.4rem', width: '110px' }} value={line.nickname || ''} onChange={(e) => setQuoteLineField(line.id, 'nickname', e.target.value)} />
                            </td>
                            <td style={{ padding: '0.35rem' }}>
                              <SearchableSelect
                                allowCustom
                                className="input-field"
                                style={{ width: '150px', padding: '0.3rem 0.4rem', fontSize: '0.78rem' }}
                                value={hasProduct ? (line.psdReq || '') : ''}
                                onChange={(e) => {
                                  const micron = e.target.value;
                                  const match = findPartyProduct(partyProducts, line.name, micron);
                                  patchCompanyQuote((prev) => ({
                                    quoteLines: (prev.quoteLines || []).map((row) => {
                                      if (row.id !== line.id) return row;
                                      if (!match) return { ...row, psdReq: micron };
                                      return applyLineProduct(row, match, micron);
                                    })
                                  }));
                                }}
                                placeholder={hasProduct ? 'Type or select micron size' : 'Select product first'}
                                remember={false}
                                disabled={!hasProduct}
                              >
                                <option value="">{hasProduct ? 'Type or select micron size' : 'Select product first'}</option>
                                {micronOptions.map((req) => (
                                  <option key={req} value={req}>{req}</option>
                                ))}
                                {hasProduct && line.psdReq && !micronOptions.includes(line.psdReq) && (
                                  <option value={line.psdReq}>{line.psdReq}</option>
                                )}
                              </SearchableSelect>
                            </td>
                            <td style={{ padding: '0.35rem' }}>
                              <MoneyDecimalInput
                                allowEmpty
                                className="input-field"
                                style={{ padding: '0.3rem 0.4rem', width: '110px' }}
                                value={line.rates?.processing ?? ''}
                                onChange={(v) => setQuoteLineField(line.id, 'rate.processing', v)}
                              />
                            </td>
                            <td style={{ padding: '0.35rem' }}>
                              <button type="button" className="btn" title="Remove product" style={{ padding: '0.25rem', color: '#ef4444', background: 'transparent' }} onClick={() => removeCompanyProduct(line.id)}>
                                <Trash2 size={14} />
                              </button>
                            </td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.65rem 1rem 0.85rem' }}>
                    <button type="button" className="btn btn-primary" style={{ padding: '0.4rem 0.75rem', fontSize: '0.8rem' }} onClick={addCompanyProduct}>
                      <Plus size={14} /> Add Product
                    </button>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      Showing {quoteLines.length ? safeQuotePage * quotePageSize + 1 : 0} to {Math.min(quoteLines.length, safeQuotePage * quotePageSize + quotePageSize)} of {quoteLines.length}
                      {quotePageCount > 1 && (
                        <span style={{ marginLeft: '0.5rem' }}>
                          <button type="button" className="btn" style={{ padding: '0.15rem 0.4rem' }} disabled={safeQuotePage === 0} onClick={() => setQuotePage(safeQuotePage - 1)}>Prev</button>
                          <button type="button" className="btn" style={{ padding: '0.15rem 0.4rem', marginLeft: '0.25rem' }} disabled={safeQuotePage >= quotePageCount - 1} onClick={() => setQuotePage(safeQuotePage + 1)}>Next</button>
                        </span>
                      )}
                    </span>
                  </div>
                </div>
              )}

              {/* Associated Products table — same as Party / Material Receipt */}
              {!formData.companyQuoteMode && formData.partyId && partyProducts.length > 0 && (
                <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1.5rem', marginBottom: '1.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <h3 style={{ fontSize: '1.1rem', fontWeight: 600, margin: 0 }}>Associated Products &amp; Default Charges</h3>
                    {formData.productName && (
                      <span style={{ fontSize: '0.8rem', color: 'var(--accent-primary)', fontWeight: 600 }}>
                        Editing: {formData.productName}
                      </span>
                    )}
                  </div>
                  <div style={{ overflowX: 'auto', background: 'var(--input-bg)', padding: '0.5rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-muted)' }}>
                          <th style={{ padding: '0.5rem' }}>Product Name</th>
                          <th style={{ padding: '0.5rem' }}>Nick Name</th>
                          <th style={{ padding: '0.5rem' }}>PSD Req</th>
                          <th style={{ padding: '0.5rem' }}>Cleaning Chg</th>
                          <th style={{ padding: '0.5rem' }}>Filter Bag</th>
                          <th style={{ padding: '0.5rem' }}>Processing</th>
                          <th style={{ padding: '0.5rem' }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {partyProducts.map((prod, idx) => {
                          const sameNameCount = partyProducts.filter((item) => normQuote(item.name) === normQuote(prod.name)).length;
                          const isSelected = normQuote(formData.productName) === normQuote(prod.name)
                            && (sameNameCount === 1 || normQuote(formData.psdRequirement) === normQuote(partyProductMicron(prod)));
                          const savedSettings = isSelected ? formData.productSettings?.[prod.name] : null;
                          const displayRates = savedSettings?.rates || prod.charges || {};
                          const isConfigured = Boolean(savedSettings);
                          return (
                            <tr
                              key={idx}
                              style={{
                                borderBottom: '1px solid var(--border-color)',
                                background: isSelected ? 'rgba(155, 98, 196, 0.06)' : isConfigured ? 'rgba(155, 98, 196, 0.03)' : 'transparent'
                              }}
                            >
                              <td style={{ padding: '0.5rem', fontWeight: 600 }}>{prod.name}</td>
                              <td style={{ padding: '0.5rem' }}>{prod.nickname || 'N/A'}</td>
                              <td style={{ padding: '0.5rem' }}>{prod.psdReq || '—'}</td>
                              <td style={{ padding: '0.5rem' }}>₹{displayRates.cleaning ?? prod.charges?.cleaning ?? 0}</td>
                              <td style={{ padding: '0.5rem' }}>₹{displayRates.filterBag ?? prod.charges?.filterBag ?? 0}</td>
                              <td style={{ padding: '0.5rem' }}>₹{displayRates.processing ?? prod.charges?.processing ?? 0}</td>
                              <td style={{ padding: '0.5rem' }}>
                                <button
                                  type="button"
                                  className="btn"
                                  title="Edit quotation for this product"
                                  style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', background: isSelected ? 'var(--accent-primary)' : 'transparent', border: '1px solid var(--border-color)', color: isSelected ? '#fff' : 'inherit' }}
                                  onClick={() => handleSelectProductFromTable(prod.name, partyProductMicron(prod))}
                                >
                                  <Edit2 size={12} /> Edit
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0.5rem 0 0' }}>
                    Click <strong>Edit</strong> on a product to load its charges below. Saving a <strong>new</strong> quotation always adds a new entry — previous quotations for the same company and product are kept.
                  </p>
                  {!formData.id && existingQuotesForCurrentProduct.length > 0 && (
                    <p style={{ fontSize: '0.8rem', color: 'var(--accent-primary)', margin: '0.5rem 0 0', fontWeight: 600 }}>
                      This company already has {existingQuotesForCurrentProduct.length} quotation{existingQuotesForCurrentProduct.length > 1 ? 's' : ''} for {formData.productName} ({existingQuotesForCurrentProduct.map((q) => q.quotationNo).join(', ')}). Save will add a new one; previous quotes stay.
                    </p>
                  )}
                </div>
              )}

              {!formData.companyQuoteMode && (formData.productName ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
                {partyProducts.length > 1 && (
                  <div style={{ gridColumn: 'span 2', padding: '0.85rem 1rem', background: 'rgba(155, 98, 196, 0.06)', borderRadius: '8px', border: '1px solid rgba(155, 98, 196, 0.2)' }}>
                    <label style={{ display: 'block', fontWeight: 600, marginBottom: '0.5rem', fontSize: '0.9rem' }}>
                      Which product do you want to edit?
                    </label>
                    <SearchableSelect
                      className="input-field"
                      value={(() => {
                        const index = partyProducts.findIndex((prod) => (
                          normQuote(prod.name) === normQuote(formData.productName)
                          && normQuote(partyProductMicron(prod)) === normQuote(formData.psdRequirement)
                        ));
                        return index >= 0 ? quoteProductValue(partyProducts[index], index) : (formData.productName || '');
                      })()}
                      onChange={(e) => {
                        const picked = partyProductFromSelectValue(partyProducts, e.target.value);
                        if (!picked) return;
                        handleSelectProductFromTable(picked.name, partyProductMicron(picked));
                      }}
                    >
                      {partyProducts.map((prod, idx) => (
                        <option key={quoteProductValue(prod, idx)} value={quoteProductValue(prod, idx)}>{quoteProductLabel(prod)}</option>
                      ))}
                    </SearchableSelect>
                  </div>
                )}
                <div>
                  <label>Product / Material *</label>
                  <input type="text" className="input-field" readOnly value={formData.productName} style={{ background: 'var(--glass-bg)' }} />
                </div>
                <div>
                  <label>Estimated Qty (Kg)</label>
                  <QtyDecimalInput allowEmpty placeholder="NIL" value={formData.qty} onChange={handleQtyChange} />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>PSD Requirement / Micron</label>
                  <SearchableSelect
                    allowCustom
                    className="input-field"
                    value={formData.psdRequirement || ''}
                    onChange={(e) => setFormData({ ...formData, psdRequirement: e.target.value })}
                    placeholder="Type or select micron size"
                    remember={false}
                  >
                    <option value="">Type or select micron size</option>
                    {micronsForProduct(formData.productName).map((req) => (
                      <option key={req} value={req}>{req}</option>
                    ))}
                    {formData.psdRequirement && !micronsForProduct(formData.productName).includes(formData.psdRequirement) && (
                      <option value={formData.psdRequirement}>{formData.psdRequirement}</option>
                    )}
                  </SearchableSelect>
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Signatory Name</label>
                  <input type="text" className="input-field" value={formData.signatoryName} onChange={e => setFormData({...formData, signatoryName: e.target.value})} />
                </div>
              </div>
              ) : partyProducts.length > 0 ? (
                <div style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)', background: 'var(--input-bg)', borderRadius: '8px', marginBottom: '1.5rem', border: '1px dashed var(--border-color)' }}>
                  Select a product from the table above to edit quotation charges and details.
                </div>
              ) : (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
                <div>
                  <label>Product / Material *</label>
                  <input type="text" className="input-field" placeholder="e.g. Calcium Carbonate" value={formData.productName} onChange={e => setFormData({ ...formData, productName: e.target.value, psdRequirement: '' })} />
                </div>
                <div>
                  <label>Estimated Qty (Kg)</label>
                  <QtyDecimalInput allowEmpty placeholder="NIL" value={formData.qty} onChange={handleQtyChange} />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>PSD Requirement / Micron</label>
                  <SearchableSelect
                    allowCustom
                    className="input-field"
                    value={formData.productName ? (formData.psdRequirement || '') : ''}
                    onChange={(e) => setFormData({ ...formData, psdRequirement: e.target.value })}
                    placeholder={formData.productName ? 'Type or select micron size' : 'Enter product first'}
                    remember={false}
                    disabled={!formData.productName}
                  >
                    <option value="">{formData.productName ? 'Type or select micron size' : 'Enter product first'}</option>
                    {micronsForProduct(formData.productName).map((req) => (
                      <option key={req} value={req}>{req}</option>
                    ))}
                    {formData.productName && formData.psdRequirement && !micronsForProduct(formData.productName).includes(formData.psdRequirement) && (
                      <option value={formData.psdRequirement}>{formData.psdRequirement}</option>
                    )}
                  </SearchableSelect>
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Signatory Name</label>
                  <input type="text" className="input-field" value={formData.signatoryName} onChange={e => setFormData({...formData, signatoryName: e.target.value})} />
                </div>
              </div>
              ))}

              {(formData.companyQuoteMode || formData.productName) && (
              <>
              {!formData.companyQuoteMode && (
              <>
              <div
                style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1.5rem', marginBottom: '1.5rem' }}
                onDragOver={(e) => allowChargeDrop(e, 'mainCatalog')}
                onDrop={(e) => handleChargeDrop(e, 'mainCatalog')}
              >
                <h3 style={{ fontSize: '1.1rem', marginBottom: '0.5rem' }}>Main Charges (Commercial Offer)</h3>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
                  Drag optional charges here to print them in the main commercial table. Use the grip handle on the left.
                </p>
                <div style={dropZoneStyle('mainCatalog')}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  {catalogItemsFor('main').map((item) => (
                    <div
                      key={item.key}
                      style={{ display: 'flex', gap: '0.5rem', padding: '0.75rem', background: 'var(--input-bg)', borderRadius: '8px', border: '1px solid var(--border-color)' }}
                    >
                      <span
                        draggable
                        title="Drag to Optional Services"
                        onDragStart={(e) => startChargeDrag(e, { kind: 'catalog', key: item.key })}
                        onDragEnd={endChargeDrag}
                        style={{ cursor: 'grab', color: 'var(--text-muted)', display: 'flex', alignItems: 'flex-start', paddingTop: '0.15rem', flexShrink: 0 }}
                      >
                        <GripVertical size={16} />
                      </span>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', flex: 1, minWidth: 0 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.85rem' }}>
                        <input type="checkbox" checked={formData.charges?.[item.key] || false} onChange={() => toggleMaterialCharge(item.key)} />
                        {item.label}
                      </label>
                      {formData.charges?.[item.key] && (
                        <>
                        <div className="quote-charge-rate" style={{ paddingLeft: '1.5rem' }}>
                          <span className="quote-charge-rupee">Rate: ₹</span>
                          <MoneyDecimalInput
                            allowEmpty
                            className="input-field quote-charge-rate-input"
                            value={formData.rates?.[item.key]}
                            placeholder="0"
                            onChange={(v) => handleMaterialRateChange(item.key, v)}
                          />
                          <RateUnitSelect
                            chargeKey={item.key}
                            value={formData.rateUnits?.[item.key]}
                            onChange={handleRateUnitChange}
                          />
                        </div>
                        <div style={{ paddingLeft: '1.5rem' }}>
                          <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.2rem' }}>Print note</span>
                          <ChargeNoteInput
                            value={formData.chargeNotes?.[item.key] || ''}
                            onChange={(val) => handleChargeNoteChange(item.key, val)}
                          />
                        </div>
                        </>
                      )}
                      </div>
                    </div>
                  ))}
                </div>
                {catalogItemsFor('main').length === 0 && (
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', padding: '0.75rem' }}>Drop optional charges here to make them main charges.</div>
                )}
                </div>
              </div>

              <div
                style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1.5rem', marginBottom: '1.5rem' }}
                onDragOver={(e) => allowChargeDrop(e, 'optionalCatalog')}
                onDrop={(e) => handleChargeDrop(e, 'optionalCatalog')}
              >
                <h3 style={{ fontSize: '1.1rem', marginBottom: '0.5rem' }}>Optional Service Charges</h3>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
                  Drag a charge onto <strong>Main Charges</strong> above to print it on the commercial offer instead of OPTIONAL SERVICES.
                </p>
                <div style={dropZoneStyle('optionalCatalog')}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  {catalogItemsFor('optional').map((item) => (
                    <div
                      key={item.key}
                      style={{ display: 'flex', gap: '0.5rem', padding: '0.75rem', background: 'var(--input-bg)', borderRadius: '8px', border: '1px solid var(--border-color)' }}
                    >
                      <span
                        draggable
                        title="Drag to Main Charges"
                        onDragStart={(e) => startChargeDrag(e, { kind: 'catalog', key: item.key })}
                        onDragEnd={endChargeDrag}
                        style={{ cursor: 'grab', color: 'var(--text-muted)', display: 'flex', alignItems: 'flex-start', paddingTop: '0.15rem', flexShrink: 0 }}
                      >
                        <GripVertical size={16} />
                      </span>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', flex: 1, minWidth: 0 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.85rem' }}>
                        <input type="checkbox" checked={formData.charges?.[item.key] || false} onChange={() => toggleMaterialCharge(item.key)} />
                        {item.label}
                      </label>
                      {formData.charges?.[item.key] && (
                        <>
                        <div className="quote-charge-rate" style={{ paddingLeft: '1.5rem' }}>
                          <span className="quote-charge-rupee">Rate: ₹</span>
                          <MoneyDecimalInput
                            allowEmpty
                            className="input-field quote-charge-rate-input"
                            value={formData.rates?.[item.key]}
                            placeholder="0"
                            onChange={(v) => handleMaterialRateChange(item.key, v)}
                          />
                          <RateUnitSelect
                            chargeKey={item.key}
                            value={formData.rateUnits?.[item.key]}
                            onChange={handleRateUnitChange}
                          />
                        </div>
                        <div style={{ paddingLeft: '1.5rem' }}>
                          <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.2rem' }}>Print note</span>
                          <ChargeNoteInput
                            value={formData.chargeNotes?.[item.key] || ''}
                            onChange={(val) => handleChargeNoteChange(item.key, val)}
                            placeholder="Note e.g. if applicable"
                          />
                        </div>
                        </>
                      )}
                      </div>
                    </div>
                  ))}
                </div>
                {catalogItemsFor('optional').length === 0 && (
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', padding: '0.75rem' }}>All service charges are in Main Charges. Drag one back here if needed.</div>
                )}
                </div>
              </div>

              <div
                style={{ marginTop: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem', marginBottom: '1.5rem' }}
                onDragOver={(e) => allowChargeDrop(e, 'mainTable')}
                onDrop={(e) => handleChargeDrop(e, 'mainTable')}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                  <label style={{ margin: 0, color: 'var(--accent-primary)', fontSize: '0.9rem', fontWeight: 600 }}>Main Charges Table</label>
                  <button type="button" className="btn" style={{ padding: '0.25rem 0.75rem', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }} onClick={() => addChargeRow('mainCharges')}>
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg> Add Main Charge
                  </button>
                </div>
                <div style={dropZoneStyle('mainTable')}>
                {formData.mainCharges.length > 0 && (
                  <div style={{ display: 'grid', gridTemplateColumns: '22px 1.4fr 1.1fr 0.95fr 110px 0.8fr 0.8fr 30px', gap: '0.5rem', marginBottom: '0.25rem', padding: '0 0.25rem', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                    <div></div>
                    <div>Charge Description</div>
                    <div>Print note</div>
                    <div>PSD Requirement</div>
                    <div>Qty</div>
                    <div>Dry Rate</div>
                    <div>Wet Rate</div>
                    <div></div>
                  </div>
                )}
                {formData.mainCharges.map((charge, idx) => (
                  <div key={charge.sourceKey || `main-${idx}`} style={{ display: 'grid', gridTemplateColumns: '22px 1.4fr 1.1fr 0.95fr 110px 0.8fr 0.8fr 30px', gap: '0.5rem', marginBottom: '0.5rem', alignItems: 'center' }}>
                    <span
                      draggable
                      title="Drag to Optional table"
                      onDragStart={(e) => startChargeDrag(e, { kind: 'row', from: 'mainCharges', index: idx, key: charge.sourceKey || '' })}
                      onDragEnd={endChargeDrag}
                      style={{ cursor: 'grab', color: 'var(--text-muted)', display: 'flex' }}
                    >
                      <GripVertical size={16} />
                    </span>
                    <input type="text" className="input-field" placeholder="Charge Description (e.g. Processing Charges)" value={charge.description} onChange={e => updateChargeRow('mainCharges', idx, 'description', e.target.value)} />
                    <ChargeNoteInput value={charge.note || ''} onChange={(val) => updateChargeRow('mainCharges', idx, 'note', val)} />
                    <input type="text" className="input-field" placeholder="PSD Requirement (optional)" value={charge.psdRequirement || ''} onChange={e => updateChargeRow('mainCharges', idx, 'psdRequirement', e.target.value)} />
                    <QtyDecimalInput allowEmpty placeholder="NIL" value={charge.qty} onChange={(v) => updateChargeRow('mainCharges', idx, 'qty', v)} />
                    <input type="text" className="input-field" placeholder="Dry Rate (e.g. 5 / Kg)" value={charge.dryRate !== undefined ? charge.dryRate : (charge.rate || '')} onChange={e => updateChargeRow('mainCharges', idx, 'dryRate', e.target.value)} />
                    <input type="text" className="input-field" placeholder="Wet Rate (e.g. 6 / Kg)" value={charge.wetRate || ''} onChange={e => updateChargeRow('mainCharges', idx, 'wetRate', e.target.value)} />
                    {charge.sourceKey && isMandatoryMainCharge(charge.sourceKey) ? <span /> : (
                    <button type="button" style={{ background: 'transparent', border: 'none', color: 'rgba(239, 68, 68, 0.8)', cursor: 'pointer', padding: '0.25rem', display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => removeChargeRow('mainCharges', idx)}>
                      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                    </button>
                    )}
                  </div>
                ))}
                {formData.mainCharges.length === 0 && (
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>No main charges yet. Drop an optional charge here.</div>
                )}
                </div>
              </div>

              <div
                style={{ marginTop: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem', marginBottom: '1.5rem' }}
                onDragOver={(e) => allowChargeDrop(e, 'optionalTable')}
                onDrop={(e) => handleChargeDrop(e, 'optionalTable')}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                  <label style={{ margin: 0, color: 'var(--accent-primary)', fontSize: '0.9rem', fontWeight: 600 }}>Extra Optional Items (custom rows for print)</label>
                  <button type="button" className="btn" style={{ padding: '0.25rem 0.75rem', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }} onClick={() => addChargeRow('optionalCharges')}>
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg> Add Optional Charge
                  </button>
                </div>
                <div style={dropZoneStyle('optionalTable')}>
                {formData.optionalCharges.length > 0 && (
                  <div style={{ display: 'grid', gridTemplateColumns: '22px 1.5fr 1.1fr 110px 1fr 30px', gap: '0.5rem', marginBottom: '0.25rem', padding: '0 0.25rem', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                    <div></div>
                    <div>Description</div>
                    <div>Print note</div>
                    <div>Qty</div>
                    <div>Rate</div>
                    <div></div>
                  </div>
                )}
                {formData.optionalCharges.map((charge, idx) => (
                  <div key={charge.sourceKey || `opt-${idx}`} style={{ display: 'grid', gridTemplateColumns: '22px 1.5fr 1.1fr 110px 1fr 30px', gap: '0.5rem', marginBottom: '0.5rem', alignItems: 'center' }}>
                    <span
                      draggable
                      title="Drag to Main Charges table"
                      onDragStart={(e) => startChargeDrag(e, { kind: 'row', from: 'optionalCharges', index: idx, key: charge.sourceKey || '' })}
                      onDragEnd={endChargeDrag}
                      style={{ cursor: 'grab', color: 'var(--text-muted)', display: 'flex' }}
                    >
                      <GripVertical size={16} />
                    </span>
                    <input type="text" className="input-field" placeholder="Description (e.g. HDPE Drums)" value={charge.description} onChange={e => updateChargeRow('optionalCharges', idx, 'description', e.target.value)} />
                    <ChargeNoteInput
                      value={charge.note || ''}
                      onChange={(val) => updateChargeRow('optionalCharges', idx, 'note', val)}
                      placeholder="Note e.g. If Required"
                    />
                    <QtyDecimalInput allowEmpty placeholder="NIL" value={charge.qty} onChange={(v) => updateChargeRow('optionalCharges', idx, 'qty', v)} />
                    <input type="text" className="input-field" placeholder="Rate (e.g. ₹ 500 / PC)" value={charge.rate} onChange={e => updateChargeRow('optionalCharges', idx, 'rate', e.target.value)} />
                    {charge.sourceKey && isMandatoryMainCharge(charge.sourceKey) ? <span /> : (
                    <button type="button" style={{ background: 'transparent', border: 'none', color: 'rgba(239, 68, 68, 0.8)', cursor: 'pointer', padding: '0.25rem', display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => removeChargeRow('optionalCharges', idx)}>
                      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                    </button>
                    )}
                  </div>
                ))}
                {formData.optionalCharges.length === 0 && (
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>No optional charges added. Drop a main charge here if needed.</div>
                )}
                </div>
              </div>
              </>
              )}

              <div>
                <label>Terms & Conditions</label>
                <textarea className="input-field" rows="4" value={formData.terms} onChange={e => setFormData({...formData, terms: e.target.value})}></textarea>
              </div>
              <div style={{ marginTop: '1rem' }}>
                <label>Notes</label>
                <textarea className="input-field" rows="4" value={formData.notes} onChange={e => setFormData({...formData, notes: e.target.value})}></textarea>
              </div>
              </>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '2rem', flexWrap: 'wrap' }}>
                <button type="button" className="btn" onClick={closeQuotationModal}>Cancel</button>
                <SaveDraftButton
                  module="quotations"
                  title={formData.partyName || formData.quotationNo || 'Quotation'}
                  payload={formData}
                  draftId={draftId}
                  sourceId={formData.id || ''}
                  onSaved={() => closeQuotationModal()}
                />
                <button
                  type="button"
                  className="btn"
                  disabled={formData.companyQuoteMode ? !quoteLines.some((line) => String(line.name || '').trim()) : !formData.productName}
                  onClick={() => previewQuotation(formData)}
                >
                  <Eye size={16} /> Preview
                </button>
                <button type="submit" className="btn btn-primary" disabled={formData.companyQuoteMode ? !quoteLines.some((line) => String(line.name || '').trim()) : !formData.productName}>
                  {formData.companyQuoteMode ? 'Generate Quotation' : (formData.id ? 'Update Quotation' : 'Save as New Quotation')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Quotations;

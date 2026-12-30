import React, { useMemo, useRef, useState, useEffect } from 'react';
import { format, parseISO, isValid } from 'date-fns';
import * as XLSX from 'xlsx';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CirclePause,
  Download,
  Eye,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Trash2,
  Truck,
  Upload,
  Users,
  X
} from 'lucide-react';
import { formatVendorCode, generateDocNumber, vendorCodeMatchesQuery } from '../utils/numbering';
import { useNavigate } from 'react-router-dom';
import SearchableSelect from '../components/SearchableSelect';
import DateField from '../components/DateField';
import { newestFirst } from '../utils/dateUtils';
import { downloadDocumentPdf, downloadDocumentWord } from '../utils/documentFileExport';
import { MASTER_CHARGE_DEFS } from '../utils/masterCharges';
import { sortChargesByPriority } from '../utils/chargePriority';
import { chargeDisplayName } from '../utils/chargeCatalog';
import { MoneyDecimalInput } from '../components/QtyDecimalInput';
import ChargeNoteInput from '../components/ChargeNoteInput';
import { formatMoney } from '../utils/numberFormat';
import { getPartyOutstandingByFY, samePartyRef } from '../utils/paymentTotals';
import { getCurrentFYKey, getFYKeysThroughCurrent } from '../utils/financialYear';

const parseChargeRateInput = (val) => (val === '' ? 0 : (parseFloat(val) || 0));

const INDIAN_STATES = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
  { code: '97', name: 'Other Territory' }
];

const stateCodeForName = (name) => {
  const hit = INDIAN_STATES.find((s) => s.name.toLowerCase() === String(name || '').trim().toLowerCase());
  return hit?.code || '';
};

const partyStatusOf = (party) => (String(party?.status || '').trim() === 'On Hold' ? 'On Hold' : 'Active');

const formatLastActivity = (value) => {
  if (!value) return '—';
  try {
    const date = typeof value === 'string' && value.includes('-') ? parseISO(value) : new Date(value);
    if (!isValid(date)) return String(value);
    return format(date, 'dd-MMM-yyyy');
  } catch {
    return String(value);
  }
};

const guessCityFromAddress = (address) => {
  const text = String(address || '').trim();
  if (!text) return '';
  const parts = text.split(/[\n,]+/).map((part) => part.trim()).filter(Boolean);
  const last = parts[parts.length - 1] || '';
  return last.replace(/\b\d{6}\b/g, '').replace(/[-–—]+/g, ' ').trim();
};

const partyCity = (party) => String(party?.city || '').trim() || guessCityFromAddress(party?.billAddress || party?.shipAddress);

const partyContact = (party) =>
  String(party?.contactPerson || party?.contactName || party?.contact || '').trim();

const partyMobile = (party) => String(party?.phone1 || party?.mobile || party?.phone || '').trim();

const recordDay = (value) => {
  const text = String(value || '').trim();
  if (!text) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = Date.parse(text);
  if (Number.isNaN(parsed)) return '';
  return new Date(parsed).toISOString().slice(0, 10);
};

const latestDay = (current, candidate) => {
  const next = recordDay(candidate);
  if (!next) return current;
  if (!current || next > current) return next;
  return current;
};

const partyLastActivity = (data, party) => {
  let latest = latestDay('', party.updatedAt || party.createdAt || party.date);
  const consider = (row) => {
    if (!row || row.isDeleted) return;
    if (!samePartyRef(party, row.partyId, row.partyName || row.party || row.name)) return;
    latest = latestDay(latest, row.date || row.invoiceDate || row.dcDate || row.createdAt);
  };
  (data.materialReceipts || []).forEach(consider);
  (data.invoices || []).forEach(consider);
  (data.deliveryChallans || []).forEach(consider);
  (data.payments || []).forEach(consider);
  (data.quotations || []).forEach(consider);
  return latest;
};

const partyOutstanding = (data, party, fyKeys, currentFY) => {
  const byFy = getPartyOutstandingByFY(data, party, fyKeys, currentFY);
  return Object.values(byFy || {}).reduce((sum, amount) => sum + (parseFloat(amount) || 0), 0);
};

const Parties = () => {
  const { data, updateData, updateItem, incrementSerial, deleteDraft, deleteItemSoftly } = useAppContext();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const navigate = useNavigate();
  const importInputRef = useRef(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [viewParty, setViewParty] = useState(null);
  const [partyViewOnly, setPartyViewOnly] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [nameFilter, setNameFilter] = useState('');
  const [codeFilter, setCodeFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const fyKeys = useMemo(() => getFYKeysThroughCurrent(), []);
  const currentFY = useMemo(() => getCurrentFYKey(), []);
  
  // Primary Form State
  const [formData, setFormData] = useState({
    vendorCode: '',
    date: new Date().toISOString().split('T')[0],
    name: '',
    billAddress: '',
    gstinBill: '',
    shipAddress: '',
    gstinShip: '',
    state: '',
    stateCode: '',
    deliveryNote: '',
    tiNote: '',
    contactPerson: '',
    city: '',
    status: 'Active',
    phone1: '',
    phone2: '',
    phone3: '',
    email1: '',
    email2: '',
    email3: '',
    type: 'Customer',
    products: [], // Array of { name, nickname, psdReq, psdNote, specialNote, charges: { ... } }
    charges: {},
    chargeNotes: {},
    disabledCharges: [],
    customCharges: []
  });

  // Product Sub-form State
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [editingProductIdx, setEditingProductIdx] = useState(null);
  const [productPick, setProductPick] = useState('');
  const [productData, setProductData] = useState({
    name: '',
    nickname: '',
    psdReq: '90% < 10M',
    psdMethodDefault: '',
    psdNote: '',
    specialNote: '',
    charges: {
      cleaning: 0,
      filterBag: 0,
      processing: 0,
      sieving: 0,
      psdReport: 0,
      liner: 0,
      courier: 0,
      fiberDrum: 0,
      transportation: 0,
      hdpeDrum: 0,
      batchChangeover: 0
    }
  });

  // Auto-generate Vendor Code on date or open modal changes
  useEffect(() => {
    if (isModalOpen && !isEditing && !partyViewOnly) {
      const vcSerial = data.settings?.serials?.VC || 1;
      const generatedCode = formatVendorCode(generateDocNumber('VC', vcSerial, new Date(formData.date)));
      setFormData(prev => ({ ...prev, vendorCode: generatedCode }));
    }
  }, [formData.date, isModalOpen, isEditing, partyViewOnly, data.settings?.serials?.VC]);

  const fillPartyForm = (party) => {
    const normalizedParty = withoutSleevingCharge(party);
    const firstProd = withoutSleevingCharge(party?.products?.[0] || {});
    const hasPartyCharges = party?.charges && Object.keys(party.charges).some((k) => k !== 'processing' && chargeAmount(party.charges[k]) > 0);
    const seedSource = hasPartyCharges ? normalizedParty : (party?.charges ? normalizedParty : firstProd);
    const seedCharges = { ...emptyProductCharges(), ...(seedSource.charges || {}) };
    delete seedCharges.processing;
    setFormData({
      ...party,
      vendorCode: formatVendorCode(party.vendorCode),
      contactPerson: partyContact(party),
      city: partyCity(party),
      status: partyStatusOf(party),
      products: (party.products || []).map(withoutSleevingCharge),
      charges: seedCharges,
      chargeNotes: { ...(seedSource.chargeNotes || {}) },
      disabledCharges: (seedSource.disabledCharges || []).filter((k) => k !== 'processing'),
      customCharges: seedSource.customCharges || []
    });
  };

  const closePartyForm = () => {
    setIsModalOpen(false);
    setIsEditing(null);
    setPartyViewOnly(false);
    setViewParty(null);
  };

  const handleView = (party) => {
    setDraftId(null);
    fillPartyForm(party);
    setIsEditing(null);
    setPartyViewOnly(true);
    setViewParty(party);
    setIsModalOpen(true);
  };

  const handleEdit = (party) => {
    if (!guardEdit({ moduleKey: 'parties', moduleLabel: 'Party', record: party, label: party?.name, path: '/parties' })) return;
    setDraftId(null);
    fillPartyForm(party);
    setPartyViewOnly(false);
    setViewParty(null);
    setIsEditing(party.id);
    setIsModalOpen(true);
  };

  const deleteParty = (id) => {
    if (window.confirm("Are you sure you want to delete this party?")) {
      deleteItemSoftly('parties', id);
    }
  };

  const STANDARD_CHARGE_DEFS = sortChargesByPriority(MASTER_CHARGE_DEFS);
  const chargeCardName = (def) => chargeDisplayName(def?.key) || def?.label || '';

  const emptyProductCharges = () => Object.fromEntries(
    STANDARD_CHARGE_DEFS.map((def) => [def.key, 0])
  );

  const chargeAmount = (value) => {
    const amount = parseFloat(value);
    return Number.isFinite(amount) ? amount : 0;
  };

  /** Drop the old Sleeving Charges box. Keep its rate on Sieving Charge when that box is empty. */
  const withoutSleevingCharge = (product = {}) => {
    const charges = { ...(product.charges || {}) };
    const chargeNotes = { ...(product.chargeNotes || {}) };
    if (!chargeAmount(charges.sieving) && chargeAmount(charges.sleeving)) {
      charges.sieving = charges.sleeving;
    }
    if (!String(chargeNotes.sieving || '').trim() && String(chargeNotes.sleeving || '').trim()) {
      chargeNotes.sieving = chargeNotes.sleeving;
    }
    delete charges.sleeving;
    delete chargeNotes.sleeving;
    return {
      ...product,
      charges,
      chargeNotes,
      disabledCharges: (product.disabledCharges || []).filter((key) => key !== 'sleeving')
    };
  };

  const handleAddProduct = () => {
    setProductData({
      name: '',
      nickname: '',
      psdReq: '90% < 10M',
      psdMethodDefault: '',
      psdNote: '',
      specialNote: '',
      notes: '',
      charges: { ...emptyProductCharges(), ...(formData.charges || {}) },
      chargeNotes: { ...(formData.chargeNotes || {}) },
      disabledCharges: [...(formData.disabledCharges || [])],
      customCharges: (formData.customCharges || []).map((c) => ({ ...c }))
    });
    setEditingProductIdx(null);
    setProductPick('');
    setIsProductModalOpen(true);
  };

  const handleEditProduct = (idx) => {
    const existing = withoutSleevingCharge(formData.products[idx] || {});
    setProductData({
      ...existing,
      charges: { ...emptyProductCharges(), ...(existing.charges || {}) },
      chargeNotes: { ...(existing.chargeNotes || {}) },
      disabledCharges: existing.disabledCharges || [],
      customCharges: existing.customCharges || []
    });
    setEditingProductIdx(idx);
    setProductPick('');
    setIsProductModalOpen(true);
  };

  const handleDeleteProduct = (idx) => {
    setFormData(prev => ({
      ...prev,
      products: prev.products.filter((_, i) => i !== idx)
    }));
  };

  const mergeCommonPartyChargesIntoProduct = (product = {}, partySource = formData) => {
    const cleanProd = withoutSleevingCharge(product);
    const commonCharges = { ...emptyProductCharges(), ...(partySource.charges || {}) };
    delete commonCharges.processing;
    const commonNotes = { ...(partySource.chargeNotes || {}) };
    STANDARD_CHARGE_DEFS.forEach((def) => {
      if (def.key !== 'processing' && !String(commonNotes[def.key] || '').trim()) {
        commonNotes[def.key] = 'Nil';
      }
    });
    const commonDisabled = (partySource.disabledCharges || []).filter((k) => k !== 'processing');
    const commonCustom = (partySource.customCharges || []).map((c) => (
      String(c?.note || '').trim() ? { ...c } : { ...c, note: 'Nil' }
    ));
    return {
      ...cleanProd,
      charges: {
        ...commonCharges,
        processing: chargeAmount(cleanProd.charges?.processing)
      },
      chargeNotes: commonNotes,
      disabledCharges: commonDisabled,
      customCharges: commonCustom
    };
  };

  const handleSaveProduct = (e) => {
    e.preventDefault();
    const method = String(productData.psdMethodDefault || '').trim();
    const psdNote = String(productData.psdNote || '').trim();
    const specialNote = String(productData.specialNote || '').trim();
    if (!method) {
      alert('Default PSD Method is required.');
      return;
    }
    if (!psdNote) {
      alert('PSD Note is required.');
      return;
    }
    if (!specialNote) {
      alert('Special Note is required.');
      return;
    }
    const savedProduct = mergeCommonPartyChargesIntoProduct({
      ...productData,
      psdMethodDefault: method,
      psdNote,
      specialNote
    }, formData);
    if (editingProductIdx !== null) {
      setFormData(prev => ({
        ...prev,
        products: prev.products.map((p, i) => i === editingProductIdx ? savedProduct : mergeCommonPartyChargesIntoProduct(p, prev))
      }));
    } else {
      setFormData(prev => ({
        ...prev,
        products: [...prev.products.map((p) => mergeCommonPartyChargesIntoProduct(p, prev)), savedProduct]
      }));
    }
    setIsProductModalOpen(false);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (partyViewOnly) return;
    try {
      const chargeNotes = { ...(formData.chargeNotes || {}) };
      STANDARD_CHARGE_DEFS.forEach((def) => {
        if (def.key !== 'processing' && !String(chargeNotes[def.key] || '').trim()) {
          chargeNotes[def.key] = 'Nil';
        }
      });
      const customCharges = (formData.customCharges || []).map((c) => (
        String(c?.note || '').trim() ? { ...c } : { ...c, note: 'Nil' }
      ));
      const cleanCharges = { ...emptyProductCharges(), ...(formData.charges || {}) };
      delete cleanCharges.processing;
      const normalizedForm = {
        ...formData,
        charges: cleanCharges,
        chargeNotes,
        disabledCharges: (formData.disabledCharges || []).filter((k) => k !== 'processing'),
        customCharges
      };
      const partyPayload = {
        ...normalizedForm,
        vendorCode: formatVendorCode(formData.vendorCode),
        products: (formData.products || []).map((p) => mergeCommonPartyChargesIntoProduct(p, normalizedForm))
      };
      if (isEditing) {
        if (!saveLockedEdit('parties', isEditing, { ...partyPayload, id: isEditing }, { moduleLabel: 'Party', label: partyPayload.name, path: '/parties' })) return;
      } else {
        const newParty = {
          ...partyPayload,
          id: Date.now().toString(),
          createdAt: new Date().toISOString()
        };
        updateData('parties', newParty);
        incrementSerial('VC');
      }
      if (draftId) deleteDraft(draftId);
      setDraftId(null);
      closePartyForm();
      resetPartyForm();
    } catch (error) {
      console.error("Failed to save party:", error);
      alert("Error saving party. Please try again.");
    }
  };

  const resetPartyForm = () => {
    setFormData({
      vendorCode: '',
      date: new Date().toISOString().split('T')[0],
      name: '',
      billAddress: '',
      gstinBill: '',
      shipAddress: '',
      gstinShip: '',
      state: '',
      stateCode: '',
      deliveryNote: '',
      tiNote: '',
      contactPerson: '',
      city: '',
      status: 'Active',
      phone1: '',
      phone2: '',
      phone3: '',
      email1: '',
      email2: '',
      email3: '',
      type: 'Customer',
      products: [],
      charges: emptyProductCharges(),
      chargeNotes: {},
      disabledCharges: [],
      customCharges: []
    });
  };

  const resetFilters = () => {
    setSearchTerm('');
    setNameFilter('');
    setCodeFilter('');
    setTypeFilter('all');
    setStatusFilter('all');
    setFromDate('');
    setToDate('');
    setCurrentPage(1);
  };

  const activeParties = newestFirst((data.parties || []).filter(p => !p.isDeleted));
  const partyRows = useMemo(() => activeParties.map((party) => ({
    party,
    contactPerson: partyContact(party),
    mobile: partyMobile(party),
    city: partyCity(party),
    status: partyStatusOf(party),
    lastActivity: partyLastActivity(data, party),
    outstanding: partyOutstanding(data, party, fyKeys, currentFY),
    activeProducts: (party.products || []).filter((prod) => String(prod?.name || '').trim()).length
  })), [activeParties, data, fyKeys, currentFY]);

  const customerCount = activeParties.filter(p => p.type === 'Customer').length;
  const supplierCount = activeParties.filter(p => p.type !== 'Customer').length;
  const onHoldCount = partyRows.filter((row) => row.status === 'On Hold').length;
  const activePartyCount = partyRows.length - onHoldCount;

  const filteredParties = partyRows.filter((row) => {
    const p = row.party;
    if (typeFilter === 'Customer' && p.type !== 'Customer') return false;
    if (typeFilter === 'Supplier' && p.type === 'Customer') return false;
    if (statusFilter !== 'all' && row.status !== statusFilter) return false;
    if (nameFilter && !String(p.name || '').toLowerCase().includes(nameFilter.toLowerCase())) return false;
    if (codeFilter && !vendorCodeMatchesQuery(p.vendorCode, codeFilter) && !String(p.vendorCode || '').toLowerCase().includes(codeFilter.toLowerCase())) return false;
    if (fromDate && row.lastActivity && row.lastActivity < fromDate) return false;
    if (toDate && row.lastActivity && row.lastActivity > toDate) return false;
    if ((fromDate || toDate) && !row.lastActivity) return false;
    if (!searchTerm) return true;
    const q = searchTerm.toLowerCase();
    return (
      (p.name || '').toLowerCase().includes(q) ||
      (p.vendorCode && vendorCodeMatchesQuery(p.vendorCode, searchTerm)) ||
      (p.gstinBill && p.gstinBill.toLowerCase().includes(q)) ||
      (p.gstinShip && p.gstinShip.toLowerCase().includes(q)) ||
      row.contactPerson.toLowerCase().includes(q) ||
      row.mobile.toLowerCase().includes(q) ||
      row.city.toLowerCase().includes(q) ||
      (p.products || []).some(prod => String(prod.name || '').toLowerCase().includes(q))
    );
  });

  const partyTotalPages = Math.max(1, Math.ceil(filteredParties.length / pageSize));
  const partySafePage = Math.min(currentPage, partyTotalPages);
  const pagedParties = filteredParties.slice((partySafePage - 1) * pageSize, partySafePage * pageSize);

  const partyProductChoices = [];
  const pushPartyProducts = (partyName, partyKey, products) => {
    (products || []).forEach((prod, idx) => {
      const name = String(prod?.name || '').trim();
      if (!name) return;
      const micron = String(prod?.psdReq || '').trim();
      const party = String(partyName || '').trim() || 'Party';
      partyProductChoices.push({
        id: `${partyKey}::${idx}::${micron}`,
        name,
        nickname: String(prod?.nickname || '').trim(),
        label: `${name} — ${party}${micron ? ` (${micron})` : ''}`
      });
    });
  };
  (data.parties || [])
    .filter((party) => party && !party.isDeleted && String(party.id) !== String(isEditing || ''))
    .forEach((party) => pushPartyProducts(party.name, party.id || party.name, party.products));
  pushPartyProducts(formData.name || 'This party', 'current', formData.products);
  partyProductChoices.sort((a, b) => a.label.localeCompare(b.label));

  const partyExportRows = filteredParties.map((row) => ({
    vendorCode: formatVendorCode(row.party.vendorCode) || '',
    name: row.party.name || '',
    type: row.party.type || '',
    contactPerson: row.contactPerson,
    mobile: row.mobile,
    city: row.city,
    gstin: [row.party.gstinBill, row.party.gstinShip].filter(Boolean).join(' / '),
    activeProducts: row.activeProducts,
    outstanding: row.outstanding,
    lastActivity: formatLastActivity(row.lastActivity),
    status: row.status
  }));
  const partyExportCols = [
    { label: 'Party Code', key: 'vendorCode' },
    { label: 'Party Name', key: 'name' },
    { label: 'Party Type', key: 'type' },
    { label: 'Contact Person', key: 'contactPerson' },
    { label: 'Mobile No.', key: 'mobile' },
    { label: 'City', key: 'city' },
    { label: 'GSTIN (Bill / Ship)', key: 'gstin' },
    { label: 'Active Product', key: 'activeProducts' },
    { label: 'Outstanding (₹)', key: 'outstanding' },
    { label: 'Last Activity', key: 'lastActivity' },
    { label: 'Status', key: 'status' }
  ];

  const handleImportParties = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      let importedRows = [];
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(await file.text());
        importedRows = Array.isArray(parsed) ? parsed : (parsed?.parties || []);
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
      let updated = 0;
      importedRows.forEach((raw, idx) => {
        const name = String(raw.name || raw['Party Name'] || raw.partyName || '').trim();
        if (!name) return;
        const existing = (data.parties || []).find((party) =>
          !party.isDeleted && String(party.name || '').trim().toLowerCase() === name.toLowerCase()
        );
        const date = recordDay(raw.date || raw['Date']) || new Date().toISOString().slice(0, 10);
        const payload = {
          name,
          type: String(raw.type || raw['Party Type'] || raw['Type'] || 'Customer').trim() || 'Customer',
          contactPerson: String(raw.contactPerson || raw['Contact Person'] || '').trim(),
          phone1: String(raw.phone1 || raw['Mobile No.'] || raw.mobile || raw.phone || '').trim(),
          city: String(raw.city || raw.City || '').trim(),
          gstinBill: String(raw.gstinBill || raw['GSTIN'] || raw.gstin || '').trim(),
          gstinShip: String(raw.gstinShip || raw['Ship GSTIN'] || raw.gstinBill || raw['GSTIN'] || raw.gstin || '').trim(),
          billAddress: String(raw.billAddress || raw['Bill Address'] || raw.address || '').trim(),
          shipAddress: String(raw.shipAddress || raw['Ship Address'] || raw.billAddress || raw.address || '').trim(),
          state: String(raw.state || raw.State || '').trim(),
          status: String(raw.status || raw.Status || 'Active').trim() === 'On Hold' ? 'On Hold' : 'Active',
          email1: String(raw.email1 || raw.email || raw.Email || '').trim()
        };
        if (existing) {
          updateItem('parties', existing.id, { ...existing, ...payload });
          updated += 1;
          return;
        }
        const vcSerial = (data.settings?.serials?.VC || 1) + added;
        updateData('parties', {
          ...payload,
          id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          vendorCode: formatVendorCode(raw.vendorCode || raw['Party Code'] || generateDocNumber('VC', vcSerial, new Date(date))),
          date,
          createdAt: new Date().toISOString(),
          products: []
        });
        incrementSerial('VC');
        added += 1;
      });
      if (added || updated) {
        alert(`Imported ${added} new part${added === 1 ? 'y' : 'ies'}${updated ? `, updated ${updated}` : ''}.`);
      } else {
        alert('No valid party rows found. Include a Party Name column.');
      }
    } catch (err) {
      alert(`Import failed: ${err?.message || err}`);
    }
  };

  return (
    <div className="eway-page">
      {!isModalOpen && (
      <>
      <header className="eway-header party-register-header">
        <div className="party-register-title">
          <span className="party-register-title-icon"><Users size={22} /></span>
          <div>
            <h1 className="eway-header-title">Party Register</h1>
            <p className="eway-header-sub">Manage customers, suppliers and other business parties.</p>
          </div>
        </div>
        <div className="eway-header-actions">
          <button type="button" className="btn btn-primary party-add-btn" onClick={() => { setDraftId(null); setPartyViewOnly(false); setViewParty(null); resetPartyForm(); setIsModalOpen(true); }}>
            <Plus size={15} /> Add New Party
          </button>
          <button type="button" className="btn party-outline-btn" onClick={() => importInputRef.current?.click()}>
            <Upload size={15} /> Import Parties
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.json"
            hidden
            onChange={handleImportParties}
          />
          <div className="party-export-wrap">
            <button type="button" className="btn party-outline-btn" onClick={() => setExportOpen((open) => !open)}>
              <Download size={15} /> Export <ChevronDown size={14} />
            </button>
            {exportOpen && (
              <div className="party-export-menu">
                <button type="button" onClick={() => { setExportOpen(false); const ws = XLSX.utils.json_to_sheet(partyExportRows.map((row) => Object.fromEntries(partyExportCols.map((col) => [col.label, row[col.key]])))); const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Parties'); XLSX.writeFile(wb, 'Parties.xlsx'); }}>Excel</button>
                <button type="button" onClick={() => { setExportOpen(false); downloadDocumentPdf({ rows: partyExportRows, columns: partyExportCols, filename: 'Parties', title: 'Party Register' }); }}>PDF</button>
                <button type="button" onClick={() => { setExportOpen(false); downloadDocumentWord({ rows: partyExportRows, columns: partyExportCols, filename: 'Parties', title: 'Party Register' }); }}>Word</button>
              </div>
            )}
          </div>
        </div>
      </header>
      <DraftTray module="parties" onOpen={(draft) => {
        const source = draft.sourceId && (data.parties || []).some((p) => String(p.id) === String(draft.sourceId) && !p.isDeleted)
          ? draft.sourceId
          : null;
        setFormData((prev) => ({ ...prev, ...(draft.payload || {}) }));
        setIsEditing(source);
        setPartyViewOnly(false);
        setViewParty(null);
        setDraftId(draft.id);
        setIsModalOpen(true);
      }} />

      <div className="eway-kpi-grid party-register-kpis">
        <button type="button" className={`eway-kpi-card tone-total ${typeFilter === 'all' && statusFilter === 'all' ? 'is-active' : ''}`} onClick={() => { setTypeFilter('all'); setStatusFilter('all'); setCurrentPage(1); }}>
          <span className="eway-kpi-icon"><Users size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Parties</span>
            <span className="eway-kpi-value">{activeParties.length}</span>
          </span>
        </button>
        <button type="button" className={`eway-kpi-card tone-generated ${statusFilter === 'Active' && typeFilter === 'all' ? 'is-active' : ''}`} onClick={() => { setTypeFilter('all'); setStatusFilter('Active'); setCurrentPage(1); }}>
          <span className="eway-kpi-icon"><CheckCircle2 size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Active Parties</span>
            <span className="eway-kpi-value">{activePartyCount}</span>
          </span>
        </button>
        <button type="button" className={`eway-kpi-card tone-ti ${typeFilter === 'Customer' ? 'is-active' : ''}`} onClick={() => { setTypeFilter('Customer'); setStatusFilter('all'); setCurrentPage(1); }}>
          <span className="eway-kpi-icon"><Users size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Customers</span>
            <span className="eway-kpi-value">{customerCount}</span>
          </span>
        </button>
        <button type="button" className={`eway-kpi-card tone-dc ${typeFilter === 'Supplier' ? 'is-active' : ''}`} onClick={() => { setTypeFilter('Supplier'); setStatusFilter('all'); setCurrentPage(1); }}>
          <span className="eway-kpi-icon"><Truck size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Suppliers</span>
            <span className="eway-kpi-value">{supplierCount}</span>
          </span>
        </button>
        <button type="button" className={`eway-kpi-card tone-pending ${statusFilter === 'On Hold' ? 'is-active' : ''}`} onClick={() => { setTypeFilter('all'); setStatusFilter('On Hold'); setCurrentPage(1); }}>
          <span className="eway-kpi-icon"><CirclePause size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">On Hold</span>
            <span className="eway-kpi-value">{onHoldCount}</span>
          </span>
        </button>
      </div>

      <div className="party-register-filters">
        <label className="party-filter-field party-filter-search">
          <span>Search Party</span>
          <div className="eway-search-box">
            <Search size={16} className="eway-search-icon" />
            <input
              type="text"
              className="input-field"
              placeholder="Search by Party Name / Code / GSTIN..."
              value={searchTerm}
              onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }}
            />
          </div>
        </label>
        <label className="party-filter-field">
          <span>Party Name</span>
          <input
            type="text"
            className="input-field"
            placeholder="Enter party name..."
            value={nameFilter}
            onChange={(e) => { setNameFilter(e.target.value); setCurrentPage(1); }}
          />
        </label>
        <label className="party-filter-field">
          <span>Party Code</span>
          <input
            type="text"
            className="input-field"
            placeholder="Enter party code..."
            value={codeFilter}
            onChange={(e) => { setCodeFilter(e.target.value); setCurrentPage(1); }}
          />
        </label>
        <label className="party-filter-field">
          <span>Party Type</span>
          <SearchableSelect className="input-field" value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setCurrentPage(1); }} placeholder="All Type" remember={false}>
            <option value="all">-- All Type --</option>
            <option value="Customer">Customer</option>
            <option value="Supplier">Supplier</option>
          </SearchableSelect>
        </label>
        <label className="party-filter-field">
          <span>Status</span>
          <SearchableSelect className="input-field" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setCurrentPage(1); }} placeholder="All Status" remember={false}>
            <option value="all">All Status</option>
            <option value="Active">Active</option>
            <option value="On Hold">On Hold</option>
          </SearchableSelect>
        </label>
        <div className="party-filter-field party-filter-dates">
          <span>Last Activity</span>
          <div className="party-filter-date-row">
            <DateField className="input-field" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setCurrentPage(1); }} />
            <em>To</em>
            <DateField className="input-field" value={toDate} onChange={(e) => { setToDate(e.target.value); setCurrentPage(1); }} />
          </div>
        </div>
        <div className="eway-filter-actions party-filter-actions">
          <button type="button" className="btn btn-primary eway-search-btn" onClick={() => setCurrentPage(1)}>
            <Search size={14} /> Search
          </button>
          <button type="button" className="btn party-outline-btn" title="Reset filters" onClick={resetFilters}>
            <RotateCw size={15} /> Reset
          </button>
        </div>
      </div>

      <div className="eway-table-card party-register-table-card">
        <div className="eway-table-wrap">
          <table className="eway-table party-register-table">
            <thead>
              <tr>
                <th style={{ width: '52px', textAlign: 'center' }}>Sr. No.</th>
                <th>Party Code</th>
                <th>Party Name</th>
                <th>Party Type</th>
                <th>Contact Person</th>
                <th>Mobile No.</th>
                <th>City</th>
                <th>GSTIN (Bill / Ship)</th>
                <th style={{ textAlign: 'center' }}>Active Product</th>
                <th style={{ textAlign: 'right' }}>Outstanding (₹)</th>
                <th>Last Activity</th>
                <th>Status</th>
                <th style={{ textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pagedParties.length === 0 ? (
                <tr>
                  <td colSpan="13" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>No parties found.</td>
                </tr>
              ) : (
                pagedParties.map((row, idx) => {
                  const party = row.party;
                  return (
                    <tr key={party.id}>
                      <td style={{ textAlign: 'center', fontWeight: 600 }}>{(partySafePage - 1) * pageSize + idx + 1}</td>
                      <td style={{ fontWeight: 700 }}>{formatVendorCode(party.vendorCode) || 'N/A'}</td>
                      <td className="eway-wrap-cell" style={{ fontWeight: 600 }}>
                        <button
                          type="button"
                          className="eway-doc-link"
                          onClick={() => handleView(party)}
                          title={`Open ${party.name}`}
                        >
                          {party.name}
                        </button>
                      </td>
                      <td>
                        <span className={`party-type-pill ${party.type === 'Customer' ? 'is-customer' : 'is-supplier'}`}>
                          {party.type || '—'}
                        </span>
                      </td>
                      <td>{row.contactPerson || '—'}</td>
                      <td>{row.mobile || '—'}</td>
                      <td>{row.city || '—'}</td>
                      <td>{party.gstinBill || party.gstinShip || '—'}</td>
                      <td style={{ textAlign: 'center' }}>{row.activeProducts || '—'}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>
                        {formatMoney(row.outstanding, { grouped: true, symbol: true }) || '₹0.00'}
                      </td>
                      <td>{formatLastActivity(row.lastActivity)}</td>
                      <td>
                        <span className={`party-status-pill ${row.status === 'On Hold' ? 'is-hold' : 'is-active'}`}>
                          {row.status}
                        </span>
                      </td>
                      <td>
                        <div className="eway-row-actions">
                          <button type="button" className="eway-icon-btn" title="View Party" onClick={() => handleView(party)}>
                            <Eye size={14} />
                          </button>
                          <button type="button" className="eway-icon-btn" title="Edit Party" onClick={() => handleEdit(party)}>
                            <Pencil size={14} />
                          </button>
                          <button type="button" className="eway-icon-btn is-danger" title="Delete Party" onClick={() => deleteParty(party.id)}>
                            <Trash2 size={14} />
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

        <div className="eway-pagination-bar party-register-pagination">
          <div className="eway-page-size">
            <span>Show</span>
            <select className="input-field" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}>
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
            <span>entries</span>
            <span className="party-page-summary">
              {filteredParties.length === 0
                ? 'Showing 0 entries'
                : `Showing ${(partySafePage - 1) * pageSize + 1} to ${Math.min(partySafePage * pageSize, filteredParties.length)} of ${filteredParties.length} entries`}
            </span>
          </div>
          <div className="eway-pager">
            <button type="button" className="eway-page-btn" disabled={partySafePage <= 1} onClick={() => setCurrentPage(1)}><ChevronsLeft size={14} /></button>
            <button type="button" className="eway-page-btn" disabled={partySafePage <= 1} onClick={() => setCurrentPage(partySafePage - 1)}><ChevronLeft size={14} /></button>
            {Array.from({ length: partyTotalPages }, (_, i) => i + 1)
              .filter((p) => p === 1 || p === partyTotalPages || Math.abs(p - partySafePage) <= 2)
              .reduce((nodes, p, i, arr) => {
                if (i > 0 && p - arr[i - 1] > 1) {
                  nodes.push(<span key={`gap-${p}`} className="party-page-ellipsis">...</span>);
                }
                nodes.push(
                  <button key={p} type="button" className={`eway-page-btn ${p === partySafePage ? 'is-active' : ''}`} onClick={() => setCurrentPage(p)}>{p}</button>
                );
                return nodes;
              }, [])}
            <button type="button" className="eway-page-btn" disabled={partySafePage >= partyTotalPages} onClick={() => setCurrentPage(partySafePage + 1)}><ChevronRight size={14} /></button>
            <button type="button" className="eway-page-btn" disabled={partySafePage >= partyTotalPages} onClick={() => setCurrentPage(partyTotalPages)}><ChevronsRight size={14} /></button>
          </div>
        </div>
      </div>
      </>
      )}

      {/* Main Party Form — card sections like reference */}
      {isModalOpen && (
        <div className="page-form-overlay party-form-page">
          <form onSubmit={handleSubmit} className={`party-form${partyViewOnly ? ' is-view' : ''}`}>
            <header className="party-form-header">
              <button
                type="button"
                className="party-back-btn"
                onClick={closePartyForm}
              >
                <ArrowLeft size={18} /> Back
              </button>
              <div className="party-form-title-wrap">
                <h1>{partyViewOnly ? (formData.name || 'Party Details') : (isEditing ? 'Modify Party' : 'Register New Party')}</h1>
                <p>{partyViewOnly ? 'Party details, address and billing information.' : (isEditing ? 'Update party details and product charge configuration.' : 'Add new party details and configure contact & billing information.')}</p>
              </div>
              <div className="party-form-code">Code: {formatVendorCode(formData.vendorCode) || '—'}</div>
            </header>

            <section className="premium-card party-section-card">
              <h3 className="party-section-title">Basic Information</h3>
              <div className="party-grid-3">
                <div>
                  <label>Document Date *</label>
                  <DateField
                    className="input-field"
                    required
                    disabled={partyViewOnly}
                    value={formData.date}
                    onChange={e => setFormData({...formData, date: e.target.value})}
                  />
                </div>
                <div>
                  <label>Vendor Code</label>
                  <input
                    type="text"
                    className="input-field party-readonly-field"
                    readOnly
                    value={formatVendorCode(formData.vendorCode)}
                  />
                </div>
                <div>
                  <label>Party Type</label>
                  <SearchableSelect
                    className="input-field"
                    disabled={partyViewOnly}
                    value={formData.type}
                    onChange={e => setFormData({...formData, type: e.target.value})}
                  >
                    <option value="Customer">Customer</option>
                    <option value="Supplier">Supplier</option>
                  </SearchableSelect>
                </div>
                <div className="party-span-all">
                  <label>Party Name *</label>
                  <input
                    type="text"
                    className="input-field"
                    required
                    readOnly={partyViewOnly}
                    placeholder="Enter official registered name"
                    value={formData.name}
                    onChange={e => setFormData({...formData, name: e.target.value})}
                  />
                </div>
                <div>
                  <label>Contact Person</label>
                  <input
                    type="text"
                    className="input-field"
                    readOnly={partyViewOnly}
                    placeholder="Primary contact name"
                    value={formData.contactPerson || ''}
                    onChange={e => setFormData({...formData, contactPerson: e.target.value})}
                  />
                </div>
                <div>
                  <label>City</label>
                  <input
                    type="text"
                    className="input-field"
                    readOnly={partyViewOnly}
                    placeholder="City"
                    value={formData.city || ''}
                    onChange={e => setFormData({...formData, city: e.target.value})}
                  />
                </div>
                <div>
                  <label>Status</label>
                  <SearchableSelect
                    className="input-field"
                    disabled={partyViewOnly}
                    value={formData.status || 'Active'}
                    onChange={e => setFormData({...formData, status: e.target.value})}
                  >
                    <option value="Active">Active</option>
                    <option value="On Hold">On Hold</option>
                  </SearchableSelect>
                </div>
              </div>
            </section>

            <section className="premium-card party-section-card">
              <h3 className="party-section-title">Address & GST Details</h3>
              <div className="party-grid-2">
                <div>
                  <label>Bill To Address *</label>
                  <textarea
                    className="input-field"
                    rows="3"
                    required
                    readOnly={partyViewOnly}
                    placeholder="Type each print line, then press Enter"
                    value={formData.billAddress}
                    onChange={e => setFormData({...formData, billAddress: e.target.value})}
                  />
                  <label style={{ marginTop: '0.75rem' }}>Bill To GSTIN# *</label>
                  <input
                    type="text"
                    className="input-field"
                    required
                    readOnly={partyViewOnly}
                    placeholder="e.g. 24AAAAA0000A1Z"
                    value={formData.gstinBill}
                    onChange={e => setFormData({...formData, gstinBill: e.target.value})}
                  />
                </div>
                <div>
                  <label>Ship To Address *</label>
                  <textarea
                    className="input-field"
                    rows="3"
                    required
                    readOnly={partyViewOnly}
                    placeholder="Type each print line, then press Enter"
                    value={formData.shipAddress}
                    onChange={e => setFormData({...formData, shipAddress: e.target.value})}
                  />
                  <label style={{ marginTop: '0.75rem' }}>Ship To GSTIN# *</label>
                  <input
                    type="text"
                    className="input-field"
                    required
                    readOnly={partyViewOnly}
                    placeholder="e.g. 24AAAAA0000A1Z"
                    value={formData.gstinShip}
                    onChange={e => setFormData({...formData, gstinShip: e.target.value})}
                  />
                </div>
                <div className="party-span-all">
                  <label>State</label>
                  <SearchableSelect
                    className="input-field"
                    disabled={partyViewOnly}
                    value={formData.state || ''}
                    placeholder="Select state"
                    allowCustom
                    memoryKey="party-state"
                    onChange={(e) => {
                      const state = e.target.value;
                      setFormData({
                        ...formData,
                        state,
                        stateCode: stateCodeForName(state)
                      });
                    }}
                  >
                    <option value="">Select state</option>
                    {INDIAN_STATES.map((s) => (
                      <option key={s.code} value={s.name}>{s.name}</option>
                    ))}
                  </SearchableSelect>
                </div>
              </div>
            </section>

            <section className="premium-card party-section-card">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.25rem' }}>
                <div>
                  <h3 className="party-section-title">Delivery Challan Description Notes</h3>
                  <textarea
                    className="input-field"
                    rows="3"
                    readOnly={partyViewOnly}
                    placeholder="Prints in the Delivery Challan description for this party"
                    value={formData.deliveryNote || ''}
                    onChange={e => setFormData({ ...formData, deliveryNote: e.target.value })}
                  />
                </div>
                <div>
                  <h3 className="party-section-title">Tax Invoice Notes</h3>
                  <textarea
                    className="input-field"
                    rows="3"
                    readOnly={partyViewOnly}
                    placeholder="Prints in the Tax Invoice description / notes for this party"
                    value={formData.tiNote || ''}
                    onChange={e => setFormData({ ...formData, tiNote: e.target.value })}
                  />
                </div>
              </div>
            </section>

            <section className="premium-card party-section-card">
              <h3 className="party-section-title">Contact Details</h3>
              <div className="party-grid-3">
                <div>
                  <label>Contact Number 1</label>
                  <input
                    type="text"
                    className="input-field"
                    readOnly={partyViewOnly}
                    placeholder="Primary contact"
                    value={formData.phone1}
                    onChange={e => setFormData({...formData, phone1: e.target.value})}
                  />
                </div>
                <div>
                  <label>Contact Number 2</label>
                  <input
                    type="text"
                    className="input-field"
                    readOnly={partyViewOnly}
                    placeholder="Alternative"
                    value={formData.phone2}
                    onChange={e => setFormData({...formData, phone2: e.target.value})}
                  />
                </div>
                <div>
                  <label>Contact Number 3</label>
                  <input
                    type="text"
                    className="input-field"
                    readOnly={partyViewOnly}
                    placeholder="Landline / Other"
                    value={formData.phone3}
                    onChange={e => setFormData({...formData, phone3: e.target.value})}
                  />
                </div>
                <div>
                  <label>Email ID 1</label>
                  <input
                    type="email"
                    className="input-field"
                    readOnly={partyViewOnly}
                    placeholder="primary@company.com"
                    value={formData.email1}
                    onChange={e => setFormData({...formData, email1: e.target.value})}
                  />
                </div>
                <div>
                  <label>Email ID 2</label>
                  <input
                    type="email"
                    className="input-field"
                    readOnly={partyViewOnly}
                    placeholder="accounts@company.com"
                    value={formData.email2}
                    onChange={e => setFormData({...formData, email2: e.target.value})}
                  />
                </div>
                <div>
                  <label>Email ID 3</label>
                  <input
                    type="email"
                    className="input-field"
                    readOnly={partyViewOnly}
                    placeholder="shipping@company.com"
                    value={formData.email3}
                    onChange={e => setFormData({...formData, email3: e.target.value})}
                  />
                </div>
              </div>
            </section>

            <section className="premium-card party-section-card">
              <div className="party-section-head">
                <h3 className="party-section-title">Products & Default Invoice Charges</h3>
                {!partyViewOnly && (
                <button type="button" className="btn btn-primary" style={{ padding: '0.45rem 0.9rem', fontSize: '0.8rem' }} onClick={handleAddProduct}>
                  <Plus size={14} /> Add Product Config
                </button>
                )}
              </div>
              <div className="party-products-table-wrap">
                <table className="party-products-table">
                  <thead>
                    <tr>
                      <th>Product Name</th>
                      <th>Nick Name</th>
                      <th>PSD Req</th>
                      <th>Cleaning Chg</th>
                      <th>Filter Bag</th>
                      <th>Processing</th>
                      <th>Sieving</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {formData.products.length === 0 ? (
                      <tr>
                        <td colSpan="8" className="party-empty-cell">No products configured for this party. Add a config above.</td>
                      </tr>
                    ) : (
                      formData.products.map((prod, idx) => (
                        <tr key={idx}>
                          <td style={{ fontWeight: 600 }}>{prod.name}</td>
                          <td>{prod.nickname || 'N/A'}</td>
                          <td>{prod.psdReq}</td>
                          <td>₹{formData.charges?.cleaning ?? prod.charges?.cleaning ?? 0}</td>
                          <td>₹{formData.charges?.filterBag ?? prod.charges?.filterBag ?? 0}</td>
                          <td>₹{prod.charges?.processing || 0}</td>
                          <td>₹{formData.charges?.sieving ?? prod.charges?.sieving ?? 0}</td>
                          <td>
                            {!partyViewOnly && (
                            <div style={{ display: 'flex', gap: '0.35rem' }}>
                              <button type="button" className="btn" style={{ padding: '0.25rem', background: 'transparent' }} onClick={() => handleEditProduct(idx)}>
                                <Pencil size={12} />
                              </button>
                              <button type="button" className="btn" style={{ padding: '0.25rem', background: 'transparent', color: 'rgba(239, 68, 68, 0.7)' }} onClick={() => handleDeleteProduct(idx)}>
                                <Trash2 size={12} />
                              </button>
                            </div>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Party Default Standard Charge Rates (₹) */}
            <section className="premium-card party-section-card" style={{ padding: 0, overflow: 'hidden', border: '1px solid #ddd6fe' }}>
              <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.75rem',
                padding: '0.75rem 1rem',
                background: '#5b1c85',
                color: '#fff',
                flexWrap: 'wrap'
              }}>
                <h4 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700 }}>Default Standard Charge Rates (₹)</h4>
                {!partyViewOnly && (
                  <button
                    type="button"
                    className="btn"
                    style={{
                      padding: '0.3rem 0.7rem',
                      fontSize: '0.75rem',
                      background: '#fff',
                      color: '#5b1c85',
                      border: '1px solid #c4b5fd',
                      fontWeight: 600
                    }}
                    onClick={() => setFormData(prev => ({
                      ...prev,
                      customCharges: [...(prev.customCharges || []), { name: '', hsn: '', rate: '', note: '' }]
                    }))}
                  >
                    + Add Custom Charge
                  </button>
                )}
              </div>
              <p style={{ margin: 0, padding: '0.55rem 1rem', fontSize: '0.75rem', color: '#6d28d9', background: '#f5f3ff' }}>
                Set default rates for this party. Remove a box to hide it; restore from Hidden charges below.
              </p>

              <div style={{ padding: '0.85rem 1rem 1rem', background: '#fff' }}>
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))',
                  gap: '0.65rem',
                  marginBottom: ((formData.disabledCharges || []).length > 0 || (formData.customCharges || []).length > 0) ? '0.85rem' : 0
                }}>
                  {STANDARD_CHARGE_DEFS.filter(def => def.key !== 'processing' && !(formData.disabledCharges || []).includes(def.key)).map(def => (
                    <div
                      key={`party-std-${def.key}`}
                      style={{
                        border: '1px solid #c4b5fd',
                        borderRadius: '10px',
                        background: '#f5f3ff',
                        padding: '0.65rem 0.75rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.35rem',
                        position: 'relative',
                        minWidth: 0
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.4rem' }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#5b1c85', lineHeight: 1.25 }}>
                          {chargeCardName(def)}
                        </span>
                        {!partyViewOnly && (
                          <button
                            type="button"
                            title="Remove this charge"
                            onClick={() => {
                              setFormData(prev => ({
                                ...prev,
                                disabledCharges: [...(prev.disabledCharges || []), def.key],
                                charges: { ...(prev.charges || {}), [def.key]: 0 }
                              }));
                            }}
                            style={{
                              background: 'none',
                              border: 'none',
                              cursor: 'pointer',
                              color: 'rgba(100, 116, 139, 0.7)',
                              padding: 0,
                              lineHeight: 1,
                              display: 'flex',
                              flexShrink: 0
                            }}
                          >
                            <X size={14} />
                          </button>
                        )}
                      </div>
                      <MoneyDecimalInput
                        allowEmpty
                        className="input-field"
                        placeholder="0"
                        disabled={partyViewOnly}
                        style={{ padding: '0.35rem 0.5rem', fontSize: '0.85rem', background: '#fff' }}
                        value={formData.charges?.[def.key]}
                        onChange={(v) => setFormData(prev => ({
                          ...prev,
                          charges: { ...(prev.charges || {}), [def.key]: parseChargeRateInput(v) }
                        }))}
                      />
                      {def.hint && (
                        <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>{def.hint}</span>
                      )}
                      <div>
                        <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.15rem' }}>
                          Print note
                        </span>
                        <ChargeNoteInput
                          value={formData.chargeNotes?.[def.key] || 'Nil'}
                          disabled={partyViewOnly}
                          onChange={(val) => setFormData(prev => ({
                            ...prev,
                            chargeNotes: { ...(prev.chargeNotes || {}), [def.key]: val }
                          }))}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {(formData.disabledCharges || []).filter(key => key !== 'processing').length > 0 && !partyViewOnly && (
                  <div style={{ marginBottom: (formData.customCharges || []).length > 0 ? '0.85rem' : 0 }}>
                    <p style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: '0.4rem' }}>
                      Hidden charges (click to restore):
                    </p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                      {(formData.disabledCharges || []).filter(key => key !== 'processing').map(key => {
                        const def = STANDARD_CHARGE_DEFS.find(d => d.key === key);
                        return (
                          <button
                            key={`party-restore-${key}`}
                            type="button"
                            onClick={() => setFormData(prev => ({
                              ...prev,
                              disabledCharges: (prev.disabledCharges || []).filter(k => k !== key)
                            }))}
                            style={{
                              fontSize: '0.72rem',
                              padding: '0.25rem 0.55rem',
                              background: '#f5f3ff',
                              border: '1px dashed #c4b5fd',
                              borderRadius: '999px',
                              color: '#5b1c85',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.25rem',
                              fontWeight: 600
                            }}
                          >
                            <Plus size={12} />
                            {chargeCardName(def) || key}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {(formData.customCharges || []).length > 0 && (
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))',
                    gap: '0.65rem'
                  }}>
                    {(formData.customCharges || []).map((charge, idx) => (
                      <div
                        key={`party-custom-${idx}`}
                        style={{
                          border: '1px solid #c4b5fd',
                          borderRadius: '10px',
                          background: '#f5f3ff',
                          padding: '0.65rem 0.75rem',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.35rem'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.4rem' }}>
                          <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#5b1c85' }}>Custom Charge</span>
                          {!partyViewOnly && (
                            <button
                              type="button"
                              title="Remove"
                              onClick={() => {
                                const newCharges = (formData.customCharges || []).filter((_, i) => i !== idx);
                                setFormData(prev => ({ ...prev, customCharges: newCharges }));
                              }}
                              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: 0 }}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                        <input
                          type="text"
                          className="input-field"
                          placeholder="Charge name"
                          disabled={partyViewOnly}
                          style={{ padding: '0.3rem 0.45rem', fontSize: '0.8rem', background: '#fff' }}
                          value={charge.name}
                          onChange={e => {
                            const newCharges = [...(formData.customCharges || [])];
                            newCharges[idx] = { ...newCharges[idx], name: e.target.value };
                            setFormData(prev => ({ ...prev, customCharges: newCharges }));
                          }}
                        />
                        <input
                          type="text"
                          className="input-field"
                          placeholder="HSN Code"
                          disabled={partyViewOnly}
                          style={{ padding: '0.3rem 0.45rem', fontSize: '0.8rem', background: '#fff' }}
                          value={charge.hsn}
                          onChange={e => {
                            const newCharges = [...(formData.customCharges || [])];
                            newCharges[idx] = { ...newCharges[idx], hsn: e.target.value };
                            setFormData(prev => ({ ...prev, customCharges: newCharges }));
                          }}
                        />
                        <MoneyDecimalInput
                          allowEmpty
                          className="input-field"
                          placeholder="Rate (₹)"
                          disabled={partyViewOnly}
                          style={{ padding: '0.3rem 0.45rem', fontSize: '0.8rem', background: '#fff' }}
                          value={charge.rate}
                          onChange={(v) => {
                            const newCharges = [...(formData.customCharges || [])];
                            newCharges[idx] = { ...newCharges[idx], rate: parseChargeRateInput(v) };
                            setFormData(prev => ({ ...prev, customCharges: newCharges }));
                          }}
                        />
                        <ChargeNoteInput
                          value={charge.note || 'Nil'}
                          disabled={partyViewOnly}
                          onChange={(val) => {
                            const newCharges = [...(formData.customCharges || [])];
                            newCharges[idx] = { ...newCharges[idx], note: val };
                            setFormData(prev => ({ ...prev, customCharges: newCharges }));
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <div className="party-form-actions">
              {partyViewOnly ? (
                <>
                  <button type="button" className="btn" onClick={() => navigate('/processing-sheet', { state: { partyName: formData.name } })}>Open Processing Sheet</button>
                  <button type="button" className="btn" onClick={closePartyForm}>Close</button>
                  <button type="button" className="btn btn-primary" onClick={() => handleEdit(viewParty || formData)}>Edit Party</button>
                </>
              ) : (
                <>
                  <button type="button" className="btn" onClick={() => { setDraftId(null); closePartyForm(); }}>Cancel</button>
                  <SaveDraftButton
                    module="parties"
                    title={formData.name || formData.vendorCode || 'Party'}
                    payload={formData}
                    draftId={draftId}
                    sourceId={isEditing || ''}
                    onSaved={() => { setDraftId(null); closePartyForm(); }}
                  />
                  <button type="submit" className="btn btn-primary">{isEditing ? 'Apply Updates' : 'Confirm Registration'}</button>
                </>
              )}
            </div>
          </form>
        </div>
      )}

      {/* Associated Product Configuration Sub-Modal */}
      {isProductModalOpen && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: '680px', maxWidth: '95%', maxHeight: '90vh', overflowY: 'auto' }}>
            <h3 style={{ marginBottom: '1.25rem' }}>{editingProductIdx !== null ? 'Modify Product Config' : 'Configure New Product & Charges'}</h3>
            <form onSubmit={handleSaveProduct}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                <div>
                  <label>Product Name (Chemical) *</label>
                  <SearchableSelect
                    className="input-field"
                    required
                    allowCustom
                    remember={false}
                    placeholder="Select a party product or type a new name"
                    value={productPick || productData.name}
                    onChange={(e) => {
                      const value = e.target.value;
                      const hit = partyProductChoices.find((item) => item.id === value);
                      if (hit) {
                        setProductPick(hit.id);
                        setProductData((prev) => ({
                          ...prev,
                          name: hit.name,
                          nickname: hit.nickname
                        }));
                        return;
                      }
                      setProductPick('');
                      setProductData((prev) => ({ ...prev, name: value }));
                    }}
                  >
                    <option value="">Select party product...</option>
                    {partyProductChoices.map((item) => (
                      <option key={item.id} value={item.id}>{item.label}</option>
                    ))}
                  </SearchableSelect>
                  <span style={{ display: 'block', marginTop: '0.3rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    Products already configured on a party are listed as Product — Party. Type a name if this product is new.
                  </span>
                </div>
                <div>
                  <label>Nick Name (Hidden in PDF/Prints)</label>
                  <input 
                    type="text" 
                    className="input-field" 
                    placeholder="Short code (e.g. Feno)"
                    value={productData.nickname}
                    onChange={e => setProductData({...productData, nickname: e.target.value})}
                  />
                </div>
                <div>
                  <label>PSD Requirement *</label>
                  <SearchableSelect
                    className="input-field"
                    required
                    value={productData.psdReq || ''}
                    onChange={(e) => setProductData({ ...productData, psdReq: e.target.value })}
                  >
                    <option value="">Select...</option>
                    {(data.psdRequirements || []).map((r, idx) => (
                      <option key={idx} value={r}>{r}</option>
                    ))}
                    {!(data.psdRequirements || []).some((r) => String(r).trim().toUpperCase() === 'N/A') && (
                      <option value="N/A">N/A</option>
                    )}
                  </SearchableSelect>
                </div>
                <div>
                  <label>Default PSD Method *</label>
                  <SearchableSelect
                    className="input-field"
                    required
                    allowCustom={false}
                    remember={false}
                    value={productData.psdMethodDefault || ''}
                    onChange={e => setProductData({ ...productData, psdMethodDefault: e.target.value })}
                  >
                    <option value="">Select...</option>
                    <option value="Dry- By Uma Method">Dry- By Uma Method</option>
                    <option value="Wet- By Uma Method">Wet- By Uma Method</option>
                    <option value="Dry- By Party Method">Dry- By Party Method</option>
                    <option value="Wet- By Party Method">Wet- By Party Method</option>
                    <option value="N/A">N/A</option>
                  </SearchableSelect>
                </div>
                <div>
                  <label>PSD Note (200+ Characters) *</label>
                  <textarea
                    className="input-field"
                    rows={6}
                    required
                    placeholder={'One detail per line\nOld mill\nNew jet\nFast ventury'}
                    value={productData.psdNote}
                    onChange={e => setProductData({...productData, psdNote: e.target.value})}
                  />
                </div>
                <div>
                  <label>Special Note *</label>
                  <textarea
                    className="input-field"
                    rows={6}
                    required
                    placeholder={'One detail per line\nCarries to BPR Special Note'}
                    value={productData.specialNote || ''}
                    onChange={e => setProductData({ ...productData, specialNote: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 320px) 1fr', gap: '1rem', margin: '1rem 0', alignItems: 'start' }}>
                <div>
                  <label>Processing Charges (₹)</label>
                  <MoneyDecimalInput
                    allowEmpty
                    className="input-field"
                    placeholder="0"
                    value={productData.charges?.processing}
                    onChange={(v) => setProductData(prev => ({
                      ...prev,
                      charges: { ...(prev.charges || {}), processing: parseChargeRateInput(v) }
                    }))}
                  />
                </div>
                <div>
                  <label>Additional Notes / Remarks</label>
                  <textarea
                    className="input-field"
                    rows="2"
                    placeholder="Any custom terms or notes for this product"
                    value={productData.notes}
                    onChange={e => setProductData({ ...productData, notes: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
                <button type="button" className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={() => setIsProductModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Save Product Configuration</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Parties;

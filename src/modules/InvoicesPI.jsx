import { formatMoney, toNumber } from '../utils/numberFormat';
import QtyDecimalInput, { MoneyDecimalInput } from '../components/QtyDecimalInput';
import { formatDate, getDefaultFiscalYearRange, newestFirst } from '../utils/dateUtils';
import { keepStaffWindow } from '../utils/staffDataWindow';
import { useIsStaff } from '../hooks/useIsStaff';
import { useState, useEffect, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { generateDocNumber, nextAvailableDocNumber } from '../utils/numbering';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Coins,
  Eye,
  FileSpreadsheet,
  FileText,
  Hourglass,
  IndianRupee,
  List,
  PauseCircle,
  Pencil,
  Plus,
  Receipt,
  RotateCw,
  Search,
  Trash2,
  X
} from 'lucide-react';
import DocCreationLogModal from '../components/DocCreationLogModal';
import { viewPDF } from '../utils/pdfExport';
import { downloadDocumentExcel, downloadDocumentPdf } from '../utils/documentFileExport';
import ExportButton from '../components/ExportButton';
import DocChargeRow from '../components/DocChargeRow';
import DateField from '../components/DateField';
import GstTaxBlock from '../components/GstTaxBlock';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import StatusTabBar from '../components/StatusTabBar';
import OnHoldLongPendingSection, { HoldReasonModal } from '../components/OnHoldLongPendingSection';
import { getReceiptPaymentTotal } from '../utils/paymentTotals';
import { GST_TYPE_CGST_SGST, normalizeGstType } from '../utils/taxInvoiceLayout';
import { DEFAULT_PI_TERMS_TEXT } from '../utils/printTheme';
import {
  STANDARD_CHARGES_LIST,
  defaultChargeFlags,
  defaultChargeRates,
  emptyChargeQtys,
  calcStandardChargesSubtotal,
  parseChargeFieldValue,
  qtyInputValue,
  rateInputValue,
  mergeSavedDocCharges,
  getFreshMaterialReceipt,
  findAnyProformaInvoice,
  initProductChargesFromMR,
  normalizeProductChargesFromDoc,
  sanitizeProductCharges,
  calcProductChargesSubtotal,
  enrichPIForPrint,
  getChargeSlotQty,
  formatChargeSlotLabel
} from '../utils/documentCharges';
import {
  getReceiptProductLabel,
  getReceiptProductNames,
  getReceiptProductSummaries,
  getProductQty,
  getProductDisplayIndex,
  getMRReceivedQty,
  receiptProductOptions,
  resolveDocNickAndPsd
} from '../utils/receiptProducts';
import SearchableSelect from '../components/SearchableSelect';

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

const collectBatchText = (mr, pi) => {
  const parts = [];
  (mr?.batches || []).forEach((b) => { if (b?.batchNo) parts.push(b.batchNo); });
  (mr?.products || []).forEach((p) => {
    (p?.batches || []).forEach((b) => { if (b?.batchNo) parts.push(b.batchNo); });
  });
  (pi?.productSummaries || []).forEach((p) => { if (p?.batchNo) parts.push(p.batchNo); });
  return parts.join(' ');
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

const InvoicesPI = () => {
  const { data, updateData, updateItem, deleteItemSoftly, ensureSerialAtLeast, deleteDraft } = useAppContext();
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
  const [selectedMR, setSelectedMR] = useState(null);

  // PI Form State
  const [form, setForm] = useState({
    invoiceNo: '',
    date: new Date().toISOString().split('T')[0],
    partyDocNo: '',
    partyDocDate: '',
    partyName: '',
    productName: '',
    nickName: '',
    psdReq: '',
    productSummaries: [],
    hsnCode: '',
    billAddress: '',
    shipAddress: '',
    gstinBill: '',
    gstinShip: '',
    dcNo: 'Verbal',
    dcDate: '',
    qty: 0,
    charges: defaultChargeFlags(),
    rates: defaultChargeRates(),
    qtys: emptyChargeQtys(),
    discount: 0,
    advanceAmount: '',
    taxRate: 18,
    gstType: GST_TYPE_CGST_SGST,
    terms: DEFAULT_PI_TERMS_TEXT,
    customCharges: [], // Array of { name: '', hsn: '', rate: 0, qty: 0, checked: true }
    productCharges: {}
  });

  const activeMR = editingDoc
    ? getFreshMaterialReceipt(data.materialReceipts, editingDoc.receiptId)
    : selectedMR
      ? getFreshMaterialReceipt(data.materialReceipts, selectedMR)
      : null;
  const party = data.parties.find(p => p.id === activeMR?.partyId);

  const buildFormFromMR = (mr, docDate) => {
    const freshMR = getFreshMaterialReceipt(data.materialReceipts, mr);
    if (!freshMR) return null;
    const prodOpts = receiptProductOptions(freshMR, data);
    const mrParty = prodOpts.party || data.parties.find(p => p.id === freshMR.partyId);
    const productLabel = getReceiptProductLabel(freshMR, prodOpts);
    const productSummaries = getReceiptProductSummaries(freshMR, prodOpts).filter(p => p.batchCount > 0 || p.qty > 0);
    const materialQty = getMRReceivedQty(freshMR, prodOpts)
      || productSummaries.reduce((sum, p) => sum + (parseFloat(p.qty) || 0), 0)
      || 0;
    const productCharges = initProductChargesFromMR(freshMR, mrParty, prodOpts);
    const firstProd = (mrParty?.products || []).find(
      (p) => String(p.name || '').trim().toLowerCase() === String(productSummaries[0]?.prodName || productLabel || '').split(',')[0].trim().toLowerCase()
    );
    const nickPsd = resolveDocNickAndPsd(freshMR, mrParty, productSummaries[0]?.prodName || productLabel);
    const piSerial = data.settings?.serials?.PI || 1;
    return {
      invoiceNo: generateDocNumber('PI', piSerial, new Date(docDate)),
      date: docDate,
      partyDocNo: freshMR.partyDocNo,
      partyDocDate: freshMR.partyDocDate,
      partyName: freshMR.partyName,
      productName: productLabel,
      nickName: nickPsd.nickName,
      psdReq: nickPsd.psdReq,
      productSummaries,
      hsnCode: firstProd?.hsn || '',
      billAddress: freshMR.billAddress || mrParty?.billAddress || '',
      shipAddress: freshMR.shipAddress || mrParty?.shipAddress || '',
      gstinBill: freshMR.gstinBill || mrParty?.gstinBill || '',
      gstinShip: freshMR.gstinShip || mrParty?.gstinShip || '',
      dcNo: 'Verbal',
      dcDate: docDate,
      qty: materialQty,
      productCharges,
      charges: defaultChargeFlags(),
      rates: defaultChargeRates(),
      qtys: emptyChargeQtys(),
      customCharges: [],
      discount: 0,
      advanceAmount: '',
      taxRate: 18,
    gstType: GST_TYPE_CGST_SGST,
      terms: DEFAULT_PI_TERMS_TEXT
    };
  };

  useEffect(() => {
    if (!isModalOpen || draftId) return;

    if (editingDoc) {
      const mr = getFreshMaterialReceipt(data.materialReceipts, editingDoc.receiptId);
      const prodOpts = mr ? receiptProductOptions(mr, data) : {};
      const productSummaries = mr
        ? getReceiptProductSummaries(mr, prodOpts).filter(p => p.batchCount > 0 || p.qty > 0)
        : (editingDoc.productSummaries || []);
      const merged = mergeSavedDocCharges(editingDoc, parseFloat(editingDoc.qty) || 0);
      const productCharges = mr
        ? normalizeProductChargesFromDoc(editingDoc.productCharges, editingDoc, mr, prodOpts, prodOpts.party)
        : (editingDoc.productCharges || {});
      const productLabel = mr ? getReceiptProductLabel(mr, prodOpts) : (editingDoc.productName || '');
      const nickPsd = resolveDocNickAndPsd(
        mr,
        prodOpts.party || data.parties.find((p) => p.id === mr?.partyId),
        productSummaries[0]?.prodName || productLabel,
        editingDoc
      );
      setForm(prev => ({
        ...editingDoc,
        ...merged,
        productName: productLabel,
        nickName: nickPsd.nickName,
        psdReq: nickPsd.psdReq,
        productSummaries: productSummaries.length ? productSummaries : (editingDoc.productSummaries || []),
        productCharges,
        gstType: normalizeGstType(editingDoc.gstType),
        invoiceNo: prev.invoiceNo || editingDoc.invoiceNo,
        date: prev.date || editingDoc.date
      }));
      return;
    }

    if (selectedMR) {
      const freshMR = getFreshMaterialReceipt(data.materialReceipts, selectedMR);
      if (!freshMR) return;
      const prodOpts = receiptProductOptions(freshMR, data);
      const mrParty = prodOpts.party || data.parties.find(p => p.id === freshMR.partyId);
      const productLabel = getReceiptProductLabel(freshMR, prodOpts);
      const productSummaries = getReceiptProductSummaries(freshMR, prodOpts).filter(p => p.batchCount > 0 || p.qty > 0);
      const materialQty = productSummaries.reduce((sum, p) => sum + (parseFloat(p.qty) || 0), 0)
        || parseFloat(freshMR.totalQty)
        || 0;
      const productCharges = initProductChargesFromMR(freshMR, mrParty, prodOpts);
      const nickPsd = resolveDocNickAndPsd(freshMR, mrParty, productSummaries[0]?.prodName || productLabel);
      setForm(prev => ({
        ...prev,
        partyDocNo: freshMR.partyDocNo || '',
        partyDocDate: freshMR.partyDocDate || '',
        partyName: freshMR.partyName || '',
        billAddress: freshMR.billAddress || mrParty?.billAddress || '',
        shipAddress: freshMR.shipAddress || mrParty?.shipAddress || '',
        gstinBill: freshMR.gstinBill || mrParty?.gstinBill || '',
        gstinShip: freshMR.gstinShip || mrParty?.gstinShip || '',
        productName: productLabel,
        nickName: nickPsd.nickName,
        psdReq: nickPsd.psdReq,
        productSummaries,
        qty: materialQty,
        productCharges
      }));
    }
  }, [editingDoc?.id, selectedMR?.id, isModalOpen]);

  useEffect(() => {
    if (editingDoc || !isModalOpen) return;
    const piSerial = data.settings?.serials?.PI || 1;
    const docNo = generateDocNumber('PI', piSerial, new Date(form.date));
    setForm(prev => (prev.invoiceNo === docNo ? prev : { ...prev, invoiceNo: docNo, dcDate: form.date }));
  }, [form.date, editingDoc, isModalOpen, data.settings?.serials?.PI]);

  const handleMaterialQtyChange = (val) => {
    setForm(prev => ({ ...prev, qty: parseFloat(val) || 0 }));
  };

  const handlePartyNameChange = (e) => {
    const name = e.target.value || '';
    const party = (data.parties || []).find(p =>
      !p.isDeleted && (p.name || '').trim().toLowerCase() === name.trim().toLowerCase()
    );
    if (party) {
      setForm(prev => ({
        ...prev,
        partyId: party.id,
        partyName: party.name,
        billAddress: party.billAddress || prev.billAddress || '',
        shipAddress: party.shipAddress || party.billAddress || prev.shipAddress || '',
        gstinBill: party.gstinBill || prev.gstinBill || '',
        gstinShip: party.gstinShip || party.gstinBill || prev.gstinShip || ''
      }));
      return;
    }
    setForm(prev => ({ ...prev, partyId: '', partyName: name }));
  };

  const prodOpts = activeMR ? receiptProductOptions(activeMR, data) : {};
  const chargeProductNames = Object.keys(form.productCharges || {}).length
    ? Object.keys(form.productCharges)
    : (activeMR ? getReceiptProductNames(activeMR, prodOpts) : []);

  const getProductChargeBlock = (prodName) =>
    form.productCharges?.[prodName]
    || form.productCharges?.[Object.keys(form.productCharges || {}).find(k =>
      (k || '').trim().toLowerCase() === (prodName || '').trim().toLowerCase()
    )]
    || { charges: defaultChargeFlags(), rates: defaultChargeRates(), qtys: emptyChargeQtys() };

  const toggleProductCharge = (prodName, key) => {
    setForm(prev => {
      const pc = prev.productCharges?.[prodName]
        || prev.productCharges?.[Object.keys(prev.productCharges || {}).find(k =>
          (k || '').trim().toLowerCase() === (prodName || '').trim().toLowerCase()
        )]
        || { charges: defaultChargeFlags(), rates: defaultChargeRates(), qtys: emptyChargeQtys() };
      const turningOn = !pc.charges[key];
      const qtys = { ...(pc.qtys || emptyChargeQtys()) };
      if (turningOn && (qtys[key] == null || qtys[key] === '')) {
        qtys[key] = '';
      }
      return {
        ...prev,
        productCharges: {
          ...(prev.productCharges || {}),
          [prodName]: {
            ...pc,
            charges: { ...pc.charges, [key]: turningOn },
            qtys
          }
        }
      };
    });
  };

  const handleProductRateChange = (prodName, key, val) => {
    setForm(prev => {
      const pc = prev.productCharges?.[prodName]
        || { charges: defaultChargeFlags(), rates: defaultChargeRates(), qtys: emptyChargeQtys() };
      return {
        ...prev,
        productCharges: {
          ...(prev.productCharges || {}),
          [prodName]: {
            ...pc,
            rates: { ...pc.rates, [key]: parseChargeFieldValue(val) }
          }
        }
      };
    });
  };

  const handleProductQtyChange = (prodName, key, val) => {
    setForm(prev => {
      const pc = prev.productCharges?.[prodName]
        || { charges: defaultChargeFlags(), rates: defaultChargeRates(), qtys: emptyChargeQtys() };
      return {
        ...prev,
        productCharges: {
          ...(prev.productCharges || {}),
          [prodName]: {
            ...pc,
            qtys: { ...(pc.qtys || emptyChargeQtys()), [key]: parseChargeFieldValue(val) }
          }
        }
      };
    });
  };

  const handleProductNoteChange = (prodName, key, val) => {
    setForm(prev => {
      const pc = prev.productCharges?.[prodName]
        || { charges: defaultChargeFlags(), rates: defaultChargeRates(), qtys: emptyChargeQtys() };
      return {
        ...prev,
        productCharges: {
          ...(prev.productCharges || {}),
          [prodName]: {
            ...pc,
            chargeNotes: { ...(pc.chargeNotes || {}), [key]: val }
          }
        }
      };
    });
  };

  const toggleCharge = (key) => {
    setForm(prev => {
      const turningOn = !prev.charges[key];
      const qtys = { ...(prev.qtys || emptyChargeQtys()) };
      if (turningOn && (qtys[key] == null || qtys[key] === '')) {
        qtys[key] = '';
      }
      return {
        ...prev,
        charges: { ...prev.charges, [key]: turningOn },
        qtys
      };
    });
  };

  const handleRateChange = (key, val) => {
    setForm(prev => ({
      ...prev,
      rates: { ...prev.rates, [key]: parseChargeFieldValue(val) }
    }));
  };

  const handleQtyChange = (key, val) => {
    setForm(prev => ({
      ...prev,
      qtys: { ...(prev.qtys || emptyChargeQtys()), [key]: parseChargeFieldValue(val) }
    }));
  };

  const handleNoteChange = (key, val) => {
    setForm(prev => ({
      ...prev,
      chargeNotes: { ...(prev.chargeNotes || {}), [key]: val }
    }));
  };

  const addCustomCharge = () => {
    setForm(prev => ({
      ...prev,
      customCharges: [...(prev.customCharges || []), { id: Date.now(), name: '', qty: '', rate: '', checked: true }]
    }));
  };

  const updateCustomCharge = (id, field, value) => {
    setForm(prev => ({
      ...prev,
      customCharges: prev.customCharges.map(c => c.id === id ? { ...c, [field]: value } : c)
    }));
  };

  const removeCustomCharge = (id) => {
    setForm(prev => ({
      ...prev,
      customCharges: prev.customCharges.filter(c => c.id !== id)
    }));
  };

  const getSubtotal = () => {
    const customSum = (form.customCharges || []).reduce((sum, charge) => {
      if (charge.checked) {
        return sum + ((parseFloat(charge.qty) || 0) * (parseFloat(charge.rate) || 0));
      }
      return sum;
    }, 0);

    if (activeMR && Object.keys(form.productCharges || {}).length > 0) {
      return calcProductChargesSubtotal(form.productCharges, activeMR, prodOpts) + customSum;
    }

    const materialQty = parseFloat(form.qty) || 0;
    return calcStandardChargesSubtotal(form.charges, form.rates, form.qtys, materialQty) + customSum;
  };

  const handleCreate = (mr) => {
    setDraftId(null);
    const docDate = new Date().toISOString().split('T')[0];
    const fromMR = buildFormFromMR(mr, docDate);
    setSelectedMR(mr);
    setEditingDoc(null);
    setForm(fromMR || {
      invoiceNo: '',
      date: docDate,
      partyDocNo: '',
      partyDocDate: '',
      charges: defaultChargeFlags(),
      rates: defaultChargeRates(),
      qtys: emptyChargeQtys(),
      discount: 0,
      advanceAmount: '',
      taxRate: 18,
    gstType: GST_TYPE_CGST_SGST,
      terms: DEFAULT_PI_TERMS_TEXT,
      partyName: '',
      productName: '',
    productSummaries: [],
      hsnCode: '',
      billAddress: '',
      shipAddress: '',
      gstinBill: '',
      gstinShip: '',
      dcNo: 'Verbal',
      dcDate: docDate,
      qty: 0,
      customCharges: []
    });
    setIsModalOpen(true);
  };

  const handleCreateNew = () => {
    setDraftId(null);
    setSelectedMR(null);
    setEditingDoc(null);
    const piSerial = data.settings?.serials?.PI || 1;
    const docNo = generateDocNumber('PI', piSerial, new Date());
    setForm({
      invoiceNo: docNo,
      date: new Date().toISOString().split('T')[0],
      partyDocNo: '',
      partyDocDate: '',
      charges: defaultChargeFlags(),
      rates: defaultChargeRates(),
      qtys: emptyChargeQtys(),
      discount: 0,
      advanceAmount: '',
      taxRate: 18,
    gstType: GST_TYPE_CGST_SGST,
      terms: DEFAULT_PI_TERMS_TEXT,
      partyName: '',
      productName: '',
    productSummaries: [],
      hsnCode: '',
      billAddress: '',
      shipAddress: '',
      gstinBill: '',
      gstinShip: '',
      dcNo: 'Verbal',
      dcDate: '',
      qty: 0,
      customCharges: [],
      productCharges: {}
    });
    setIsModalOpen(true);
  };

  const enrichPIForExport = (pi) => enrichPIForPrint(pi, data);

  const handleEdit = (pi) => {
    if (!guardEdit({ moduleKey: 'invoices', moduleLabel: 'Proforma Invoice', record: pi, label: pi?.invoiceNo, path: '/invoices-pi' })) return;
    setDraftId(null);
    setEditingDoc(pi);
    setSelectedMR(null);
    setIsModalOpen(true);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!String(form.partyName || '').trim()) {
      alert('Please select or enter a Party Name.');
      return;
    }
    if (!form.date) {
      alert('Please select a Proforma Invoice Date.');
      return;
    }
    const subtotal = getSubtotal();
    const discountAmount = parseFloat(form.discount) || 0;
    const taxable = Math.max(0, subtotal - discountAmount);
    const taxAmount = taxable * (form.taxRate / 100);
    const total = taxable + taxAmount;

    const prodOpts = activeMR ? receiptProductOptions(activeMR, data) : {};
    const productSummaries = activeMR
      ? getReceiptProductSummaries(activeMR, prodOpts).filter(p => p.batchCount > 0 || p.qty > 0)
      : (form.productSummaries || []);
    const productName = activeMR
      ? getReceiptProductLabel(activeMR, prodOpts)
      : form.productName;
    const sanitizedProductCharges = activeMR
      ? sanitizeProductCharges(form.productCharges)
      : (form.productCharges || {});
    const firstProd = chargeProductNames[0] || productName;
    const legacyBlock = sanitizedProductCharges[firstProd] || {};

    const piPool = (data.invoices || []).filter(inv =>
      !inv.isDeleted && (inv.type === 'Proforma Invoice' || inv.invoiceNo?.includes('/PI/'))
    );
    const { docNo, nextSerial } = nextAvailableDocNumber(
      'PI',
      data.settings?.serials?.PI || 1,
      form.date,
      piPool,
      { excludeId: editingDoc?.id }
    );

    const finalDoc = {
      ...form,
      receiptId: activeMR?.id || editingDoc?.receiptId || '',
      partyName: form.partyName,
      productName,
      productSummaries,
      productCharges: sanitizedProductCharges,
      charges: legacyBlock.charges || form.charges,
      rates: legacyBlock.rates || form.rates,
      qtys: legacyBlock.qtys || form.qtys,
      invoiceNo: editingDoc ? form.invoiceNo : docNo,
      qty: form.qty,
      subtotal,
      taxAmount,
      total,
      type: 'Proforma Invoice'
    };

    if (editingDoc) {
      if (!saveLockedEdit('invoices', editingDoc.id, finalDoc, { moduleLabel: 'Proforma Invoice', label: finalDoc.invoiceNo || editingDoc.invoiceNo, path: '/invoices-pi' })) return;
    } else {
      if (activeMR?.id && findAnyProformaInvoice(data.invoices, activeMR.id)) {
        alert('A Proforma Invoice already exists for this Material Receipt. Please edit the existing Proforma Invoice.');
        return;
      }
      updateData('invoices', { ...finalDoc, id: Date.now().toString() });
      ensureSerialAtLeast('PI', nextSerial);
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setIsModalOpen(false);
    setSelectedMR(null);
    setEditingDoc(null);
  };

  const closeForm = () => {
    setDraftId(null);
    setIsModalOpen(false);
    setSelectedMR(null);
    setEditingDoc(null);
  };

  const pendingMRs = useMemo(
    () => newestFirst((data.materialReceipts || []).filter((mr) => !mr.isDeleted && !findAnyProformaInvoice(data.invoices, mr.id))),
    [data.materialReceipts, data.invoices]
  );

  const piList = useMemo(
    () => keepStaffWindow(newestFirst((data.invoices || []).filter((inv) => inv.type === 'Proforma Invoice' && !inv.isDeleted)), staff),
    [data.invoices, staff]
  );

  const [holdTarget, setHoldTarget] = useState(null);

  const toggleHoldPI = (pi) => {
    if (staff || !pi) return;
    if (pi.status === 'On Hold') {
      updateItem('invoices', pi.id, { ...pi, status: 'Pending' });
      return;
    }
    setHoldTarget(pi);
  };

  const confirmHoldPI = (reason, holdSince) => {
    if (!holdTarget) return;
    const pi = holdTarget;
    updateItem('invoices', pi.id, {
      ...pi,
      status: 'On Hold',
      holdSince: holdSince || pi.holdSince || new Date().toISOString().split('T')[0],
      holdReason: reason || pi.holdReason || ''
    });
    setHoldTarget(null);
  };

  const allRows = useMemo(() => {
    const mrById = new Map(
      (data.materialReceipts || [])
        .filter((mr) => !mr.isDeleted)
        .map((mr) => [String(mr.id), mr])
    );

    const pendingRows = pendingMRs.map((mr) => {
      const prodOpts = receiptProductOptions(mr, data);
      const productName = getReceiptProductLabel(mr, prodOpts) || mr.productName || '—';
      const date = mr.date || mr.createdAt || '';
      return {
        id: `mr-${mr.id}`,
        rowType: 'pending',
        date,
        day: toIsoDay(date),
        piNumber: '—',
        mrNo: mr.receiptNo || '—',
        partyName: mr.partyName || '',
        productName,
        qty: toNumber(mr.totalQty),
        rate: null,
        total: null,
        advance: null,
        balance: null,
        status: 'Pending',
        batchText: collectBatchText(mr, null),
        raw: mr
      };
    });

    const completedRows = piList.map((pi) => {
      const mr = pi.receiptId ? mrById.get(String(pi.receiptId)) : null;
      const prodOpts = mr ? receiptProductOptions(mr, data) : {};
      const productName = pi.productName || (mr ? getReceiptProductLabel(mr, prodOpts) : '') || '—';
      const date = pi.date || pi.createdAt || '';
      const qty = toNumber(pi.qty);
      const total = toNumber(pi.total) ?? 0;
      const rate = qty != null && qty > 0 && total > 0 ? total / qty : null;
      const paidFromPayments = getReceiptPaymentTotal(data.payments, null, pi.id);
      const advance = paidFromPayments > 0 ? paidFromPayments : (toNumber(pi.advanceAmount) ?? 0);
      const balance = Math.max(0, total - advance);
      return {
        id: `pi-${pi.id}`,
        rowType: 'completed',
        date,
        day: toIsoDay(date),
        piNumber: pi.invoiceNo || '—',
        mrNo: mr?.receiptNo || '—',
        partyName: pi.partyName || '',
        productName,
        qty,
        rate,
        total,
        advance,
        advancePaymentDate: pi.advancePaymentDate || '',
        balance,
        status: pi.status === 'On Hold' ? 'On Hold' : 'Completed',
        batchText: collectBatchText(mr, pi),
        raw: pi
      };
    });

    return newestFirst([...completedRows, ...pendingRows], (r) => r.raw || r);
  }, [pendingMRs, piList, data]);

  const dateScopedRows = useMemo(
    () => allRows.filter((row) => inDateRange(row.day, fromDate, toDate)),
    [allRows, fromDate, toDate]
  );

  const kpiStats = useMemo(() => {
    let pending = 0;
    let completed = 0;
    let totalValue = 0;
    let advanceBilled = 0;
    let balanceAmount = 0;
    dateScopedRows.forEach((row) => {
      if (row.rowType === 'pending') {
        pending += 1;
      } else {
        completed += 1;
        totalValue += row.total || 0;
        advanceBilled += row.advance || 0;
        balanceAmount += row.balance || 0;
      }
    });
    return {
      totalPi: dateScopedRows.length,
      pending,
      completed,
      totalValue,
      advanceBilled,
      balanceAmount
    };
  }, [dateScopedRows]);

  const partyOptions = useMemo(() => uniqueSortedOptions(dateScopedRows.map((r) => r.partyName)), [dateScopedRows]);
  const productOptions = useMemo(() => uniqueSortedOptions(dateScopedRows.map((r) => r.productName)), [dateScopedRows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return dateScopedRows.filter((row) => {
      if (statusTab === 'pending' && row.rowType !== 'pending') return false;
      if (statusTab === 'completed' && row.rowType !== 'completed') return false;
      if (partyFilter && (row.partyName || '') !== partyFilter) return false;
      if (productFilter && (row.productName || '') !== productFilter) return false;
      if (!q) return true;
      return (
        (row.piNumber || '').toLowerCase().includes(q) ||
        (row.mrNo || '').toLowerCase().includes(q) ||
        (row.partyName || '').toLowerCase().includes(q) ||
        (row.productName || '').toLowerCase().includes(q) ||
        (row.batchText || '').toLowerCase().includes(q)
      );
    });
  }, [dateScopedRows, statusTab, partyFilter, productFilter, searchTerm]);

  const filteredCompletedPIs = useMemo(
    () => filteredRows.filter((r) => r.rowType === 'completed').map((r) => r.raw),
    [filteredRows]
  );

  const tableTotals = useMemo(
    () => filteredRows.reduce(
      (acc, row) => ({
        qty: acc.qty + (row.qty || 0),
        total: acc.total + (row.total || 0),
        advance: acc.advance + (row.advance || 0),
        balance: acc.balance + (row.balance || 0)
      }),
      { qty: 0, total: 0, advance: 0, balance: 0 }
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

  const exportColumns = [
    { label: 'Proforma Invoice Date', key: 'date', type: 'date' },
    { label: 'Proforma Invoice Number', key: 'invoiceNo' },
    { label: 'Party Name', key: 'partyName' },
    { label: 'Product', key: 'productName' },
    { label: 'Qty (Kg)', key: 'qty', type: 'number', total: true },
    { label: 'Total (₹)', key: 'total', type: 'money', total: true }
  ];

  const chargesList = STANDARD_CHARGES_LIST;

  return (
    <div className="eway-page">
      {!isModalOpen && (
      <>
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Proforma Invoices</h1>
          <p className="eway-header-sub">Generate advance billing from Material Receipts.</p>
        </div>
        <div className="eway-header-actions">
          <ExportButton data={filteredCompletedPIs} columns={exportColumns} filename="Proforma_Invoices" title="Proforma Invoices Log" groupBy="partyName" docType="PI" />
          {!staff && (
          <button type="button" className="btn btn-primary" onClick={() => setShowCreationLog(true)}>
            <List size={18} /> Proforma Invoice Log ({piList.length})
          </button>
          )}
          <button type="button" className="btn btn-primary" onClick={handleCreateNew}>
            <Plus size={18} /> Create New Proforma Invoice
          </button>
        </div>
      </header>
      <DraftTray module="proformaInvoices" onOpen={(draft) => {
        const source = draft.sourceId
          ? (data.invoices || []).find((row) => String(row.id) === String(draft.sourceId) && !row.isDeleted) || null
          : null;
        const linkedMrId = draft.payload?.receiptId || draft.meta?.receiptId || source?.receiptId || '';
        const linkedMr = linkedMrId
          ? (data.materialReceipts || []).find((m) => String(m.id) === String(linkedMrId) && !m.isDeleted) || null
          : null;
        setSelectedMR(linkedMr);
        setEditingDoc(source);
        setForm((prev) => ({ ...prev, ...(draft.payload || {}) }));
        setDraftId(draft.id);
        setIsModalOpen(true);
      }} />

      <DocCreationLogModal
        open={showCreationLog}
        onClose={() => setShowCreationLog(false)}
        title="Proforma Invoice Log"
        rows={piList}
        auditLogs={data.auditLogs}
        module="invoices"
        searchPlaceholder="Search by Proforma Invoice Number, party, product, or done by..."
        getSearchText={(row) => `${row.invoiceNo || ''} ${row.partyName || ''} ${row.productName || ''}`}
        onEdit={(row) => {
          setShowCreationLog(false);
          handleEdit(row);
        }}
        onDelete={(row) => deleteItemSoftly('invoices', row.id)}
        columns={[
          { key: 'invoiceNo', label: 'Proforma Invoice Number' },
          { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
          { key: 'partyName', label: 'Customer' },
          { key: 'productName', label: 'Product' },
          { key: 'qty', label: 'Qty (Kg)' },
          {
            key: 'total',
            label: 'Amount (₹)',
            render: (r) => formatMoney(r.total || 0, { grouped: true })
          }
        ]}
      />

      {/* 6 KPI Summary Cards */}
      <div className="pi-kpi-strip">
        <button
          type="button"
          className={`eway-kpi-card pi-kpi-card tone-total${statusTab === 'all' ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('all'); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <FileText size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total PI</span>
            <span className="eway-kpi-value">{kpiStats.totalPi}</span>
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
            <CheckCircle2 size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Completed</span>
            <span className="eway-kpi-value">{kpiStats.completed}</span>
          </span>
        </button>

        <div className="pi-kpi-divider" aria-hidden="true" />

        <div className="eway-kpi-card pi-kpi-card tone-value" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon">
            <IndianRupee size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Value</span>
            <span className="eway-kpi-value">₹ {formatMoney(kpiStats.totalValue, { grouped: true }) || '0.00'}</span>
          </span>
        </div>

        <div className="eway-kpi-card pi-kpi-card tone-advance" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon">
            <Receipt size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Advance Billed</span>
            <span className="eway-kpi-value">₹ {formatMoney(kpiStats.advanceBilled, { grouped: true }) || '0.00'}</span>
          </span>
        </div>

        <div className="eway-kpi-card pi-kpi-card tone-balance" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon">
            <Coins size={20} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Balance Amount</span>
            <span className="eway-kpi-value">₹ {formatMoney(kpiStats.balanceAmount, { grouped: true }) || '0.00'}</span>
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
            placeholder="Search by Proforma Invoice Number, Party, Product, Batch or M.R. No..."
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

        <div className="eway-filter-select" style={{ flex: '0 0 150px', minWidth: '135px' }}>
          <SearchableSelect
            className="input-field"
            value={statusTab}
            onChange={(e) => { setStatusTab(e.target.value); setPage(1); }}
          >
            <option value="all">All Status</option>
            <option value="pending">Pending</option>
            <option value="completed">Completed</option>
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
        onChange={(val) => { setStatusTab(val); setPage(1); }}
        allCount={kpiStats.totalPi}
        pendingCount={kpiStats.pending}
        completedCount={kpiStats.completed}
        style={{ marginBottom: 0 }}
      />

      {/* Proforma Invoices Table Card */}
      <div className="eway-table-card">
        <h2 className="eway-table-title">Proforma Invoices</h2>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th style={{ textAlign: 'center' }}>SR.<br />NO.</th>
                <th>PI DATE</th>
                <th>PI NUMBER</th>
                <th>M.R. NO.</th>
                <th>PARTY NAME</th>
                <th>PRODUCT</th>
                <th style={{ textAlign: 'right' }}>QTY (KG)</th>
                <th style={{ textAlign: 'right' }}>RATE (₹/KG)</th>
                <th style={{ textAlign: 'right' }}>TOTAL (₹)</th>
                <th style={{ textAlign: 'right' }}>ADVANCE (₹)</th>
                <th>ADV. DATE</th>
                <th style={{ textAlign: 'right' }}>BALANCE (₹)</th>
                <th style={{ textAlign: 'center' }}>STATUS</th>
                <th style={{ textAlign: 'center' }}>ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {paginatedRows.length === 0 ? (
                <tr>
                  <td colSpan="14" style={{ textAlign: 'center', padding: '2.25rem', color: 'var(--text-muted)' }}>
                    {statusTab === 'pending' ? 'No receipts awaiting Proforma Invoice.' : 'No Proforma Invoices found.'}
                  </td>
                </tr>
              ) : (
                <>
                  {paginatedRows.map((row, idx) => {
                    const srNo = (pageSafe - 1) * pageSize + idx + 1;
                    const isPending = row.rowType === 'pending';
                    return (
                      <tr key={row.id}>
                        <td style={{ textAlign: 'center', fontWeight: 600 }}>{srNo}</td>
                        <td>{formatDashDate(row.date)}</td>
                        <td>
                          {isPending ? (
                            <span style={{ color: 'var(--text-muted)' }}>—</span>
                          ) : (
                            <button
                              type="button"
                              className="eway-doc-link"
                              onClick={() => setViewRow(row)}
                              title="View Proforma Invoice Summary"
                            >
                              {row.piNumber}
                            </button>
                          )}
                        </td>
                        <td>{row.mrNo}</td>
                        <td className="eway-wrap-cell" style={{ fontWeight: 600 }}>{row.partyName || '—'}</td>
                        <td className="eway-wrap-cell">{row.productName || '—'}</td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {row.qty != null ? formatMoney(row.qty) : '—'}
                        </td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {row.rate != null ? formatMoney(row.rate) : '—'}
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                          {row.total != null ? formatMoney(row.total, { grouped: true }) : '—'}
                        </td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {row.advance != null ? formatMoney(row.advance, { grouped: true }) : '—'}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {row.advancePaymentDate ? formatDashDate(row.advancePaymentDate) : '—'}
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                          {row.balance != null ? formatMoney(row.balance, { grouped: true }) : '—'}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <span className={`eway-status-pill ${isPending ? 'is-pending' : 'is-generated'}`}>
                            {isPending ? <Hourglass size={13} /> : <CheckCircle2 size={13} />}
                            {row.status}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          {isPending ? (
                            <button
                              type="button"
                              className="btn btn-primary"
                              style={{ padding: '0.28rem 0.7rem', fontSize: '0.76rem' }}
                              onClick={() => handleCreate(row.raw)}
                            >
                              Generate PI
                            </button>
                          ) : (
                            <div className="eway-row-actions">
                              {!staff ? (
                                <button
                                  type="button"
                                  className="eway-action-btn"
                                  title="Preview PDF"
                                  aria-label="Preview PDF"
                                  onClick={() => viewPDF('PI', enrichPIForExport(row.raw))}
                                >
                                  <Eye size={15} />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="eway-action-btn"
                                  title="View Proforma Invoice"
                                  aria-label="View Proforma Invoice"
                                  onClick={() => setViewRow(row)}
                                >
                                  <Eye size={15} />
                                </button>
                              )}
                              <button
                                type="button"
                                className="eway-action-btn is-pdf"
                                title="Download PDF"
                                aria-label="Download PDF"
                                onClick={() => downloadDocumentPdf('PI', enrichPIForExport(row.raw), 'Proforma Invoice')}
                              >
                                <FileText size={15} />
                              </button>
                              {!staff && (
                                <button
                                  type="button"
                                  className="eway-action-btn"
                                  title="Edit Proforma Invoice"
                                  aria-label="Edit Proforma Invoice"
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
                                  onClick={() => toggleHoldPI(row.raw)}
                                  style={row.status === 'On Hold' ? { color: '#15803d', background: '#f0fdf4' } : { color: '#b45309' }}
                                >
                                  <PauseCircle size={14} />
                                </button>
                              )}
                              {!staff && (
                                <button
                                  type="button"
                                  className="eway-action-btn is-delete"
                                  title="Delete Proforma Invoice"
                                  aria-label="Delete Proforma Invoice"
                                  onClick={() => deleteItemSoftly('invoices', row.raw.id)}
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="eway-total-row">
                    <td colSpan="6">Total</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {formatMoney(tableTotals.qty, { grouped: true }) || '0.00'}
                    </td>
                    <td />
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {formatMoney(tableTotals.total, { grouped: true }) || '0.00'}
                    </td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {formatMoney(tableTotals.advance, { grouped: true }) || '0.00'}
                    </td>
                    <td />
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {formatMoney(tableTotals.balance, { grouped: true }) || '0.00'}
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
        title="On Hold / Long Pending Proforma Invoices"
        docNoLabel="PI No."
        items={allRows.map((row) => ({
          id: row.id,
          raw: row.raw,
          docNo: row.piNumber || row.mrNo,
          batchNo: row.batchNo || '',
          customer: row.partyName,
          productName: row.productName,
          quantity: row.qty ?? row.raw?.qty ?? '',
          date: row.date || row.day || '',
          holdSince: row.raw?.holdSince || row.date || row.day || '',
          holdReason: row.raw?.holdReason || row.raw?.remarks || '',
          status: row.status
        }))}
        onView={(item) => item.raw && setViewRow(item)}
        onEdit={!staff ? (item) => {
          if (item.raw) handleEdit(item.raw);
        } : undefined}
        onResume={(item) => {
          if (item.raw) toggleHoldPI(item.raw);
        }}
        onDelete={!staff ? (item) => {
          if (item.raw && window.confirm('Delete this Proforma Invoice?')) deleteItemSoftly('invoices', item.raw.id);
        } : undefined}
      />

      <HoldReasonModal
        open={Boolean(holdTarget)}
        docLabel={holdTarget?.invoiceNo || 'Proforma Invoice'}
        initialReason={holdTarget?.holdReason || holdTarget?.remarks || ''}
        onClose={() => setHoldTarget(null)}
        onConfirm={confirmHoldPI}
      />

      {/* View Proforma Invoice Summary Modal */}
      {viewRow && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: '640px', maxWidth: '95%' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', gap: '1rem' }}>
              <h2 style={{ margin: 0 }}>{viewRow.piNumber}</h2>
              <button type="button" className="btn" onClick={() => setViewRow(null)}>
                <X size={15} /> Close
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
              <div>
                <label>PI Date</label>
                <div style={{ fontWeight: 600 }}>{formatDashDate(viewRow.date)}</div>
              </div>
              <div>
                <label>M.R. No.</label>
                <div style={{ fontWeight: 600 }}>{viewRow.mrNo}</div>
              </div>
              <div>
                <label>Party Name</label>
                <div style={{ fontWeight: 600 }}>{viewRow.partyName || '—'}</div>
              </div>
              <div>
                <label>Product</label>
                <div style={{ fontWeight: 600 }}>{viewRow.productName || '—'}</div>
              </div>
              <div>
                <label>Qty (Kg)</label>
                <div style={{ fontWeight: 600 }}>{viewRow.qty != null ? `${formatMoney(viewRow.qty)} Kg` : '—'}</div>
              </div>
              <div>
                <label>Rate (₹/Kg)</label>
                <div style={{ fontWeight: 600 }}>{viewRow.rate != null ? `₹ ${formatMoney(viewRow.rate)}` : '—'}</div>
              </div>
              <div>
                <label>Total (₹)</label>
                <div style={{ fontWeight: 700 }}>₹ {formatMoney(viewRow.total || 0, { grouped: true })}</div>
              </div>
              <div>
                <label>Advance (₹)</label>
                <div style={{ fontWeight: 600 }}>₹ {formatMoney(viewRow.advance || 0, { grouped: true })}</div>
              </div>
              <div>
                <label>Balance (₹)</label>
                <div style={{ fontWeight: 700 }}>₹ {formatMoney(viewRow.balance || 0, { grouped: true })}</div>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem', flexWrap: 'wrap', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
              <button
                type="button"
                className="btn"
                onClick={() => downloadDocumentExcel('PI', enrichPIForExport(viewRow.raw), 'Proforma Invoice')}
              >
                <FileSpreadsheet size={15} color="#9b62c4" /> Download Excel
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => downloadDocumentPdf('PI', enrichPIForExport(viewRow.raw), 'Proforma Invoice')}
              >
                <FileText size={15} color="#dc2626" /> Download PDF
              </button>
              {!staff && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => viewPDF('PI', enrichPIForExport(viewRow.raw))}
                >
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
                  <Pencil size={14} /> Edit Proforma Invoice
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      </>
      )}

      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="erp-form-shell">
            <div className="erp-form-topbar">
              <div className="erp-form-topbar-left">
                <button type="button" className="erp-back-btn" onClick={closeForm}>
                  <ArrowLeft size={14} /> Back
                </button>
                <h2 className="erp-form-title">
                  {editingDoc ? 'Edit Proforma Invoice' : 'Create Proforma Invoice'}
                </h2>
              </div>
              <div className="erp-doc-badge">
                <span>PI No. :</span>
                <span className="erp-doc-value">{form.invoiceNo || '—'}</span>
              </div>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <Receipt size={14} /> 1. Customer &amp; Proforma Details
                  </span>
                </div>
                <div className="erp-grid-4">
                  <div className="erp-field">
                    <label>Proforma Invoice Number</label>
                    <input type="text" className="input-field" value={form.invoiceNo} onChange={e => setForm({...form, invoiceNo: e.target.value})} style={{ color: 'var(--accent-primary)', fontWeight: 700 }} />
                  </div>
                  <div className="erp-field">
                    <label>Proforma Invoice Date *</label>
                    <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Supplier Doc No</label>
                    <input type="text" className="input-field" value={form.partyDocNo} onChange={e => setForm({...form, partyDocNo: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Supplier Doc Date</label>
                    <DateField className="input-field" value={form.partyDocDate} onChange={e => setForm({...form, partyDocDate: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Party Name</label>
                    <SearchableSelect
                      allowCustom
                      className="input-field"
                      placeholder="Select or type party name"
                      value={form.partyName}
                      onChange={handlePartyNameChange}
                    >
                      <option value="">Select or type party name</option>
                      {(data.parties || []).filter(p => !p.isDeleted).map(p => (
                        <option key={p.id} value={p.name}>{p.name}</option>
                      ))}
                    </SearchableSelect>
                  </div>
                  <div className="erp-field">
                    <label>Product Name</label>
                    <input
                      type="text"
                      className="input-field"
                      readOnly={!!activeMR}
                      placeholder={activeMR ? '' : 'Enter product name'}
                      value={form.productName}
                      onChange={e => setForm({...form, productName: e.target.value})}
                    />
                    {(form.productSummaries || []).length > 0 && (
                      <div style={{ marginTop: '0.45rem', display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                        {(form.productSummaries || []).map((p, idx) => (
                          <div key={p.prodName || idx} style={{ fontSize: '0.76rem', color: 'var(--text-muted)', padding: '0.28rem 0.55rem', background: '#f5f3ff', borderRadius: '6px', border: '1px solid #ddd6fe' }}>
                            <strong style={{ color: '#4c1d95' }}>{p.prodName}</strong>
                            <span> · {formatMoney(p.qty)} Kg · {p.drums || 0} drum{(p.drums || 0) !== 1 ? 's' : ''}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="erp-field">
                    <label>Nick Name</label>
                    <input
                      type="text"
                      className="input-field"
                      placeholder="From party product master"
                      value={form.nickName || ''}
                      onChange={(e) => setForm({ ...form, nickName: e.target.value })}
                    />
                  </div>
                  <div className="erp-field">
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
                  <div className="erp-field">
                    <label>Material Qty (Kg)</label>
                    <QtyDecimalInput value={form.qty} onChange={(qty) => handleMaterialQtyChange(qty)} />
                  </div>
                  <div className="erp-field">
                    <label>HSN Code</label>
                    <input
                      type="text"
                      className="input-field"
                      placeholder="e.g. 29262000"
                      value={form.hsnCode || ''}
                      onChange={e => setForm({ ...form, hsnCode: e.target.value })}
                    />
                  </div>
                  <div className="erp-field">
                    <label>Delivery Challan No.</label>
                    <input type="text" className="input-field" value={form.dcNo || 'Verbal'} onChange={e => setForm({...form, dcNo: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Delivery Challan Date</label>
                    <DateField className="input-field" value={form.dcDate || form.date} onChange={e => setForm({...form, dcDate: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Bill-To GSTIN</label>
                    <input type="text" className="input-field" value={form.gstinBill || ''} onChange={e => setForm({...form, gstinBill: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Ship-To GSTIN</label>
                    <input type="text" className="input-field" value={form.gstinShip || ''} onChange={e => setForm({...form, gstinShip: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Advance Amount (₹)</label>
                    <MoneyDecimalInput
                      allowEmpty
                      className="input-field"
                      placeholder="0.00"
                      value={form.advanceAmount}
                      onChange={(advanceAmount) => setForm({ ...form, advanceAmount })}
                    />
                  </div>
                  <div className="erp-field">
                    <label>Advance Payment Date</label>
                    <DateField className="input-field" value={form.advancePaymentDate || ''} onChange={e => setForm({ ...form, advancePaymentDate: e.target.value })} />
                  </div>
                  <div className="erp-field" style={{ gridColumn: 'span 2' }}>
                    <label>Bill-To Address</label>
                    <textarea className="input-field" rows="2" value={form.billAddress || ''} onChange={e => setForm({...form, billAddress: e.target.value})} />
                  </div>
                  <div className="erp-field" style={{ gridColumn: 'span 2' }}>
                    <label>Ship-To Address</label>
                    <textarea className="input-field" rows="2" value={form.shipAddress || ''} onChange={e => setForm({...form, shipAddress: e.target.value})} />
                  </div>
                </div>
              </div>

              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <IndianRupee size={14} /> 2. Proforma Invoice Charges &amp; Tax Summary
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 0.95fr', gap: '1rem' }}>
                <div>
                  {activeMR && chargeProductNames.length > 0 ? (
                    chargeProductNames.map((prodName, pIdx) => {
                      const pc = getProductChargeBlock(prodName);
                      const baseName = String(prodName).includes('|||')
                        ? String(prodName).split('|||')[0]
                        : prodName;
                      const prodQty = activeMR
                        ? getChargeSlotQty(activeMR, prodName, prodOpts)
                        : (parseFloat(form.qty) || 0);
                      const displayIdx = activeMR
                        ? (getProductDisplayIndex(activeMR, baseName, prodOpts) || (pIdx + 1))
                        : (pIdx + 1);
                      return (
                        <div key={prodName} style={{ marginBottom: '1.25rem', padding: '1rem', background: 'var(--input-bg)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                          <h4 style={{ margin: '0 0 0.75rem', fontSize: '0.95rem', fontWeight: 700, color: 'var(--accent-primary)' }}>
                            Product {displayIdx}: {formatChargeSlotLabel(prodName)} ({formatMoney(prodQty)} Kg)
                          </h4>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            {chargesList.map(item => (
                              <DocChargeRow
                                key={`${prodName}-${item.key}`}
                                item={item}
                                charges={pc.charges}
                                rates={pc.rates}
                                qtys={pc.qtys}
                                materialQty={prodQty}
                                onToggle={(key) => toggleProductCharge(prodName, key)}
                                onQtyChange={(key, val) => handleProductQtyChange(prodName, key, val)}
                                onRateChange={(key, val) => handleProductRateChange(prodName, key, val)}
                                note={pc.chargeNotes?.[item.key] || ''}
                                onNoteChange={(key, val) => handleProductNoteChange(prodName, key, val)}
                              />
                            ))}
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      {chargesList.map(item => (
                        <DocChargeRow
                          key={item.key}
                          item={item}
                          charges={form.charges}
                          rates={form.rates}
                          qtys={form.qtys}
                          materialQty={parseFloat(form.qty) || 0}
                          onToggle={toggleCharge}
                          onQtyChange={handleQtyChange}
                          onRateChange={handleRateChange}
                          note={form.chargeNotes?.[item.key] || ''}
                          onNoteChange={handleNoteChange}
                        />
                      ))}
                    </div>
                  )}

                  <div style={{ marginTop: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                      <label style={{ margin: 0, color: 'var(--accent-primary)', fontSize: '0.9rem', fontWeight: 600 }}>Manual Custom Charges</label>
                      <button type="button" className="btn" style={{ padding: '0.25rem 0.75rem', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }} onClick={addCustomCharge}>
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg> Add Row
                      </button>
                    </div>
                    {(form.customCharges || []).map(c => {
                      const rowAmt = (parseFloat(c.qty) || 0) * (parseFloat(c.rate) || 0);
                      return (
                        <div key={c.id} style={{ display: 'grid', gridTemplateColumns: 'auto 1fr 95px 105px 115px 30px', gap: '0.5rem', marginBottom: '0.5rem', alignItems: 'center' }}>
                          <input type="checkbox" checked={c.checked !== false} onChange={e => updateCustomCharge(c.id, 'checked', e.target.checked)} style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: 'var(--accent-primary)' }} />
                          <input type="text" className="input-field" placeholder="Description" value={c.name} onChange={e => updateCustomCharge(c.id, 'name', e.target.value)} />
                          <QtyDecimalInput allowEmpty className="input-field" placeholder="NIL" value={c.qty} onChange={(v) => updateCustomCharge(c.id, 'qty', v)} />
                          <MoneyDecimalInput allowEmpty className="input-field" placeholder="Rate" value={c.rate} onChange={(v) => updateCustomCharge(c.id, 'rate', v)} />
                          <input type="text" className="input-field" readOnly value={formatMoney(rowAmt)} title="Amount (₹)" style={{ textAlign: 'right', fontWeight: 700, color: 'var(--accent-primary)', background: 'var(--glass-bg)' }} />
                          <button type="button" style={{ background: 'transparent', border: 'none', color: 'rgba(239, 68, 68, 0.8)', cursor: 'pointer', padding: '0.25rem', display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => removeCustomCharge(c.id)}>
                            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                          </button>
                        </div>
                      );
                    })}
                    {(form.customCharges || []).length === 0 && (
                      <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>No manual charges added.</div>
                    )}
                  </div>
                </div>

                {/* Calculation Summary */}
                <div style={{ background: 'var(--input-bg)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  <h4 style={{ margin: 0, fontSize: '0.9rem', color: 'var(--accent-primary)' }}>GST Tax Calculations</h4>
                  <GstTaxBlock
                    subtotal={getSubtotal()}
                    taxable={Math.max(0, getSubtotal() - form.discount)}
                    discount={form.discount}
                    taxRate={form.taxRate}
                    gstType={form.gstType}
                    showDiscountInput
                    discountValue={form.discount}
                    onDiscountChange={(discount) => setForm({ ...form, discount })}
                    onTaxRateChange={(taxRate) => setForm({ ...form, taxRate })}
                    onGstTypeChange={(gstType) => setForm({ ...form, gstType })}
                  />
                  <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '0.65rem', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                    <div>
                      <label>Advance Received (₹)</label>
                      <MoneyDecimalInput
                        allowEmpty
                        className="input-field"
                        placeholder="0.00"
                        value={form.advanceAmount}
                        onChange={(advanceAmount) => setForm({ ...form, advanceAmount })}
                      />
                    </div>
                    <div>
                      <label>Advance Payment Date</label>
                      <DateField
                        className="input-field"
                        value={form.advancePaymentDate || ''}
                        onChange={(e) => setForm({ ...form, advancePaymentDate: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
                </div>
              </div>

              <div className="erp-form-actions">
                <button type="button" className="btn" onClick={closeForm}>Cancel</button>
                <SaveDraftButton
                  module="proformaInvoices"
                  title={form.partyName || form.invoiceNo || 'Proforma Invoice'}
                  payload={{
                    ...form,
                    receiptId: form.receiptId || activeMR?.id || editingDoc?.receiptId || ''
                  }}
                  draftId={draftId}
                  sourceId={editingDoc?.id || ''}
                  meta={{ receiptId: form.receiptId || activeMR?.id || editingDoc?.receiptId || '' }}
                  onSaved={closeForm}
                />
                <button type="submit" className="btn erp-primary-btn">
                  {editingDoc ? 'Update Proforma Invoice' : 'Save & Generate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default InvoicesPI;

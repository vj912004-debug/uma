import { formatMoney, toNumber } from '../utils/numberFormat';
import QtyDecimalInput, { MoneyDecimalInput } from '../components/QtyDecimalInput';
import React, { useState, useEffect, useMemo } from 'react';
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
  Eye,
  FileSpreadsheet,
  FileText,
  Hourglass,
  IndianRupee,
  List,
  PauseCircle,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Trash2,
  Wallet
} from 'lucide-react';
import { viewPDF } from '../utils/pdfExport';
import { downloadDocumentPdf, downloadDocumentWord } from '../utils/documentFileExport';
import ExportButton from '../components/ExportButton';
import DocCreationLogModal from '../components/DocCreationLogModal';
import DocChargeRow from '../components/DocChargeRow';
import DateField from '../components/DateField';
import { formatDate, getDefaultFiscalYearRange, newestFirst } from '../utils/dateUtils';
import { keepStaffWindow } from '../utils/staffDataWindow';
import {
  getReceiptBillAmount,
  getReceiptEffectivePaid,
  getReceiptEffectiveTds,
  getReceiptOutstanding
} from '../utils/paymentTotals';
import { useIsStaff } from '../hooks/useIsStaff';
import GstTaxBlock from '../components/GstTaxBlock';
import SearchableSelect from '../components/SearchableSelect';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import OnHoldLongPendingSection, { HoldReasonModal } from '../components/OnHoldLongPendingSection';
import { GST_TYPE_CGST_SGST } from '../utils/taxInvoiceLayout';
import { DEFAULT_INVOICE_TERMS_TEXT } from '../utils/printTheme';
import {
  STANDARD_CHARGES_LIST,
  defaultChargeFlags,
  defaultChargeRates,
  emptyChargeQtys,
  calcStandardChargesSubtotal,
  calcProductChargesSubtotalWithQty,
  parseChargeFieldValue,
  qtyInputValue,
  rateInputValue,
  mergeSavedDocCharges,
  getFreshMaterialReceipt,
  findAnyProformaInvoice,
  findAnyTaxInvoice,
  resolveTIProductChargesForDoc,
  getLinkedPITermsForTI,
  sanitizeProductCharges,
  carryForwardProcessingCharges,
  getChargeSlotQty,
  initProductChargesFromMR,
  mergeSavedChargesPreferDoc,
  enrichTIForPrint,
  applyPackingListCharges,
  resolveProductChargeKey
} from '../utils/documentCharges';
import {
  getReceiptProductLabel,
  getReceiptProductNames,
  getProductQty,
  getProductDisplayIndex,
  buildPLProductSummaries,
  getMRReceivedQty,
  getDocProductLabel,
  findAnyPackingList,
  receiptProductOptions,
  resolveDocNickAndPsd
} from '../utils/receiptProducts';

const TI_DEFAULT_RANGE = getDefaultFiscalYearRange();

const toTiIsoDay = (value) => {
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

const inTiDateRange = (day, from, to) => {
  if (!day) return true;
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
};

const TaxInvoice = () => {
  const { data, updateData, updateItem, incrementSerial, deleteItemSoftly, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [statusTab, setStatusTab] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [fromDate, setFromDate] = useState(TI_DEFAULT_RANGE.from);
  const [toDate, setToDate] = useState(TI_DEFAULT_RANGE.to);
  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [showCreationLog, setShowCreationLog] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [selectedPL, setSelectedPL] = useState(null);
  const [dragKey, setDragKey] = useState(null);
  const [overKey, setOverKey] = useState(null);

  // TI Form State
  const [form, setForm] = useState({
    invoiceNo: '',
    date: new Date().toISOString().split('T')[0],
    dcNo: '',
    dcDate: '',
    partyDocNo: '',
    partyDocDate: '',
    billAddress: '',
    shipAddress: '',
    gstinBill: '',
    gstinShip: '',
    partyId: '',
    partyName: '',
    productName: '',
    nickName: '',
    psdReq: '',
    productSummaries: [],
    productCharges: {},
    hsnCode: '',
    qty: 0,
    charges: defaultChargeFlags(),
    rates: defaultChargeRates(),
    qtys: emptyChargeQtys(),
    discount: 0,
    taxRate: 18,
    gstType: GST_TYPE_CGST_SGST,
    terms: DEFAULT_INVOICE_TERMS_TEXT,
    customCharges: [] // Array of { name: '', hsn: '', rate: 0, qty: 0, checked: true }
  });

  const activePL = editingDoc
    ? findAnyPackingList(data.packingLists, editingDoc.receiptId)
    : selectedPL;
  const activeMR = getFreshMaterialReceipt(
    data.materialReceipts,
    activePL?.receiptId || editingDoc?.receiptId || selectedPL?.receiptId
  );
  const prodOpts = activeMR ? receiptProductOptions(activeMR, data) : {};
  const chargeProductNames = activeMR
    ? getReceiptProductNames(activeMR, prodOpts)
    : Object.keys(form.productCharges || {});

  const resolveProductQty = (prodName) => getProductQty(activeMR, prodName, prodOpts);

  const getProductChargeBlock = (prodName) => {
    const key = resolveProductChargeKey(form.productCharges, prodName);
    return form.productCharges?.[key]
      || { charges: defaultChargeFlags(), rates: defaultChargeRates(), qtys: emptyChargeQtys() };
  };

  const buildFormFromPL = (pl, docDate) => {
    const freshMR = getFreshMaterialReceipt(data.materialReceipts, pl.receiptId);
    if (!freshMR) return null;
    const opts = receiptProductOptions(freshMR, data);
    const mrParty = opts.party || data.parties.find(p => p.id === freshMR.partyId);
    const linkedDC = data.deliveryChallans.find(d => d.receiptId === freshMR.id);
    const receivedQty = getMRReceivedQty(freshMR, opts);
    const productSummaries = buildPLProductSummaries(pl, freshMR, opts);
    const productLabel = getReceiptProductLabel(freshMR, opts);
    const piTerms = getLinkedPITermsForTI(data.invoices, freshMR.id);
    const seededCharges = (piTerms?.productCharges && Object.keys(piTerms.productCharges).length > 0)
      ? piTerms.productCharges
      : resolveTIProductChargesForDoc(freshMR, mrParty, data.invoices, opts);
    const productCharges = carryForwardProcessingCharges(
      applyPackingListCharges(seededCharges, {
        batches: pl?.batches || [],
        party: mrParty,
        stockItems: data.stockItems,
        fallbackName: productSummaries[0]?.prodName || productLabel
      }),
      (key) => getChargeSlotQty(freshMR, key, opts)
    );
    const prod = (mrParty?.products || []).find(p => p.name === productSummaries[0]?.prodName);
    const nickPsd = resolveDocNickAndPsd(freshMR, mrParty, productSummaries[0]?.prodName || productLabel);
    const tiSerial = data.settings?.serials?.TI || 1;
    return {
      invoiceNo: generateDocNumber('IN', tiSerial, new Date(docDate)),
      date: docDate,
      dcNo: linkedDC?.dcNo || 'N/A',
      dcDate: linkedDC?.date || 'N/A',
      partyDocNo: freshMR.partyDocNo,
      partyDocDate: freshMR.partyDocDate,
      billAddress: freshMR.billAddress || mrParty?.billAddress || '',
      shipAddress: freshMR.shipAddress || mrParty?.shipAddress || '',
      gstinBill: freshMR.gstinBill || mrParty?.gstinBill || '',
      gstinShip: freshMR.gstinShip || mrParty?.gstinShip || '',
      partyId: freshMR.partyId || mrParty?.id || '',
      partyName: freshMR.partyName,
      productName: productLabel,
      nickName: nickPsd.nickName,
      psdReq: nickPsd.psdReq,
      productSummaries,
      productCharges,
      hsnCode: prod?.hsn || '',
      qty: piTerms?.qty > 0 ? piTerms.qty : receivedQty,
      charges: defaultChargeFlags(),
      rates: defaultChargeRates(),
      qtys: emptyChargeQtys(),
      customCharges: piTerms?.customCharges || [],
      discount: piTerms?.discount ?? 0,
      taxRate: piTerms?.taxRate ?? 18,
      gstType: piTerms?.gstType === 'igst' ? 'igst' : GST_TYPE_CGST_SGST,
      terms: mrParty?.tiNote || DEFAULT_INVOICE_TERMS_TEXT
    };
  };

  useEffect(() => {
    if (!isModalOpen || draftId) return;

    if (editingDoc) {
      const mr = getFreshMaterialReceipt(data.materialReceipts, editingDoc.receiptId);
      const opts = mr ? receiptProductOptions(mr, data) : {};
      const pl = mr ? findAnyPackingList(data.packingLists, mr.id) : null;
      const productSummaries = mr
        ? buildPLProductSummaries(pl, mr, opts)
        : (editingDoc.productSummaries || []);
      const receivedQty = mr ? getMRReceivedQty(mr, opts) : (parseFloat(editingDoc.qty) || 0);
      const merged = mergeSavedDocCharges(editingDoc, receivedQty);
      // Prefer saved TI values so direct edits stick (do not re-pull from PI)
      const savedCharges = editingDoc.productCharges && Object.keys(editingDoc.productCharges).length
        ? sanitizeProductCharges(editingDoc.productCharges)
        : (editingDoc.productCharges || {});
      const mrParty = opts.party || data.parties.find((p) => p.id === mr?.partyId);
      const billedCharges = applyPackingListCharges(savedCharges, {
        batches: pl?.batches || [],
        party: mrParty,
        stockItems: data.stockItems,
        fallbackName: productSummaries[0]?.prodName || editingDoc.productName || ''
      });
      const fromReceipt = mr ? initProductChargesFromMR(mr, mrParty, opts) : {};
      const productCharges = carryForwardProcessingCharges(
        mergeSavedChargesPreferDoc(billedCharges, fromReceipt),
        (key) => (mr ? getChargeSlotQty(mr, key, opts) : 0)
      );
      const productLabel = mr ? getReceiptProductLabel(mr, opts) : (editingDoc.productName || '');
      const nickPsd = resolveDocNickAndPsd(
        mr,
        opts.party || data.parties.find((p) => p.id === mr?.partyId),
        productSummaries[0]?.prodName || productLabel,
        editingDoc
      );
      setForm(prev => ({
        ...editingDoc,
        ...merged,
        qty: receivedQty > 0 ? receivedQty : (parseFloat(editingDoc.qty) || 0),
        productName: productLabel,
        nickName: nickPsd.nickName,
        psdReq: nickPsd.psdReq,
        productSummaries: productSummaries.length ? productSummaries : (editingDoc.productSummaries || []),
        productCharges,
        customCharges: editingDoc.customCharges || [],
        discount: editingDoc.discount || 0,
        taxRate: editingDoc.taxRate ?? 18,
        gstType: editingDoc.gstType === 'igst' ? 'igst' : GST_TYPE_CGST_SGST,
        invoiceNo: prev.invoiceNo || editingDoc.invoiceNo,
        date: prev.date || editingDoc.date
      }));
      return;
    }

    if (selectedPL) {
      const freshMR = getFreshMaterialReceipt(data.materialReceipts, selectedPL.receiptId);
      if (!freshMR) return;
      const opts = receiptProductOptions(freshMR, data);
      const mrParty = opts.party || data.parties.find(p => p.id === freshMR.partyId);
      const receivedQty = getMRReceivedQty(freshMR, opts);
      const productLabel = getReceiptProductLabel(freshMR, opts);
      const productSummaries = buildPLProductSummaries(selectedPL, freshMR, opts);
      const nickPsd = resolveDocNickAndPsd(freshMR, mrParty, productSummaries[0]?.prodName || productLabel);
      const piTerms = getLinkedPITermsForTI(data.invoices, freshMR.id);
      setForm(prev => ({
        ...prev,
        qty: receivedQty,
        productName: productLabel,
        nickName: nickPsd.nickName,
        psdReq: nickPsd.psdReq,
        productSummaries,
        productCharges: carryForwardProcessingCharges(
          applyPackingListCharges(
            (piTerms?.productCharges && Object.keys(piTerms.productCharges).length > 0)
              ? piTerms.productCharges
              : resolveTIProductChargesForDoc(freshMR, mrParty, data.invoices, opts),
            {
              batches: selectedPL?.batches || [],
              party: mrParty,
              stockItems: data.stockItems,
              fallbackName: productSummaries[0]?.prodName || productLabel
            }
          ),
          (key) => getChargeSlotQty(freshMR, key, opts)
        ),
        customCharges: piTerms?.customCharges || prev.customCharges || [],
        discount: piTerms?.discount ?? prev.discount ?? 0,
        taxRate: piTerms?.taxRate ?? prev.taxRate ?? 18,
        gstType: (piTerms?.gstType || prev.gstType) === 'igst' ? 'igst' : GST_TYPE_CGST_SGST
      }));
    }
  }, [editingDoc?.id, selectedPL?.id, isModalOpen]);

  useEffect(() => {
    if (editingDoc || !isModalOpen) return;
    const tiSerial = data.settings?.serials?.TI || 1;
    const docNo = generateDocNumber('IN', tiSerial, new Date(form.date));
    setForm(prev => (prev.invoiceNo === docNo ? prev : { ...prev, invoiceNo: docNo }));
  }, [form.date, editingDoc, isModalOpen, data.settings?.serials?.TI]);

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
        gstinShip: party.gstinShip || party.gstinBill || prev.gstinShip || '',
        terms: party.tiNote || prev.terms || DEFAULT_INVOICE_TERMS_TEXT
      }));
      return;
    }
    setForm(prev => ({ ...prev, partyId: '', partyName: name }));
  };

  const toggleProductCharge = (prodName, key) => {
    setForm(prev => {
      const chargeKey = resolveProductChargeKey(prev.productCharges, prodName);
      const pc = prev.productCharges?.[chargeKey]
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
          [chargeKey]: {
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
      const chargeKey = resolveProductChargeKey(prev.productCharges, prodName);
      const pc = prev.productCharges?.[chargeKey]
        || { charges: defaultChargeFlags(), rates: defaultChargeRates(), qtys: emptyChargeQtys() };
      return {
        ...prev,
        productCharges: {
          ...(prev.productCharges || {}),
          [chargeKey]: {
            ...pc,
            rates: { ...pc.rates, [key]: parseChargeFieldValue(val) }
          }
        }
      };
    });
  };

  const handleProductQtyChange = (prodName, key, val) => {
    setForm(prev => {
      const chargeKey = resolveProductChargeKey(prev.productCharges, prodName);
      const pc = prev.productCharges?.[chargeKey]
        || { charges: defaultChargeFlags(), rates: defaultChargeRates(), qtys: emptyChargeQtys() };
      return {
        ...prev,
        productCharges: {
          ...(prev.productCharges || {}),
          [chargeKey]: {
            ...pc,
            qtys: { ...(pc.qtys || emptyChargeQtys()), [key]: parseChargeFieldValue(val) }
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
      return { ...prev, charges: { ...prev.charges, [key]: turningOn }, qtys };
    });
  };

  const handleRateChange = (key, val) => {
    setForm(prev => ({ ...prev, rates: { ...prev.rates, [key]: parseChargeFieldValue(val) } }));
  };

  const handleQtyChange = (key, val) => {
    setForm(prev => ({ ...prev, qtys: { ...(prev.qtys || emptyChargeQtys()), [key]: parseChargeFieldValue(val) } }));
  };

  const handleProductNoteChange = (prodName, key, val) => {
    setForm(prev => {
      const chargeKey = resolveProductChargeKey(prev.productCharges, prodName);
      const pc = prev.productCharges?.[chargeKey]
        || { charges: defaultChargeFlags(), rates: defaultChargeRates(), qtys: emptyChargeQtys() };
      return {
        ...prev,
        productCharges: {
          ...(prev.productCharges || {}),
          [chargeKey]: {
            ...pc,
            chargeNotes: { ...(pc.chargeNotes || {}), [key]: val }
          }
        }
      };
    });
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
      return calcProductChargesSubtotalWithQty(form.productCharges, resolveProductQty) + customSum;
    }

    const materialQty = parseFloat(form.qty) || 0;
    return calcStandardChargesSubtotal(form.charges, form.rates, form.qtys, materialQty) + customSum;
  };

  const handleCreate = (pl) => {
    setDraftId(null);
    const existing = findAnyTaxInvoice(data.invoices, pl.receiptId);
    if (existing) {
      setEditingDoc(existing);
      setSelectedPL(null);
      setIsModalOpen(true);
      return;
    }
    const docDate = new Date().toISOString().split('T')[0];
    const fromPL = buildFormFromPL(pl, docDate);
    setSelectedPL(pl);
    setEditingDoc(null);
    setForm(fromPL || {
      invoiceNo: '',
      date: docDate,
      dcNo: '',
      dcDate: '',
      partyDocNo: '',
      partyDocDate: '',
      billAddress: '',
      shipAddress: '',
      gstinBill: '',
      gstinShip: '',
      charges: defaultChargeFlags(),
      rates: defaultChargeRates(),
      qtys: emptyChargeQtys(),
      discount: 0,
      taxRate: 18,
      gstType: GST_TYPE_CGST_SGST,
      terms: DEFAULT_INVOICE_TERMS_TEXT,
      partyId: '',
      partyName: '',
      productName: '',
      hsnCode: '',
      qty: 0,
      customCharges: []
    });
    setIsModalOpen(true);
  };

  const handleCreateNew = () => {
    setDraftId(null);
    setSelectedPL(null);
    setEditingDoc(null);
    const tiSerial = data.settings?.serials?.TI || 1;
    const docNo = generateDocNumber('IN', tiSerial, new Date());
    setForm({
      invoiceNo: docNo,
      date: new Date().toISOString().split('T')[0],
      dcNo: '',
      dcDate: '',
      partyDocNo: '',
      partyDocDate: '',
      billAddress: '',
      shipAddress: '',
      gstinBill: '',
      gstinShip: '',
      charges: defaultChargeFlags(),
      rates: defaultChargeRates(),
      qtys: emptyChargeQtys(),
      discount: 0,
      taxRate: 18,
      gstType: GST_TYPE_CGST_SGST,
      terms: DEFAULT_INVOICE_TERMS_TEXT,
      partyId: '',
      partyName: '',
      productName: '',
      productSummaries: [],
      productCharges: {},
      hsnCode: '',
      qty: 0,
      customCharges: []
    });
    setIsModalOpen(true);
  };

  const enrichTIForExport = (ti) => enrichTIForPrint(ti, data);

  const handleEdit = (ti) => {
    if (!guardEdit({ moduleKey: 'invoices', moduleLabel: 'Tax Invoice', record: ti, label: ti?.invoiceNo, path: '/tax-invoice' })) return;
    setDraftId(null);
    setEditingDoc(ti);
    setSelectedPL(null);
    setIsModalOpen(true);
  };

  const deleteTI = (id) => {
    if (window.confirm("Delete this Tax Invoice?")) {
      deleteItemSoftly('invoices', id);
    }
  };

  const [holdTarget, setHoldTarget] = useState(null);

  const toggleHoldTI = (inv) => {
    if (staff || !inv) return;
    if (inv.status === 'On Hold') {
      updateItem('invoices', inv.id, { ...inv, status: 'Pending' });
      return;
    }
    setHoldTarget(inv);
  };

  const confirmHoldTI = (reason, holdSince) => {
    if (!holdTarget) return;
    const inv = holdTarget;
    updateItem('invoices', inv.id, {
      ...inv,
      status: 'On Hold',
      holdSince: holdSince || inv.holdSince || new Date().toISOString().split('T')[0],
      holdReason: reason || inv.holdReason || ''
    });
    setHoldTarget(null);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!String(form.partyName || '').trim()) {
      alert('Please select or enter a Party Name.');
      return;
    }
    if (!form.date) {
      alert('Please select a Tax Invoice Date.');
      return;
    }
    const subtotal = getSubtotal();
    const discountAmount = parseFloat(form.discount) || 0;
    const taxable = Math.max(0, subtotal - discountAmount);
    const taxAmount = taxable * (form.taxRate / 100);
    const total = taxable + taxAmount;

    const opts = activeMR ? receiptProductOptions(activeMR, data) : {};
    const pl = activeMR ? findAnyPackingList(data.packingLists, activeMR.id) : null;
    const productSummaries = activeMR
      ? buildPLProductSummaries(pl, activeMR, opts)
      : (form.productSummaries || []);
    const productName = activeMR
      ? getReceiptProductLabel(activeMR, opts)
      : form.productName;
    const sanitizedProductCharges = activeMR
      ? sanitizeProductCharges(form.productCharges)
      : (form.productCharges || {});
    const firstProd = chargeProductNames[0] || productName;
    const legacyBlock = sanitizedProductCharges[firstProd] || {};
    const receiptId = activeMR?.id || activePL?.receiptId || editingDoc?.receiptId || '';

    const finalDoc = {
      ...form,
      invoiceNo: editingDoc
        ? (form.invoiceNo || editingDoc.invoiceNo)
        : (form.invoiceNo || generateDocNumber('IN', data.settings?.serials?.TI || 1, form.date || new Date())),
      receiptId,
      partyId: form.partyId || activeMR?.partyId || editingDoc?.partyId || '',
      partyName: form.partyName,
      productName,
      productSummaries,
      productCharges: sanitizedProductCharges,
      charges: legacyBlock.charges || form.charges,
      rates: legacyBlock.rates || form.rates,
      qtys: legacyBlock.qtys || form.qtys,
      qty: activeMR ? (getMRReceivedQty(activeMR, opts) || form.qty) : form.qty,
      subtotal,
      taxAmount,
      total,
      type: 'Tax Invoice',
      // Separate TI from this module — never mark as monthly consolidated.
      monthlyBilling: false,
      linkedDcIds: undefined,
      linkedReceiptIds: undefined,
      ewayBillNo: editingDoc?.ewayBillNo || '',
      ewayBillDate: editingDoc?.ewayBillDate || '',
      ewayValidUpto: editingDoc?.ewayValidUpto || ''
    };

    // Keep form values as saved — PI is only used to seed the create form, not to overwrite on save.
    if (editingDoc) {
      if (!saveLockedEdit('invoices', editingDoc.id, { ...finalDoc, preserveFinancials: true }, { moduleLabel: 'Tax Invoice', label: finalDoc.invoiceNo || editingDoc.invoiceNo, path: '/tax-invoice' })) return;
    } else {
      if (finalDoc.receiptId && findAnyTaxInvoice(data.invoices, finalDoc.receiptId)) {
        alert('A Tax Invoice already exists for this Material Receipt. Please edit the existing Tax Invoice.');
        return;
      }
      updateData('invoices', { ...finalDoc, id: Date.now().toString(), preserveFinancials: true });
      incrementSerial('TI');
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setIsModalOpen(false);
    setSelectedPL(null);
    setEditingDoc(null);
  };

  const closeForm = () => {
    setDraftId(null);
    setIsModalOpen(false);
    setSelectedPL(null);
    setEditingDoc(null);
  };

  const pendingPLs = newestFirst((data.packingLists || []).filter(pl =>
    !findAnyTaxInvoice(data.invoices, pl.receiptId)
  ));

  const seenReceipts = new Set();
  const uniquePendingPLs = pendingPLs.filter(pl => {
    if (seenReceipts.has(pl.receiptId)) return false;
    seenReceipts.add(pl.receiptId);
    return true;
  });

  const taxInvoices = keepStaffWindow(newestFirst((data.invoices || []).filter(inv => !inv.isDeleted && inv.invoiceNo?.includes('/IN/'))), staff);

  const joinDocNos = (docs, key) => {
    const values = [...new Set(docs.map((doc) => String(doc[key] || '').trim()).filter((value) => value && value !== 'N/A'))];
    return values.join(', ') || '—';
  };

  const plNosForInvoice = (inv) => {
    const lists = (data.packingLists || []).filter(
      (pl) => !pl.isDeleted && String(pl.receiptId) === String(inv.receiptId)
    );
    return joinDocNos(lists, 'plNo');
  };

  const dcNosForInvoice = (inv) => {
    const stored = String(inv.dcNo || '').trim();
    if (stored && stored !== 'N/A') return stored;
    const challans = (data.deliveryChallans || []).filter(
      (dc) => !dc.isDeleted && String(dc.receiptId) === String(inv.receiptId)
    );
    return joinDocNos(challans, 'dcNo');
  };

  const piNoForReceipt = (receiptId) => {
    const pi = findAnyProformaInvoice(data.invoices, receiptId);
    return pi?.invoiceNo || '—';
  };

  const batchTextFor = (receiptId, batches, productName) => {
    const names = [];
    const push = (value) => {
      const no = String(value || '').trim();
      if (!no || /^(new uma drum|uma new drum|party\s*empty\s*drums?|liners?)$/i.test(no) || names.includes(no)) return;
      names.push(no);
    };
    (batches || []).forEach((row) => push(row?.batchNo));
    if (!names.length) {
      const mr = (data.materialReceipts || []).find((m) => String(m.id) === String(receiptId));
      (mr?.batches || []).forEach((row) => {
        if (productName && row?.productName && String(row.productName).trim().toLowerCase() !== String(productName).trim().toLowerCase()) return;
        push(row?.batchNo);
      });
    }
    return names.join(', ') || '—';
  };

  const computeLiveInvoiceTotal = (inv, mr) => {
    if (!inv) return 0;
    const customSum = (inv.customCharges || []).reduce((sum, c) => (
      c?.checked ? sum + ((parseFloat(c.qty) || 0) * (parseFloat(c.rate) || 0)) : sum
    ), 0);
    let sub = 0;
    if (mr) {
      const opts = receiptProductOptions(mr, data);
      const pl = findAnyPackingList(data.packingLists, mr.id);
      const mrParty = opts.party || data.parties.find((p) => p.id === mr?.partyId);
      const savedCharges = inv.productCharges && Object.keys(inv.productCharges).length
        ? sanitizeProductCharges(inv.productCharges)
        : (inv.productCharges || {});
      const billedCharges = applyPackingListCharges(savedCharges, {
        batches: pl?.batches || [],
        party: mrParty,
        stockItems: data.stockItems,
        fallbackName: inv.productSummaries?.[0]?.prodName || inv.productName || ''
      });
      const fromReceipt = initProductChargesFromMR(mr, mrParty, opts);
      const resolvedProductCharges = carryForwardProcessingCharges(
        mergeSavedChargesPreferDoc(billedCharges, fromReceipt),
        (key) => getChargeSlotQty(mr, key, opts)
      );
      if (Object.keys(resolvedProductCharges).length > 0) {
        sub = calcProductChargesSubtotalWithQty(resolvedProductCharges, (prodName) => getProductQty(mr, prodName, opts)) + customSum;
      }
    }
    if (sub <= 0 && inv.charges) {
      sub = calcStandardChargesSubtotal(inv.charges, inv.rates, inv.qtys, parseFloat(inv.qty) || 0) + customSum;
    }
    if (sub <= 0) return 0;
    const disc = parseFloat(inv.discount) || 0;
    const taxable = Math.max(0, sub - disc);
    const rate = parseFloat(inv.taxRate ?? 18) || 0;
    return taxable + taxable * (rate / 100);
  };

  const invoiceMoney = (inv) => {
    const mr = (data.materialReceipts || []).find((m) => String(m.id) === String(inv.receiptId));
    const liveTotal = computeLiveInvoiceTotal(inv, mr);
    const bill = liveTotal > 0 ? liveTotal : (toNumber(inv.total) || getReceiptBillAmount(mr, inv) || 0);
    const received = getReceiptEffectivePaid(mr, data.payments, inv.id) + getReceiptEffectiveTds(mr, data.payments, inv.id);
    const pi = findAnyProformaInvoice(data.invoices, inv.receiptId);
    const adjusted = received > 0.009 ? received : (toNumber(pi?.advanceAmount) || 0);
    const advancePaymentDate = inv.advancePaymentDate || pi?.advancePaymentDate || '';
    const balance = Math.max(0, bill - adjusted);
    return { bill, adjusted, balance, advancePaymentDate };
  };

  const listRows = newestFirst([
    ...uniquePendingPLs.map((pl) => {
      const mr = (data.materialReceipts || []).find((m) => m.id === pl.receiptId);
      const productName = pl.productName || (mr ? getReceiptProductLabel(mr, receiptProductOptions(mr, data)) : '');
      return {
        id: `pl-${pl.id}`,
        kind: 'pending',
        status: 'Pending',
        date: pl.date || pl.createdAt,
        invoiceNo: '',
        piNo: piNoForReceipt(pl.receiptId),
        dcNo: '—',
        plNo: pl.plNo || '',
        partyName: pl.partyName || mr?.partyName || '',
        productName,
        batchNo: batchTextFor(pl.receiptId, pl.batches, productName),
        qty: toNumber(pl.totalWeight) || 0,
        bill: 0,
        adjusted: 0,
        balance: 0,
        raw: pl
      };
    }),
    ...taxInvoices.map((inv) => {
      const mr = (data.materialReceipts || []).find((m) => m.id === inv.receiptId);
      const productName = getDocProductLabel(inv, mr, mr ? receiptProductOptions(mr, data) : {});
      const money = invoiceMoney(inv);
      return {
        id: inv.id,
        kind: 'invoice',
        status: inv.status === 'On Hold' ? 'On Hold' : (money.balance > 0.009 ? 'Pending' : 'Completed'),
        date: inv.date || inv.createdAt,
        invoiceNo: inv.invoiceNo || '',
        piNo: piNoForReceipt(inv.receiptId),
        dcNo: dcNosForInvoice(inv),
        plNo: plNosForInvoice(inv),
        partyName: inv.partyName || '',
        productName,
        batchNo: batchTextFor(inv.receiptId, inv.batches, productName),
        qty: toNumber(inv.qty) || 0,
        bill: money.bill,
        adjusted: money.adjusted,
        advancePaymentDate: money.advancePaymentDate,
        balance: money.balance,
        raw: inv
      };
    })
  ], (r) => r.raw || r);

  const partyOptions = useMemo(() => uniqueSortedOptions(listRows.map((row) => row.partyName)), [listRows]);
  const productOptions = useMemo(() => uniqueSortedOptions(listRows.map((row) => row.productName)), [listRows]);
  const activeStatus = statusFilter !== 'all' ? statusFilter : statusTab;

  const filteredRows = listRows.filter((row) => {
    if (partyFilter && row.partyName !== partyFilter) return false;
    if (productFilter && row.productName !== productFilter) return false;
    if (activeStatus === 'pending' && row.status !== 'Pending') return false;
    if (activeStatus === 'completed' && row.status !== 'Completed') return false;
    if (!inTiDateRange(toTiIsoDay(row.date), fromDate, toDate)) return false;
    if (!searchTerm) return true;
    const q = searchTerm.toLowerCase();
    return (
      row.invoiceNo.toLowerCase().includes(q) ||
      row.piNo.toLowerCase().includes(q) ||
      row.dcNo.toLowerCase().includes(q) ||
      row.plNo.toLowerCase().includes(q) ||
      row.partyName.toLowerCase().includes(q) ||
      row.productName.toLowerCase().includes(q) ||
      row.batchNo.toLowerCase().includes(q)
    );
  });

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const pagedRows = filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const pendingCount = listRows.filter((row) => row.status === 'Pending').length;
  const completedCount = listRows.filter((row) => row.status === 'Completed').length;
  const invoiceRows = listRows.filter((row) => row.kind === 'invoice');
  const tiTotalValue = invoiceRows.reduce((s, row) => s + row.bill, 0);
  const tiAdvanceAdjusted = invoiceRows.reduce((s, row) => s + row.adjusted, 0);
  const tiBalanceReceivable = invoiceRows.reduce((s, row) => s + row.balance, 0);
  const pagedTotalQty = pagedRows.reduce((s, row) => s + row.qty, 0);
  const pagedTotalAmt = pagedRows.reduce((s, row) => s + (row.kind === 'invoice' ? row.bill : 0), 0);
  const pagedTotalAdv = pagedRows.reduce((s, row) => s + (row.kind === 'invoice' ? row.adjusted : 0), 0);
  const pagedTotalBal = pagedRows.reduce((s, row) => s + (row.kind === 'invoice' ? row.balance : 0), 0);

  const setListStatus = (next) => {
    setStatusTab(next);
    setStatusFilter(next);
    setCurrentPage(1);
  };

  const resetTiFilters = () => {
    setSearchTerm('');
    setPartyFilter('');
    setProductFilter('');
    setStatusTab('all');
    setStatusFilter('all');
    setFromDate(TI_DEFAULT_RANGE.from);
    setToDate(TI_DEFAULT_RANGE.to);
    setCurrentPage(1);
  };

  const chargesList = useMemo(() => {
    const order = form.chargeOrder || [];
    if (!order.length) return STANDARD_CHARGES_LIST;
    const byKey = new Map(STANDARD_CHARGES_LIST.map((c) => [c.key, c]));
    const ordered = order.map((key) => byKey.get(key)).filter(Boolean);
    STANDARD_CHARGES_LIST.forEach((item) => {
      if (!order.includes(item.key)) ordered.push(item);
    });
    return ordered;
  }, [form.chargeOrder]);

  const reorderCharges = (fromKey, toKey) => {
    if (!fromKey || !toKey || fromKey === toKey) return;
    setForm((prev) => {
      const next = (prev.chargeOrder && prev.chargeOrder.length)
        ? [...prev.chargeOrder]
        : STANDARD_CHARGES_LIST.map((item) => item.key);
      STANDARD_CHARGES_LIST.forEach((item) => {
        if (!next.includes(item.key)) next.push(item.key);
      });
      const from = next.indexOf(fromKey);
      const to = next.indexOf(toKey);
      if (from < 0 || to < 0) return prev;
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return { ...prev, chargeOrder: next };
    });
  };

  const chargeDragProps = (item) => ({
    draggable: true,
    dragging: dragKey === item.key,
    dropActive: Boolean(dragKey) && overKey === item.key && dragKey !== item.key,
    onDragStart: (e) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', item.key);
      setDragKey(item.key);
    },
    onDragEnd: () => {
      setDragKey(null);
      setOverKey(null);
    },
    onDragOver: (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (overKey !== item.key) setOverKey(item.key);
    },
    onDrop: (e) => {
      e.preventDefault();
      reorderCharges(e.dataTransfer.getData('text/plain') || dragKey, item.key);
      setDragKey(null);
      setOverKey(null);
    }
  });
  const materialQty = parseFloat(form.qty) || 0;
  const exportRows = filteredRows.filter((row) => row.kind === 'invoice').map((row) => ({
    invoiceNo: row.invoiceNo,
    piNo: row.piNo,
    dcNo: row.dcNo,
    partyName: row.partyName,
    productName: row.productName,
    batchNo: row.batchNo,
    qty: row.qty,
    total: row.bill,
    adjusted: row.adjusted,
    balance: row.balance
  }));
  const exportColumns = [
    { label: 'Invoice No', key: 'invoiceNo' },
    { label: 'PI No', key: 'piNo' },
    { label: 'D.C. No', key: 'dcNo' },
    { label: 'Customer', key: 'partyName' },
    { label: 'Product', key: 'productName' },
    { label: 'Batch No', key: 'batchNo' },
    { label: 'Qty (Kg)', key: 'qty', type: 'number', total: true },
    { label: 'Invoice Value (₹)', key: 'total', type: 'money', total: true },
    { label: 'Adv. Adjusted (₹)', key: 'adjusted', type: 'money', total: true },
    { label: 'Balance (₹)', key: 'balance', type: 'money', total: true }
  ];

  return (
    <div className="eway-page">
      {!isModalOpen && (
      <>
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Tax Invoices (T.I.)</h1>
          <p className="eway-header-sub">Generate and manage billing against finalized delivery challans.</p>
        </div>
        <div className="eway-header-actions">
          <ExportButton data={exportRows} columns={exportColumns} filename="Tax_Invoices" title="Tax Invoices" groupBy="partyName" docType="TI" />
          <button type="button" className="btn btn-export-pdf" onClick={() => downloadDocumentPdf({ rows: exportRows, columns: exportColumns, filename: 'Tax_Invoices', title: 'Tax Invoices' })}>
            <FileText size={15} /> Export PDF
          </button>
          <button type="button" className="btn btn-export-word" onClick={() => downloadDocumentWord({ rows: exportRows, columns: exportColumns, filename: 'Tax_Invoices', title: 'Tax Invoices' })}>
            <FileSpreadsheet size={15} /> Export Word
          </button>
          {!staff && (
            <button type="button" className="btn bpr-log-pill-btn" onClick={() => setShowCreationLog(true)}>
              <List size={15} /> Tax Invoice Log ({taxInvoices.length})
            </button>
          )}
          <button type="button" className="btn bpr-create-pill-btn" onClick={handleCreateNew}>
            <Plus size={15} /> Create New Tax Invoice
          </button>
        </div>
      </header>

      <DraftTray module="taxInvoices" onOpen={(draft) => {
        const source = draft.sourceId
          ? (data.invoices || []).find((row) => String(row.id) === String(draft.sourceId) && !row.isDeleted) || null
          : null;
        const linkedPlId = draft.payload?.plId || draft.meta?.plId || '';
        const linkedPl = linkedPlId
          ? (data.packingLists || []).find((p) => String(p.id) === String(linkedPlId) && !p.isDeleted) || null
          : null;
        setSelectedPL(linkedPl);
        setEditingDoc(source);
        setForm((prev) => ({ ...prev, ...(draft.payload || {}) }));
        setDraftId(draft.id);
        setIsModalOpen(true);
      }} />

      <div className="pi-kpi-strip">
        <button type="button" className={`eway-kpi-card pi-kpi-card tone-total ${activeStatus === 'all' ? 'is-active' : ''}`} onClick={() => setListStatus('all')}>
          <span className="eway-kpi-icon"><FileText size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Invoices</span>
            <span className="eway-kpi-value">{listRows.length.toLocaleString('en-IN')}</span>
          </span>
        </button>
        <button type="button" className={`eway-kpi-card pi-kpi-card tone-pending ${activeStatus === 'pending' ? 'is-active' : ''}`} onClick={() => setListStatus('pending')}>
          <span className="eway-kpi-icon"><Hourglass size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Pending</span>
            <span className="eway-kpi-value">{pendingCount.toLocaleString('en-IN')}</span>
          </span>
        </button>
        <button type="button" className={`eway-kpi-card pi-kpi-card tone-generated ${activeStatus === 'completed' ? 'is-active' : ''}`} onClick={() => setListStatus('completed')}>
          <span className="eway-kpi-icon"><CheckCircle2 size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Completed</span>
            <span className="eway-kpi-value">{completedCount.toLocaleString('en-IN')}</span>
          </span>
        </button>
        <div className="pi-kpi-divider" aria-hidden="true" />
        <div className="eway-kpi-card pi-kpi-card tone-value" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><IndianRupee size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Invoice Value</span>
            <span className="eway-kpi-value">₹ {formatMoney(tiTotalValue, { grouped: true })}</span>
          </span>
        </div>
        <div className="eway-kpi-card pi-kpi-card tone-advance" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><Wallet size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Advance Adjusted</span>
            <span className="eway-kpi-value">₹ {formatMoney(tiAdvanceAdjusted, { grouped: true })}</span>
          </span>
        </div>
        <div className="eway-kpi-card pi-kpi-card tone-balance" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><IndianRupee size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Balance Receivable</span>
            <span className="eway-kpi-value">₹ {formatMoney(tiBalanceReceivable, { grouped: true })}</span>
          </span>
        </div>
      </div>

      <DocCreationLogModal
        open={showCreationLog}
        onClose={() => setShowCreationLog(false)}
        title="Tax Invoice Log"
        rows={taxInvoices}
        auditLogs={data.auditLogs}
        module="invoices"
        searchPlaceholder="Search by invoice no, party, product, or done by..."
        getSearchText={(row) => `${row.invoiceNo || ''} ${row.partyName || ''} ${row.productName || ''}`}
        onEdit={(row) => {
          setShowCreationLog(false);
          handleEdit(row);
        }}
        onDelete={(row) => deleteTI(row.id)}
        columns={[
          { key: 'invoiceNo', label: 'Invoice No' },
          { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
          { key: 'partyName', label: 'Customer' },
          { key: 'productName', label: 'Product' },
          {
            key: 'total',
            label: 'Amount (₹)',
            render: (r) => formatMoney(r.total || 0, { grouped: true })
          }
        ]}
      />

      <div className="eway-filter-bar">
        <div className="eway-search-box">
          <Search size={16} className="eway-search-icon" />
          <input
            type="text"
            className="input-field"
            placeholder="Search by Invoice No., Party, Product, Batch, PI, or DC No..."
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
          <button type="button" className="eway-reset-btn" title="Reset filters" onClick={resetTiFilters}>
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
        <h3 className="eway-table-title">Tax Invoices</h3>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th style={{ width: '52px', textAlign: 'center' }}>Sr. No.</th>
                <th>Invoice No.</th>
                <th>Invoice Date</th>
                <th>PI No.</th>
                <th>D.C. No.</th>
                <th>Party Name</th>
                <th>Product</th>
                <th>Batch No.</th>
                <th style={{ textAlign: 'right' }}>Qty (Kg)</th>
                <th style={{ textAlign: 'right' }}>Invoice Value (₹)</th>
                <th style={{ textAlign: 'right' }}>Adv. Adjusted (₹)</th>
                <th>Adv. Date</th>
                <th style={{ textAlign: 'right' }}>Balance (₹)</th>
                <th>Status</th>
                <th style={{ textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pagedRows.length === 0 ? (
                <tr>
                  <td colSpan="15" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    {activeStatus === 'pending' ? 'No pending tax invoices found.' : 'No Tax Invoices found.'}
                  </td>
                </tr>
              ) : (
                <>
                  {pagedRows.map((row, idx) => {
                    const rowNo = (safePage - 1) * pageSize + idx + 1;
                    const inv = row.kind === 'invoice' ? row.raw : null;
                    return (
                      <tr key={row.id}>
                        <td style={{ textAlign: 'center', fontWeight: 600 }}>{rowNo}</td>
                        <td>
                          {row.kind === 'pending' ? (
                            <span style={{ color: 'var(--text-muted)' }}>—</span>
                          ) : !staff ? (
                            <button type="button" className="eway-doc-link" onClick={() => viewPDF('TI', enrichTIForExport(inv))}>
                              {row.invoiceNo}
                            </button>
                          ) : (
                            <span style={{ fontWeight: 700, color: 'var(--accent-primary)' }}>{row.invoiceNo}</span>
                          )}
                        </td>
                        <td>{row.date ? formatDate(row.date) : '—'}</td>
                        <td>{row.piNo || '—'}</td>
                        <td className="eway-wrap-cell">{row.dcNo || '—'}</td>
                        <td className="eway-wrap-cell" style={{ fontWeight: 600 }}>{row.partyName || '—'}</td>
                        <td className="eway-wrap-cell">{row.productName || '—'}</td>
                        <td className="eway-wrap-cell">{row.batchNo || '—'}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatMoney(row.qty)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{row.kind === 'invoice' ? formatMoney(row.bill, { grouped: true }) : '—'}</td>
                        <td style={{ textAlign: 'right' }}>{row.kind === 'invoice' ? formatMoney(row.adjusted, { grouped: true }) : '—'}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{row.kind === 'invoice' && row.advancePaymentDate ? formatDate(row.advancePaymentDate) : '—'}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{row.kind === 'invoice' ? formatMoney(row.balance, { grouped: true }) : '—'}</td>
                        <td>
                          {row.status === 'Completed' ? (
                            <span className="eway-status-pill is-generated">
                              <CheckCircle2 size={12} /> Completed
                            </span>
                          ) : (
                            <span className="eway-status-pill is-pending">
                              <Hourglass size={12} /> Pending
                            </span>
                          )}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          {row.kind === 'pending' ? (
                            <button type="button" className="btn btn-primary" style={{ padding: '0.28rem 0.7rem', fontSize: '0.75rem' }} onClick={() => handleCreate(row.raw)}>
                              Generate TI
                            </button>
                          ) : (
                            <div className="eway-row-actions">
                              {!staff && (
                                <button type="button" className="eway-action-btn" title="View Tax Invoice" onClick={() => viewPDF('TI', enrichTIForExport(inv))}>
                                  <Eye size={14} />
                                </button>
                              )}
                              {!staff && (
                                <button type="button" className="eway-action-btn" title="Edit Tax Invoice" onClick={() => handleEdit(inv)}>
                                  <Pencil size={14} />
                                </button>
                              )}
                              {!staff && (
                                <button
                                  type="button"
                                  className="eway-action-btn"
                                  title={inv.status === 'On Hold' ? 'Release Hold' : 'Put On Hold'}
                                  onClick={() => toggleHoldTI(inv)}
                                  style={inv.status === 'On Hold' ? { color: '#15803d', background: '#f0fdf4' } : { color: '#b45309' }}
                                >
                                  <PauseCircle size={14} />
                                </button>
                              )}
                              {!staff && (
                                <button type="button" className="eway-action-btn is-delete" title="Delete Tax Invoice" onClick={() => deleteTI(inv.id)}>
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
                    <td colSpan="8" style={{ fontWeight: 700 }}>Total</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(pagedTotalQty, { grouped: true }) || '0.00'}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(pagedTotalAmt, { grouped: true })}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(pagedTotalAdv, { grouped: true })}</td>
                    <td />
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(pagedTotalBal, { grouped: true })}</td>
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
            <select
              className="input-field"
              value={pageSize}
              onChange={(e) => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
            <span>entries</span>
          </div>
          <div className="eway-page-controls">
            <button type="button" className="eway-page-btn" disabled={safePage <= 1} onClick={() => setCurrentPage(1)}><ChevronsLeft size={14} /></button>
            <button type="button" className="eway-page-btn" disabled={safePage <= 1} onClick={() => setCurrentPage(safePage - 1)}><ChevronLeft size={14} /></button>
            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter((p) => Math.abs(p - safePage) <= 2)
              .map((p) => (
                <button key={p} type="button" className={`eway-page-btn ${p === safePage ? 'is-active' : ''}`} onClick={() => setCurrentPage(p)}>{p}</button>
              ))}
            <button type="button" className="eway-page-btn" disabled={safePage >= totalPages} onClick={() => setCurrentPage(safePage + 1)}><ChevronRight size={14} /></button>
            <button type="button" className="eway-page-btn" disabled={safePage >= totalPages} onClick={() => setCurrentPage(totalPages)}><ChevronsRight size={14} /></button>
          </div>
        </div>
      </div>

      <OnHoldLongPendingSection
        title="On Hold / Long Pending Tax Invoices"
        docNoLabel="TI No."
        items={listRows.map((row) => ({
          id: row.id,
          raw: row.raw,
          kind: row.kind,
          docNo: row.invoiceNo || row.plNo || row.dcNo,
          batchNo: row.batchNo || '',
          customer: row.partyName,
          productName: row.productName,
          quantity: row.qty ?? '',
          date: row.date || '',
          holdSince: row.raw?.holdSince || row.date || '',
          holdReason: row.raw?.holdReason || row.raw?.remarks || '',
          status: row.status
        }))}
        onView={(item) => item.raw && viewPDF('TaxInvoice', item.raw)}
        onEdit={!staff ? (item) => {
          if (item.raw && item.kind === 'invoice') handleEdit(item.raw);
        } : undefined}
        onResume={(item) => {
          if (item.raw && item.kind === 'invoice') toggleHoldTI(item.raw);
        }}
        onDelete={!staff ? (item) => {
          if (item.raw && item.kind === 'invoice') deleteTI(item.raw.id);
        } : undefined}
      />

      <HoldReasonModal
        open={Boolean(holdTarget)}
        docLabel={holdTarget?.invoiceNo || 'Tax Invoice'}
        initialReason={holdTarget?.holdReason || holdTarget?.remarks || ''}
        onClose={() => setHoldTarget(null)}
        onConfirm={confirmHoldTI}
      />
      </>
      )}

      {/* Tax Invoice Form */}
      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="erp-form-shell">
            <div className="erp-form-topbar">
              <div className="erp-form-topbar-left">
                <button type="button" className="erp-back-btn" onClick={closeForm}>
                  <ArrowLeft size={14} /> Back
                </button>
                <h2 className="erp-form-title">
                  {editingDoc ? 'Modify Tax Invoice' : 'Create Tax Invoice'}
                </h2>
              </div>
              <div className="erp-doc-badge">
                <span>Invoice No. :</span>
                <span className="erp-doc-value">{form.invoiceNo || '—'}</span>
              </div>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <FileText size={14} /> 1. Customer &amp; Invoice Details
                  </span>
                </div>
                <div className="erp-grid-4">
                  <div className="erp-field">
                    <label>Invoice Number</label>
                    <input type="text" className="input-field" value={form.invoiceNo} onChange={e => setForm({...form, invoiceNo: e.target.value})} style={{ color: 'var(--accent-primary)', fontWeight: 700 }} />
                  </div>
                  <div className="erp-field">
                    <label>Invoice Date *</label>
                    <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Delivery Challan No</label>
                    <input type="text" className="input-field" value={form.dcNo} onChange={e => setForm({...form, dcNo: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Delivery Challan Date</label>
                    <DateField
                      className="input-field"
                      value={form.dcDate && form.dcDate !== 'N/A' ? form.dcDate : ''}
                      onChange={e => setForm({...form, dcDate: e.target.value})}
                    />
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
                    <label>Product(s)</label>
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
                            <span> · {formatMoney(p.qty)} Kg</span>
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
                    <label>HSN Code</label>
                    <input type="text" className="input-field" placeholder="e.g. 29262000" value={form.hsnCode || ''} onChange={e => setForm({...form, hsnCode: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Received Qty (Kg)</label>
                    <QtyDecimalInput value={form.qty} onChange={(qty) => handleMaterialQtyChange(qty)} />
                  </div>
                  <div className="erp-field">
                    <label>Bill-To GSTIN</label>
                    <input type="text" className="input-field" value={form.gstinBill} onChange={e => setForm({...form, gstinBill: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Ship-To GSTIN</label>
                    <input type="text" className="input-field" value={form.gstinShip} onChange={e => setForm({...form, gstinShip: e.target.value})} />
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
                    <textarea className="input-field" rows="2" value={form.billAddress || ''} onChange={e => setForm({...form, billAddress: e.target.value})}></textarea>
                  </div>
                  <div className="erp-field" style={{ gridColumn: 'span 2' }}>
                    <label>Ship-To Address</label>
                    <textarea className="input-field" rows="2" value={form.shipAddress || ''} onChange={e => setForm({...form, shipAddress: e.target.value})}></textarea>
                  </div>
                </div>
              </div>

              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <IndianRupee size={14} /> 2. Tax Invoice Charges &amp; GST Calculations
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 0.95fr', gap: '1rem' }}>
                <div>
                  {activeMR && chargeProductNames.length > 0 ? (
                    chargeProductNames.map(prodName => {
                      const pc = getProductChargeBlock(prodName);
                      const prodQty = resolveProductQty(prodName);
                      const displayIdx = getProductDisplayIndex(activeMR, prodName, prodOpts);
                      return (
                        <div key={prodName} style={{ marginBottom: '1.25rem', padding: '1rem', background: 'var(--input-bg)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                          <h4 style={{ margin: '0 0 0.75rem', fontSize: '0.95rem', fontWeight: 700, color: 'var(--accent-primary)' }}>
                            Product {displayIdx}: {prodName} ({formatMoney(prodQty)} Kg)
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
                                {...chargeDragProps(item)}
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
                          {...chargeDragProps(item)}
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
                  <h4 style={{ margin: 0, fontSize: '0.9rem', color: 'var(--accent-primary)' }}>GST Tax Billing Calculations</h4>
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
                  <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '0.65rem' }}>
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

              <div className="erp-form-actions">
                <button type="button" className="btn" onClick={closeForm}>Cancel</button>
                <SaveDraftButton
                  module="taxInvoices"
                  title={form.partyName || form.invoiceNo || 'Tax Invoice'}
                  payload={{
                    ...form,
                    receiptId: form.receiptId || activeMR?.id || activePL?.receiptId || editingDoc?.receiptId || '',
                    plId: activePL?.id || form.plId || ''
                  }}
                  draftId={draftId}
                  sourceId={editingDoc?.id || ''}
                  meta={{
                    receiptId: form.receiptId || activeMR?.id || activePL?.receiptId || editingDoc?.receiptId || '',
                    plId: activePL?.id || form.plId || ''
                  }}
                  onSaved={closeForm}
                />
                <button type="submit" className="btn erp-primary-btn">
                  {editingDoc ? 'Update Tax Invoice' : 'Save & Generate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default TaxInvoice;

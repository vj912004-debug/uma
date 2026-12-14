import { formatMoney, formatQty } from '../utils/numberFormat';
import QtyDecimalInput, { MoneyDecimalInput } from '../components/QtyDecimalInput';
import { formatDate, newestFirst } from '../utils/dateUtils';
import { keepStaffWindow } from '../utils/staffDataWindow';
import { useIsStaff } from '../hooks/useIsStaff';
import React, { useState, useEffect, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { generateDocNumber, nextAvailableDocNumber } from '../utils/numbering';
import { Eye, Edit2, Trash2, Plus, ArrowLeft, List } from 'lucide-react';
import DocCreationLogModal from '../components/DocCreationLogModal';
import { viewPDF } from '../utils/pdfExport';
import DocDownloadButtons from '../components/DocDownloadButtons';
import ExportButton from '../components/ExportButton';
import DocChargeRow from '../components/DocChargeRow';
import DateField from '../components/DateField';
import GstTaxBlock from '../components/GstTaxBlock';
import ListFilterBar, { uniqueSortedOptions } from '../components/ListFilterBar';
import StatusTabBar, { DocStatusPill } from '../components/StatusTabBar';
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

const InvoicesPI = () => {
  const { data, updateData, updateItem, deleteItemSoftly, ensureSerialAtLeast, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [statusTab, setStatusTab] = useState('all');
  const [showCreationLog, setShowCreationLog] = useState(false);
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

  const pendingMRs = newestFirst((data.materialReceipts || []).filter(mr =>
    !findAnyProformaInvoice(data.invoices, mr.id)
  ));

  const piList = keepStaffWindow(newestFirst((data.invoices || []).filter(inv => inv.type === 'Proforma Invoice' && !inv.isDeleted)), staff);
  const partyOptions = useMemo(() => uniqueSortedOptions(piList.map((r) => r.partyName)), [piList]);
  const productOptions = useMemo(() => uniqueSortedOptions(piList.map((r) => r.productName)), [piList]);
  const filtered = piList.filter((inv) => {
    if (partyFilter && (inv.partyName || '') !== partyFilter) return false;
    if (productFilter && (inv.productName || '') !== productFilter) return false;
    if (!searchTerm) return true;
    const q = searchTerm.toLowerCase();
    return (
      (inv.invoiceNo || '').toLowerCase().includes(q) ||
      (inv.partyName || '').toLowerCase().includes(q) ||
      (inv.productName || '').toLowerCase().includes(q)
    );
  });

  const exportColumns = [
    { label: 'Proforma Invoice Date', key: 'date', type: 'date' },
    { label: 'Proforma Invoice Number', key: 'invoiceNo' },
    { label: 'Party Name', key: 'partyName' },
    { label: 'Product', key: 'productName' },
    { label: 'Qty (Kg)', key: 'qty', type: 'number', total: true },
    { label: 'Total (₹)', key: 'total', type: 'money', total: true }
  ];

  const chargesList = STANDARD_CHARGES_LIST;
  const materialQty = parseFloat(form.qty) || 0;

  return (
    <div>
      {!isModalOpen && (
      <>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem' }}>
        <div>
          <h1 style={{ fontSize: '2rem', fontWeight: 700 }}>Proforma Invoices</h1>
          <p style={{ color: 'var(--text-muted)' }}>Generate advanced billing from Material Receipts.</p>
        </div>
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
          <ExportButton data={filtered} columns={exportColumns} filename="Proforma_Invoices" title="Proforma Invoices Log" groupBy="partyName" docType="PI" />
          {!staff && (
          <button type="button" className="btn btn-primary" onClick={() => setShowCreationLog(true)}>
            <List size={18} /> Proforma Invoice Log ({piList.length})
          </button>
          )}
          <button className="btn btn-primary" onClick={handleCreateNew}>
            <Plus size={18} /> Create New Proforma Invoice
          </button>
        </div>
      </header>
      <DraftTray module="proformaInvoices" onOpen={(draft) => {
        const source = draft.sourceId
          ? (data.invoices || []).find((row) => String(row.id) === String(draft.sourceId) && !row.isDeleted) || null
          : null;
        setSelectedMR(null);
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

      <ListFilterBar
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        placeholder="Search by Proforma Invoice Number, Party or Product..."
        partyFilter={partyFilter}
        onPartyChange={setPartyFilter}
        partyOptions={partyOptions}
        productFilter={productFilter}
        onProductChange={setProductFilter}
        productOptions={productOptions}
      />

      <StatusTabBar
        value={statusTab}
        onChange={setStatusTab}
        allCount={pendingMRs.length + piList.length}
        pendingCount={pendingMRs.length}
        completedCount={piList.length}
      />

      <div className="premium-card">
        <h3 style={{ marginBottom: '1.5rem' }}>Proforma Invoices</h3>
        <div className="data-table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Sr. No</th>
                <th>Date</th>
                <th>Number</th>
                <th>Party Name</th>
                <th>Product</th>
                <th>Qty (Kg)</th>
                <th>Total (₹)</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {((statusTab !== 'completed' ? pendingMRs.length : 0) + (statusTab !== 'pending' ? filtered.length : 0)) === 0 ? (
                <tr><td colSpan="9" style={{ textAlign: 'center', padding: '2rem' }}>{statusTab === 'pending' ? 'No receipts awaiting Proforma Invoice.' : 'No Proforma Invoices found.'}</td></tr>
              ) : (
                <>
                  {statusTab !== 'completed' && pendingMRs.map((mr, idx) => {
                    const prodOpts = receiptProductOptions(mr, data);
                    const productLabel = getReceiptProductLabel(mr, prodOpts);
                    return (
                      <tr key={mr.id}>
                        <td>{idx + 1}</td>
                        <td>{formatDate(mr.date)}</td>
                        <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{mr.receiptNo}</td>
                        <td style={{ fontWeight: 600 }}>{mr.partyName}</td>
                        <td>{productLabel || mr.productName || '—'}</td>
                        <td>{formatQty(mr.totalQty)}</td>
                        <td>—</td>
                        <td><DocStatusPill status="Pending" /></td>
                        <td>
                          <button type="button" className="btn btn-primary" style={{ padding: '0.3rem 0.75rem', fontSize: '0.8rem' }} onClick={() => handleCreate(mr)}>
                            Generate Proforma Invoice
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {statusTab !== 'pending' && filtered.map((pi, idx) => (
                    <tr key={pi.id}>
                      <td>{(statusTab !== 'completed' ? pendingMRs.length : 0) + idx + 1}</td>
                      <td>{formatDate(pi.date)}</td>
                      <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{pi.invoiceNo}</td>
                      <td style={{ fontWeight: 600 }}>{pi.partyName}</td>
                      <td>{pi.productName}</td>
                      <td>{formatQty(pi.qty)}</td>
                      <td style={{ fontWeight: 600 }}>₹{formatMoney(pi.total)}</td>
                      <td><DocStatusPill status="Completed" /></td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          {!staff && <button title="Preview PDF" onClick={() => viewPDF('PI', enrichPIForExport(pi))} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}><Eye size={14} /></button>}
                          <DocDownloadButtons docType="PI" title="Proforma Invoice" getData={() => enrichPIForExport(pi)} />
                          {!staff && <button onClick={() => handleEdit(pi)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}><Edit2 size={14} /></button>}
                          {!staff && <button onClick={() => deleteItemSoftly('invoices', pi.id)} style={{ background: 'transparent', border: 'none', color: 'rgba(239, 68, 68, 0.6)', cursor: 'pointer' }}>
                            <Trash2 size={14} />
                          </button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>
      </>
      )}

      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: '900px', maxWidth: '95%', maxHeight: '92vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem' }}>
              <span>{editingDoc ? 'Modify Proforma Invoice' : 'Create Proforma Invoice'}</span>
              <button type="button" className="btn" onClick={closeForm}>
                <ArrowLeft size={18} /> Back to Proforma Invoice list
              </button>
            </h2>
            
            <form onSubmit={handleSubmit}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
                <div>
                  <label>Proforma Invoice Number</label>
                  <input type="text" className="input-field" value={form.invoiceNo} onChange={e => setForm({...form, invoiceNo: e.target.value})} style={{ color: 'var(--accent-primary)', fontWeight: 600 }} />
                </div>
                <div>
                  <label>Proforma Invoice Date *</label>
                  <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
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
                <div style={{ gridColumn: 'span 2' }}>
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
                    <div style={{ marginTop: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                      {(form.productSummaries || []).map((p, idx) => (
                        <div key={p.prodName || idx} style={{ fontSize: '0.8rem', color: 'var(--text-muted)', padding: '0.35rem 0.5rem', background: 'var(--glass-bg)', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                          <strong style={{ color: 'var(--text-main)' }}>{p.prodName}</strong>
                          <span> · {formatQty(p.qty)} Kg · {p.drums || 0} drum{(p.drums || 0) !== 1 ? 's' : ''}</span>
                        </div>
                      ))}
                    </div>
                  )}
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
                <div>
                  <label>Material Qty (Kg)</label>
                  <QtyDecimalInput value={form.qty} onChange={(qty) => handleMaterialQtyChange(qty)} />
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
                  <label>Delivery Challan No.</label>
                  <input type="text" className="input-field" value={form.dcNo || 'Verbal'} onChange={e => setForm({...form, dcNo: e.target.value})} />
                </div>
                <div>
                  <label>Delivery Challan Date</label>
                  <DateField className="input-field" value={form.dcDate || form.date} onChange={e => setForm({...form, dcDate: e.target.value})} />
                </div>
                <div>
                  <label>Bill-To GSTIN</label>
                  <input type="text" className="input-field" value={form.gstinBill || ''} onChange={e => setForm({...form, gstinBill: e.target.value})} />
                </div>
                <div>
                  <label>Ship-To GSTIN</label>
                  <input type="text" className="input-field" value={form.gstinShip || ''} onChange={e => setForm({...form, gstinShip: e.target.value})} />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Bill-To Address</label>
                  <textarea className="input-field" rows="2" value={form.billAddress || ''} onChange={e => setForm({...form, billAddress: e.target.value})} />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Ship-To Address</label>
                  <textarea className="input-field" rows="2" value={form.shipAddress || ''} onChange={e => setForm({...form, shipAddress: e.target.value})} />
                </div>
              </div>

              <h3 style={{ fontSize: '1.05rem', fontWeight: 600, marginBottom: '0.75rem', borderBottom: '1px solid var(--border-color)', pb: '0.5rem' }}>Proforma Invoice Charges Grid</h3>
              
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem', marginBottom: '1.5rem' }}>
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
                            Product {displayIdx}: {formatChargeSlotLabel(prodName)} ({formatQty(prodQty)} Kg)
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
                    {(form.customCharges || []).map(c => (
                      <div key={c.id} style={{ display: 'grid', gridTemplateColumns: 'auto 1fr 110px 110px 30px', gap: '0.5rem', marginBottom: '0.5rem', alignItems: 'center' }}>
                        <input type="checkbox" checked={c.checked !== false} onChange={e => updateCustomCharge(c.id, 'checked', e.target.checked)} style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: 'var(--accent-primary)' }} />
                        <input type="text" className="input-field" placeholder="Description" value={c.name} onChange={e => updateCustomCharge(c.id, 'name', e.target.value)} />
                        <QtyDecimalInput allowEmpty className="input-field" placeholder="NIL" value={c.qty} onChange={(v) => updateCustomCharge(c.id, 'qty', v)} />
                        <MoneyDecimalInput allowEmpty className="input-field" placeholder="Rate" value={c.rate} onChange={(v) => updateCustomCharge(c.id, 'rate', v)} />
                        <button type="button" style={{ background: 'transparent', border: 'none', color: 'rgba(239, 68, 68, 0.8)', cursor: 'pointer', padding: '0.25rem', display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => removeCustomCharge(c.id)}>
                          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                        </button>
                      </div>
                    ))}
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
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
                <button type="button" className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={closeForm}>Cancel</button>
                <SaveDraftButton
                  module="proformaInvoices"
                  title={form.partyName || form.invoiceNo || 'Proforma Invoice'}
                  payload={form}
                  draftId={draftId}
                  sourceId={editingDoc?.id || ''}
                  onSaved={closeForm}
                />
                <button type="submit" className="btn btn-primary">Save Proforma Invoice</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default InvoicesPI;

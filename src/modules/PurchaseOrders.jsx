import { formatMoney, formatQty, formatQtyGrouped, toNumber } from '../utils/numberFormat';
import QtyDecimalInput, { MoneyDecimalInput } from '../components/QtyDecimalInput';
import { formatDate, getDefaultFiscalYearRange, newestFirst } from '../utils/dateUtils';
import { keepStaffWindow } from '../utils/staffDataWindow';
import { useIsStaff } from '../hooks/useIsStaff';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { generateDocNumber } from '../utils/numbering';
import {
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ClipboardList,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Hourglass,
  IndianRupee,
  List,
  Package,
  Pencil,
  Plus,
  RotateCw,
  Search,
  ShoppingCart,
  Trash2,
  Upload
} from 'lucide-react';
import DocCreationLogModal from '../components/DocCreationLogModal';
import { viewPDF } from '../utils/pdfExport';
import { downloadDocumentPdf, downloadDocumentWord } from '../utils/documentFileExport';
import ExportButton from '../components/ExportButton';
import DocChargeRow from '../components/DocChargeRow';
import DateField from '../components/DateField';
import GstTaxBlock from '../components/GstTaxBlock';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import { GST_TYPE_CGST_SGST, normalizeGstType } from '../utils/taxInvoiceLayout';
import {
  STANDARD_CHARGES_LIST,
  defaultChargeFlags,
  defaultChargeRates,
  emptyChargeQtys,
  buildChargeQtys,
  calcStandardChargesSubtotal,
  parseChargeFieldValue,
  isMaterialQtyCharge,
  qtyInputValue,
  rateInputValue
} from '../utils/documentCharges';
import SearchableSelect from '../components/SearchableSelect';
import { getReceiptProductLabel, receiptProductOptions } from '../utils/receiptProducts';

const PO_DEFAULT_RANGE = getDefaultFiscalYearRange();

const toPoIsoDay = (value) => {
  if (!value) return '';
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const dmyMatch = text.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (dmyMatch) return `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
  return '';
};

const inPoDateRange = (day, from, to) => {
  if (!day) return true;
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
};

const addDaysIso = (iso, days) => {
  if (!iso) return '';
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '';
  date.setDate(date.getDate() + days);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const poValidity = (doc) => doc?.validityDate || doc?.validUpto || addDaysIso(toPoIsoDay(doc?.date || doc?.createdAt), 15);

const isCancelledPo = (po) => po?.cancelled === true || /cancel/i.test(String(po?.status || ''));

const batchText = (rows) => {
  const names = [];
  (rows || []).forEach((row) => {
    const no = String(row?.batchNo || '').trim();
    if (no && !names.includes(no)) names.push(no);
  });
  return names.join(', ');
};

const PurchaseOrders = () => {
  const { data, updateData, deleteItemSoftly, incrementSerial, ensureSerialAtLeast, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const navigate = useNavigate();
  const importRef = useRef(null);
  const [statusTab, setStatusTab] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [fromDate, setFromDate] = useState(PO_DEFAULT_RANGE.rangeFrom);
  const [toDate, setToDate] = useState(PO_DEFAULT_RANGE.rangeTo);
  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [showCreationLog, setShowCreationLog] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [selectedMR, setSelectedMR] = useState(null);

  // PO Form State
  const [form, setForm] = useState({
    poNo: '',
    date: new Date().toISOString().split('T')[0],
    partyDocNo: '',
    partyDocDate: '',
    partyName: '',
    productName: '',
    productDescription: '',
    address: '',
    state: 'GUJARAT',
    gstin: '',
    mobile: '',
    email: '',
    qty: 0,
    charges: defaultChargeFlags(),
    rates: defaultChargeRates(),
    qtys: emptyChargeQtys(),
    discount: 0,
    taxRate: 18,
    gstType: GST_TYPE_CGST_SGST,
    terms: '1. Delivery 10 days from the date of Purchase Order.\n2. Transportation Extra As Actual.\n3. 10 Years Warranty'
  });

  const activeMR = editingDoc ? data.materialReceipts.find(mr => mr.id === editingDoc.receiptId) : selectedMR;

  useEffect(() => {
    if (draftId) return;
    if (editingDoc) {
      const materialQty = parseFloat(editingDoc.qty) || 0;
      setForm({
        ...editingDoc,
        qtys: editingDoc.qtys ? { ...emptyChargeQtys(), ...editingDoc.qtys } : buildChargeQtys({}, materialQty)
      });
      return;
    }
    if (!selectedMR) return;
    const poSerial = data.settings?.serials?.PO || 1;
    const docNo = generateDocNumber('PO', poSerial, new Date(form.date));
    setForm(prev => (prev.poNo === docNo ? prev : { ...prev, poNo: docNo }));
  }, [form.date, editingDoc, selectedMR, draftId, data.settings?.serials?.PO]);

  const toggleCharge = (key) => {
    setForm(prev => {
      const turningOn = !prev.charges[key];
      const materialQty = parseFloat(prev.qty) || 0;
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

  const handlePartyNameChange = (e) => {
    setForm(prev => ({ ...prev, partyName: e.target.value || '' }));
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
    const materialQty = parseFloat(form.qty) || 0;
    return calcStandardChargesSubtotal(form.charges, form.rates, form.qtys, materialQty) + customSum;
  };

  const handleCreate = (mr) => {
    setDraftId(null);
    setSelectedMR(mr);
    setEditingDoc(null);
    setForm({
      poNo: '',
      date: new Date().toISOString().split('T')[0],
      partyDocNo: '',
      partyDocDate: '',
      charges: defaultChargeFlags(),
      rates: defaultChargeRates(),
      qtys: emptyChargeQtys(),
      discount: 0,
      taxRate: 18,
    gstType: GST_TYPE_CGST_SGST,
      terms: '1. Delivery 10 days from the date of Purchase Order.\n2. Transportation Extra As Actual.\n3. 10 Years Warranty',
      partyName: '',
      productName: '',
      productDescription: '',
      address: '',
      state: 'GUJARAT',
      gstin: '',
      mobile: '',
      email: '',
      qty: 0
    });
    setIsFormOpen(true);
  };

  const handleCreateNew = () => {
    setDraftId(null);
    setSelectedMR(null);
    setEditingDoc(null);
    const poSerial = data.settings?.serials?.PO || 1;
    const docNo = generateDocNumber('PO', poSerial, new Date());
    setForm({
      poNo: docNo,
      date: new Date().toISOString().split('T')[0],
      partyDocNo: '',
      partyDocDate: '',
      charges: defaultChargeFlags(),
      rates: defaultChargeRates(),
      qtys: emptyChargeQtys(),
      discount: 0,
      taxRate: 18,
    gstType: GST_TYPE_CGST_SGST,
      terms: '1. Delivery 10 days from the date of Purchase Order.\n2. Transportation Extra As Actual.\n3. 10 Years Warranty',
      partyName: '',
      productName: '',
      productDescription: '',
      address: '',
      state: 'GUJARAT',
      gstin: '',
      mobile: '',
      email: '',
      qty: 0
    });
    setIsFormOpen(true);
  };

  const handleEdit = (po) => {
    if (!guardEdit({ moduleKey: 'purchaseOrders', moduleLabel: 'Purchase Order', record: po, label: po?.poNo, path: '/purchase-orders' })) return;
    setDraftId(null);
    setEditingDoc(po);
    const materialQty = parseFloat(po.qty) || 0;
    setForm({
      ...po,
      qtys: po.qtys ? { ...emptyChargeQtys(), ...po.qtys } : buildChargeQtys({}, materialQty),
      gstType: normalizeGstType(po.gstType)
    });
    setIsFormOpen(true);
  };

  const closeForm = () => {
    setDraftId(null);
    setIsFormOpen(false);
    setEditingDoc(null);
    setSelectedMR(null);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const subtotal = getSubtotal();
    const discountAmount = parseFloat(form.discount) || 0;
    const taxable = Math.max(0, subtotal - discountAmount);
    const taxAmount = taxable * (form.taxRate / 100);
    const total = taxable + taxAmount;

    const finalDoc = {
      ...form,
      receiptId: activeMR?.id || '',
      partyName: form.partyName,
      productName: form.productName,
      qty: form.qty,
      subtotal,
      taxAmount,
      total,
      type: 'Purchase Order'
    };

    if (editingDoc) {
      if (!saveLockedEdit('purchaseOrders', editingDoc.id, finalDoc, { moduleLabel: 'Purchase Order', label: finalDoc.poNo || editingDoc.poNo, path: '/purchase-orders' })) return;
    } else {
      updateData('purchaseOrders', { ...finalDoc, id: Date.now().toString() });
      incrementSerial('PO');
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setIsFormOpen(false);
    setEditingDoc(null);
    setSelectedMR(null);
  };

  // Find MRs that do not have a PO generated yet
  const pendingMRs = keepStaffWindow(newestFirst((data.materialReceipts || []).filter((mr) =>
    mr && !mr.isDeleted && !(data.purchaseOrders || []).some((po) => !po.isDeleted && po.receiptId === mr.id)
  )), staff);

  const poList = keepStaffWindow(newestFirst((data.purchaseOrders || []).filter(po => !po.isDeleted)), staff);
  const listRows = newestFirst([
    ...pendingMRs.map((mr) => {
      const productName = getReceiptProductLabel(mr, receiptProductOptions(mr, data)) || mr.productName || '';
      return {
        id: `mr-${mr.id}`,
        kind: 'pending',
        status: 'Pending',
        date: mr.date || mr.createdAt,
        createdAt: mr.createdAt,
        poNo: mr.receiptNo || '',
        partyName: mr.partyName || '',
        productName,
        batchNo: batchText(mr.batches),
        qty: toNumber(mr.totalQty) || 0,
        value: null,
        validity: poValidity(mr),
        raw: mr
      };
    }),
    ...poList.map((po) => ({
      id: po.id,
      kind: isCancelledPo(po) ? 'cancelled' : 'po',
      status: isCancelledPo(po) ? 'Cancelled' : 'Completed',
      date: po.date || po.createdAt,
      createdAt: po.createdAt,
      poNo: po.poNo || '',
      partyName: po.partyName || '',
      productName: po.productName || '',
      batchNo: batchText(po.batches),
      qty: toNumber(po.qty) || 0,
      value: toNumber(po.total),
      validity: poValidity(po),
      raw: po
    }))
  ]);
  const partyOptions = useMemo(() => uniqueSortedOptions(listRows.map((row) => row.partyName)), [listRows]);
  const productOptions = useMemo(() => uniqueSortedOptions(listRows.map((row) => row.productName)), [listRows]);
  const activeStatus = statusFilter !== 'all' ? statusFilter : statusTab;
  const filteredRows = listRows.filter((row) => {
    if (partyFilter && row.partyName !== partyFilter) return false;
    if (productFilter && row.productName !== productFilter) return false;
    if (activeStatus === 'pending' && row.status !== 'Pending') return false;
    if (activeStatus === 'completed' && row.status !== 'Completed') return false;
    if (activeStatus === 'cancelled' && row.status !== 'Cancelled') return false;
    if (activeStatus === 'all' && row.status === 'Cancelled') return false;
    if (!inPoDateRange(toPoIsoDay(row.date), fromDate, toDate)) return false;
    if (!searchTerm) return true;
    const q = searchTerm.toLowerCase();
    return (
      row.poNo.toLowerCase().includes(q) ||
      row.partyName.toLowerCase().includes(q) ||
      row.productName.toLowerCase().includes(q) ||
      row.batchNo.toLowerCase().includes(q)
    );
  });
  const filtered = filteredRows.filter((row) => row.kind === 'po' || row.kind === 'cancelled').map((row) => row.raw);

  const exportColumns = [
    { label: 'PO Number', key: 'poNo' },
    { label: 'PO Date', key: 'date', type: 'date' },
    { label: 'Party Name', key: 'partyName' },
    { label: 'Product', key: 'productName' },
    { label: 'Qty (Kg)', key: 'qty', type: 'number', total: true },
    { label: 'PO Value (₹)', key: 'total', type: 'money', total: true }
  ];

  const chargesList = STANDARD_CHARGES_LIST;
  const materialQty = parseFloat(form.qty) || 0;

  if (isFormOpen) {
    return (
      <div className="erp-form-shell">
        <div className="erp-form-topbar">
          <div className="erp-form-topbar-left">
            <button type="button" className="erp-back-btn" onClick={closeForm}>
              <ArrowLeft size={14} /> Back
            </button>
            <h2 className="erp-form-title">{editingDoc ? 'Modify Purchase Order' : 'Create Purchase Order'}</h2>
          </div>
          <div className="erp-doc-badge">
            <span>PO No. :</span>
            <span className="erp-doc-value">{form.poNo || '—'}</span>
          </div>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="erp-section-card">
            <div className="erp-section-header">
              <span className="erp-section-pill">
                <ShoppingCart size={14} /> 1. Vendor &amp; Purchase Order Details
              </span>
            </div>
            <div className="erp-grid-4">
              <div className="erp-field">
                <label>Purchase Order Number</label>
                <input type="text" className="input-field" value={form.poNo} onChange={e => setForm({...form, poNo: e.target.value})} style={{ color: 'var(--accent-primary)', fontWeight: 700 }} />
              </div>
              <div className="erp-field">
                <label>Purchase Order Date *</label>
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
                <label>Supplier / Party Name *</label>
                <SearchableSelect
                  allowCustom
                  required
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
                <input type="text" className="input-field" value={form.productName} onChange={e => setForm({...form, productName: e.target.value})} />
              </div>
              <div className="erp-field">
                <label>Material Qty (Kg)</label>
                <QtyDecimalInput value={form.qty} onChange={(qty) => setForm({ ...form, qty })} />
              </div>
              <div className="erp-field">
                <label>Vendor State</label>
                <input type="text" className="input-field" value={form.state || 'GUJARAT'} onChange={e => setForm({...form, state: e.target.value})} />
              </div>
              <div className="erp-field">
                <label>Vendor GSTIN</label>
                <input type="text" className="input-field" value={form.gstin || ''} onChange={e => setForm({...form, gstin: e.target.value})} />
              </div>
              <div className="erp-field">
                <label>Vendor Mobile</label>
                <input type="text" className="input-field" value={form.mobile || ''} onChange={e => setForm({...form, mobile: e.target.value})} />
              </div>
              <div className="erp-field">
                <label>Vendor Email</label>
                <input type="text" className="input-field" value={form.email || ''} onChange={e => setForm({...form, email: e.target.value})} />
              </div>
              <div className="erp-field">
                <label>Vendor Address</label>
                <input type="text" className="input-field" value={form.address || ''} onChange={e => setForm({...form, address: e.target.value})} />
              </div>
              <div className="erp-field" style={{ gridColumn: 'span 2' }}>
                <label>Product Description / Specifications</label>
                <textarea className="input-field" rows="2" placeholder="Additional lines shown under product name on PO PDF" value={form.productDescription || ''} onChange={e => setForm({...form, productDescription: e.target.value})} />
              </div>
              <div className="erp-field" style={{ gridColumn: 'span 2' }}>
                <label>Terms &amp; Conditions</label>
                <textarea className="input-field" rows="2" value={form.terms} onChange={e => setForm({...form, terms: e.target.value})} />
              </div>
            </div>
          </div>

          <div className="erp-section-card">
            <div className="erp-section-header">
              <span className="erp-section-pill">
                <IndianRupee size={14} /> 2. Purchase Order Charges &amp; GST Calculations
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 0.95fr', gap: '1rem' }}>
              <div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {chargesList.map(item => (
                    <DocChargeRow
                      key={item.key}
                      item={item}
                      charges={form.charges}
                      rates={form.rates}
                      qtys={form.qtys}
                      materialQty={materialQty}
                      onToggle={toggleCharge}
                      onQtyChange={handleQtyChange}
                      onRateChange={handleRateChange}
                    />
                  ))}
                </div>

                <div style={{ marginTop: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                    <label style={{ margin: 0, color: 'var(--accent-primary)', fontSize: '0.9rem', fontWeight: 600 }}>Manual Custom Charges</label>
                    <button type="button" className="btn" style={{ padding: '0.25rem 0.75rem', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }} onClick={addCustomCharge}>
                      <Plus size={14} /> Add Row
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
                        <button type="button" className="qtn-row-icon-btn delete" onClick={() => removeCustomCharge(c.id)}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    );
                  })}
                  {(form.customCharges || []).length === 0 && (
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>No manual charges added.</div>
                  )}
                </div>
              </div>

              <div style={{ background: '#faf7ff', padding: '1rem', borderRadius: '8px', border: '1px solid #e9d5ff', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <h4 style={{ margin: 0, fontSize: '0.9rem', color: '#5b1c85' }}>GST Calculations</h4>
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
          </div>

          <div className="erp-form-actions">
            <button type="button" className="btn" onClick={closeForm}>Cancel</button>
            <SaveDraftButton
              module="purchaseOrders"
              title={form.partyName || form.poNo || 'Purchase Order'}
              payload={form}
              draftId={draftId}
              sourceId={editingDoc?.id || ''}
              meta={{ receiptId: selectedMR?.id || form.receiptId || '' }}
              onSaved={closeForm}
            />
            <button type="submit" className="btn erp-primary-btn">
              {editingDoc ? 'Update Purchase Order' : 'Save & Generate'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  const exportRows = filteredRows.map((row) => ({
    poNo: row.poNo,
    date: row.date,
    partyName: row.partyName,
    productName: row.productName,
    qty: row.qty,
    total: row.value || 0
  }));
  const poTotalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const poSafePage = Math.min(currentPage, poTotalPages);
  const poPagedRows = filteredRows.slice((poSafePage - 1) * pageSize, poSafePage * pageSize);
  const openRows = listRows.filter((row) => row.status !== 'Cancelled');
  const pendingCount = openRows.filter((row) => row.status === 'Pending').length;
  const completedCount = openRows.filter((row) => row.status === 'Completed').length;
  const cancelledCount = listRows.filter((row) => row.status === 'Cancelled').length;
  const poTotalQty = openRows.reduce((s, row) => s + row.qty, 0);
  const poTotalVal = openRows.reduce((s, row) => s + (row.value || 0), 0);

  const setListStatus = (next) => {
    setStatusTab(next);
    setStatusFilter(next);
    setCurrentPage(1);
  };

  const downloadRegister = () => {
    const rows = filteredRows.map((row) => ({
      'PO Number': row.poNo,
      'PO Date': formatDate(row.date),
      'Party Name': row.partyName,
      Product: row.productName,
      'Qty (Kg)': row.qty,
      'PO Value': row.value == null ? '' : row.value,
      'Validity Upto': formatDate(row.validity),
      Status: row.status
    }));
    const sheet = XLSX.utils.json_to_sheet(rows);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Purchase Orders');
    XLSX.writeFile(book, 'Purchase_Order_Register.xlsx');
  };

  const importPurchaseOrders = async (file) => {
    if (!file) return;
    const book = XLSX.read(await file.arrayBuffer());
    const sheet = book.Sheets[book.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet);
    const excelDay = (value) => {
      if (value instanceof Date && !Number.isNaN(value.getTime())) {
        const pad = (n) => String(n).padStart(2, '0');
        return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
      }
      if (typeof value === 'number') {
        const parsed = XLSX.SSF.parse_date_code(value);
        if (parsed) {
          const pad = (n) => String(n).padStart(2, '0');
          return `${parsed.y}-${pad(parsed.m)}-${pad(parsed.d)}`;
        }
      }
      return toPoIsoDay(value);
    };
    const existingNos = new Set((data.purchaseOrders || []).filter((po) => !po.isDeleted).map((po) => String(po.poNo || '').trim()).filter(Boolean));
    const ready = rows.map((row) => ({
      partyName: String(row['Party Name'] || row.partyName || '').trim(),
      productName: String(row.Product || row.productName || '').trim(),
      qty: toNumber(row['Qty (Kg)'] ?? row.qty) || 0,
      total: toNumber(row['PO Value'] ?? row['PO Value (₹)'] ?? row.total) || 0,
      date: excelDay(row['PO Date'] || row.date) || new Date().toISOString().slice(0, 10),
      poNo: String(row['PO Number'] || row.poNo || '').trim()
    })).filter((row) => row.partyName && row.productName && (!row.poNo || !existingNos.has(row.poNo)));
    if (!ready.length) {
      window.alert('No purchase order rows found. Use columns Party Name, Product, Qty (Kg), PO Value, PO Date, PO Number.');
      return;
    }
    if (!window.confirm(`Import ${ready.length} purchase order${ready.length === 1 ? '' : 's'}?`)) return;
    let serial = Number(data.settings?.serials?.PO) || 1;
    ready.forEach((row) => {
      const poNo = row.poNo || generateDocNumber('PO', serial, new Date(row.date));
      if (!row.poNo) serial += 1;
      updateData('purchaseOrders', {
        id: `po-${Date.now()}-${serial}-${Math.random().toString(36).slice(2, 7)}`,
        poNo,
        date: row.date,
        partyName: row.partyName,
        productName: row.productName,
        qty: row.qty,
        total: row.total,
        type: 'Purchase Order'
      });
    });
    if (serial > (Number(data.settings?.serials?.PO) || 1)) ensureSerialAtLeast('PO', serial);
  };

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Purchase Orders</h1>
          <p className="eway-header-sub">Generate and manage incoming Purchase Orders seamlessly from workflows.</p>
        </div>
        <div className="eway-header-actions">
          <ExportButton data={exportRows} columns={exportColumns} filename="Purchase_Orders" title="Purchase Orders" groupBy="partyName" docType="PO" />
          <button type="button" className="btn btn-export-pdf" onClick={() => downloadDocumentPdf({ rows: exportRows, columns: exportColumns, filename: 'Purchase_Orders', title: 'Purchase Orders' })}>
            <FileText size={15} /> Export PDF
          </button>
          <button type="button" className="btn btn-export-word" onClick={() => downloadDocumentWord({ rows: exportRows, columns: exportColumns, filename: 'Purchase_Orders', title: 'Purchase Orders' })}>
            <FileSpreadsheet size={15} /> Export Word
          </button>
          {!staff && (
            <button type="button" className="btn bpr-log-pill-btn" onClick={() => setShowCreationLog(true)}>
              <List size={15} /> Purchase Order Log ({poList.length})
            </button>
          )}
          <button type="button" className="btn bpr-create-pill-btn" onClick={handleCreateNew}>
            <Plus size={15} /> Create New Purchase Order
          </button>
        </div>
      </header>
      <DraftTray module="purchaseOrders" onOpen={(draft) => {
        const payload = draft.payload || {};
        const source = draft.sourceId
          ? (data.purchaseOrders || []).find((row) => String(row.id) === String(draft.sourceId) && !row.isDeleted) || null
          : null;
        const mr = draft.meta?.receiptId
          ? (data.materialReceipts || []).find((row) => String(row.id) === String(draft.meta.receiptId)) || null
          : null;
        setSelectedMR(mr);
        setEditingDoc(source);
        setForm((prev) => ({ ...prev, ...payload }));
        setDraftId(draft.id);
        setIsFormOpen(true);
      }} />

      <div className="eway-kpi-grid">
        <button type="button" className={`eway-kpi-card tone-total ${activeStatus === 'all' ? 'is-active' : ''}`} onClick={() => setListStatus('all')}>
          <span className="eway-kpi-icon"><FileText size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total POs</span>
            <span className="eway-kpi-value">{openRows.length.toLocaleString('en-IN')}</span>
          </span>
        </button>
        <button type="button" className={`eway-kpi-card tone-pending ${activeStatus === 'pending' ? 'is-active' : ''}`} onClick={() => setListStatus('pending')}>
          <span className="eway-kpi-icon"><Hourglass size={20} /></span>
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
        <div className="eway-kpi-card tone-qty" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><Package size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Qty</span>
            <span className="eway-kpi-value">{formatQtyGrouped(poTotalQty) || '0.000'} Kg</span>
          </span>
        </div>
        <div className="eway-kpi-card tone-advance" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><IndianRupee size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total PO Value</span>
            <span className="eway-kpi-value">₹ {formatMoney(poTotalVal, { grouped: true })}</span>
          </span>
        </div>
      </div>

      <DocCreationLogModal
        open={showCreationLog}
        onClose={() => setShowCreationLog(false)}
        title="Purchase Order Log"
        rows={poList}
        auditLogs={data.auditLogs}
        module="purchaseOrders"
        searchPlaceholder="Search by Purchase Order Number, party, product, or done by..."
        getSearchText={(row) => `${row.poNo || ''} ${row.partyName || ''} ${row.productName || ''}`}
        onEdit={(row) => {
          setShowCreationLog(false);
          handleEdit(row);
        }}
        onDelete={(row) => deleteItemSoftly('purchaseOrders', row.id)}
        columns={[
          { key: 'poNo', label: 'Purchase Order Number' },
          { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
          { key: 'partyName', label: 'Party' },
          { key: 'productName', label: 'Product' },
          { key: 'qty', label: 'Qty (Kg)' },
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
            placeholder="Search by PO Number, Party, Product or Batch..."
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
            <option value="cancelled">Cancelled</option>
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
          <button type="button" className="eway-reset-btn" title="Reset filters" onClick={() => { setSearchTerm(''); setPartyFilter(''); setProductFilter(''); setStatusTab('all'); setStatusFilter('all'); setFromDate(PO_DEFAULT_RANGE.rangeFrom); setToDate(PO_DEFAULT_RANGE.rangeTo); setCurrentPage(1); }}>
            <RotateCw size={15} />
          </button>
        </div>
      </div>

      <div className="pi-tabs">
        <button type="button" className={`pi-tab ${activeStatus === 'all' ? 'is-active' : ''}`} onClick={() => setListStatus('all')}>
          All ({openRows.length})
        </button>
        <button type="button" className={`pi-tab ${activeStatus === 'pending' ? 'is-active' : ''}`} onClick={() => setListStatus('pending')}>
          Pending ({pendingCount})
        </button>
        <button type="button" className={`pi-tab ${activeStatus === 'completed' ? 'is-active' : ''}`} onClick={() => setListStatus('completed')}>
          Completed ({completedCount})
        </button>
        <button type="button" className={`pi-tab ${activeStatus === 'cancelled' ? 'is-active' : ''}`} onClick={() => setListStatus('cancelled')}>
          Cancelled ({cancelledCount})
        </button>
      </div>

      <div className="eway-table-card">
        <h3 className="eway-table-title">Purchase Orders</h3>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th style={{ width: '52px', textAlign: 'center' }}>Sr. No.</th>
                <th>PO Number</th>
                <th>PO Date</th>
                <th>Party Name</th>
                <th>Product</th>
                <th style={{ textAlign: 'right' }}>Qty (Kg)</th>
                <th style={{ textAlign: 'right' }}>PO Value (₹)</th>
                <th>Validity Upto</th>
                <th>Status</th>
                <th style={{ textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {poPagedRows.length === 0 ? (
                <tr><td colSpan="10" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>{activeStatus === 'pending' ? 'No receipts awaiting Purchase Order.' : 'No Purchase Orders found.'}</td></tr>
              ) : (
                poPagedRows.map((row, idx) => {
                  const rowNo = (poSafePage - 1) * pageSize + idx + 1;
                  const isPending = row.kind === 'pending';
                  return (
                    <tr key={row.id}>
                      <td style={{ textAlign: 'center', fontWeight: 600 }}>{rowNo}</td>
                      <td>
                        {!isPending && !staff ? (
                          <button type="button" className="eway-doc-link" onClick={() => viewPDF('PO', row.raw)}>{row.poNo || '—'}</button>
                        ) : (
                          <span style={{ fontWeight: 700, color: 'var(--accent-primary)' }}>{row.poNo || '—'}</span>
                        )}
                      </td>
                      <td>{row.date ? formatDate(row.date) : '—'}</td>
                      <td className="eway-wrap-cell" style={{ fontWeight: 600 }}>{row.partyName || '—'}</td>
                      <td className="eway-wrap-cell">{row.productName || '—'}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatQty(row.qty)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>{row.value == null ? '—' : formatMoney(row.value, { grouped: true })}</td>
                      <td>{row.validity ? formatDate(row.validity) : '—'}</td>
                      <td>
                        {row.status === 'Pending' ? (
                          <span className="eway-status-pill is-pending"><Hourglass size={12} /> Pending</span>
                        ) : row.status === 'Cancelled' ? (
                          <span className="eway-status-pill is-cancelled">Cancelled</span>
                        ) : (
                          <span className="eway-status-pill is-generated"><CheckCircle2 size={12} /> Completed</span>
                        )}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <div className="eway-row-actions po-row-actions">
                          {isPending && (
                            <button type="button" className="btn btn-primary po-generate-btn" onClick={() => handleCreate(row.raw)}>
                              <FileText size={13} /> Generate Purchase Order
                            </button>
                          )}
                          {!staff && (
                            <button
                              type="button"
                              className="eway-action-btn"
                              title={isPending ? 'View Material Receipt' : 'View Purchase Order'}
                              onClick={() => viewPDF(isPending ? 'Material Receipt' : 'PO', row.raw)}
                            >
                              <Eye size={14} />
                            </button>
                          )}
                          {!staff && (
                            <button
                              type="button"
                              className="eway-action-btn"
                              title={isPending ? 'Generate Purchase Order' : 'Edit Purchase Order'}
                              onClick={() => (isPending ? handleCreate(row.raw) : handleEdit(row.raw))}
                            >
                              <Pencil size={14} />
                            </button>
                          )}
                          {!staff && !isPending && (
                            <button type="button" className="eway-action-btn is-delete" title="Delete Purchase Order" onClick={() => deleteItemSoftly('purchaseOrders', row.raw.id)}>
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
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
            <button type="button" className="eway-page-btn" disabled={poSafePage <= 1} onClick={() => setCurrentPage(1)}><ChevronsLeft size={14} /></button>
            <button type="button" className="eway-page-btn" disabled={poSafePage <= 1} onClick={() => setCurrentPage(poSafePage - 1)}><ChevronLeft size={14} /></button>
            {Array.from({ length: poTotalPages }, (_, i) => i + 1)
              .filter((p) => Math.abs(p - poSafePage) <= 2)
              .map((p) => (
                <button key={p} type="button" className={`eway-page-btn ${p === poSafePage ? 'is-active' : ''}`} onClick={() => setCurrentPage(p)}>{p}</button>
              ))}
            <button type="button" className="eway-page-btn" disabled={poSafePage >= poTotalPages} onClick={() => setCurrentPage(poSafePage + 1)}><ChevronRight size={14} /></button>
            <button type="button" className="eway-page-btn" disabled={poSafePage >= poTotalPages} onClick={() => setCurrentPage(poTotalPages)}><ChevronsRight size={14} /></button>
          </div>
        </div>
      </div>

      <input
        ref={importRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          importPurchaseOrders(file);
        }}
      />

      <div className="po-bottom-grid">
        <section className="po-panel">
          <h3 className="po-panel-title"><FileText size={16} /> PO Summary</h3>
          <div className="po-summary-grid">
            <div>
              <div className="po-summary-row"><span>Total Purchase Orders</span><strong>{openRows.length}</strong></div>
              <div className="po-summary-row"><span>Pending POs</span><strong>{pendingCount}</strong></div>
              <div className="po-summary-row"><span>Completed POs</span><strong>{completedCount}</strong></div>
            </div>
            <div>
              <div className="po-summary-row"><span>Total Quantity</span><strong>{formatQtyGrouped(poTotalQty) || '0.000'} Kg</strong></div>
              <div className="po-summary-row"><span>Total PO Value</span><strong>₹ {formatMoney(poTotalVal, { grouped: true })}</strong></div>
            </div>
          </div>
        </section>
        <section className="po-panel">
          <h3 className="po-panel-title"><BarChart3 size={16} /> Quick Actions</h3>
          <div className="po-quick-actions">
            {!staff && (
              <button type="button" className="po-quick-btn" onClick={() => importRef.current?.click()}>
                <Upload size={14} /> Import PO (Excel)
              </button>
            )}
            <button type="button" className="po-quick-btn" onClick={downloadRegister}>
              <Download size={14} /> Download PO Register
            </button>
            <button type="button" className="po-quick-btn" onClick={() => setListStatus('pending')}>
              <BarChart3 size={14} /> PO Outstanding
            </button>
            <button type="button" className="po-quick-btn" onClick={() => navigate('/material-receipt')}>
              <ClipboardList size={14} /> Pending Material Receipt
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};

export default PurchaseOrders;

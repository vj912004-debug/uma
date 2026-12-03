import { formatMoney, formatQty } from '../utils/numberFormat';
import QtyDecimalInput, { MoneyDecimalInput } from '../components/QtyDecimalInput';
import { formatDate, newestFirst } from '../utils/dateUtils';
import React, { useState, useEffect, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { generateDocNumber } from '../utils/numbering';
import { Eye, Edit2, Trash2, Plus, ArrowLeft, List } from 'lucide-react';
import DocCreationLogModal from '../components/DocCreationLogModal';
import { viewPDF } from '../utils/pdfExport';
import DocDownloadButtons from '../components/DocDownloadButtons';
import ExportButton from '../components/ExportButton';
import DocChargeRow from '../components/DocChargeRow';
import DateField from '../components/DateField';
import GstTaxBlock from '../components/GstTaxBlock';
import ListFilterBar, { uniqueSortedOptions } from '../components/ListFilterBar';
import StatusTabBar from '../components/StatusTabBar';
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

const PurchaseOrders = () => {
  const { data, updateData, updateItem, deleteItemSoftly, incrementSerial, deleteDraft } = useAppContext();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [statusTab, setStatusTab] = useState('pending');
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
  const party = data.parties.find(p => p.id === activeMR?.partyId);
  const prodConfig = (party?.products || []).find(p => p.name === activeMR?.productName);

  useEffect(() => {
    if (draftId) return;
    if (editingDoc) {
      const materialQty = parseFloat(editingDoc.qty) || 0;
      setForm({
        ...editingDoc,
        qtys: editingDoc.qtys ? { ...emptyChargeQtys(), ...editingDoc.qtys } : buildChargeQtys({}, materialQty)
      });
    } else if (selectedMR && activeMR) {
      const poSerial = data.settings?.serials?.PO || 1;
      const docNo = generateDocNumber('PO', poSerial, new Date(form.date));
      const defaultRates = prodConfig?.charges || activeMR?.rates || {};

      setForm(prev => ({
        ...prev,
        poNo: docNo,
        partyDocNo: activeMR.partyDocNo,
        partyDocDate: activeMR.partyDocDate,
        partyName: activeMR.partyName,
        productName: activeMR.productName,
        productDescription: [prodConfig?.psdReq, prodConfig?.psdNote].filter(Boolean).join('\n'),
        address: activeMR.billAddress || party?.billAddress || '',
        gstin: activeMR.gstinBill || party?.gstinBill || '',
        mobile: party?.phone1 || '',
        email: party?.email1 || '',
        qty: activeMR.totalQty,
        charges: activeMR.charges || prev.charges,
        qtys: buildChargeQtys({ qtys: activeMR.qtys }, activeMR.totalQty || 0),
        rates: {
          ...prev.rates,
          ...defaultRates
        }
      }));
    }
  }, [form.date, editingDoc, selectedMR, activeMR, prodConfig, data.settings?.serials?.PO]);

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
    const name = e.target.value || '';
    const party = (data.parties || []).find(p =>
      !p.isDeleted && (p.name || '').trim().toLowerCase() === name.trim().toLowerCase()
    );
    if (party) {
      setForm(prev => ({
        ...prev,
        partyName: party.name,
        address: party.billAddress || prev.address || '',
        gstin: party.gstinBill || prev.gstin || '',
        mobile: party.phone1 || prev.mobile || '',
        email: party.email1 || prev.email || ''
      }));
      return;
    }
    setForm(prev => ({ ...prev, partyName: name }));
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
  const pendingMRs = data.materialReceipts.filter(mr => 
    !(data.purchaseOrders || []).some(po => po.receiptId === mr.id)
  );

  const poList = newestFirst((data.purchaseOrders || []).filter(po => !po.isDeleted));
  const partyOptions = useMemo(() => uniqueSortedOptions(poList.map((r) => r.partyName)), [poList]);
  const productOptions = useMemo(() => uniqueSortedOptions(poList.map((r) => r.productName)), [poList]);
  const filtered = poList.filter((po) => {
    if (partyFilter && (po.partyName || '') !== partyFilter) return false;
    if (productFilter && (po.productName || '') !== productFilter) return false;
    if (!searchTerm) return true;
    const q = searchTerm.toLowerCase();
    return (
      (po.poNo || '').toLowerCase().includes(q) ||
      (po.partyName || '').toLowerCase().includes(q) ||
      (po.productName || '').toLowerCase().includes(q)
    );
  });

  const exportColumns = [
    { label: 'Purchase Order Date', key: 'date', type: 'date' },
    { label: 'Purchase Order Number', key: 'poNo' },
    { label: 'Party Name', key: 'partyName' },
    { label: 'Product', key: 'productName' },
    { label: 'Qty (Kg)', key: 'qty', type: 'number', total: true },
    { label: 'Total (₹)', key: 'total', type: 'money', total: true }
  ];

  const chargesList = STANDARD_CHARGES_LIST;
  const materialQty = parseFloat(form.qty) || 0;

  if (isFormOpen) {
    return (
      <div>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', gap: '1rem' }}>
          <div>
            <h1 style={{ fontSize: '2rem', fontWeight: 700 }}>{editingDoc ? 'Modify Purchase Order' : 'Create Purchase Order'}</h1>
            <p style={{ color: 'var(--text-muted)' }}>Enter purchase order details on this page.</p>
          </div>
          <button type="button" className="btn" onClick={closeForm}>
            <ArrowLeft size={18} /> Back to Purchase Order list
          </button>
        </header>

        <div className="premium-card">
          <form onSubmit={handleSubmit}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
              <div>
                <label>Purchase Order Number</label>
                <input type="text" className="input-field" value={form.poNo} onChange={e => setForm({...form, poNo: e.target.value})} style={{ color: 'var(--accent-primary)', fontWeight: 600 }} />
              </div>
              <div>
                <label>Purchase Order Date *</label>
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
              <div>
                <label>Product Name</label>
                <input type="text" className="input-field" value={form.productName} onChange={e => setForm({...form, productName: e.target.value})} />
              </div>
              <div style={{ gridColumn: 'span 2' }}>
                <label>Product Description / Specifications</label>
                <textarea className="input-field" rows="3" placeholder="Additional lines shown under product name on Purchase Order PDF" value={form.productDescription || ''} onChange={e => setForm({...form, productDescription: e.target.value})} />
              </div>
              <div>
                <label>Vendor Address</label>
                <textarea className="input-field" rows="2" value={form.address || ''} onChange={e => setForm({...form, address: e.target.value})} />
              </div>
              <div>
                <label>Vendor State</label>
                <input type="text" className="input-field" value={form.state || 'GUJARAT'} onChange={e => setForm({...form, state: e.target.value})} />
              </div>
              <div>
                <label>Vendor GSTIN</label>
                <input type="text" className="input-field" value={form.gstin || ''} onChange={e => setForm({...form, gstin: e.target.value})} />
              </div>
              <div>
                <label>Vendor Mobile</label>
                <input type="text" className="input-field" value={form.mobile || ''} onChange={e => setForm({...form, mobile: e.target.value})} />
              </div>
              <div>
                <label>Vendor Email</label>
                <input type="text" className="input-field" value={form.email || ''} onChange={e => setForm({...form, email: e.target.value})} />
              </div>
              <div>
                <label>Material Qty (Kg)</label>
                <QtyDecimalInput value={form.qty} onChange={(qty) => setForm({ ...form, qty })} />
              </div>
              <div style={{ gridColumn: 'span 4' }}>
                <label>Terms & Conditions</label>
                <textarea className="input-field" rows="3" value={form.terms} onChange={e => setForm({...form, terms: e.target.value})} />
              </div>
            </div>

            <h3 style={{ fontSize: '1.05rem', fontWeight: 600, marginBottom: '0.75rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>Purchase Order Grid</h3>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem', marginBottom: '1.5rem' }}>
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

              <div style={{ background: 'var(--input-bg)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <h4 style={{ margin: 0, fontSize: '0.9rem', color: 'var(--accent-primary)' }}>GST Calculations</h4>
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
                module="purchaseOrders"
                title={form.partyName || form.poNo || 'Purchase Order'}
                payload={form}
                draftId={draftId}
                sourceId={editingDoc?.id || ''}
                meta={{ receiptId: selectedMR?.id || form.receiptId || '' }}
                onSaved={closeForm}
              />
              <button type="submit" className="btn btn-primary">Save Purchase Order</button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem' }}>
        <div>
          <h1 style={{ fontSize: '2rem', fontWeight: 700 }}>Purchase Orders</h1>
          <p style={{ color: 'var(--text-muted)' }}>Generate and manage incoming Purchase Orders seamlessly from workflows.</p>
        </div>
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
          <ExportButton data={filtered} columns={exportColumns} filename="Purchase_Orders" title="Purchase Orders Log" groupBy="partyName" docType="PO" />
          <button type="button" className="btn btn-primary" onClick={() => setShowCreationLog(true)}>
            <List size={18} /> Purchase Order Log ({poList.length})
          </button>
          <button className="btn btn-primary" onClick={handleCreateNew}>
            <Plus size={18} /> Create New Purchase Order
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

      <ListFilterBar
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        placeholder="Search by Purchase Order Number, Party or Product..."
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
        allCount={pendingMRs.length + poList.length}
        pendingCount={pendingMRs.length}
        completedCount={poList.length}
      />

      {statusTab === 'pending' ? (
        <div className="premium-card">
          <h3 style={{ marginBottom: '1.5rem' }}>Awaiting Purchase Order</h3>
          <div className="data-table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Sr. No</th>
                  <th>M.R. Number</th>
                  <th>Party Name</th>
                  <th>Weight (Kg)</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pendingMRs.length === 0 ? (
                  <tr><td colSpan="5" style={{ textAlign: 'center', padding: '2rem' }}>No receipts awaiting Purchase Order.</td></tr>
                ) : (
                  pendingMRs.map((mr, idx) => (
                    <tr key={mr.id}>
                      <td>{idx + 1}</td>
                      <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{mr.receiptNo}</td>
                      <td style={{ fontWeight: 600 }}>{mr.partyName}</td>
                      <td>{formatQty(mr.totalQty)}</td>
                      <td>
                        <button type="button" className="btn btn-primary" style={{ padding: '0.3rem 0.75rem', fontSize: '0.8rem' }} onClick={() => handleCreate(mr)}>
                          Generate Purchase Order
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="premium-card">
          <h3 style={{ marginBottom: '1.5rem' }}>Purchase Order Log</h3>

          <div className="data-table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Sr. No</th>
                  <th>Purchase Order Date</th>
                  <th>Purchase Order Number</th>
                  <th>Party Name</th>
                  <th>Product</th>
                  <th>Qty (Kg)</th>
                  <th>Total (₹)</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr><td colSpan="8" style={{ textAlign: 'center', padding: '2rem' }}>No Purchase Orders found.</td></tr>
                ) : (
                  filtered.map((po, idx) => (
                    <tr key={po.id}>
                      <td>{idx + 1}</td>
                      <td>{formatDate(po.date)}</td>
                      <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{po.poNo}</td>
                      <td style={{ fontWeight: 600 }}>{po.partyName}</td>
                      <td>{po.productName}</td>
                      <td>{formatQty(po.qty)}</td>
                      <td style={{ fontWeight: 600 }}>₹{formatMoney(po.total)}</td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <button title="Preview PDF" onClick={() => viewPDF('PO', po)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}><Eye size={14} /></button>
                          <DocDownloadButtons docType="PO" title="Purchase Order" getData={() => po} />
                          <button onClick={() => handleEdit(po)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}><Edit2 size={14} /></button>
                          <button onClick={() => deleteItemSoftly('purchaseOrders', po.id)} style={{ background: 'transparent', border: 'none', color: 'rgba(239, 68, 68, 0.6)', cursor: 'pointer' }}>
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default PurchaseOrders;

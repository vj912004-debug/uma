import { formatMoney, formatQty } from '../utils/numberFormat';
import React, { useState, useEffect, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { generateDocNumber } from '../utils/numbering';
import { Eye, Edit2, Trash2, Plus, List } from 'lucide-react';
import DocCreationLogModal from '../components/DocCreationLogModal';
import { viewPDF } from '../utils/pdfExport';
import DocDownloadButtons from '../components/DocDownloadButtons';
import ExportButton from '../components/ExportButton';
import SearchableSelect from '../components/SearchableSelect';
import ListFilterBar, { uniqueSortedOptions } from '../components/ListFilterBar';
import StatusTabBar from '../components/StatusTabBar';
import DateField from '../components/DateField';
import QtyDecimalInput, { MoneyDecimalInput } from '../components/QtyDecimalInput';
import { formatDate, newestFirst } from '../utils/dateUtils';
import { keepStaffWindow } from '../utils/staffDataWindow';
import { useIsStaff } from '../hooks/useIsStaff';
import DcPartyBoxes from '../components/DcPartyBoxes';
import {
  buildDCFieldsFromProducts,
  docCoversProduct,
  findReceiptDoc,
  getDCDefaultSelectedProducts,
  getProductsNeedingDC,
  getReceiptProductSummaries,
  productsCoveredByDoc,
  receiptProductOptions
} from '../utils/receiptProducts';

const DEFAULT_TERMS = 'Material sent for Micronisation on Job Work basis. Goods to be returned after processing.';

const emptyDCForm = (docNo = '') => ({
  dcNo: docNo,
  date: new Date().toISOString().split('T')[0],
  partyDocNo: '',
  partyDocDate: '',
  partyId: '',
  partyName: '',
  shipName: '',
  billAddress: '',
  shipAddress: '',
  gstinBill: '',
  gstinShip: '',
  productName: '',
  productSummaries: [],
  selectedProducts: [],
  qty: 0,
  totalDrums: 0,
  emptyDrums: 0,
  value: '',
  vehicleNo: '',
  transporterName: '',
  driverName: '',
  driverContact: '',
  termsAndConditions: '',
  deliveryNotes: '',
  productDeliveryNotes: {}
});

const DeliveryChallan = () => {
  const { data, updateData, updateItem, incrementSerial, deleteItemSoftly, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [statusTab, setStatusTab] = useState('pending');
  const [showCreationLog, setShowCreationLog] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [selectedPL, setSelectedPL] = useState(null);

  const [form, setForm] = useState(emptyDCForm());

  const activePL = editingDoc
    ? data.packingLists.find(p => p.receiptId === editingDoc.receiptId)
    : selectedPL;
  const activeMR = data.materialReceipts.find(mr => mr.id === (activePL?.receiptId || editingDoc?.receiptId));
  const prodOpts = activeMR ? receiptProductOptions(activeMR, data) : {};
  const availableProducts = activeMR ? getReceiptProductSummaries(activeMR, prodOpts).filter(p => p.batchCount > 0 || p.qty > 0) : [];

  const formInitKey = editingDoc?.id || selectedPL?.id || (isModalOpen && !editingDoc && !selectedPL ? 'manual' : '');

  useEffect(() => {
    if (!isModalOpen || draftId) return;

    if (editingDoc) {
      const selected = editingDoc.selectedProducts?.length
        ? editingDoc.selectedProducts
        : (editingDoc.productSummaries || []).map(p => p.prodName).filter(Boolean);
      const computed = activeMR
        ? buildDCFieldsFromProducts(activeMR, activePL, prodOpts, selected)
        : {};
      const mrNotes = (activeMR?.deliveryNotes || '').trim();
      const existingNotes = (editingDoc.termsAndConditions || editingDoc.deliveryNotes || '').trim();
      const useMrNotes = mrNotes && (!existingNotes || existingNotes === DEFAULT_TERMS);
      setForm({
        ...editingDoc,
        selectedProducts: selected,
        productDeliveryNotes: editingDoc.productDeliveryNotes || activeMR?.productDeliveryNotes || {},
        ...computed,
        qty: editingDoc.qty,
        totalDrums: editingDoc.totalDrums,
        emptyDrums: editingDoc.emptyDrums != null && editingDoc.emptyDrums !== ''
          ? editingDoc.emptyDrums
          : (computed.emptyDrums || ''),
        value: parseFloat(editingDoc.value) > 0 ? editingDoc.value : (computed.value || ''),
        termsAndConditions: useMrNotes ? mrNotes : (existingNotes === DEFAULT_TERMS ? '' : existingNotes),
        deliveryNotes: useMrNotes ? mrNotes : (existingNotes === DEFAULT_TERMS ? '' : existingNotes)
      });
      return;
    }

    if (selectedPL && activeMR) {
      const dcSerial = data.settings?.serials?.DC || 1;
      const docNo = generateDocNumber('DC', dcSerial, new Date());
      const stillNeeded = getProductsNeedingDC(activeMR, selectedPL, data.deliveryChallans || [], prodOpts);
      const selected = stillNeeded.length
        ? stillNeeded
        : getDCDefaultSelectedProducts(activeMR, selectedPL, prodOpts);
      const computed = buildDCFieldsFromProducts(activeMR, selectedPL, prodOpts, selected);

      setForm({
        ...emptyDCForm(docNo),
        partyDocNo: activeMR.partyDocNo || '',
        partyDocDate: activeMR.partyDocDate || '',
        partyId: activeMR.partyId || '',
        partyName: activeMR.partyName,
        shipName: activeMR.shipName || activeMR.partyName || '',
        billAddress: activeMR.billAddress,
        shipAddress: activeMR.shipAddress,
        gstinBill: activeMR.gstinBill,
        gstinShip: activeMR.gstinShip,
        selectedProducts: selected,
        productDeliveryNotes: activeMR.productDeliveryNotes || {},
        vehicleNo: activeMR.vehicleNo || '',
        termsAndConditions: (activeMR.deliveryNotes || '').trim(),
        deliveryNotes: (activeMR.deliveryNotes || '').trim(),
        ...computed
      });
    }
  }, [formInitKey, isModalOpen]);

  const selectAllProducts = () => {
    if (!activeMR) return;
    const allNames = availableProducts.map(p => p.prodName);
    const computed = buildDCFieldsFromProducts(activeMR, activePL, prodOpts, allNames);
    setForm(prev => ({
      ...prev,
      selectedProducts: allNames,
      ...computed,
      emptyDrums: prev.emptyDrums,
      value: parseFloat(prev.value) > 0 ? prev.value : (computed.value || '')
    }));
  };

  const selectSingleProduct = (prodName) => {
    if (!activeMR) return;
    const next = [prodName];
    const computed = buildDCFieldsFromProducts(activeMR, activePL, prodOpts, next);
    setForm(prev => ({
      ...prev,
      selectedProducts: next,
      ...computed,
      emptyDrums: prev.emptyDrums,
      value: parseFloat(prev.value) > 0 ? prev.value : (computed.value || '')
    }));
  };

  const toggleProductSelection = (prodName) => {
    if (!activeMR) return;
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
      const computed = buildDCFieldsFromProducts(activeMR, activePL, prodOpts, next);
      return {
        ...prev,
        selectedProducts: next,
        ...computed,
        emptyDrums: prev.emptyDrums,
        value: parseFloat(prev.value) > 0 ? prev.value : (computed.value || '')
      };
    });
  };

  const handleCreate = (pl) => {
    setDraftId(null);
    setSelectedPL(pl);
    setEditingDoc(null);
    setIsModalOpen(true);
  };

  const handleCreateNew = () => {
    setDraftId(null);
    setSelectedPL(null);
    setEditingDoc(null);
    const dcSerial = data.settings?.serials?.DC || 1;
    const docNo = generateDocNumber('DC', dcSerial, new Date());
    setForm(emptyDCForm(docNo));
    setIsModalOpen(true);
  };

  const handleEdit = (dc) => {
    if (!guardEdit({ moduleKey: 'deliveryChallans', moduleLabel: 'Delivery Challan', record: dc, label: dc?.dcNo, path: '/dc' })) return;
    setDraftId(null);
    setEditingDoc(dc);
    setSelectedPL(null);
    setIsModalOpen(true);
  };

  const deleteDC = (id) => {
    if (window.confirm("Delete this Delivery Challan record?")) {
      deleteItemSoftly('deliveryChallans', id);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const opts = activeMR ? receiptProductOptions(activeMR, data) : {};
    const selectedNames = (form.selectedProducts || []).map((name) => String(name || '').trim()).filter(Boolean);
    const computed = activeMR
      ? buildDCFieldsFromProducts(activeMR, activePL, opts, selectedNames)
      : null;

    const mrNotes = (activeMR?.deliveryNotes || '').trim();
    const dcNotes = (form.deliveryNotes || form.termsAndConditions || '').trim();
    const finalDoc = {
      ...form,
      selectedProducts: selectedNames.length ? selectedNames : (form.selectedProducts || []),
      productSummaries: computed?.productSummaries ?? form.productSummaries,
      productName: selectedNames.join(', ') || computed?.productName || form.productName,
      qty: form.qty,
      totalDrums: form.totalDrums,
      emptyDrums: form.emptyDrums === '' || form.emptyDrums == null ? '' : (parseInt(form.emptyDrums, 10) || 0),
      value: form.value === '' || form.value == null ? '' : form.value,
      receiptId: editingDoc?.receiptId || activeMR?.id || activePL?.receiptId || '',
      termsAndConditions: dcNotes || mrNotes || DEFAULT_TERMS,
      deliveryNotes: dcNotes || mrNotes
    };

    if (editingDoc) {
      if (!saveLockedEdit('deliveryChallans', editingDoc.id, finalDoc, { moduleLabel: 'Delivery Challan', label: finalDoc.dcNo || editingDoc.dcNo, path: '/dc' })) return;
    } else {
      updateData('deliveryChallans', { ...finalDoc, id: Date.now().toString() });
      incrementSerial('DC');
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setIsModalOpen(false);
  };

  const bprNosForPl = (pl) => {
    const direct = String(pl.bprNo || '').trim();
    if (direct) return direct;
    const names = productsCoveredByDoc(pl);
    const pool = (data.bprs || []).filter(
      (bpr) => !bpr.isDeleted && String(bpr.receiptId) === String(pl.receiptId)
    );
    const matched = names.length
      ? pool.filter((bpr) => names.some((name) => docCoversProduct(bpr, name)))
      : pool;
    const source = matched.length ? matched : pool;
    const values = [...new Set(source.map((bpr) => String(bpr.bprNo || '').trim()).filter(Boolean))];
    return values.join(', ') || '—';
  };

  const partyNameForPl = (pl) => {
    if (pl.partyName) return pl.partyName;
    const mr = (data.materialReceipts || []).find((row) => String(row.id) === String(pl.receiptId));
    return mr?.partyName || '—';
  };

  const plNosForDc = (dc) => {
    const direct = String(dc.plNo || '').trim();
    if (direct) return direct;
    const names = productsCoveredByDoc(dc);
    const lists = (data.packingLists || []).filter(
      (pl) => !pl.isDeleted && String(pl.receiptId) === String(dc.receiptId)
    );
    const matched = names.length
      ? lists.filter((pl) => names.some((name) => docCoversProduct(pl, name)))
      : lists;
    const source = matched.length ? matched : lists;
    const values = [...new Set(source.map((pl) => String(pl.plNo || '').trim()).filter(Boolean))];
    return values.join(', ') || '—';
  };

  const pendingPLs = newestFirst((data.packingLists || []).filter((pl) => {
    if (pl.isDeleted) return false;
    const mr = (data.materialReceipts || []).find((r) => String(r.id) === String(pl.receiptId));
    if (!mr) {
      const names = productsCoveredByDoc(pl);
      if (!names.length) return true;
      return names.some((name) => !findReceiptDoc(data.deliveryChallans, pl.receiptId, name));
    }
    const opts = receiptProductOptions(mr, data);
    return getProductsNeedingDC(mr, pl, data.deliveryChallans || [], opts).length > 0;
  }));

  const dcList = keepStaffWindow(newestFirst(data.deliveryChallans || []), staff);
  const partyOptions = useMemo(() => uniqueSortedOptions(dcList.map((dc) => dc.partyName)), [dcList]);
  const productOptions = useMemo(() => uniqueSortedOptions(dcList.map((dc) => dc.productName)), [dcList]);
  const filteredDCs = dcList.filter((dc) => {
    if (partyFilter && (dc.partyName || '') !== partyFilter) return false;
    if (productFilter && (dc.productName || '') !== productFilter) return false;
    if (!searchTerm) return true;
    const q = searchTerm.toLowerCase();
    return (
      (dc.dcNo || '').toLowerCase().includes(q) ||
      (dc.partyName || '').toLowerCase().includes(q) ||
      (dc.productName || '').toLowerCase().includes(q) ||
      (dc.vehicleNo || '').toLowerCase().includes(q)
    );
  });

  return (
    <div>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem' }}>
        <div>
          <h1 style={{ fontSize: '2rem', fontWeight: 700 }}>Delivery Challans</h1>
          <p style={{ color: 'var(--text-muted)' }}>Generate transport dispatch delivery challans mapped to packing lists.</p>
        </div>
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <ExportButton
            data={filteredDCs}
            columns={[
              { label: 'Delivery Challan Number', key: 'dcNo' },
              { label: 'Customer', key: 'partyName' },
              { label: 'Product', key: 'productName' },
              { label: 'Qty (Net Kg)', key: 'qty', type: 'number', total: true },
              { label: 'Value (₹)', key: 'value', type: 'money', total: true },
              { label: 'Vehicle No', key: 'vehicleNo' }
            ]}
            filename="Delivery_Challans"
            title="Delivery Challans"
            groupBy="partyName"
            docType="DC"
          />
          {!staff && (
          <button type="button" className="btn btn-primary" onClick={() => setShowCreationLog(true)}>
            <List size={18} /> Delivery Challan Log ({dcList.length})
          </button>
          )}
          <button className="btn btn-primary" onClick={handleCreateNew}>
            <Plus size={18} /> Create New Delivery Challan
          </button>
        </div>
      </header>
      <DraftTray module="deliveryChallans" onOpen={(draft) => {
        const source = draft.sourceId
          ? (data.deliveryChallans || []).find((row) => String(row.id) === String(draft.sourceId) && !row.isDeleted) || null
          : null;
        setSelectedPL(null);
        setEditingDoc(source);
        setForm((prev) => ({ ...prev, ...(draft.payload || {}) }));
        setDraftId(draft.id);
        setIsModalOpen(true);
      }} />

      <DocCreationLogModal
        open={showCreationLog}
        onClose={() => setShowCreationLog(false)}
        title="Delivery Challan Log"
        rows={dcList}
        auditLogs={data.auditLogs}
        module="deliveryChallans"
        searchPlaceholder="Search by Delivery Challan Number, party, product, or done by..."
        getSearchText={(row) => `${row.dcNo || ''} ${row.partyName || ''} ${row.productName || ''} ${row.vehicleNo || ''}`}
        onEdit={(row) => {
          setShowCreationLog(false);
          handleEdit(row);
        }}
        onDelete={(row) => deleteDC(row.id)}
        columns={[
          { key: 'dcNo', label: 'Delivery Challan Number' },
          { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
          { key: 'partyName', label: 'Customer' },
          { key: 'productName', label: 'Product' },
          { key: 'qty', label: 'Qty (Kg)', render: (r) => `${formatQty(r.qty)} Kg` },
          {
            key: 'value',
            label: 'Value (₹)',
            render: (r) => formatMoney(r.value || 0, { grouped: true })
          },
          { key: 'vehicleNo', label: 'Vehicle No' }
        ]}
      />

      <ListFilterBar
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        placeholder="Search Delivery Challan Number, customer or vehicle..."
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
        allCount={pendingPLs.length + dcList.length}
        pendingCount={pendingPLs.length}
        completedCount={dcList.length}
      />

      {statusTab === 'pending' ? (
        <div className="premium-card">
          <h3 style={{ marginBottom: '1.5rem' }}>Awaiting Delivery Challan</h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                  <th style={{ padding: '0.75rem' }}>BPR No</th>
                  <th style={{ padding: '0.75rem' }}>PL No</th>
                  <th style={{ padding: '0.75rem' }}>Party Name</th>
                  <th style={{ padding: '0.75rem' }}>Product</th>
                  <th style={{ padding: '0.75rem' }}>Qty (Kg)</th>
                  <th style={{ padding: '0.75rem' }}>Drums</th>
                  <th style={{ padding: '0.75rem' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pendingPLs.length === 0 ? (
                  <tr><td colSpan="7" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>No packing lists awaiting dispatch.</td></tr>
                ) : (
                  pendingPLs.map((pl) => (
                    <tr key={pl.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.75rem' }}>{bprNosForPl(pl)}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600, color: 'var(--accent-primary)' }}>{pl.plNo || '—'}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600 }}>{partyNameForPl(pl)}</td>
                      <td style={{ padding: '0.75rem' }}>{pl.productName || '—'}</td>
                      <td style={{ padding: '0.75rem' }}>{pl.totalWeight === '' || pl.totalWeight == null ? '' : formatQty(pl.totalWeight)}</td>
                      <td style={{ padding: '0.75rem' }}>{pl.totalDrums ?? ''}</td>
                      <td style={{ padding: '0.75rem' }}>
                        <button type="button" className="btn btn-primary" style={{ padding: '0.3rem 0.75rem', fontSize: '0.8rem' }} onClick={() => handleCreate(pl)}>
                          Generate Delivery Challan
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
          <h3 style={{ marginBottom: '1.5rem' }}>Delivery Challan Log</h3>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                  <th style={{ padding: '0.75rem' }}>BPR No</th>
                  <th style={{ padding: '0.75rem' }}>PL No</th>
                  <th style={{ padding: '0.75rem' }}>Party Name</th>
                  <th style={{ padding: '0.75rem' }}>Product</th>
                  <th style={{ padding: '0.75rem' }}>Qty (Kg)</th>
                  <th style={{ padding: '0.75rem' }}>Drums</th>
                  <th style={{ padding: '0.75rem' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredDCs.length === 0 ? (
                  <tr><td colSpan="7" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>No Delivery Challan records found.</td></tr>
                ) : (
                  filteredDCs.map((dc) => (
                    <tr key={dc.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.75rem' }}>{bprNosForPl(dc)}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600, color: 'var(--accent-primary)' }}>{plNosForDc(dc)}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600 }}>{partyNameForPl(dc)}</td>
                      <td style={{ padding: '0.75rem' }}>{dc.productName || '—'}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600 }}>{dc.qty === '' || dc.qty == null ? '' : formatQty(dc.qty)}</td>
                      <td style={{ padding: '0.75rem' }}>{dc.totalDrums ?? ''}</td>
                      <td style={{ padding: '0.75rem' }}>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          {!staff && <button type="button" title="Preview PDF" onClick={() => viewPDF('DC', dc)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}><Eye size={14} /></button>}
                          <DocDownloadButtons docType="DC" title="Delivery Challan" getData={() => dc} />
                          {!staff && <button type="button" onClick={() => handleEdit(dc)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}><Edit2 size={14} /></button>}
                          {!staff && <button type="button" onClick={() => deleteDC(dc.id)} style={{ background: 'transparent', border: 'none', color: 'rgba(239,68,68,0.6)', cursor: 'pointer' }}><Trash2 size={14} /></button>}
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

      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: '900px', maxWidth: '95%', maxHeight: '92vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '1.5rem' }}>{editingDoc ? 'Modify Delivery Challan' : 'Create Delivery Challan'}</h2>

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
                  <input type="text" className="input-field" readOnly={!!activeMR} value={form.productName} onChange={e => setForm({...form, productName: e.target.value})} />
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
                <button type="button" className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={() => { setDraftId(null); setIsModalOpen(false); }}>Cancel</button>
                <SaveDraftButton
                  module="deliveryChallans"
                  title={form.partyName || form.dcNo || 'Delivery Challan'}
                  payload={form}
                  draftId={draftId}
                  sourceId={editingDoc?.id || ''}
                  onSaved={() => { setDraftId(null); setIsModalOpen(false); }}
                />
                <button type="submit" className="btn btn-primary">Save Delivery Challan</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default DeliveryChallan;

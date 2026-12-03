import { formatQty } from '../utils/numberFormat';
import React, { useState, useEffect, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { generateDocNumber } from '../utils/numbering';
import { viewPDF } from '../utils/pdfExport';
import DocDownloadButtons from '../components/DocDownloadButtons';
import ExportButton from '../components/ExportButton';
import { Eye, Pencil, Trash2 } from 'lucide-react';
import { TD_COLUMNS, TD_PARAMETERS, formatTdSummary, normalizePsdReport } from '../utils/psdReports';
import SearchableSelect from '../components/SearchableSelect';
import ListFilterBar, { uniqueSortedOptions } from '../components/ListFilterBar';
import StatusTabBar from '../components/StatusTabBar';
import DateField from '../components/DateField';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { newestFirst } from '../utils/dateUtils';
import { keepStaffWindow } from '../utils/staffDataWindow';
import { useIsStaff } from '../hooks/useIsStaff';

const normText = (value) => String(value || '').trim().toLowerCase();

const partyProductForBatch = (party, productName, psdReq) => {
  const products = party?.products || [];
  const name = normText(productName);
  const psd = normText(psdReq);
  if (!name) return null;
  if (psd) {
    const exact = products.find((item) => normText(item.name) === name && normText(item.psdReq) === psd);
    if (exact) return exact;
  }
  return products.find((item) => normText(item.name) === name || normText(item.nickname) === name) || null;
};

const receiptSettingsForBatch = (mr, productName, psdReq) => {
  const settings = mr?.productSettings || {};
  const name = normText(productName);
  const psd = normText(psdReq);
  const entries = Object.entries(settings);
  if (name && psd) {
    const matched = entries.find(([key, value]) => {
      const keyName = normText(key);
      return (keyName === name || keyName.startsWith(`${name}||`) || keyName.includes(name))
        && (normText(value?.micronSize) === psd || keyName.includes(psd));
    });
    if (matched) return matched[1];
  }
  if (productName && settings[productName]) return settings[productName];
  return entries.find(([key]) => normText(key) === name)?.[1] || null;
};

const singleReceiptProduct = (mr) => {
  const name = String(mr?.productName || '').trim();
  if (!name || name.includes(',')) return '';
  return name;
};

const emptyPsdReport = () => normalizePsdReport();

/** One PSD report per Material Receipt batch. Saved results and files stay on that batch. */
const reportsFromReceipt = (mr, parties, existingPsd) => {
  const party = (parties || []).find((item) => item.id === mr?.partyId);
  const fallbackProduct = singleReceiptProduct(mr);
  const savedByBatch = new Map();
  (existingPsd?.reports || []).forEach((report) => {
    const key = normText(report?.batchNo);
    if (key && !savedByBatch.has(key)) savedByBatch.set(key, report);
  });

  const seen = new Set();
  const reports = [];
  (mr?.batches || []).forEach((batch) => {
    if (!batch || batch.isEmptyDrums) return;
    const batchNo = String(batch.batchNo || '').trim();
    if (!batchNo || seen.has(normText(batchNo))) return;
    seen.add(normText(batchNo));

    const productName = String(batch.productName || fallbackProduct || '').trim();
    const settings = receiptSettingsForBatch(mr, productName, batch.psdReq);
    const product = partyProductForBatch(party, productName, batch.psdReq || settings?.micronSize);
    const requirement = String(batch.psdReq || settings?.micronSize || product?.psdReq || '90% < 10M').trim() || '90% < 10M';
    const method = String(batch.psdMethod || product?.psdMethodDefault || 'Dry').trim() || 'Dry';
    const saved = savedByBatch.get(normText(batchNo));
    reports.push(normalizePsdReport({
      batchNo: batch.batchNo,
      method: saved?.method || method,
      requirement: saved?.requirement || requirement,
      result: saved?.result || '',
      fileName: saved?.fileName || '',
      fileSize: saved?.fileSize || '',
      ...(saved?.fileData ? { fileData: saved.fileData } : {}),
      tdAnalysis: saved?.tdAnalysis
    }));
  });

  return reports.length ? reports : [emptyPsdReport()];
};

const PSD = () => {
  const { data, updateData, updateItem, incrementSerial, deleteItemSoftly, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [statusTab, setStatusTab] = useState('pending');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedMR, setSelectedMR] = useState(null);
  const [editingPsdId, setEditingPsdId] = useState(null);
  const [draftId, setDraftId] = useState(null);

  // PSD Form State
  const [form, setForm] = useState({
    psdNo: '',
    date: new Date().toISOString().split('T')[0],
    partyName: '',
    productName: '',
    receiptId: '',
    independent: false,
    reports: [emptyPsdReport()],
    notes: ''
  });

  const activeMR = selectedMR;

  useEffect(() => {
    if (!isModalOpen || editingPsdId || draftId) return;
    if (!selectedMR && !form.independent) return;
    const psdSerial = data.settings?.serials?.PSD || 1;
    const docNo = generateDocNumber('PSD', psdSerial, new Date(form.date));
    setForm((prev) => (prev.psdNo === docNo ? prev : { ...prev, psdNo: docNo }));
  }, [form.date, form.independent, selectedMR, isModalOpen, editingPsdId, draftId, data.settings?.serials?.PSD]);

  const updateReport = (index, patch) => {
    setForm((prev) => ({
      ...prev,
      reports: prev.reports.map((report, i) => (i === index ? { ...report, ...patch } : report))
    }));
  };

  const updateTdCell = (index, rowKey, colKey, value) => {
    setForm((prev) => ({
      ...prev,
      reports: prev.reports.map((report, i) => {
        if (i !== index) return report;
        const tdAnalysis = normalizePsdReport(report).tdAnalysis;
        return {
          ...report,
          tdAnalysis: {
            ...tdAnalysis,
            [rowKey]: { ...tdAnalysis[rowKey], [colKey]: value }
          }
        };
      })
    }));
  };

  const handleFileUpload = (e, index) => {
    const file = e.target.files[0];
    if (file) {
      updateReport(index, {
        fileName: file.name,
        fileSize: `${(file.size / 1024).toFixed(1)} KB`
      });
    }
  };

  const addReport = () => {
    setForm((prev) => ({
      ...prev,
      reports: [...prev.reports, emptyPsdReport()]
    }));
  };

  const removeReport = (index) => {
    if (form.reports.length > 1) {
      setForm(prev => ({
        ...prev,
        reports: prev.reports.filter((_, i) => i !== index)
      }));
    }
  };

  const handleCreate = (mr) => {
    const existing = (data.psds || []).find((item) => !item.isDeleted && item.receiptId === mr.id);
    if (existing && !guardEdit({ moduleKey: 'psds', moduleLabel: 'PSD', record: existing, label: existing.psdNo || existing.partyName, path: '/psd' })) return;
    setDraftId(null);
    setSelectedMR(mr);
    setEditingPsdId(existing?.id || null);
    setForm({
      psdNo: existing?.psdNo || '',
      date: existing?.date || new Date().toISOString().split('T')[0],
      partyName: mr.partyName || '',
      productName: mr.productName || '',
      receiptId: mr.id,
      independent: false,
      reports: reportsFromReceipt(mr, data.parties, existing),
      notes: existing?.notes || ''
    });
    setIsModalOpen(true);
  };

  const handleCreateIndependent = () => {
    const today = new Date().toISOString().split('T')[0];
    const psdSerial = data.settings?.serials?.PSD || 1;
    setDraftId(null);
    setSelectedMR(null);
    setEditingPsdId(null);
    setForm({
      psdNo: generateDocNumber('PSD', psdSerial, new Date()),
      date: today,
      partyName: '',
      productName: '',
      receiptId: '',
      independent: true,
      reports: [emptyPsdReport()],
      notes: ''
    });
    setIsModalOpen(true);
  };

  const handleEdit = (psd) => {
    if (!guardEdit({ moduleKey: 'psds', moduleLabel: 'PSD', record: psd, label: psd?.psdNo || psd?.partyName, path: '/psd' })) return;
    const mr = psd.receiptId
      ? (data.materialReceipts || []).find((item) => String(item.id) === String(psd.receiptId)) || null
      : null;
    setDraftId(null);
    setSelectedMR(mr);
    setEditingPsdId(psd.id);
    setForm({
      psdNo: psd.psdNo || '',
      date: psd.date || new Date().toISOString().split('T')[0],
      partyName: psd.partyName || mr?.partyName || '',
      productName: psd.productName || mr?.productName || '',
      receiptId: psd.receiptId || '',
      independent: !psd.receiptId,
      reports: (psd.reports || []).map(normalizePsdReport),
      notes: psd.notes || ''
    });
    setIsModalOpen(true);
  };

  const deletePSD = (id) => {
    if (window.confirm("Delete this PSD test report?")) {
      deleteItemSoftly('psds', id);
    }
  };

  const openPsdDraft = (draft) => {
    const payload = draft.payload || {};
    const receiptId = payload.receiptId || draft.meta?.receiptId;
    const mr = (data.materialReceipts || []).find((item) => String(item.id) === String(receiptId)) || null;
    setSelectedMR(mr);
    setEditingPsdId(draft.sourceId || null);
    setForm({
      psdNo: '',
      date: new Date().toISOString().split('T')[0],
      partyName: mr?.partyName || '',
      productName: mr?.productName || '',
      receiptId: receiptId || '',
      independent: !receiptId,
      reports: [emptyPsdReport()],
      notes: '',
      ...payload,
      reports: (payload.reports || [emptyPsdReport()]).map(normalizePsdReport)
    });
    setDraftId(draft.id);
    setIsModalOpen(true);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const partyName = selectedMR?.partyName || form.partyName || '';
    const productName = selectedMR?.productName || form.productName || '';
    if (!partyName.trim() || !productName.trim()) {
      alert('Enter the customer and product name.');
      return;
    }
    if (!(form.reports || []).some((report) => String(report.batchNo || '').trim())) {
      alert('Enter a batch number for at least one report.');
      return;
    }
    const existing = editingPsdId
      ? (data.psds || []).find((item) => item.id === editingPsdId)
      : (selectedMR?.id
        ? (data.psds || []).find((item) => !item.isDeleted && item.receiptId === selectedMR.id)
        : null);
    const reports = (form.reports || []).map((report) => {
      const normalized = normalizePsdReport(report);
      const saved = (existing?.reports || []).find((item) => normText(item.batchNo) === normText(report.batchNo));
      if (!saved) return normalized;
      return normalizePsdReport({
        ...saved,
        ...normalized,
        batchNo: normalized.batchNo || saved.batchNo,
        result: normalized.result || saved.result || '',
        fileName: normalized.fileName || saved.fileName || '',
        fileSize: normalized.fileSize || saved.fileSize || '',
        fileData: normalized.fileData || saved.fileData,
        tdAnalysis: normalized.tdAnalysis || saved.tdAnalysis
      });
    });

    const finalDoc = {
      ...form,
      reports,
      receiptId: selectedMR?.id || form.receiptId || '',
      partyName,
      productName,
      independent: !(selectedMR?.id || form.receiptId),
      uploadedAt: existing?.uploadedAt || new Date().toLocaleString()
    };

    if (existing) {
      if (!saveLockedEdit('psds', existing.id, { ...existing, ...finalDoc, id: existing.id }, { moduleLabel: 'PSD', label: finalDoc.psdNo || existing.psdNo || partyName, path: '/psd' })) return;
    } else {
      updateData('psds', { ...finalDoc, id: Date.now().toString() });
      incrementSerial('PSD');
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setIsModalOpen(false);
    setEditingPsdId(null);
  };

  const docsForReceipt = (collection, mr) => (data[collection] || []).filter(
    (doc) => !doc.isDeleted && String(doc.receiptId) === String(mr.id)
  );

  const joinDocNos = (docs, key) => {
    const values = [...new Set(docs.map((doc) => String(doc[key] || '').trim()).filter(Boolean))];
    return values.join(', ') || '—';
  };

  const productFields = (mr) => {
    const party = (data.parties || []).find((item) => String(item.id) === String(mr.partyId));
    const productName = String(mr.productName || '').trim();
    const nicks = new Set(
      (mr.batches || []).map((batch) => String(batch.nickName || '').trim()).filter(Boolean)
    );
    if (mr.nickName) nicks.add(String(mr.nickName).trim());
    if (!nicks.size && party) {
      productName.split(',').map((part) => part.trim()).filter(Boolean).forEach((name) => {
        const match = (party.products || []).find((item) => normText(item.name) === normText(name));
        if (match?.nickname) nicks.add(match.nickname);
      });
    }
    return { productName: productName || '—', product: [...nicks].join(', ') || '—' };
  };

  // Find receipts that do not have a PSD generated yet
  const pendingReceipts = keepStaffWindow(newestFirst((data.materialReceipts || []).filter(mr =>
    !mr.isDeleted && !(data.psds || []).some(p => p.receiptId === mr.id)
  )), staff);

  const psdList = staff ? [] : keepStaffWindow(newestFirst(data.psds || []), false);
  const partyOptions = useMemo(() => uniqueSortedOptions(psdList.map((p) => p.partyName)), [psdList]);
  const productOptions = useMemo(() => uniqueSortedOptions(psdList.map((p) => p.productName)), [psdList]);
  const filteredPSDs = psdList.filter((p) => {
    if (partyFilter && (p.partyName || '') !== partyFilter) return false;
    if (productFilter && (p.productName || '') !== productFilter) return false;
    if (!searchTerm) return true;
    const q = searchTerm.toLowerCase();
    return (
      (p.psdNo || '').toLowerCase().includes(q) ||
      (p.partyName || '').toLowerCase().includes(q) ||
      (p.productName || '').toLowerCase().includes(q)
    );
  });

  const exportRows = filteredPSDs.map((psd) => ({
    psdNo: psd.psdNo,
    partyName: psd.partyName,
    productName: psd.productName,
    specResult: (psd.reports || []).map((rep) => `Batch ${rep.batchNo || '-'}: ${rep.method || '-'} / ${rep.requirement || '-'} / ${rep.result || '-'}`).join('; '),
    tdAnalysis: (psd.reports || []).map((rep, index) => {
      const summary = formatTdSummary(rep.tdAnalysis);
      return summary ? `Report ${index + 1} (${rep.batchNo || '-'}) ${summary}` : '';
    }).filter(Boolean).join(' || '),
    notes: psd.notes || '',
    fileName: (psd.reports || []).map((rep) => rep.fileName).filter(Boolean).join(', ')
  }));
  const selectedParty = (data.parties || []).find((party) => normText(party.name) === normText(form.partyName));
  const partyProductNames = [...new Set((selectedParty?.products || []).map((item) => item.name).filter(Boolean))];

  const exportColumns = [
    { label: 'PSD No', key: 'psdNo' },
    { label: 'Customer', key: 'partyName' },
    { label: 'Product', key: 'productName' },
    { label: 'Report Details', key: 'specResult' },
    { label: 'TD Analysis', key: 'tdAnalysis' },
    { label: 'Notes', key: 'notes' },
    { label: 'File Name', key: 'fileName' }
  ];

  return (
    <div>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap', marginBottom: '2rem' }}>
        <div>
          <h1 style={{ fontSize: '2rem', fontWeight: 700 }}>PSD & TD Reports</h1>
          <p style={{ color: 'var(--text-muted)' }}>Upload PSD lab reports and record TD analysis for each batch.</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary" onClick={handleCreateIndependent}>+ Create New Entry</button>
          <ExportButton data={exportRows} columns={exportColumns} filename="PSD_TD_Reports" title="PSD & TD Reports" groupBy="partyName" layout="table" />
        </div>
      </header>
      <DraftTray module="psds" onOpen={openPsdDraft} />

      <ListFilterBar
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        placeholder="Search PSD No, customer or chemical..."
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
        allCount={pendingReceipts.length + psdList.length}
        pendingCount={pendingReceipts.length}
        completedCount={psdList.length}
      />

      {statusTab === 'pending' ? (
        <div className="premium-card">
          <h3 style={{ marginBottom: '1.5rem' }}>Awaiting Lab Analysis</h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                  <th style={{ padding: '0.75rem' }}>M.R. No</th>
                  <th style={{ padding: '0.75rem' }}>BPR No</th>
                  <th style={{ padding: '0.75rem' }}>D.C. No</th>
                  <th style={{ padding: '0.75rem' }}>Party Name</th>
                  <th style={{ padding: '0.75rem' }}>Product Name</th>
                  <th style={{ padding: '0.75rem' }}>Product</th>
                  <th style={{ padding: '0.75rem' }}>Qty (Kg)</th>
                  <th style={{ padding: '0.75rem' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pendingReceipts.length === 0 ? (
                  <tr><td colSpan="8" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>No batches awaiting lab results.</td></tr>
                ) : (
                  pendingReceipts.map((mr) => {
                    const products = productFields(mr);
                    return (
                    <tr key={mr.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.75rem', fontWeight: 600, color: 'var(--accent-primary)' }}>{mr.receiptNo || '—'}</td>
                      <td style={{ padding: '0.75rem' }}>{joinDocNos(docsForReceipt('bprs', mr), 'bprNo')}</td>
                      <td style={{ padding: '0.75rem' }}>{joinDocNos(docsForReceipt('deliveryChallans', mr), 'dcNo')}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600 }}>{mr.partyName || '—'}</td>
                      <td style={{ padding: '0.75rem' }}>{products.productName}</td>
                      <td style={{ padding: '0.75rem' }}>{products.product}</td>
                      <td style={{ padding: '0.75rem' }}>{mr.totalQty === '' || mr.totalQty == null ? '' : formatQty(mr.totalQty)}</td>
                      <td style={{ padding: '0.75rem' }}>
                        <button type="button" className="btn btn-primary" style={{ padding: '0.3rem 0.75rem', fontSize: '0.8rem' }} onClick={() => handleCreate(mr)}>
                          Upload PSD
                        </button>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="premium-card">
          <h3 style={{ marginBottom: '1.5rem' }}>Uploaded PSD & TD Reports</h3>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                  <th style={{ padding: '0.75rem' }}>Sr. No</th>
                  <th style={{ padding: '0.75rem' }}>PSD No</th>
                  <th style={{ padding: '0.75rem' }}>Customer</th>
                  <th style={{ padding: '0.75rem' }}>Product</th>
                  <th style={{ padding: '0.75rem' }}>Spec vs Result</th>
                  <th style={{ padding: '0.75rem' }}>Notes</th>
                  <th style={{ padding: '0.75rem' }}>File Name</th>
                  <th style={{ padding: '0.75rem' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredPSDs.length === 0 ? (
                  <tr><td colSpan="8" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>No PSD reports found.</td></tr>
                ) : (
                  filteredPSDs.map((psd, idx) => (
                    <tr key={psd.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.75rem' }}>{idx + 1}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600, color: 'var(--accent-primary)' }}>{psd.psdNo}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600 }}>{psd.partyName}</td>
                      <td style={{ padding: '0.75rem' }}>{psd.productName}</td>
                      <td style={{ padding: '0.75rem' }}>
                        {(psd.reports || []).map((rep, idx) => (
                          <div key={idx} style={{ marginBottom: '0.5rem', borderBottom: idx < psd.reports.length - 1 ? '1px solid var(--border-color)' : 'none', paddingBottom: idx < psd.reports.length - 1 ? '0.5rem' : '0' }}>
                            <span style={{ fontSize: '0.75rem', display: 'block', color: 'var(--text-muted)' }}>Batch: {rep.batchNo || '-'}</span>
                            <span style={{ fontSize: '0.75rem', display: 'block', color: 'var(--text-muted)' }}>Method: {rep.method || '-'}</span>
                            <span style={{ fontSize: '0.75rem', display: 'block', color: 'var(--text-muted)' }}>Spec: {rep.requirement}</span>
                            <span style={{ fontSize: '0.75rem', display: 'block', color: '#10b981', fontWeight: 600 }}>Result: {rep.result}</span>
                          </div>
                        ))}
                      </td>
                      <td style={{ padding: '0.75rem', fontSize: '0.8rem' }}>{psd.notes || '-'}</td>
                      <td style={{ padding: '0.75rem', fontStyle: 'italic', fontSize: '0.8rem' }}>
                        {(psd.reports || []).map((rep, idx) => (
                          <div key={idx}>
                            {rep.fileName ? <a href="#" style={{ color: 'var(--accent-primary)', textDecoration: 'none' }}>{rep.fileName}</a> : 'N/A'}
                          </div>
                        ))}
                      </td>
                      <td style={{ padding: '0.75rem' }}>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          {!staff && <button type="button" onClick={() => handleEdit(psd)} style={{ background: 'transparent', border: 'none', color: 'var(--accent-primary)', cursor: 'pointer' }} title="Edit"><Pencil size={16} /></button>}
                          {!staff && <button type="button" onClick={() => viewPDF('PSD', psd)} style={{ background: 'transparent', border: 'none', color: '#3b82f6', cursor: 'pointer' }} title="Preview PDF"><Eye size={16} /></button>}
                          <DocDownloadButtons docType="PSD" title="PSD & TD Report" getData={() => psd} size={16} />
                          {!staff && <button onClick={() => deletePSD(psd.id)} style={{ background: 'transparent', border: 'none', color: 'rgba(239,68,68,0.6)', cursor: 'pointer' }} title="Delete"><Trash2 size={16} /></button>}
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

      {/* PSD Modal Form */}
      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: '1100px', maxWidth: '96%', maxHeight: '92vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '1.5rem' }}>{editingPsdId ? 'Edit PSD & TD Report' : form.independent ? 'New PSD & TD Entry' : 'Upload PSD Lab Analysis Report'}</h2>
            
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
                  <label>Customer / Party</label>
                  {activeMR ? (
                    <input type="text" className="input-field" readOnly value={activeMR.partyName || form.partyName} />
                  ) : (
                    <SearchableSelect
                      allowCustom
                      className="input-field"
                      required
                      placeholder="Select or type party"
                      value={form.partyName || ''}
                      onChange={(e) => setForm({ ...form, partyName: e.target.value })}
                    >
                      <option value="">Select or type party</option>
                      {(data.parties || []).filter((party) => !party.isDeleted).map((party) => (
                        <option key={party.id} value={party.name}>{party.name}</option>
                      ))}
                    </SearchableSelect>
                  )}
                </div>
                <div>
                  <label>Product Name</label>
                  {activeMR ? (
                    <input type="text" className="input-field" readOnly value={activeMR.productName || form.productName} />
                  ) : (
                    <SearchableSelect
                      allowCustom
                      className="input-field"
                      required
                      placeholder="Select or type product"
                      value={form.productName || ''}
                      onChange={(e) => setForm({ ...form, productName: e.target.value })}
                    >
                      <option value="">Select or type product</option>
                      {partyProductNames.map((name) => (
                        <option key={name} value={name}>{name}</option>
                      ))}
                    </SearchableSelect>
                  )}
                </div>
                {form.reports.map((rep, idx) => (
                  <div key={idx} style={{ gridColumn: 'span 2', background: 'var(--input-bg)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                    <div style={{ gridColumn: 'span 2', display: 'flex', justifyContent: 'space-between' }}>
                      <h4 style={{ margin: 0, fontSize: '0.95rem' }}>Report {idx + 1}</h4>
                      {form.reports.length > 1 && (
                        <button type="button" className="btn" style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem', background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', border: 'none' }} onClick={() => removeReport(idx)}>Remove</button>
                      )}
                    </div>
                    <div>
                      <label>Batch No *</label>
                      {activeMR ? (
                        <SearchableSelect className="input-field" required value={rep.batchNo} onChange={(e) => updateReport(idx, { batchNo: e.target.value })}>
                          <option value="">-- Select Batch --</option>
                          {(activeMR.batches || []).filter((b) => !b.isEmptyDrums).map((b, bIdx) => (
                            <option key={bIdx} value={b.batchNo}>{b.batchNo}</option>
                          ))}
                        </SearchableSelect>
                      ) : (
                        <input type="text" className="input-field" required value={rep.batchNo} onChange={(e) => updateReport(idx, { batchNo: e.target.value })} />
                      )}
                    </div>
                    <div>
                      <label>Method</label>
                      <SearchableSelect className="input-field" value={rep.method} onChange={(e) => updateReport(idx, { method: e.target.value })}>
                        <option value="Dry">Dry</option>
                        <option value="Wet">Wet</option>
                        <option value="N/A">N/A</option>
                      </SearchableSelect>
                    </div>
                    <div>
                      <label>PSD Requirement *</label>
                      <input type="text" className="input-field" required value={rep.requirement} onChange={(e) => updateReport(idx, { requirement: e.target.value })} />
                    </div>
                    <div>
                      <label>PSD Result *</label>
                      <input type="text" className="input-field" required value={rep.result} onChange={(e) => updateReport(idx, { result: e.target.value })} />
                    </div>
                    <div style={{ gridColumn: 'span 2', overflowX: 'auto' }}>
                      <h4 style={{ margin: '0.25rem 0 0.5rem', fontSize: '0.9rem' }}>TD Analysis Details</h4>
                      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '720px' }}>
                        <thead>
                          <tr>
                            <th style={{ padding: '0.4rem', textAlign: 'left', fontSize: '0.72rem', background: 'var(--accent-primary)', color: '#fff', border: '1px solid var(--accent-primary)' }}>Parameter</th>
                            {TD_COLUMNS.map((col) => (
                              <th key={col.key} style={{ padding: '0.4rem', textAlign: 'center', fontSize: '0.72rem', background: 'var(--accent-primary)', color: '#fff', border: '1px solid var(--accent-primary)' }}>{col.label}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {TD_PARAMETERS.map((row) => (
                            <tr key={row.key}>
                              <td style={{ padding: '0.35rem 0.45rem', fontSize: '0.75rem', fontWeight: 700, border: '1px solid var(--border-color)', whiteSpace: 'nowrap' }}>{row.label}</td>
                              {TD_COLUMNS.map((col) => (
                                <td key={col.key} style={{ padding: '0.2rem', border: '1px solid var(--border-color)' }}>
                                  <input
                                    type="text"
                                    className="input-field"
                                    value={rep.tdAnalysis?.[row.key]?.[col.key] || ''}
                                    onChange={(e) => updateTdCell(idx, row.key, col.key, e.target.value)}
                                    style={{ padding: '0.3rem 0.35rem', fontSize: '0.75rem', minWidth: '68px' }}
                                  />
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div style={{ gridColumn: 'span 2' }}>
                      <label>Upload PDF</label>
                      <input type="file" accept=".pdf" onChange={(e) => handleFileUpload(e, idx)} style={{ marginTop: '0.5rem', fontSize: '0.8rem', display: 'block' }} />
                      {rep.fileName && (
                        <div style={{ marginTop: '0.5rem', padding: '0.5rem', background: 'rgba(155, 98, 196, 0.08)', border: '1px solid rgba(155, 98, 196, 0.2)', borderRadius: '6px', display: 'inline-flex', gap: '0.5rem', alignItems: 'center' }}>
                          <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>{rep.fileName}</span>
                          <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>({rep.fileSize})</span>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                
                {form.reports.length > 0 && (
                  <div style={{ gridColumn: 'span 2' }}>
                    <button type="button" className="btn btn-secondary" onClick={addReport}>+ Add Another Report</button>
                  </div>
                )}
                
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Additional Notes / Remarks</label>
                  <textarea className="input-field" rows="2" value={form.notes} onChange={e => setForm({...form, notes: e.target.value})} />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
                <button type="button" className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={() => { setDraftId(null); setIsModalOpen(false); setEditingPsdId(null); }}>Cancel</button>
                <SaveDraftButton
                  module="psds"
                  title={form.partyName || selectedMR?.partyName || form.psdNo || 'PSD & TD Report'}
                  payload={{ ...form, receiptId: selectedMR?.id || form.receiptId || '' }}
                  draftId={draftId}
                  sourceId={editingPsdId || ''}
                  onSaved={() => { setDraftId(null); setIsModalOpen(false); }}
                />
                <button type="submit" className="btn btn-primary">Confirm & Save</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default PSD;

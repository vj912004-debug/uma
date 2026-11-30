import React, { useState, useEffect, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { generateDocNumber } from '../utils/numbering';
import { viewPDF } from '../utils/pdfExport';
import DocDownloadButtons from '../components/DocDownloadButtons';
import ExportButton from '../components/ExportButton';
import { Eye, UploadCloud, Trash2, Calendar, CheckCircle } from 'lucide-react';
import SearchableSelect from '../components/SearchableSelect';
import ListFilterBar, { uniqueSortedOptions } from '../components/ListFilterBar';
import StatusTabBar from '../components/StatusTabBar';
import DateField from '../components/DateField';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { newestFirst } from '../utils/dateUtils';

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

const emptyPsdReport = () => ({
  batchNo: '',
  method: 'Dry',
  requirement: '90% < 10M',
  result: '',
  fileName: '',
  fileSize: ''
});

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
    reports.push({
      batchNo: batch.batchNo,
      method: saved?.method || method,
      requirement: saved?.requirement || requirement,
      result: saved?.result || '',
      fileName: saved?.fileName || '',
      fileSize: saved?.fileSize || '',
      ...(saved?.fileData ? { fileData: saved.fileData } : {})
    });
  });

  return reports.length ? reports : [emptyPsdReport()];
};

const PSD = () => {
  const { data, updateData, updateItem, setData, incrementSerial, deleteDraft } = useAppContext();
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
    reports: [emptyPsdReport()],
    notes: ''
  });

  const activeMR = selectedMR;

  useEffect(() => {
    if (!selectedMR || !isModalOpen || editingPsdId) return;
    const psdSerial = data.settings?.serials?.PSD || 1;
    const docNo = generateDocNumber('PSD', psdSerial, new Date(form.date));
    setForm((prev) => (prev.psdNo === docNo ? prev : { ...prev, psdNo: docNo }));
  }, [form.date, selectedMR, isModalOpen, editingPsdId, data.settings?.serials?.PSD]);

  const handleFileUpload = (e, index) => {
    const file = e.target.files[0];
    if (file) {
      setForm(prev => {
        const reps = [...prev.reports];
        reps[index].fileName = file.name;
        reps[index].fileSize = `${(file.size / 1024).toFixed(1)} KB`;
        return { ...prev, reports: reps };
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
    setDraftId(null);
    setSelectedMR(mr);
    setEditingPsdId(existing?.id || null);
    setForm({
      psdNo: existing?.psdNo || '',
      date: existing?.date || new Date().toISOString().split('T')[0],
      reports: reportsFromReceipt(mr, data.parties, existing),
      notes: existing?.notes || ''
    });
    setIsModalOpen(true);
  };

  const deletePSD = (id) => {
    if (window.confirm("Delete this PSD test report?")) {
      deleteItemSoftly('psds', id);
    }
  };

  const openPsdDraft = (draft) => {
    const receiptId = draft.payload?.receiptId || draft.meta?.receiptId;
    const mr = (data.materialReceipts || []).find((item) => String(item.id) === String(receiptId)) || null;
    setSelectedMR(mr);
    setEditingPsdId(draft.sourceId || null);
    setForm((prev) => ({ ...prev, ...(draft.payload || {}) }));
    setDraftId(draft.id);
    setIsModalOpen(true);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!selectedMR?.id) {
      alert('Open this draft from its material receipt before final submission.');
      return;
    }
    const existing = editingPsdId
      ? (data.psds || []).find((item) => item.id === editingPsdId)
      : (data.psds || []).find((item) => !item.isDeleted && item.receiptId === selectedMR.id);
    const reports = (form.reports || []).map((report) => {
      const saved = (existing?.reports || []).find((item) => normText(item.batchNo) === normText(report.batchNo));
      if (!saved) return report;
      return {
        ...saved,
        ...report,
        batchNo: report.batchNo || saved.batchNo,
        result: report.result || saved.result || '',
        fileName: report.fileName || saved.fileName || '',
        fileSize: report.fileSize || saved.fileSize || '',
        fileData: report.fileData || saved.fileData
      };
    });

    const finalDoc = {
      ...form,
      reports,
      receiptId: selectedMR.id,
      partyName: selectedMR.partyName,
      productName: selectedMR.productName,
      uploadedAt: existing?.uploadedAt || new Date().toLocaleString()
    };

    if (existing) {
      updateItem('psds', existing.id, { ...existing, ...finalDoc, id: existing.id });
    } else {
      updateData('psds', { ...finalDoc, id: Date.now().toString() });
      incrementSerial('PSD');
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setIsModalOpen(false);
    setEditingPsdId(null);
  };

  // Find receipts that do not have a PSD generated yet
  const pendingReceipts = newestFirst(data.materialReceipts.filter(mr => 
    !(data.psds || []).some(p => p.receiptId === mr.id)
  ));

  const psdList = newestFirst(data.psds || []);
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
    specResult: (psd.reports || []).map((rep) => `Batch ${rep.batchNo || '-'}: ${rep.requirement || '-'} / ${rep.result || '-'}`).join('; '),
    notes: psd.notes || '',
    fileName: (psd.reports || []).map((rep) => rep.fileName).filter(Boolean).join(', ')
  }));
  const exportColumns = [
    { label: 'PSD No', key: 'psdNo' },
    { label: 'Customer', key: 'partyName' },
    { label: 'Product', key: 'productName' },
    { label: 'Spec vs Result', key: 'specResult' },
    { label: 'Notes', key: 'notes' },
    { label: 'File Name', key: 'fileName' }
  ];

  return (
    <div>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap', marginBottom: '2rem' }}>
        <div>
          <h1 style={{ fontSize: '2rem', fontWeight: 700 }}>PSD Lab Reports</h1>
          <p style={{ color: 'var(--text-muted)' }}>Upload and log Particle Size Distribution (PSD) analysis reports.</p>
        </div>
        <ExportButton data={filteredPSDs} columns={exportColumns} filename="PSD_Reports" title="PSD Lab Reports" groupBy="partyName" docType="PSD" />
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
                  <th style={{ padding: '0.75rem' }}>Sr. No</th>
                  <th style={{ padding: '0.75rem' }}>M.R. Number</th>
                  <th style={{ padding: '0.75rem' }}>Party</th>
                  <th style={{ padding: '0.75rem' }}>Product</th>
                  <th style={{ padding: '0.75rem' }}>Qty (Kg)</th>
                  <th style={{ padding: '0.75rem' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pendingReceipts.length === 0 ? (
                  <tr><td colSpan="6" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>No batches awaiting lab results.</td></tr>
                ) : (
                  pendingReceipts.map((mr, idx) => (
                    <tr key={mr.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.75rem' }}>{idx + 1}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600, color: 'var(--accent-primary)' }}>{mr.receiptNo}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600 }}>{mr.partyName}</td>
                      <td style={{ padding: '0.75rem' }}>{mr.productName}</td>
                      <td style={{ padding: '0.75rem' }}>{mr.totalQty}</td>
                      <td style={{ padding: '0.75rem' }}>
                        <button type="button" className="btn btn-primary" style={{ padding: '0.3rem 0.75rem', fontSize: '0.8rem' }} onClick={() => handleCreate(mr)}>
                          Upload PSD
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
          <h3 style={{ marginBottom: '1.5rem' }}>Uploaded PSD Reports</h3>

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
                          <button onClick={() => viewPDF('PSD', psd)} style={{ background: 'transparent', border: 'none', color: '#3b82f6', cursor: 'pointer' }} title="Preview PDF"><Eye size={16} /></button>
                          <DocDownloadButtons docType="PSD" title="PSD Report" getData={() => psd} size={16} />
                          <button onClick={() => deletePSD(psd.id)} style={{ background: 'transparent', border: 'none', color: 'rgba(239,68,68,0.6)', cursor: 'pointer' }} title="Delete"><Trash2 size={16} /></button>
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
          <div className="premium-card" style={{ width: '650px', maxWidth: '95%', maxHeight: '92vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '1.5rem' }}>Upload PSD Lab Analysis Report</h2>
            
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
                  <label>Customer Party</label>
                  <input type="text" className="input-field" readOnly value={activeMR?.partyName} />
                </div>
                <div>
                  <label>Product Name</label>
                  <input type="text" className="input-field" readOnly value={activeMR?.productName} />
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
                      <SearchableSelect className="input-field" required value={rep.batchNo} onChange={e => {
                        const newReps = [...form.reports];
                        newReps[idx].batchNo = e.target.value;
                        setForm({ ...form, reports: newReps});
                      }}>
                        <option value="">-- Select Batch --</option>
                        {(activeMR?.batches || []).filter(b => !b.isEmptyDrums).map((b, bIdx) => (
                          <option key={bIdx} value={b.batchNo}>{b.batchNo}</option>
                        ))}
                      </SearchableSelect>
                    </div>
                    <div>
                      <label>Method</label>
                      <SearchableSelect className="input-field" value={rep.method} onChange={e => {
                        const newReps = [...form.reports];
                        newReps[idx].method = e.target.value;
                        setForm({ ...form, reports: newReps});
                      }}>
                        <option value="Dry">Dry</option>
                        <option value="Wet">Wet</option>
                        <option value="N/A">N/A</option>
                      </SearchableSelect>
                    </div>
                    <div>
                      <label>PSD Requirement *</label>
                      <input type="text" className="input-field" required value={rep.requirement} onChange={e => {
                        const newReps = [...form.reports];
                        newReps[idx].requirement = e.target.value;
                        setForm({...form, reports: newReps});
                      }} />
                    </div>
                    <div>
                      <label>PSD Result *</label>
                      <input type="text" className="input-field" required value={rep.result} onChange={e => {
                        const newReps = [...form.reports];
                        newReps[idx].result = e.target.value;
                        setForm({...form, reports: newReps});
                      }} />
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
                  title={selectedMR?.partyName || form.psdNo || 'PSD Report'}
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

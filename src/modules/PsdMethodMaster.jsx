import { useMemo, useRef, useState } from 'react';
import {
  FlaskConical,
  Plus,
  Search,
  RotateCw,
  Eye,
  Printer,
  Download,
  Pencil,
  Trash2,
  Upload,
  FileText,
  X,
  Save,
  ArrowLeft
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import DateField from '../components/DateField';
import SearchableSelect from '../components/SearchableSelect';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { formatDate, newestFirst } from '../utils/dateUtils';
import ExportButton from '../components/ExportButton';
import { renderUmaReportTablePdf } from '../utils/umaReportPdf';

export const DEFAULT_PSD_METHODS = [
  { id: 'psd-m-1', name: 'Dry- By Uma Method' },
  { id: 'psd-m-2', name: 'Wet- By Uma Method' },
  { id: 'psd-m-3', name: 'Dry- By Party Method' },
  { id: 'psd-m-4', name: 'Wet- By Party Method' },
  { id: 'psd-m-5', name: 'N/A' }
];

export const getPsdMethodOptions = () => DEFAULT_PSD_METHODS.map((m) => m.name);

const TESTING_INSTRUMENTS = [
  'Malvern Mastersizer 3000',
  'Malvern Mastersizer 2000',
  'Sympatec HELOS',
  'Horiba LA-960',
  'Alpine Air Jet Sieve',
  'Electromagnetic Sieve Shaker',
  'Other'
];

const RECEIVED_THROUGH_OPTIONS = [
  'Email',
  'WhatsApp',
  'Physical Copy',
  'Courier',
  'Email / WhatsApp / Physical Copy'
];

const nextMethodNo = (list = []) => {
  const maxNum = (list || []).reduce((max, item) => {
    const m = String(item?.methodNo || '').match(/(\d+)$/);
    return m ? Math.max(max, parseInt(m[1], 10)) : max;
  }, 0);
  return `PSD/${String(maxNum + 1).padStart(3, '0')}`;
};

const emptyForm = (methodNo = 'PSD/001') => {
  const today = new Date().toISOString().split('T')[0];
  return {
    partyId: '',
    partyName: '',
    productName: '',
    psdRequirement: '',
    methodNo,
    revisionNo: '00',
    testingInstrument: '',
    receivedDate: today,
    effectiveDate: today,
    receivedThrough: '',
    status: 'Active',
    pdfName: '',
    pdfDataUrl: '',
    remarks: ''
  };
};

const openPdfDataUrl = (dataUrl, title = 'PSD Method PDF', autoPrint = false) => {
  if (!dataUrl) {
    alert('No PDF file uploaded for this PSD Method.');
    return;
  }
  const win = window.open('', '_blank');
  if (!win) {
    alert('Popup blocked. Please allow popups to view/print the PDF.');
    return;
  }
  win.document.write(`<!doctype html><html><head><title>${title}</title><style>html,body{margin:0;height:100%;overflow:hidden;}iframe,embed,img{width:100%;height:100%;border:0;object-fit:contain;}</style></head><body><iframe src="${dataUrl}"></iframe></body></html>`);
  win.document.close();
  if (autoPrint) {
    setTimeout(() => {
      try { win.focus(); win.print(); } catch (_) { /* ignore */ }
    }, 500);
  }
};

const downloadPdfDataUrl = (dataUrl, fileName = 'PSD_Method.pdf') => {
  if (!dataUrl) {
    alert('No PDF file uploaded for this PSD Method.');
    return;
  }
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
};

const PsdMethodMaster = () => {
  const { data, updateData, updateItem, deleteItemSoftly, deleteDraft } = useAppContext();
  const fileInputRef = useRef(null);
  const [search, setSearch] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [viewRow, setViewRow] = useState(null);
  const [form, setForm] = useState(() => emptyForm('PSD/001'));

  const rows = useMemo(
    () => newestFirst((data.psdMethodMasters || []).filter((r) => !r.isDeleted)),
    [data.psdMethodMasters]
  );

  const parties = useMemo(
    () => (data.parties || []).filter((p) => !p.isDeleted),
    [data.parties]
  );

  const partyOptions = useMemo(
    () => uniqueSortedOptions([...parties.map((p) => p.name), ...rows.map((r) => r.partyName)]),
    [parties, rows]
  );

  const filterProductOptions = useMemo(
    () => uniqueSortedOptions(rows.map((r) => r.productName)),
    [rows]
  );

  const selectedPartyObj = useMemo(
    () => parties.find((p) => String(p.id) === String(form.partyId) || p.name === form.partyName) || null,
    [parties, form.partyId, form.partyName]
  );

  const partyProductOptions = useMemo(() => {
    const prods = selectedPartyObj?.products || [];
    return uniqueSortedOptions(prods.map((p) => p.name));
  }, [selectedPartyObj]);

  const psdReqOptions = useMemo(() => {
    const fromParty = (selectedPartyObj?.products || [])
      .filter((p) => !form.productName || String(p.name || '').trim().toLowerCase() === String(form.productName || '').trim().toLowerCase())
      .map((p) => p.psdReq);
    const fromGlobal = data.psdRequirements || [];
    return uniqueSortedOptions([...fromParty, ...fromGlobal, 'D90 ≤ 20 µm', 'D90 ≤ 10 µm', 'D90 ≤ 15 µm']);
  }, [selectedPartyObj, form.productName, data.psdRequirements]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (partyFilter && r.partyName !== partyFilter) return false;
      if (productFilter && r.productName !== productFilter) return false;
      if (!q) return true;
      return (
        String(r.partyName || '').toLowerCase().includes(q)
        || String(r.productName || '').toLowerCase().includes(q)
        || String(r.psdRequirement || '').toLowerCase().includes(q)
        || String(r.methodNo || '').toLowerCase().includes(q)
        || String(r.testingInstrument || '').toLowerCase().includes(q)
      );
    });
  }, [rows, search, partyFilter, productFilter]);

  const openCreate = () => {
    setEditing(null);
    setDraftId(null);
    setForm(emptyForm(nextMethodNo(rows)));
    setShowForm(true);
  };

  const openEdit = (row) => {
    setEditing(row);
    setDraftId(null);
    setForm({
      partyId: row.partyId || '',
      partyName: row.partyName || '',
      productName: row.productName || '',
      psdRequirement: row.psdRequirement || '',
      methodNo: row.methodNo || nextMethodNo(rows),
      revisionNo: row.revisionNo || '00',
      testingInstrument: row.testingInstrument || '',
      receivedDate: row.receivedDate || '',
      effectiveDate: row.effectiveDate || '',
      receivedThrough: row.receivedThrough || '',
      status: row.status || 'Active',
      pdfName: row.pdfName || '',
      pdfDataUrl: row.pdfDataUrl || '',
      remarks: row.remarks || ''
    });
    setShowForm(true);
  };

  const handlePartyChange = (e) => {
    const val = e.target.value;
    const match = parties.find((p) => p.name === val);
    setForm((prev) => ({
      ...prev,
      partyId: match?.id || '',
      partyName: val,
      productName: match ? '' : prev.productName
    }));
  };

  const handleProductChange = (e) => {
    const val = e.target.value;
    const prodMatch = (selectedPartyObj?.products || []).find(
      (p) => String(p.name || '').trim().toLowerCase() === String(val || '').trim().toLowerCase()
    );
    setForm((prev) => ({
      ...prev,
      productName: val,
      psdRequirement: prodMatch?.psdReq || prev.psdRequirement
    }));
  };

  const handlePdfSelect = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setForm((prev) => ({
        ...prev,
        pdfName: file.name,
        pdfDataUrl: typeof reader.result === 'string' ? reader.result : ''
      }));
    };
    reader.readAsDataURL(file);
  };

  const handleSave = (e) => {
    e.preventDefault();
    if (!form.partyName.trim()) {
      alert('Party Name is required.');
      return;
    }
    if (!form.productName.trim()) {
      alert('Product Name is required.');
      return;
    }
    if (!form.psdRequirement.trim()) {
      alert('PSD Requirement is required.');
      return;
    }
    if (!form.pdfName && !form.pdfDataUrl) {
      alert('Please upload Customer PSD Method PDF.');
      return;
    }

    const payload = {
      ...form,
      partyName: form.partyName.trim(),
      productName: form.productName.trim(),
      psdRequirement: form.psdRequirement.trim(),
      methodNo: form.methodNo.trim() || nextMethodNo(rows),
      revisionNo: String(form.revisionNo || '00').trim()
    };

    if (editing) {
      updateItem('psdMethodMasters', editing.id, { ...editing, ...payload });
    } else {
      updateData('psdMethodMasters', { ...payload, id: `psd-mm-${Date.now()}` });
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setShowForm(false);
    setEditing(null);
  };

  const handleDelete = (row) => {
    if (window.confirm(`Delete PSD Method "${row.methodNo} — ${row.partyName} (${row.productName})"?`)) {
      deleteItemSoftly('psdMethodMasters', row.id);
    }
  };

  const exportRows = filtered.map((r, idx) => ({
    srNo: idx + 1,
    partyName: r.partyName,
    productName: r.productName,
    psdRequirement: r.psdRequirement,
    methodNo: r.methodNo,
    revisionNo: r.revisionNo || '00',
    testingInstrument: r.testingInstrument || '—',
    receivedDate: formatDate(r.receivedDate) || '—',
    effectiveDate: formatDate(r.effectiveDate) || '—',
    status: r.status || 'Active'
  }));

  const exportColumns = [
    { label: 'Sr. No.', key: 'srNo' },
    { label: 'Party Name', key: 'partyName' },
    { label: 'Product', key: 'productName' },
    { label: 'PSD Requirement', key: 'psdRequirement' },
    { label: 'Method No.', key: 'methodNo' },
    { label: 'Rev.', key: 'revisionNo' },
    { label: 'Testing Instrument', key: 'testingInstrument' },
    { label: 'Received Date', key: 'receivedDate' },
    { label: 'Effective Date', key: 'effectiveDate' },
    { label: 'Status', key: 'status' }
  ];

  return (
    <div className="eway-page">
      <header className="eway-header no-print">
        <div>
          <h1 className="eway-header-title">
            <FlaskConical size={22} /> PSD Method Master
          </h1>
          <p className="eway-header-sub">
            Manage customer-specific particle size testing methods and revisions.
          </p>
        </div>
        <div className="eway-header-actions">
          <ExportButton
            data={exportRows}
            columns={exportColumns}
            filename="PSD_Method_Master"
            title="PSD Method Master"
            onPdf={() => renderUmaReportTablePdf({
              title: 'PSD Method Master',
              columns: exportColumns,
              rows: exportRows,
              companyProfile: data.companyProfile,
              orientation: 'landscape'
            })}
          />
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={15} /> Add PSD Method
          </button>
        </div>
      </header>

      <DraftTray
        module="psdMethodMasters"
        onOpen={(draft) => {
          const payload = draft.payload || {};
          const source = draft.sourceId
            ? rows.find((r) => String(r.id) === String(draft.sourceId))
            : null;
          setEditing(source || null);
          setForm({ ...emptyForm(nextMethodNo(rows)), ...payload });
          setDraftId(draft.id);
          setShowForm(true);
        }}
      />

      <div className="premium-card no-print" style={{ padding: '0.85rem 1rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 1.5fr) minmax(170px, 1fr) minmax(170px, 1fr) auto', gap: '0.75rem', alignItems: 'center' }}>
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              type="text"
              className="input-field"
              style={{ paddingLeft: '2rem' }}
              placeholder="Search party, product or method..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <SearchableSelect
            className="input-field"
            allowCustom={false}
            remember={false}
            value={partyFilter}
            onChange={(e) => setPartyFilter(e.target.value)}
          >
            <option value="">All Parties</option>
            {partyOptions.map((p) => <option key={p} value={p}>{p}</option>)}
          </SearchableSelect>
          <SearchableSelect
            className="input-field"
            allowCustom={false}
            remember={false}
            value={productFilter}
            onChange={(e) => setProductFilter(e.target.value)}
          >
            <option value="">All Products</option>
            {filterProductOptions.map((p) => <option key={p} value={p}>{p}</option>)}
          </SearchableSelect>
          <button
            type="button"
            className="btn"
            onClick={() => { setSearch(''); setPartyFilter(''); setProductFilter(''); }}
          >
            <RotateCw size={14} /> Reset
          </button>
        </div>
      </div>

      <div className="premium-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th>Party Name</th>
                <th>Product</th>
                <th>PSD Requirement</th>
                <th>Method No.</th>
                <th style={{ textAlign: 'center', width: 80 }}>Rev.</th>
                <th style={{ textAlign: 'center', width: 110 }}>Status</th>
                <th className="no-print" style={{ textAlign: 'center', width: 185 }}>Uploaded PSD</th>
                <th className="no-print" style={{ textAlign: 'center', width: 190 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>
                    No PSD Methods added yet. Click <strong>+ Add PSD Method</strong> to upload a customer-specific PSD testing method.
                  </td>
                </tr>
              ) : filtered.map((row) => (
                <tr key={row.id}>
                  <td style={{ fontWeight: 600 }}>{row.partyName}</td>
                  <td>{row.productName}</td>
                  <td style={{ fontWeight: 600, color: '#5b1c85' }}>{row.psdRequirement}</td>
                  <td style={{ fontWeight: 700 }}>{row.methodNo}</td>
                  <td style={{ textAlign: 'center', fontWeight: 600 }}>{row.revisionNo || '00'}</td>
                  <td style={{ textAlign: 'center' }}>
                    <span
                      style={{
                        color: row.status === 'Active' ? '#15803d' : '#b45309',
                        fontWeight: 700,
                        fontSize: '0.82rem'
                      }}
                    >
                      {row.status || 'Active'}
                    </span>
                  </td>
                  <td className="no-print" style={{ textAlign: 'center' }}>
                    {row.pdfDataUrl ? (
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: '0.32rem 0.65rem', fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                        title={row.pdfName || 'Download Uploaded PSD'}
                        onClick={() => downloadPdfDataUrl(row.pdfDataUrl, row.pdfName || `${row.methodNo || 'PSD_Method'}.pdf`)}
                      >
                        <Download size={13} /> Uploaded PSD Download
                      </button>
                    ) : (
                      <span style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>No File</span>
                    )}
                  </td>
                  <td className="no-print" style={{ textAlign: 'center' }}>
                    <div className="eway-row-actions">
                      <button
                        type="button"
                        className="eway-action-btn"
                        title="View PSD Method"
                        onClick={() => (row.pdfDataUrl ? openPdfDataUrl(row.pdfDataUrl, `${row.methodNo} - ${row.productName}`) : setViewRow(row))}
                      >
                        <Eye size={14} />
                      </button>
                      <button
                        type="button"
                        className="eway-action-btn"
                        title="Print PSD Method PDF"
                        onClick={() => openPdfDataUrl(row.pdfDataUrl, `${row.methodNo} - ${row.productName}`, true)}
                      >
                        <Printer size={14} />
                      </button>
                      <button
                        type="button"
                        className="eway-action-btn is-pdf"
                        title="Download PDF"
                        onClick={() => downloadPdfDataUrl(row.pdfDataUrl, row.pdfName || `${row.methodNo || 'PSD_Method'}.pdf`)}
                      >
                        <Download size={14} />
                      </button>
                      <button
                        type="button"
                        className="eway-action-btn"
                        title="Edit PSD Method"
                        onClick={() => openEdit(row)}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        className="eway-action-btn is-delete"
                        title="Delete PSD Method"
                        onClick={() => handleDelete(row)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {showForm && (
        <div className="page-form-overlay no-print">
          <div className="erp-form-shell">
            <div className="erp-form-topbar">
              <div className="erp-form-topbar-left">
                <button type="button" className="erp-back-btn" onClick={() => { setShowForm(false); setDraftId(null); }}>
                  <ArrowLeft size={14} /> Back
                </button>
                <h2 className="erp-form-title">{editing ? 'Edit PSD Method' : 'Add New PSD Method'}</h2>
              </div>
              <div className="erp-doc-badge">
                <span>Method No. :</span>
                <span className="erp-doc-value">{form.methodNo || '—'}</span>
              </div>
            </div>

            <form onSubmit={handleSave}>
              <div className="erp-section-card">
                <div className="erp-grid-2" style={{ gap: '0.85rem' }}>
                  <div className="erp-field">
                    <label>Party Name *</label>
                    <SearchableSelect
                      className="input-field"
                      required
                      allowCustom
                      remember={false}
                      placeholder="Select Party"
                      value={form.partyName}
                      onChange={handlePartyChange}
                    >
                      <option value="">Select Party</option>
                      {partyOptions.map((p) => <option key={p} value={p}>{p}</option>)}
                    </SearchableSelect>
                  </div>

                  <div className="erp-field">
                    <label>Product Name *</label>
                    <SearchableSelect
                      className="input-field"
                      required
                      allowCustom
                      remember={false}
                      placeholder="Select Product"
                      value={form.productName}
                      onChange={handleProductChange}
                    >
                      <option value="">Select Product</option>
                      {partyProductOptions.map((p) => <option key={p} value={p}>{p}</option>)}
                    </SearchableSelect>
                  </div>

                  <div className="erp-field">
                    <label>PSD Requirement *</label>
                    <SearchableSelect
                      className="input-field"
                      required
                      allowCustom
                      remember={false}
                      placeholder="e.g. D90 ≤ 20 µm"
                      value={form.psdRequirement}
                      onChange={(e) => setForm((p) => ({ ...p, psdRequirement: e.target.value }))}
                    >
                      <option value="">Select or type PSD Requirement</option>
                      {psdReqOptions.map((r) => <option key={r} value={r}>{r}</option>)}
                    </SearchableSelect>
                  </div>

                  <div className="erp-field">
                    <label>Method Reference No.</label>
                    <input
                      type="text"
                      className="input-field"
                      placeholder="PSD/001"
                      value={form.methodNo}
                      onChange={(e) => setForm((p) => ({ ...p, methodNo: e.target.value }))}
                    />
                  </div>

                  <div className="erp-field">
                    <label>Revision No.</label>
                    <input
                      type="text"
                      className="input-field"
                      placeholder="00"
                      value={form.revisionNo}
                      onChange={(e) => setForm((p) => ({ ...p, revisionNo: e.target.value }))}
                    />
                  </div>

                  <div className="erp-field">
                    <label>Testing Instrument</label>
                    <SearchableSelect
                      className="input-field"
                      allowCustom
                      remember={false}
                      placeholder="Select Instrument"
                      value={form.testingInstrument}
                      onChange={(e) => setForm((p) => ({ ...p, testingInstrument: e.target.value }))}
                    >
                      <option value="">Select Instrument</option>
                      {TESTING_INSTRUMENTS.map((ins) => <option key={ins} value={ins}>{ins}</option>)}
                    </SearchableSelect>
                  </div>

                  <div className="erp-field">
                    <label>Received Date</label>
                    <DateField
                      className="input-field"
                      value={form.receivedDate}
                      onChange={(e) => setForm((p) => ({ ...p, receivedDate: e.target.value }))}
                    />
                  </div>

                  <div className="erp-field">
                    <label>Effective Date</label>
                    <DateField
                      className="input-field"
                      value={form.effectiveDate}
                      onChange={(e) => setForm((p) => ({ ...p, effectiveDate: e.target.value }))}
                    />
                  </div>

                  <div className="erp-field">
                    <label>Received Through</label>
                    <SearchableSelect
                      className="input-field"
                      allowCustom
                      remember={false}
                      placeholder="Email / WhatsApp / Physical Copy"
                      value={form.receivedThrough}
                      onChange={(e) => setForm((p) => ({ ...p, receivedThrough: e.target.value }))}
                    >
                      <option value="">Email / WhatsApp / Physical Copy</option>
                      {RECEIVED_THROUGH_OPTIONS.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                    </SearchableSelect>
                  </div>

                  <div className="erp-field">
                    <label>Status</label>
                    <select
                      className="input-field"
                      value={form.status}
                      onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}
                    >
                      <option value="Active">Active</option>
                      <option value="Inactive">Inactive</option>
                      <option value="Superseded">Superseded</option>
                    </select>
                  </div>
                </div>

                <div className="erp-field" style={{ marginTop: '0.9rem' }}>
                  <label>Upload Customer PSD Method *</label>
                  <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const file = e.dataTransfer?.files?.[0];
                      if (file) handlePdfSelect(file);
                    }}
                    style={{
                      border: '1.5px dashed #cbd5e1',
                      borderRadius: 10,
                      padding: '1.35rem 1rem',
                      textAlign: 'center',
                      background: '#f8fafc'
                    }}
                  >
                    <Upload size={26} color="#5b1c85" style={{ marginBottom: '0.35rem' }} />
                    <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#1e293b' }}>Upload PSD Method PDF</div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', margin: '0.2rem 0 0.65rem' }}>
                      Browse file or drag and drop PDF here
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,application/pdf,image/*"
                      style={{ display: 'none' }}
                      onChange={(e) => handlePdfSelect(e.target.files?.[0])}
                    />
                    <button
                      type="button"
                      className="btn"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Choose File
                    </button>
                  </div>

                  {form.pdfName && (
                    <div
                      style={{
                        marginTop: '0.6rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '0.55rem 0.75rem',
                        borderRadius: 8,
                        border: '1px solid #e2e8f0',
                        background: '#ffffff'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                        <FileText size={18} color="#dc2626" />
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '0.82rem', color: '#1e293b' }}>{form.pdfName}</div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Uploaded customer PSD method document</div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '0.4rem' }}>
                        <button
                          type="button"
                          className="eway-action-btn"
                          title="Preview PDF"
                          onClick={() => openPdfDataUrl(form.pdfDataUrl, form.pdfName)}
                        >
                          <Eye size={14} />
                        </button>
                        <button
                          type="button"
                          className="eway-action-btn is-delete"
                          title="Remove PDF"
                          onClick={() => setForm((p) => ({ ...p, pdfName: '', pdfDataUrl: '' }))}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="erp-field" style={{ marginTop: '0.85rem' }}>
                  <label>Special Instructions / Remarks</label>
                  <textarea
                    className="input-field"
                    rows={2}
                    placeholder="Enter customer-specific testing instructions, if any..."
                    value={form.remarks}
                    onChange={(e) => setForm((p) => ({ ...p, remarks: e.target.value }))}
                  />
                </div>
              </div>

              <div className="erp-form-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.55rem' }}>
                <button type="button" className="btn" onClick={() => { setShowForm(false); setDraftId(null); }}>
                  Cancel
                </button>
                <SaveDraftButton
                  module="psdMethodMasters"
                  title={`${form.methodNo || 'PSD'} — ${form.partyName || 'Draft'}`}
                  payload={form}
                  draftId={draftId}
                  sourceId={editing?.id || ''}
                  onSaved={() => { setShowForm(false); setDraftId(null); }}
                />
                <button type="submit" className="btn btn-primary">
                  <Save size={14} /> Save PSD Method
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {viewRow && (
        <div
          onClick={() => setViewRow(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            zIndex: 9999
          }}
        >
          <div className="premium-card" style={{ width: 520, maxWidth: '95%' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
              <h3 style={{ margin: 0, color: 'var(--brand-purple)' }}>{viewRow.methodNo} — Rev. {viewRow.revisionNo || '00'}</h3>
              <button type="button" className="btn" onClick={() => setViewRow(null)}><X size={15} /></button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem', fontSize: '0.84rem' }}>
              <div><strong>Party:</strong> {viewRow.partyName}</div>
              <div><strong>Product:</strong> {viewRow.productName}</div>
              <div><strong>PSD Requirement:</strong> {viewRow.psdRequirement}</div>
              <div><strong>Instrument:</strong> {viewRow.testingInstrument || '—'}</div>
              <div><strong>Received Date:</strong> {formatDate(viewRow.receivedDate) || '—'}</div>
              <div><strong>Effective Date:</strong> {formatDate(viewRow.effectiveDate) || '—'}</div>
              <div><strong>Received Through:</strong> {viewRow.receivedThrough || '—'}</div>
              <div><strong>Status:</strong> {viewRow.status || 'Active'}</div>
              <div style={{ gridColumn: 'span 2' }}><strong>Remarks:</strong> {viewRow.remarks || '—'}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PsdMethodMaster;

import { formatMoney } from '../utils/numberFormat';
import { MoneyDecimalInput } from '../components/QtyDecimalInput';
import React, { useMemo, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import { Plus, CreditCard, ArrowLeft, Users, Hourglass, CheckCircle2, IndianRupee, Search, RotateCw, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, FileText, FileSpreadsheet } from 'lucide-react';
import ExportButton from '../components/ExportButton';
import { downloadDocumentPdf, downloadDocumentWord } from '../utils/documentFileExport';
import { formatDate, newestFirst } from '../utils/dateUtils';
import { getReceiptOutstanding, getPartyOutstandingByFY, collectPartyDueEntities, hasSheetOverride, samePartyRef } from '../utils/paymentTotals';
import { getCurrentFYKey } from '../utils/financialYear';
import { useNavigate } from 'react-router-dom';
import SearchableSelect from '../components/SearchableSelect';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import DateField from '../components/DateField';

const PartyDue = () => {
  const { data, updateData, updateItem } = useAppContext();
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [statusTab, setStatusTab] = useState('all');
  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [columnFilters, setColumnFilters] = useState({});
  const fyKeys = useMemo(() => [getCurrentFYKey()], []);
  const currentFY = useMemo(() => getCurrentFYKey(), []);

  // Payment Form State
  const [paymentForm, setPaymentForm] = useState({
    partyId: '',
    receiptId: '',
    amount: '',
    tds: '',
    date: new Date().toISOString().split('T')[0],
    chequeNo: '',
    bankName: '',
    notes: 'Cheque received against outstanding dues.'
  });

  const selectedPartyReceipts = data.materialReceipts.filter(mr => 
    mr.partyId === paymentForm.partyId && 
    (data.invoices || []).some(inv => inv.receiptId === mr.id && inv.invoiceNo?.includes('/IN/'))
  );

  const recordPayment = (e) => {
    e.preventDefault();
    if (!paymentForm.partyId || !paymentForm.receiptId || !paymentForm.amount) {
      alert("Please enter all required fields.");
      return;
    }

    const party = data.parties.find(p => p.id === paymentForm.partyId);

    const newPayment = {
      ...paymentForm,
      id: Date.now().toString(),
      amount: parseFloat(paymentForm.amount) || 0,
      tds: parseFloat(paymentForm.tds) || 0
    };

    updateData('payments', newPayment);

    if (party?.dueOverrides && Object.keys(party.dueOverrides).length > 0) {
      updateItem('parties', party.id, { ...party, dueOverrides: {} });
    }

    setIsModalOpen(false);
    setPaymentForm({
      partyId: '',
      receiptId: '',
      amount: '',
      tds: '',
      date: new Date().toISOString().split('T')[0],
      chequeNo: '',
      bankName: '',
      notes: 'Cheque received against outstanding dues.'
    });
  };

  const parseDue = (value) => {
    const n = parseFloat(String(value ?? '').replace(/[₹,\s]/g, ''));
    return Number.isFinite(n) ? n : 0;
  };

  const handleDueChange = (partyId, partyName, fy, value, commitEmpty = false) => {
    const party = (data.parties || []).find((p) => !p.isDeleted && (
      String(p.id) === String(partyId) || samePartyRef(p, partyId, partyName)
    ));
    if (!party) return;
    const dueOverrides = { ...(party.dueOverrides || {}) };
    if (commitEmpty && String(value).trim() === '') delete dueOverrides[fy];
    else dueOverrides[fy] = value;
    updateItem('parties', party.id, { ...party, dueOverrides });
  };

  // Outstanding follows the Processing Sheet, unless this year was typed here.
  const partyRows = newestFirst(collectPartyDueEntities(data)).map((party) => {
    const master = (data.parties || []).find((p) => !p.isDeleted && (
      String(p.id) === String(party.id) || samePartyRef(p, party.id, party.name)
    ));
    const invoiceDuesByFY = getPartyOutstandingByFY(data, party, fyKeys, currentFY);
    const overrides = master?.dueOverrides || {};
    const finals = {};
    fyKeys.forEach((fy) => {
      const raw = overrides[fy];
      finals[fy] = raw !== undefined && String(raw).trim() !== ''
        ? parseDue(raw)
        : (invoiceDuesByFY[fy] || 0);
    });
    const totalDue = fyKeys.reduce((sum, fy) => sum + (finals[fy] || 0), 0);

    return {
      id: party.id,
      name: party.name,
      editable: Boolean(master),
      overrides,
      ...finals,
      totalDue
    };
  });

  const partyOptions = useMemo(() => uniqueSortedOptions(partyRows.map((p) => p.name)), [partyRows]);
  const isPartyPending = (p) => (parseFloat(p.totalDue) || 0) > 0.01;
  const pendingCount = partyRows.filter(isPartyPending).length;
  const completedCount = partyRows.filter((p) => !isPartyPending(p)).length;
  const filteredDues = partyRows.filter(p => {
    if (statusTab === 'pending' && !isPartyPending(p)) return false;
    if (statusTab === 'completed' && isPartyPending(p)) return false;
    if (partyFilter && (p.name || '') !== partyFilter) return false;
    const s = searchTerm.toLowerCase();
    const matchesSearch = !searchTerm || p.name.toLowerCase().includes(s);

    let matchesColumnFilters = true;
    for (const [key, filterVal] of Object.entries(columnFilters)) {
      if (filterVal) {
        const rowVal = String(p[key] || '').toLowerCase();
        if (!rowVal.includes(filterVal.toLowerCase())) {
          matchesColumnFilters = false;
          break;
        }
      }
    }

    return matchesSearch && matchesColumnFilters;
  });

  const tableCols = [
    { key: 'name', label: 'Party Name' },
    ...fyKeys.map((fy) => ({ key: fy, label: `Dues FY ${fy}` })),
    { key: 'totalDue', label: 'Total Outstanding Dues' }
  ];

  const renderAmount = (value, isTotal = false) => {
    const n = parseFloat(value || 0) || 0;
    return (
      <span style={{ fontWeight: isTotal ? 700 : (n > 0 ? 600 : 400), fontVariantNumeric: 'tabular-nums' }}>
        ₹{formatMoney(n)}
      </span>
    );
  };

  const totalOutstandingAmt = partyRows.reduce((s, p) => s + (parseFloat(p.totalDue) || 0), 0);
  const pdTotalPages = Math.max(1, Math.ceil(filteredDues.length / pageSize));
  const pdSafePage = Math.min(currentPage, pdTotalPages);
  const pdPaged = filteredDues.slice((pdSafePage - 1) * pageSize, pdSafePage * pageSize);

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Party Wise Outstanding</h1>
          <p className="eway-header-sub">Type a year amount to set a party’s due or clear the cell to restore Processing Sheet outstanding.</p>
        </div>
        <div className="eway-header-actions">
          <ExportButton data={filteredDues} columns={tableCols} filename="Party_Outstanding_Dues" title="Party Wise Outstanding" />
          <button type="button" className="btn btn-export-pdf" onClick={() => downloadDocumentPdf({ rows: filteredDues, columns: tableCols, filename: 'Party_Outstanding_Dues', title: 'Party Wise Outstanding' })}>
            <FileText size={15} /> Export PDF
          </button>
          <button type="button" className="btn btn-export-word" onClick={() => downloadDocumentWord({ rows: filteredDues, columns: tableCols, filename: 'Party_Outstanding_Dues', title: 'Party Wise Outstanding' })}>
            <FileSpreadsheet size={15} /> Export Word
          </button>
          <button type="button" className="btn bpr-create-pill-btn" onClick={() => setIsModalOpen(true)}>
            <Plus size={15} /> Record Cheque Payment
          </button>
        </div>
      </header>

      <div className="eway-kpi-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
        <button type="button" className={`eway-kpi-card tone-total ${statusTab === 'all' ? 'is-active' : ''}`} onClick={() => { setStatusTab('all'); setCurrentPage(1); }}>
          <span className="eway-kpi-icon"><Users size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Parties</span>
            <span className="eway-kpi-value">{partyRows.length}</span>
          </span>
        </button>
        <button type="button" className={`eway-kpi-card tone-pending ${statusTab === 'pending' ? 'is-active' : ''}`} onClick={() => { setStatusTab('pending'); setCurrentPage(1); }}>
          <span className="eway-kpi-icon"><Hourglass size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Dues Pending</span>
            <span className="eway-kpi-value">{pendingCount}</span>
          </span>
        </button>
        <button type="button" className={`eway-kpi-card tone-generated ${statusTab === 'completed' ? 'is-active' : ''}`} onClick={() => { setStatusTab('completed'); setCurrentPage(1); }}>
          <span className="eway-kpi-icon"><CheckCircle2 size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Settled / Zero</span>
            <span className="eway-kpi-value">{completedCount}</span>
          </span>
        </button>
        <div className="eway-kpi-card tone-ti" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><IndianRupee size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Outstanding</span>
            <span className="eway-kpi-value">₹ {formatMoney(totalOutstandingAmt, { grouped: true })}</span>
          </span>
        </div>
      </div>

      <div className="eway-filter-bar">
        <div className="eway-search-input-wrap">
          <Search size={16} className="eway-search-icon" />
          <input
            type="text"
            className="input-field eway-search-input"
            placeholder="Search customer outstanding ledger..."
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
        <div className="eway-filter-actions">
          <button type="button" className="btn btn-primary eway-search-btn" onClick={() => setCurrentPage(1)}>
            <Search size={14} /> Search
          </button>
          <button type="button" className="eway-reset-btn" title="Reset filters" onClick={() => { setSearchTerm(''); setPartyFilter(''); setColumnFilters({}); setStatusTab('all'); setCurrentPage(1); }}>
            <RotateCw size={15} />
          </button>
        </div>
      </div>

      <div className="pi-tabs">
        <button type="button" className={`pi-tab ${statusTab === 'all' ? 'is-active' : ''}`} onClick={() => { setStatusTab('all'); setCurrentPage(1); }}>All ({partyRows.length})</button>
        <button type="button" className={`pi-tab ${statusTab === 'pending' ? 'is-active' : ''}`} onClick={() => { setStatusTab('pending'); setCurrentPage(1); }}>Due Pending ({pendingCount})</button>
        <button type="button" className={`pi-tab ${statusTab === 'completed' ? 'is-active' : ''}`} onClick={() => { setStatusTab('completed'); setCurrentPage(1); }}>Settled ({completedCount})</button>
      </div>

      <div className="eway-table-card">
        <h3 className="eway-table-title">Party Wise Outstanding Ledger</h3>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th style={{ width: '52px', textAlign: 'center' }}>Sr. No.</th>
                {tableCols.map(col => (
                  <th key={col.key} style={{ textAlign: col.key === 'name' ? 'left' : 'right' }}>
                    {col.label}
                  </th>
                ))}
              </tr>
              <tr style={{ background: '#f5f3ff' }}>
                <th style={{ padding: '0.35rem 0.6rem', background: '#f5f3ff', color: '#4c1d95' }} />
                {tableCols.map(col => (
                  <th key={`filter-${col.key}`} style={{ padding: '0.35rem 0.6rem', background: '#f5f3ff', textAlign: col.key === 'name' ? 'left' : 'right' }}>
                    <input
                      type="text"
                      placeholder="Filter..."
                      value={columnFilters[col.key] || ''}
                      onChange={e => { setColumnFilters({...columnFilters, [col.key]: e.target.value}); setCurrentPage(1); }}
                      style={{ width: col.key === 'name' ? '100%' : '135px', marginLeft: col.key === 'name' ? 0 : 'auto', display: 'block', fontSize: '0.75rem', padding: '0.24rem 0.45rem', textAlign: col.key === 'name' ? 'left' : 'right', background: '#ffffff', border: '1px solid #ddd6fe', color: '#111827', borderRadius: '6px' }}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pdPaged.length === 0 ? (
                <tr>
                  <td colSpan={tableCols.length + 1} style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>No outstanding party balances.</td>
                </tr>
              ) : (
                pdPaged.map((party, idx) => (
                  <tr key={party.id}>
                    <td style={{ textAlign: 'center', fontWeight: 600 }}>{(pdSafePage - 1) * pageSize + idx + 1}</td>
                    <td className="eway-wrap-cell" style={{ fontWeight: 600 }}>
                      <button
                        type="button"
                        className="eway-doc-link"
                        onClick={() => navigate('/processing-sheet', { state: { partyName: party.name } })}
                        title={`View ${party.name} in Processing Sheet`}
                      >
                        {party.name}
                      </button>
                    </td>
                    {fyKeys.map((fy) => (
                      <td
                        key={fy}
                        style={{
                          textAlign: 'right',
                          fontVariantNumeric: 'tabular-nums',
                          color: party[fy] > 0 ? '#dc2626' : 'var(--text-muted)',
                          fontWeight: party[fy] > 0 ? 600 : 400
                        }}
                      >
                        {party.editable ? (
                          <MoneyDecimalInput
                            allowEmpty
                            aria-label={`Due FY ${fy} for ${party.name}`}
                            value={Object.prototype.hasOwnProperty.call(party.overrides || {}, fy) ? party.overrides[fy] : party[fy]}
                            onChange={(v) => {
                              if (v === '' ) handleDueChange(party.id, party.name, fy, '', true);
                              else handleDueChange(party.id, party.name, fy, formatMoney(v) || v);
                            }}
                            style={{
                              width: '120px',
                              marginLeft: 'auto',
                              display: 'block',
                              textAlign: 'right',
                              background: 'transparent',
                              border: '1px solid #e5e7eb',
                              color: 'inherit',
                              fontWeight: 'inherit',
                              fontSize: 'inherit',
                              fontFamily: 'inherit',
                              padding: '3px 6px',
                              borderRadius: '6px'
                            }}
                          />
                        ) : renderAmount(party[fy])}
                      </td>
                    ))}
                    <td style={{ textAlign: 'right', color: party.totalDue > 0 ? '#dc2626' : '#16a34a', fontWeight: 700, fontSize: '0.92rem' }}>
                      {renderAmount(party.totalDue, true)}
                    </td>
                  </tr>
                ))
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
            <button type="button" className="eway-page-btn" disabled={pdSafePage <= 1} onClick={() => setCurrentPage(1)}><ChevronsLeft size={14} /></button>
            <button type="button" className="eway-page-btn" disabled={pdSafePage <= 1} onClick={() => setCurrentPage(pdSafePage - 1)}><ChevronLeft size={14} /></button>
            {Array.from({ length: pdTotalPages }, (_, i) => i + 1)
              .filter((p) => Math.abs(p - pdSafePage) <= 2)
              .map((p) => (
                <button key={p} type="button" className={`eway-page-btn ${p === pdSafePage ? 'is-active' : ''}`} onClick={() => setCurrentPage(p)}>{p}</button>
              ))}
            <button type="button" className="eway-page-btn" disabled={pdSafePage >= pdTotalPages} onClick={() => setCurrentPage(pdSafePage + 1)}><ChevronRight size={14} /></button>
            <button type="button" className="eway-page-btn" disabled={pdSafePage >= pdTotalPages} onClick={() => setCurrentPage(pdTotalPages)}><ChevronsRight size={14} /></button>
          </div>
        </div>
      </div>

      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="erp-form-shell">
            <div className="erp-form-topbar">
              <div className="erp-form-topbar-left">
                <button type="button" className="erp-back-btn" onClick={() => setIsModalOpen(false)}>
                  <ArrowLeft size={14} /> Back
                </button>
                <h2 className="erp-form-title">Record Cheque Payment Receipt</h2>
              </div>
            </div>
            <form onSubmit={recordPayment}>
              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <CreditCard size={14} /> 1. Party &amp; Payment Reconciliation Details
                  </span>
                </div>
                <div className="erp-grid-3">
                  <div className="erp-field">
                    <label>Select Party Customer *</label>
                    <SearchableSelect
                      className="input-field"
                      required
                      value={paymentForm.partyId}
                      onChange={e => setPaymentForm({...paymentForm, partyId: e.target.value, receiptId: ''})}
                    >
                      <option value="">Choose Party</option>
                      {data.parties.map(p => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </SearchableSelect>
                  </div>
                  <div className="erp-field" style={{ gridColumn: 'span 2' }}>
                    <label>Select Invoiced Material Receipt *</label>
                    <SearchableSelect
                      className="input-field"
                      required
                      disabled={!paymentForm.partyId}
                      value={paymentForm.receiptId}
                      onChange={e => setPaymentForm({...paymentForm, receiptId: e.target.value})}
                    >
                      <option value="">Choose Invoiced Batch</option>
                      {selectedPartyReceipts.map(mr => {
                        const ti = (data.invoices || []).find(inv => inv.receiptId === mr.id && inv.invoiceNo?.includes('/IN/'));
                        const due = getReceiptOutstanding(mr, ti, data.payments);
                        return (
                          <option key={mr.id} value={mr.id}>
                            {mr.receiptNo} - {mr.productName} ({formatDate(mr.date)}) - Balance Due: ₹{formatMoney(due)}
                          </option>
                        );
                      })}
                    </SearchableSelect>
                  </div>
                  <div className="erp-field">
                    <label>Payment Date *</label>
                    <DateField className="input-field" required value={paymentForm.date} onChange={e => setPaymentForm({...paymentForm, date: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Cheque Amount Received (₹) *</label>
                    <MoneyDecimalInput required placeholder="0.00" value={paymentForm.amount} onChange={(v) => setPaymentForm({ ...paymentForm, amount: v })} />
                  </div>
                  <div className="erp-field">
                    <label>TDS (₹)</label>
                    <MoneyDecimalInput placeholder="0.00" value={paymentForm.tds} onChange={(v) => setPaymentForm({ ...paymentForm, tds: v })} />
                  </div>
                  <div className="erp-field">
                    <label>Cheque / DD Number</label>
                    <input type="text" className="input-field" placeholder="e.g. 091823" value={paymentForm.chequeNo} onChange={e => setPaymentForm({...paymentForm, chequeNo: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Drawer Bank Name</label>
                    <input type="text" className="input-field" placeholder="e.g. HDFC Bank" value={paymentForm.bankName} onChange={e => setPaymentForm({...paymentForm, bankName: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Reconciliation Notes</label>
                    <input type="text" className="input-field" value={paymentForm.notes} onChange={e => setPaymentForm({...paymentForm, notes: e.target.value})} />
                  </div>
                </div>
              </div>
              <div className="erp-form-actions">
                <button type="button" className="btn" onClick={() => setIsModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn erp-primary-btn">Reconcile Dues</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default PartyDue;

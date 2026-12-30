import { formatMoney, formatQty } from '../utils/numberFormat';
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2, Download, Edit2, Eye, FileText, History, Hourglass,
  List, Plus, Receipt, RotateCcw, Search, Send, ShieldCheck, Trash2, Users, Wallet
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import SearchableSelect from '../components/SearchableSelect';
import DateField from '../components/DateField';
import DocCreationLogModal from '../components/DocCreationLogModal';
import {
  buildMonthlySummaryStatement,
  challansForSummary,
  downloadMonthlySummaryPdf,
  listMonthlySummaryBatches,
  summaryDateText
} from '../utils/monthlySummaryPdf';
import { formatGstPercent } from '../utils/taxInvoiceLayout';
import { formatDate, newestFirst } from '../utils/dateUtils';
import { keepStaffWindow } from '../utils/staffDataWindow';
import { useIsStaff } from '../hooks/useIsStaff';
import { actorDisplayName, formatCreatedAt } from '../utils/docCreator';
import { formatDocSerial, generateDocNumber, nextAvailableDocNumber } from '../utils/numbering';

const defaultDoneBy = (user) => String(user?.name || user?.username || '').trim();

const isoDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const monthStart = () => {
  const d = new Date();
  return isoDate(new Date(d.getFullYear(), d.getMonth(), 1));
};

const monthEnd = () => {
  const d = new Date();
  return isoDate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
};

const todayValue = () => new Date().toISOString().slice(0, 10);

const showQty = (value) => formatQty(value);
const showRate = (value) => formatMoney(value);
const showPercent = (value) => (value === '' || value == null ? '' : formatGstPercent(value));

const summarySerialFromRef = (refNo) => {
  const match = String(refNo || '').trim().match(/(\d+)\s*$/);
  const serial = match ? parseInt(match[1], 10) : NaN;
  return Number.isFinite(serial) && serial > 0 ? serial : 0;
};

const summaryRefDate = (date) => {
  const parsed = date ? new Date(date) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
};

/** Bare serials such as "1" display as UMA/MS/26-27/001. */
const formatSummaryRef = (refNo, date) => {
  const raw = String(refNo || '').trim();
  if (!raw) return '';
  const full = raw.match(/^UMA\/MS\/(\d{2}-\d{2})\/(\d+)$/i);
  if (full) return `UMA/MS/${full[1]}/${formatDocSerial(full[2], 3)}`;
  const serial = summarySerialFromRef(raw);
  if (!serial) return raw;
  return generateDocNumber('MS', serial, summaryRefDate(date));
};

const nextSummaryRefNo = (data, date) => {
  const { docNo } = nextAvailableDocNumber(
    'MS',
    data?.settings?.serials?.MS || 1,
    date || new Date(),
    (data?.monthlySummaries || []).filter((row) => !row.isDeleted),
    { numberKey: 'refNo' }
  );
  return docNo;
};

const MonthlySummary = () => {
  const { data, updateData, updateItem, deleteItemSoftly, ensureSerialAtLeast } = useAppContext();
  const navigate = useNavigate();
  const staff = useIsStaff();
  const { currentUser } = useAuth();
  const [companyValue, setCompanyValue] = useState('');
  const [dateFrom, setDateFrom] = useState(monthStart);
  const [dateTo, setDateTo] = useState(monthEnd);
  const [refNo, setRefNo] = useState('');
  const [summaryDate, setSummaryDate] = useState(todayValue());
  const [doneBy, setDoneBy] = useState(() => defaultDoneBy(currentUser) || actorDisplayName(data));
  const [showCreationLog, setShowCreationLog] = useState(false);
  const [generated, setGenerated] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [sentByFilter, setSentByFilter] = useState('');
  const [approvalStatus, setApprovalStatus] = useState('Approved');
  const [approvalDate, setApprovalDate] = useState(todayValue());
  const [approvedBy, setApprovedBy] = useState('');
  const [approvalRemarks, setApprovalRemarks] = useState('');
  const [editingMeta, setEditingMeta] = useState(false);

  const parties = useMemo(
    () => (data.parties || [])
      .filter((party) => party && !party.isDeleted && String(party.name || '').trim())
      .slice()
      .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base' })),
    [data.parties]
  );

  const selectedParty = parties.find((party) => String(party.id) === String(companyValue)) || null;
  const companyName = selectedParty?.name || String(companyValue || '').trim();
  const companyId = selectedParty?.id || '';
  const rangeReady = Boolean(dateFrom && dateTo && dateFrom <= dateTo);
  const ready = Boolean(companyName && rangeReady);

  const summaryLogs = useMemo(
    () => keepStaffWindow(newestFirst((data.monthlySummaries || []).filter((row) => !row.isDeleted)), staff),
    [data.monthlySummaries, staff]
  );

  const availableChallans = useMemo(() => {
    if (!ready) return [];
    const base = challansForSummary(data, companyId, companyName, dateFrom, dateTo, '');
    const savedSummaries = (data.monthlySummaries || []).filter((s) => !s.isDeleted);
    const liveInvoices = (data.invoices || []).filter((inv) => !inv.isDeleted && (inv.type === 'Tax Invoice' || String(inv.invoiceNo || '').includes('/IN/')));
    return base.filter((dc) => {
      const dcId = String(dc.id);
      const dcNo = String(dc.dcNo || '').trim();
      const inSummary = savedSummaries.some((s) => {
        if (Array.isArray(s.dcIds) && s.dcIds.length) {
          return s.dcIds.some((id) => String(id) === dcId);
        }
        if (Array.isArray(s.dcNos) && s.dcNos.length && dcNo) {
          return s.dcNos.some((no) => String(no || '').trim() === dcNo);
        }
        const sameParty = (s.partyId && dc.partyId && String(s.partyId) === String(dc.partyId))
          || (String(s.partyName || '').trim().toLowerCase() === String(dc.partyName || companyName || '').trim().toLowerCase());
        return sameParty && s.dateFrom && s.dateTo && dc.date >= s.dateFrom && dc.date <= s.dateTo;
      });
      if (inSummary) return false;
      if (dc.monthlyInvoiceId && liveInvoices.some((inv) => String(inv.id) === String(dc.monthlyInvoiceId))) return false;
      const inInvoice = liveInvoices.some((inv) => (
        (inv.monthlyBilling && Array.isArray(inv.linkedDcIds) && inv.linkedDcIds.some((id) => String(id) === dcId))
        || (!inv.monthlyBilling && dc.receiptId && String(inv.receiptId) === String(dc.receiptId))
      ));
      return !inInvoice;
    });
  }, [ready, data, companyId, companyName, dateFrom, dateTo]);

  const statement = useMemo(() => {
    if (!ready) return null;
    return buildMonthlySummaryStatement({
      data,
      companyId,
      companyName,
      dateFrom,
      dateTo,
      challans: availableChallans,
      refNo,
      invoiceNo: '',
      summaryDate
    });
  }, [ready, data, companyId, companyName, dateFrom, dateTo, availableChallans, refNo, summaryDate]);

  const batchRows = useMemo(() => {
    if (!ready) return [];
    return listMonthlySummaryBatches({
      data,
      companyId,
      companyName,
      dateFrom,
      dateTo,
      challans: availableChallans
    });
  }, [ready, data, companyId, companyName, dateFrom, dateTo, availableChallans]);

  useEffect(() => {
    setGenerated(false);
    setRefNo('');
    setDoneBy(defaultDoneBy(currentUser) || actorDisplayName(data));
  }, [companyValue, dateFrom, dateTo, currentUser, data.currentUser]);

  useEffect(() => {
    if (!ready) return;
    setRefNo((current) => {
      if (!current) return nextSummaryRefNo(data, summaryDate);
      const formatted = formatSummaryRef(current, summaryDate);
      return formatted || current;
    });
  }, [ready, companyValue, dateFrom, dateTo, summaryDate, data.settings?.serials?.MS, data.monthlySummaries]);

  const saveSummaryRecord = (finalRef, finalStatement, who, extra = {}) => {
    updateData('monthlySummaries', {
      id: Date.now().toString(),
      refNo: finalRef,
      invoiceNo: '',
      date: summaryDate,
      dateFrom,
      dateTo,
      partyId: companyId,
      partyName: companyName,
      dcIds: availableChallans.map((d) => String(d.id)),
      dcNos: availableChallans.map((d) => d.dcNo).filter(Boolean),
      title: finalStatement.title,
      fileName: finalStatement.fileName,
      amount: finalStatement.totals?.amount || 0,
      total: finalStatement.totals?.total || 0,
      doneBy: who,
      createdBy: who,
      status: extra.status || approvalStatus || 'Sent for Approval',
      approvalDate: extra.approvalDate || approvalDate || '',
      approvedBy: extra.approvedBy || approvedBy || '',
      remarks: extra.remarks ?? approvalRemarks ?? ''
    });

    const usedSerial = summarySerialFromRef(finalRef);
    if (usedSerial > 0) ensureSerialAtLeast('MS', usedSerial + 1);
  };

  const prepareSummary = () => {
    if (!dateFrom || !dateTo) {
      alert('Select a From date and a To date.');
      return null;
    }
    if (dateFrom > dateTo) {
      alert('From date must be on or before the To date.');
      return null;
    }
    if (!statement) {
      alert('Select a company and a date range first.');
      return null;
    }

    const who = String(doneBy || defaultDoneBy(currentUser) || actorDisplayName(data)).trim();
    const finalRef = String(refNo || nextSummaryRefNo(data, summaryDate)).trim();
    const finalStatement = buildMonthlySummaryStatement({
      data,
      companyId,
      companyName,
      dateFrom,
      dateTo,
      challans: availableChallans,
      refNo: finalRef,
      invoiceNo: '',
      summaryDate
    });
    return { who, finalRef, finalStatement };
  };

  const generateSummary = () => {
    const prepared = prepareSummary();
    if (!prepared) return;
    saveSummaryRecord(prepared.finalRef, prepared.finalStatement, prepared.who);
    setRefNo(prepared.finalRef);
    setDoneBy(prepared.who);
    setGenerated(true);
    setShowCreationLog(true);
  };

  const downloadPdf = async () => {
    const prepared = prepareSummary();
    if (!prepared) return;

    await downloadMonthlySummaryPdf(prepared.finalStatement, {
      companyProfile: data.companyProfile
    });

    if (!generated) saveSummaryRecord(prepared.finalRef, prepared.finalStatement, prepared.who);

    setRefNo(prepared.finalRef);
    setDoneBy(prepared.who);
    setGenerated(true);
    // Show the new entry in history right after generate/download.
    setShowCreationLog(true);
  };

  const reloadHistoryRow = (row) => {
    setCompanyValue(row.partyId || row.partyName || '');
    setDateFrom(row.dateFrom || monthStart());
    setDateTo(row.dateTo || monthEnd());
    setRefNo(formatSummaryRef(row.refNo, row.date));
    setSummaryDate(row.date || todayValue());
    setDoneBy(String(row.doneBy || row.createdBy || ''));
    setGenerated(false);
    setShowCreationLog(false);
  };

  const deleteHistoryRow = (row) => {
    if (window.confirm('Delete this monthly summary from history?')) {
      deleteItemSoftly('monthlySummaries', row.id);
    }
  };

  const sentByOptions = useMemo(
    () => Array.from(new Set(summaryLogs.map((r) => String(r.doneBy || r.createdBy || '').trim()).filter(Boolean))).sort(),
    [summaryLogs]
  );

  const kpiStats = useMemo(() => {
    const totalSummaries = summaryLogs.length;
    const isApproved = (r) => /approved|invoice/i.test(String(r.status || ''));
    const hasInvoice = (r) => Boolean(String(r.invoiceNo || '').trim()) || /invoice/i.test(String(r.status || ''));
    const approvedList = summaryLogs.filter(isApproved);
    const pendingList = summaryLogs.filter((r) => !isApproved(r));
    const invoicedList = summaryLogs.filter(hasInvoice);
    const sumTotal = (list) => list.reduce((s, r) => s + (parseFloat(r.total) || 0), 0);
    return {
      totalSummaries,
      pendingCount: pendingList.length,
      approvedCount: approvedList.length,
      summaryValue: sumTotal(summaryLogs),
      approvedValue: sumTotal(approvedList),
      invoicedCount: invoicedList.length
    };
  }, [summaryLogs]);

  const filteredLogs = useMemo(() => summaryLogs.filter((row) => {
    if (companyName && String(row.partyName || '').trim().toLowerCase() !== companyName.toLowerCase()) return false;
    if (statusFilter !== 'all') {
      const st = String(row.status || 'Sent for Approval').toLowerCase();
      if (statusFilter === 'approved' && !st.includes('approved')) return false;
      if (statusFilter === 'pending' && st.includes('approved')) return false;
      if (statusFilter === 'invoiced' && !row.invoiceNo && !st.includes('invoice')) return false;
    }
    if (sentByFilter && String(row.doneBy || row.createdBy || '').trim() !== sentByFilter) return false;
    if (refNo && !formatSummaryRef(row.refNo, row.date).toLowerCase().includes(refNo.trim().toLowerCase())) {
      // Only filter history by refNo if user explicitly typed a partial ref that doesn't match auto-ref
    }
    return true;
  }), [summaryLogs, companyName, statusFilter, sentByFilter]);

  const handleGenerateTaxInvoice = () => {
    if (!ready) {
      alert('Select a company and date range first.');
      return;
    }
    navigate('/tax-invoice', {
      state: {
        fromMonthlySummary: {
          partyId: companyId,
          partyName: companyName,
          dateFrom,
          dateTo,
          refNo: refNo || nextSummaryRefNo(data, summaryDate)
        }
      }
    });
  };

  const handleResendSummary = () => {
    const prepared = prepareSummary();
    if (!prepared) return;
    setApprovalStatus('Sent for Approval');
    saveSummaryRecord(prepared.finalRef, prepared.finalStatement, prepared.who, { status: 'Sent for Approval' });
    setRefNo(prepared.finalRef);
    setGenerated(true);
    alert(`Summary ${prepared.finalRef} saved and marked as Sent for Approval.`);
  };

  const taxLeft = statement?.igst ? 'IGST' : 'SGST';
  const taxRight = statement?.igst ? '' : 'CGST';
  const periodLabel = `${summaryDateText(dateFrom, '/')} to ${summaryDateText(dateTo, '/')}`;
  const resolveRowBatchNo = (row) => {
    if (row.batchNo) return row.batchNo;
    if (!row.dcNo) return '';
    const fromBatchRows = batchRows.find((b) => String(b.dcNo || '').trim() === String(row.dcNo).trim());
    if (fromBatchRows?.batchText) return fromBatchRows.batchText;
    const dc = (data.deliveryChallans || []).find((d) => !d.isDeleted && String(d.dcNo || '').trim() === String(row.dcNo).trim());
    if (!dc) return '';
    if (Array.isArray(dc.batches) && dc.batches.length) {
      const names = [...new Set(dc.batches.map((b) => String(b?.batchNo || '').trim()).filter(Boolean))];
      if (names.length) return names.join(', ');
    }
    return dc.batchNo || '';
  };

  const totalGstAmt = (statement?.totals?.leftAmt || 0) + (statement?.totals?.rightAmt || 0);
  const statusBadgeClass = (st) => {
    const s = String(st || '').toLowerCase();
    if (s.includes('approved') || s.includes('invoice')) return 'st-processing';
    if (s.includes('sent')) return 'st-dispatch';
    return 'st-packing';
  };

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Monthly Summary</h1>
          <p className="eway-header-sub">Generate and send charge summary to the customer for approval before Tax Invoice generation.</p>
        </div>
        <div className="eway-header-actions">
          <button type="button" className="btn bpr-create-pill-btn" onClick={generateSummary} disabled={!ready}>
            <Plus size={15} /> {generated ? 'Summary Created' : 'Create New Summary'}
          </button>
          {!staff && (
            <button type="button" className="btn bpr-log-pill-btn" onClick={() => setShowCreationLog(true)}>
              <List size={15} /> Summary Log ({summaryLogs.length})
            </button>
          )}
          <button type="button" className="btn bpr-create-pill-btn" onClick={downloadPdf} disabled={!ready}>
            <Download size={15} /> Download PDF
          </button>
        </div>
      </header>

      {/* 6 KPI Summary Cards */}
      <div className="pfd-kpi-row" style={{ marginBottom: '0.85rem' }}>
        <div className="pfd-kpi-card is-tint-purple">
          <div className="pfd-kpi-icon" style={{ background: '#ede9fe', color: '#5b1c85' }}><Users size={18} /></div>
          <div><div className="pfd-kpi-label">Total Summaries</div><div className="pfd-kpi-val">{kpiStats.totalSummaries}</div></div>
        </div>
        <div className="pfd-kpi-card is-tint-amber">
          <div className="pfd-kpi-icon" style={{ background: '#fef3c7', color: '#d97706' }}><Hourglass size={18} /></div>
          <div><div className="pfd-kpi-label">Pending Approval</div><div className="pfd-kpi-val">{kpiStats.pendingCount}</div></div>
        </div>
        <div className="pfd-kpi-card is-tint-green">
          <div className="pfd-kpi-icon" style={{ background: '#dcfce7', color: '#15803d' }}><CheckCircle2 size={18} /></div>
          <div><div className="pfd-kpi-label">Approved</div><div className="pfd-kpi-val">{kpiStats.approvedCount}</div></div>
        </div>
        <div className="pfd-kpi-card is-tint-blue">
          <div className="pfd-kpi-icon" style={{ background: '#dbeafe', color: '#2563eb' }}><FileText size={18} /></div>
          <div><div className="pfd-kpi-label">Summary Value</div><div className="pfd-kpi-val">₹ {formatMoney(kpiStats.summaryValue, { grouped: true })}</div></div>
        </div>
        <div className="pfd-kpi-card is-tint-purple">
          <div className="pfd-kpi-icon" style={{ background: '#ede9fe', color: '#5b1c85' }}><Wallet size={18} /></div>
          <div><div className="pfd-kpi-label">Approved Value</div><div className="pfd-kpi-val">₹ {formatMoney(kpiStats.approvedValue, { grouped: true })}</div></div>
        </div>
        <div className="pfd-kpi-card is-tint-green">
          <div className="pfd-kpi-icon" style={{ background: '#dcfce7', color: '#15803d' }}><Receipt size={18} /></div>
          <div><div className="pfd-kpi-label">Invoice Generated</div><div className="pfd-kpi-val">{kpiStats.invoicedCount}</div></div>
        </div>
      </div>

      {/* Filter Bar */}
      <section className="ms-filter-bar">
        <div className="pp-filter-field">
          <label>Company / Party</label>
          <SearchableSelect
            value={companyValue}
            onChange={(e) => setCompanyValue(e.target.value)}
            allowCustom
            remember={false}
            placeholder="Select company"
          >
            <option value="">All Companies</option>
            {parties.map((party) => (
              <option key={party.id} value={party.id}>{party.name}</option>
            ))}
          </SearchableSelect>
        </div>
        <div className="pp-filter-field">
          <label htmlFor="monthly-summary-from">From Date</label>
          <DateField id="monthly-summary-from" className="input-field" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
        </div>
        <div className="pp-filter-field">
          <label htmlFor="monthly-summary-to">To Date</label>
          <DateField id="monthly-summary-to" className="input-field" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        </div>
        <div className="pp-filter-field">
          <label htmlFor="monthly-summary-ref">Ref. No.</label>
          <input
            id="monthly-summary-ref"
            className="input-field"
            value={refNo}
            onChange={(e) => setRefNo(e.target.value)}
            placeholder="e.g. UMA/MS/26-27/001"
          />
        </div>
        <div className="pp-filter-field">
          <label>Summary Status</label>
          <select className="input-field" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">All</option>
            <option value="pending">Pending Approval</option>
            <option value="approved">Approved</option>
            <option value="invoiced">Invoice Generated</option>
          </select>
        </div>
        <div className="pp-filter-field">
          <label>Sent By</label>
          <select className="input-field" value={sentByFilter} onChange={(e) => setSentByFilter(e.target.value)}>
            <option value="">All</option>
            {sentByOptions.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </div>
        <div className="pp-filter-actions">
          <button type="button" className="pp-search-btn" onClick={() => setGenerated(false)}>
            <Search size={14} /> Search
          </button>
          <button
            type="button"
            className="pp-reset-btn"
            title="Reset Filters"
            onClick={() => {
              setCompanyValue('');
              setDateFrom(monthStart());
              setDateTo(monthEnd());
              setRefNo('');
              setStatusFilter('all');
              setSentByFilter('');
            }}
          >
            <RotateCcw size={14} />
          </button>
        </div>
      </section>

      <DocCreationLogModal
        open={showCreationLog}
        onClose={() => setShowCreationLog(false)}
        title="Monthly Summary Log"
        rows={summaryLogs}
        auditLogs={data.auditLogs}
        module="monthlySummaries"
        searchPlaceholder="Search by ref no, company, or done by..."
        getSearchText={(row) => `${formatSummaryRef(row.refNo, row.date)} ${row.refNo || ''} ${row.partyName || ''} ${row.title || ''}`}
        onEdit={reloadHistoryRow}
        onDelete={deleteHistoryRow}
        columns={[
          { key: 'refNo', label: 'Ref No.', render: (r) => formatSummaryRef(r.refNo, r.date) || '—' },
          { key: 'date', label: 'Summary Date', render: (r) => formatDate(r.date) },
          { key: 'partyName', label: 'Company' },
          {
            key: 'period',
            label: 'Period',
            render: (r) => `${formatDate(r.dateFrom)} – ${formatDate(r.dateTo)}`
          },
          {
            key: 'total',
            label: 'Total (₹)',
            render: (r) => formatMoney(r.total || 0, { grouped: true })
          }
        ]}
      />

      {/* Main 2-Column Workspace */}
      <div className="ms-main-grid">
        {/* Left: Statement Preview */}
        <div className="pfd-panel">
          <div className="ms-preview-head">
            <div className="ms-preview-meta">
              <strong style={{ fontSize: '0.92rem', color: 'var(--brand-purple)' }}>
                {companyName || 'Select a Company'}
              </strong>
              {refNo && <span style={{ color: '#475569' }}>| <strong>Ref. No.:</strong> {refNo}</span>}
              <span style={{ color: '#475569' }}>| <strong>Summary Date:</strong> {summaryDateText(summaryDate, '-') || '—'}</span>
              {ready && (
                <span className={`pp-badge ${statusBadgeClass(approvalStatus)}`}>{approvalStatus}</span>
              )}
            </div>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              <button type="button" className="ppf-mini-btn" onClick={() => setEditingMeta((v) => !v)}>
                <Edit2 size={12} /> {editingMeta ? 'Done' : 'Edit'}
              </button>
              <button type="button" className="ppf-mini-btn" onClick={handleResendSummary} disabled={!ready}>
                <Send size={12} /> Re-send
              </button>
              <button type="button" className="ppf-mini-btn" onClick={downloadPdf} disabled={!ready}>
                <Download size={12} /> Download
              </button>
            </div>
          </div>

          {editingMeta && (
            <div style={{ padding: '0.65rem 0.9rem', background: '#faf5ff', borderBottom: '1px solid var(--border-color-subtle)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
              <div className="pp-filter-field">
                <label htmlFor="monthly-summary-date">Summary Date</label>
                <input id="monthly-summary-date" type="date" className="input-field" value={summaryDate} onChange={(e) => setSummaryDate(e.target.value)} />
              </div>
              <div className="pp-filter-field">
                <label htmlFor="monthly-summary-doneby">Sent By / Done By</label>
                <input id="monthly-summary-doneby" className="input-field" value={doneBy} onChange={(e) => setDoneBy(e.target.value)} placeholder="Who generated this summary" />
              </div>
            </div>
          )}

          {!companyName ? (
            <div style={{ padding: '2.25rem 1rem', textAlign: 'center', color: 'var(--text-muted)' }}>
              Select a <strong>Company / Party</strong> above to preview the monthly charge summary and generate a PDF or Tax Invoice.
            </div>
          ) : !rangeReady ? (
            <div style={{ padding: '2rem 1rem', textAlign: 'center', color: 'var(--text-muted)' }}>
              From date must be on or before the To date.
            </div>
          ) : (
            <>
              <div className="pp-table-wrap">
                <table className="pp-table" style={{ fontSize: '0.78rem' }}>
                  <thead>
                    <tr>
                      <th rowSpan={2} style={{ width: 44, textAlign: 'center' }}>Sr. No.</th>
                      <th rowSpan={2}>DC / PL No.</th>
                      <th rowSpan={2}>DC / PL Date</th>
                      <th rowSpan={2}>PO No.</th>
                      <th rowSpan={2}>Batch No.</th>
                      <th rowSpan={2}>Charge Description</th>
                      <th rowSpan={2} style={{ textAlign: 'right' }}>Qty</th>
                      <th rowSpan={2} style={{ textAlign: 'right' }}>Rate (₹)</th>
                      <th rowSpan={2} style={{ textAlign: 'right' }}>Amount (₹)</th>
                      <th colSpan={2} style={{ textAlign: 'center' }}>{taxLeft}</th>
                      {taxRight && <th colSpan={2} style={{ textAlign: 'center' }}>{taxRight}</th>}
                      <th rowSpan={2} style={{ textAlign: 'right' }}>Total (₹)</th>
                    </tr>
                    <tr>
                      <th style={{ textAlign: 'center' }}>Rate</th>
                      <th style={{ textAlign: 'right' }}>Amount</th>
                      {taxRight && <th style={{ textAlign: 'center' }}>Rate</th>}
                      {taxRight && <th style={{ textAlign: 'right' }}>Amount</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {statement.rows.length === 0 ? (
                      <tr>
                        <td colSpan={taxRight ? 14 : 12} style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-muted)' }}>
                          No delivery challans for {companyName} from {periodLabel}.
                        </td>
                      </tr>
                    ) : statement.rows.map((row, idx) => {
                      const batchNo = resolveRowBatchNo(row);
                      return (
                      <tr key={`${row.dcNo || 'row'}-${idx}`}>
                        <td style={{ textAlign: 'center', fontWeight: 700 }}>{row.sr || ''}</td>
                        <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{row.dcNo || ''}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{row.dcDate || ''}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{row.poNo || '—'}</td>
                        <td style={{ fontWeight: 600, color: 'var(--brand-purple)' }}>{batchNo || (row.dcNo ? '—' : '')}</td>
                        <td style={{ whiteSpace: 'pre-line' }}>{row.description || ''}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>{showQty(row.qty)}</td>
                        <td style={{ textAlign: 'right' }}>{showRate(row.rate)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>{showRate(row.amount)}</td>
                        <td style={{ textAlign: 'center' }}>{showPercent(row.leftRate)}</td>
                        <td style={{ textAlign: 'right' }}>{showRate(row.leftAmt)}</td>
                        {taxRight && <td style={{ textAlign: 'center' }}>{showPercent(row.rightRate)}</td>}
                        {taxRight && <td style={{ textAlign: 'right' }}>{showRate(row.rightAmt)}</td>}
                        <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--brand-purple)' }}>{showRate(row.total)}</td>
                      </tr>
                      );
                    })}
                    {statement.rows.length > 0 && (
                      <tr style={{ background: 'var(--brand-purple-light)', fontWeight: 800 }}>
                        <td colSpan={8} style={{ textAlign: 'right' }}>Total</td>
                        <td style={{ textAlign: 'right' }}>₹ {showRate(statement.totals.amount)}</td>
                        <td />
                        <td style={{ textAlign: 'right' }}>₹ {showRate(statement.totals.leftAmt)}</td>
                        {taxRight && <td />}
                        {taxRight && <td style={{ textAlign: 'right' }}>₹ {showRate(statement.totals.rightAmt)}</td>}
                        <td style={{ textAlign: 'right', color: 'var(--brand-purple)' }}>₹ {showRate(statement.totals.total)}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {batchRows.length > 0 && (
                <div style={{ padding: '0.55rem 0.9rem', borderTop: '1px solid #f1f5f9', fontSize: '0.76rem', color: '#475569', display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                  <strong>Batches ({batchRows.length}):</strong>
                  {batchRows.slice(0, 8).map((b, i) => (
                    <span key={`${b.dcNo}-${i}`} className="pp-badge st-planning">
                      {b.dcNo}: {b.batchText || '—'}
                    </span>
                  ))}
                  {batchRows.length > 8 && <span>+{batchRows.length - 8} more</span>}
                </div>
              )}
            </>
          )}
        </div>

        {/* Right: Summary Amount Details + Approval & Next Action */}
        <div className="ms-side-stack">
          <div className="ms-side-card">
            <div className="ms-side-head">
              <FileText size={15} /> Summary Amount Details
            </div>
            <div>
              <div className="pre-kv-row">
                <span>Total Amount (₹)</span>
                <strong>{formatMoney(statement?.totals?.amount || 0, { grouped: true })}</strong>
              </div>
              <div className="pre-kv-row">
                <span>GST ({statement?.igst ? 'IGST' : 'CGST + SGST'})</span>
                <strong>{formatMoney(totalGstAmt, { grouped: true })}</strong>
              </div>
              <div className="pre-kv-row" style={{ background: 'var(--brand-purple-light)', fontWeight: 800, color: 'var(--brand-purple)' }}>
                <span>Total Amount (₹)</span>
                <strong>₹ {formatMoney(statement?.totals?.total || 0, { grouped: true })}</strong>
              </div>
            </div>
          </div>

          <div className="ms-side-card">
            <div className="ms-side-head">
              <ShieldCheck size={15} /> Approval &amp; Next Action
            </div>
            <div style={{ padding: '0.75rem 0.85rem', display: 'flex', flexDirection: 'column', gap: '0.55rem', fontSize: '0.8rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ color: '#475569', fontWeight: 600 }}>Approval Status</span>
                <select
                  className="input-field"
                  style={{ height: 30, fontSize: '0.76rem', width: 155, padding: '0.15rem 0.45rem' }}
                  value={approvalStatus}
                  onChange={(e) => setApprovalStatus(e.target.value)}
                >
                  <option value="Draft">Draft</option>
                  <option value="Sent for Approval">Sent for Approval</option>
                  <option value="Approved">Approved</option>
                  <option value="Invoice Generated">Invoice Generated</option>
                </select>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ color: '#475569', fontWeight: 600 }}>Approval Date</span>
                <DateField className="input-field" style={{ height: 30, fontSize: '0.76rem', width: 155 }} value={approvalDate} onChange={(e) => setApprovalDate(e.target.value)} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ color: '#475569', fontWeight: 600 }}>Approved By</span>
                <input
                  type="text"
                  className="input-field"
                  style={{ height: 30, fontSize: '0.76rem', width: 155 }}
                  placeholder="Approver name"
                  value={approvedBy}
                  onChange={(e) => setApprovedBy(e.target.value)}
                />
              </div>
              <div>
                <span style={{ color: '#475569', fontWeight: 600, display: 'block', marginBottom: 4 }}>Remarks</span>
                <textarea
                  className="input-field"
                  rows={2}
                  style={{ fontSize: '0.78rem' }}
                  placeholder="Approval remarks..."
                  value={approvalRemarks}
                  onChange={(e) => setApprovalRemarks(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="pp-search-btn"
                style={{ width: '100%', justifyContent: 'center', height: 38, marginTop: '0.2rem' }}
                onClick={handleGenerateTaxInvoice}
              >
                <Receipt size={15} /> Generate Tax Invoice
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom: Summary History */}
      <div className="pfd-panel">
        <div className="pfd-panel-head">
          <h3 className="pfd-panel-title">
            <History size={16} color="var(--brand-purple)" />
            <span>Summary History</span>
          </h3>
          <button type="button" className="ppf-mini-btn" onClick={() => setShowCreationLog(true)}>
            <List size={13} /> Open Full Log ({summaryLogs.length})
          </button>
        </div>
        <div className="pp-table-wrap">
          <table className="pp-table">
            <thead>
              <tr>
                <th style={{ width: 60, textAlign: 'center' }}>Sr. No.</th>
                <th>Summary Ref. No.</th>
                <th>Date</th>
                <th>Company / Party</th>
                <th>Period</th>
                <th style={{ textAlign: 'right' }}>Summary Value (₹)</th>
                <th>Status</th>
                <th>Sent By</th>
                <th>Approval Date</th>
                <th>Invoice No.</th>
                <th style={{ textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={11} style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    No monthly summaries generated yet. Click Create New Summary to add one here.
                  </td>
                </tr>
              ) : filteredLogs.map((row, idx) => (
                <tr key={row.id}>
                  <td style={{ textAlign: 'center', fontWeight: 700 }}>{idx + 1}</td>
                  <td style={{ fontWeight: 700, color: 'var(--brand-purple)' }}>{formatSummaryRef(row.refNo, row.date) || '—'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDate(row.date)}</td>
                  <td style={{ fontWeight: 600 }}>{row.partyName || '—'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDate(row.dateFrom)} – {formatDate(row.dateTo)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(row.total || 0, { grouped: true })}</td>
                  <td>
                    <span className={`pp-badge ${statusBadgeClass(row.status || 'Sent for Approval')}`}>
                      {row.status || 'Sent for Approval'}
                    </span>
                  </td>
                  <td>{row.doneBy || row.createdBy || '—'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{row.approvalDate ? formatDate(row.approvalDate) : '—'}</td>
                  <td>{row.invoiceNo || '—'}</td>
                  <td style={{ textAlign: 'center' }}>
                    <div className="pp-action-group">
                      <button type="button" className="pp-icon-btn is-view" title="Open Summary" onClick={() => reloadHistoryRow(row)}>
                        <Eye size={13} />
                      </button>
                      <button type="button" className="pp-icon-btn is-del" title="Delete Summary" onClick={() => deleteHistoryRow(row)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default MonthlySummary;

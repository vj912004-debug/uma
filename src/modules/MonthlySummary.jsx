import { formatMoney, formatQty } from '../utils/numberFormat';
import React, { useEffect, useMemo, useState } from 'react';
import { Download, FileText, List, Trash2 } from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import SearchableSelect from '../components/SearchableSelect';
import DateField from '../components/DateField';
import DocCreationLogModal from '../components/DocCreationLogModal';
import {
  buildMonthlySummaryStatement,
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
  const { data, updateData, deleteItemSoftly, ensureSerialAtLeast } = useAppContext();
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

  const statement = useMemo(() => {
    if (!ready) return null;
    return buildMonthlySummaryStatement({
      data,
      companyId,
      companyName,
      dateFrom,
      dateTo,
      refNo,
      invoiceNo: '',
      summaryDate
    });
  }, [ready, data, companyId, companyName, dateFrom, dateTo, refNo, summaryDate]);

  const batchRows = useMemo(() => {
    if (!ready) return [];
    return listMonthlySummaryBatches({
      data,
      companyId,
      companyName,
      dateFrom,
      dateTo
    });
  }, [ready, data, companyId, companyName, dateFrom, dateTo]);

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

  const saveSummaryRecord = (finalRef, finalStatement, who) => {
    updateData('monthlySummaries', {
      id: Date.now().toString(),
      refNo: finalRef,
      invoiceNo: '',
      date: summaryDate,
      dateFrom,
      dateTo,
      partyId: companyId,
      partyName: companyName,
      title: finalStatement.title,
      fileName: finalStatement.fileName,
      amount: finalStatement.totals?.amount || 0,
      total: finalStatement.totals?.total || 0,
      doneBy: who,
      createdBy: who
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

  const taxLeft = statement?.igst ? 'IGST' : 'SGST';
  const taxRight = statement?.igst ? '' : 'CGST';
  const periodLabel = `${summaryDateText(dateFrom, '/')} to ${summaryDateText(dateTo, '/')}`;

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Monthly Summary</h1>
          <p className="eway-header-sub">Select a company and date range to preview and download its monthly statement PDF.</p>
        </div>
        <div className="eway-header-actions">
          {!staff && (
            <button type="button" className="btn bpr-log-pill-btn" onClick={() => setShowCreationLog(true)}>
              <List size={15} /> Monthly Summary Log ({summaryLogs.length})
            </button>
          )}
          <button type="button" className="btn bpr-create-pill-btn" onClick={generateSummary} disabled={!ready}>
            <FileText size={15} /> {generated ? 'Generated' : 'Generate'}
          </button>
          <button type="button" className="btn bpr-create-pill-btn" onClick={downloadPdf} disabled={!ready}>
            <Download size={15} /> Download PDF
          </button>
        </div>
      </header>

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

      <section className="eway-table-card" style={{ marginTop: 0 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: '0.85rem' }}>
          <div className="form-group" style={{ margin: 0 }}>
            <label>Company</label>
            <SearchableSelect
              value={companyValue}
              onChange={(e) => setCompanyValue(e.target.value)}
              allowCustom
              remember={false}
              placeholder="Select company"
            >
              <option value="">Select company</option>
              {parties.map((party) => (
                <option key={party.id} value={party.id}>{party.name}</option>
              ))}
            </SearchableSelect>
          </div>
          <div className="form-group" style={{ margin: 0 }}>
            <label htmlFor="monthly-summary-from">From</label>
            <DateField
              id="monthly-summary-from"
              className="input-field"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </div>
          <div className="form-group" style={{ margin: 0 }}>
            <label htmlFor="monthly-summary-to">To</label>
            <DateField
              id="monthly-summary-to"
              className="input-field"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </div>
          <div className="form-group" style={{ margin: 0 }}>
            <label htmlFor="monthly-summary-ref">Ref No.</label>
            <input
              id="monthly-summary-ref"
              className="input-field"
              value={refNo}
              onChange={(e) => setRefNo(e.target.value)}
              placeholder="UMA/MS/26-27/001"
            />
          </div>
          <div className="form-group" style={{ margin: 0 }}>
            <label htmlFor="monthly-summary-date">Summary Date</label>
            <input
              id="monthly-summary-date"
              type="date"
              className="input-field"
              value={summaryDate}
              onChange={(e) => setSummaryDate(e.target.value)}
            />
          </div>
          <div className="form-group" style={{ margin: 0 }}>
            <label htmlFor="monthly-summary-doneby">Done By</label>
            <input
              id="monthly-summary-doneby"
              className="input-field"
              value={doneBy}
              onChange={(e) => setDoneBy(e.target.value)}
              placeholder="Who generated this summary"
            />
          </div>
        </div>
      </section>

      <section className="eway-table-card" style={{ marginTop: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
          <h3 className="eway-table-title" style={{ margin: 0 }}>Batch Number</h3>
          <button type="button" className="btn bpr-create-pill-btn" onClick={generateSummary} disabled={!ready}>
            <FileText size={15} /> {generated ? 'Generated' : 'Generate'}
          </button>
        </div>
        {!companyName ? (
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>Select a company to see the batch numbers for the chosen dates.</p>
        ) : !rangeReady ? (
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>From date must be on or before the To date.</p>
        ) : (
          <div className="eway-table-wrap">
            <table className="eway-table">
              <thead>
                <tr>
                  <th style={{ width: '50px', textAlign: 'center' }}>Sr.</th>
                  <th>Delivery Challan No.</th>
                  <th>D.C. Date</th>
                  <th>Batch Number</th>
                </tr>
              </thead>
              <tbody>
                {batchRows.length === 0 ? (
                  <tr>
                    <td colSpan={4} style={{ textAlign: 'center', padding: '1.25rem', color: 'var(--text-muted)' }}>
                      No batch numbers for {companyName} from {periodLabel}.
                    </td>
                  </tr>
                ) : batchRows.map((row, idx) => (
                  <tr key={`${row.dcNo || 'batch'}-${idx}`}>
                    <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                    <td>{row.dcNo || '—'}</td>
                    <td>{row.dcDate || '—'}</td>
                    <td>{row.batchText || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {!companyName ? (
        <section className="premium-card" style={{ marginTop: '1rem', color: 'var(--text-muted)' }}>
          Select a company to see and download the summary for the chosen dates.
        </section>
      ) : !rangeReady ? (
        <section className="premium-card" style={{ marginTop: '1rem', color: 'var(--text-muted)' }}>
          From date must be on or before the To date.
        </section>
      ) : (
        <section className="eway-table-card" style={{ marginTop: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <h3 className="eway-table-title" style={{ margin: 0 }}>{statement.title}</h3>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Summary Date: {summaryDateText(summaryDate, '/') || '—'}</span>
          </div>
          <div className="eway-table-wrap">
            <table className="eway-table" style={{ minWidth: 1100, fontSize: '0.78rem' }}>
              <thead>
                <tr>
                  <th rowSpan={2}>Sr.N</th>
                  <th rowSpan={2}>Delivery Challan No.</th>
                  <th rowSpan={2}>D.C. Date</th>
                  <th rowSpan={2}>Purchase Order Number/Challan No.</th>
                  <th rowSpan={2}>Purchase Order Date</th>
                  <th rowSpan={2}>Description</th>
                  <th rowSpan={2}>Qty</th>
                  <th rowSpan={2}>Rate</th>
                  <th rowSpan={2}>Amount</th>
                  <th colSpan={2}>{taxLeft}</th>
                  <th colSpan={2}>{taxRight || ' '}</th>
                  <th rowSpan={2}>Total</th>
                </tr>
                <tr>
                  <th>Rate</th>
                  <th>Amount</th>
                  <th>Rate</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                {statement.rows.length === 0 ? (
                  <tr>
                    <td colSpan={14} style={{ textAlign: 'center', padding: '1.25rem', color: 'var(--text-muted)' }}>
                      No delivery challans for {companyName} from {periodLabel}.
                    </td>
                  </tr>
                ) : statement.rows.map((row, idx) => (
                  <tr key={`${row.dcNo || 'row'}-${idx}`}>
                    <td>{row.sr || ''}</td>
                    <td>{row.dcNo || ''}</td>
                    <td>{row.dcDate || ''}</td>
                    <td>{row.poNo || ''}</td>
                    <td>{row.poDate || ''}</td>
                    <td style={{ whiteSpace: 'pre-line' }}>{row.description || ''}</td>
                    <td style={{ textAlign: 'right' }}>{showQty(row.qty)}</td>
                    <td style={{ textAlign: 'right' }}>{showRate(row.rate)}</td>
                    <td style={{ textAlign: 'right' }}>{showRate(row.amount)}</td>
                    <td style={{ textAlign: 'center' }}>{showPercent(row.leftRate)}</td>
                    <td style={{ textAlign: 'right' }}>{showRate(row.leftAmt)}</td>
                    <td style={{ textAlign: 'center' }}>{showPercent(row.rightRate)}</td>
                    <td style={{ textAlign: 'right' }}>{showRate(row.rightAmt)}</td>
                    <td style={{ textAlign: 'right' }}>{showRate(row.total)}</td>
                  </tr>
                ))}
              </tbody>
              {statement.rows.length > 0 && (
                <tfoot>
                  <tr>
                    <td colSpan={8} />
                    <td style={{ textAlign: 'right', fontWeight: 750 }}>{showRate(statement.totals.amount)}</td>
                    <td />
                    <td style={{ textAlign: 'right', fontWeight: 750 }}>{showRate(statement.totals.leftAmt)}</td>
                    <td />
                    <td style={{ textAlign: 'right', fontWeight: 750 }}>{showRate(statement.totals.rightAmt)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 750 }}>{showRate(statement.totals.total)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          <p style={{ margin: 0, padding: '0.65rem 1rem', color: 'var(--text-muted)', fontSize: '0.78rem' }}>
            Summary date {summaryDateText(summaryDate, '/') || '—'}. Ref No. generates automatically; Generate saves this summary in Summary History below.
          </p>
        </section>
      )}

      <section className="eway-table-card" style={{ marginTop: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.85rem' }}>
          <h3 className="eway-table-title" style={{ margin: 0 }}>Summary History</h3>
          <button type="button" className="btn qtn-section-toggle" onClick={() => setShowCreationLog(true)}>
            <List size={14} /> Open full log ({summaryLogs.length})
          </button>
        </div>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th style={{ width: '50px', textAlign: 'center' }}>Sr.</th>
                <th>Ref No.</th>
                <th>Date</th>
                <th>Company</th>
                <th>Period</th>
                <th style={{ textAlign: 'right' }}>Total (₹)</th>
                <th>Done By</th>
                <th>Created At</th>
                <th style={{ textAlign: 'center' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {summaryLogs.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    No monthly summaries generated yet. Click Generate to add one here.
                  </td>
                </tr>
              ) : summaryLogs.map((row, idx) => (
                <tr key={row.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                  <td style={{ padding: '0.75rem' }}>{idx + 1}</td>
                  <td style={{ padding: '0.75rem', fontWeight: 600, color: 'var(--accent-primary)' }}>{formatSummaryRef(row.refNo, row.date) || '—'}</td>
                  <td style={{ padding: '0.75rem' }}>{formatDate(row.date)}</td>
                  <td style={{ padding: '0.75rem', fontWeight: 600 }}>{row.partyName || '—'}</td>
                  <td style={{ padding: '0.75rem' }}>{formatDate(row.dateFrom)} – {formatDate(row.dateTo)}</td>
                  <td style={{ padding: '0.75rem' }}>{formatMoney(row.total || 0, { grouped: true })}</td>
                  <td style={{ padding: '0.75rem' }}>{row.doneBy || row.createdBy || '—'}</td>
                  <td style={{ padding: '0.75rem' }}>{formatCreatedAt(row.createdAt || row.date)}</td>
                  <td style={{ padding: '0.75rem' }}>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }}
                        onClick={() => reloadHistoryRow(row)}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        title="Delete"
                        onClick={() => deleteHistoryRow(row)}
                        style={{ background: 'transparent', border: 'none', color: 'rgba(239,68,68,0.7)', cursor: 'pointer' }}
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
      </section>
    </div>
  );
};

export default MonthlySummary;

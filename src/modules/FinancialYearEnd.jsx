import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar, CheckCircle2, FileText, Hash, History, Eye, Printer,
  FileSpreadsheet, Search, Info, Zap, Settings2, ArrowRight
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAppContext } from '../context/AppContext';
import { formatMoney } from '../utils/numberFormat';
import { formatDocSerial, generateDocNumber, getFinancialYear } from '../utils/numbering';
import DateField from '../components/DateField';

const DOC_SERIES_DEFS = [
  { key: 'TI', label: 'Tax Invoice (TI)', prefix: 'UMA/IN', format: 'Prefix/YY-YY/####', code: 'IN' },
  { key: 'PI', label: 'Proforma Invoice (PI)', prefix: 'UMA/PI', format: 'Prefix/YY-YY/####', code: 'PI' },
  { key: 'DC', label: 'Delivery Challan (DC)', prefix: 'UMA/DC', format: 'Prefix/YY-YY/####', code: 'DC' },
  { key: 'PL', label: 'Packing List (PL)', prefix: 'UMA/PL', format: 'Prefix/YY-YY/####', code: 'PL' },
  { key: 'CN', label: 'Credit Note (CN)', prefix: 'UMA/CN', format: 'Prefix/YY-YY/####', code: 'CN' },
  { key: 'DN', label: 'Debit Note (DN)', prefix: 'UMA/DN', format: 'Prefix/YY-YY/####', code: 'DN' },
  { key: 'MR', label: 'Material Receipt (MR)', prefix: 'UMA/MR', format: 'Prefix/YY-YY/####', code: 'MR' },
  { key: 'BPR', label: 'BPR Record (BPR)', prefix: 'UMA/BPR', format: 'Prefix/YY-YY/####', code: 'BPR' },
  { key: 'PO', label: 'Purchase Order (PO)', prefix: 'UMA/PO', format: 'Prefix/YY-YY/####', code: 'PO' },
  { key: 'QTN', label: 'Quotation (QTN)', prefix: 'UMA/QTN', format: 'Prefix/YY-YY/####', code: 'QTN' },
  { key: 'MS', label: 'Monthly Summary (MS)', prefix: 'UMA/MS', format: 'Prefix/YY-YY/###', code: 'MS' }
];

const fyFromIso = (dateStr) => {
  const d = dateStr ? new Date(dateStr) : new Date();
  return getFinancialYear(Number.isNaN(d.getTime()) ? new Date() : d);
};

const fyRangeFromCode = (fyCode) => {
  const [y1s] = String(fyCode || '26-27').split('-');
  const startYear = 2000 + (parseInt(y1s, 10) || 26);
  return {
    from: `${startYear}-04-01`,
    to: `${startYear + 1}-03-31`,
    fromLabel: `01-Apr-${startYear}`,
    toLabel: `31-Mar-${startYear + 1}`,
    startYear
  };
};

const formatDisplayFy = (fyCode) => String(fyCode || '').replace('-', ' – ');

const FinancialYearEnd = () => {
  const { data, setData } = useAppContext();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState('setup'); // 'setup' | 'calendar' | 'preview'
  const [previewDate, setPreviewDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [previewDocFilter, setPreviewDocFilter] = useState('all');
  const [selectedDocKey, setSelectedDocKey] = useState('TI');
  const [reportFy, setReportFy] = useState('all');
  const [reportFrom, setReportFrom] = useState('2025-04-01');
  const [reportTo, setReportTo] = useState(() => `${new Date().getFullYear() + 1}-03-31`);

  const today = new Date();
  const currentFy = getFinancialYear(today);
  const currentRange = fyRangeFromCode(currentFy);
  const nextFy = `${String(currentRange.startYear + 1).slice(-2)}-${String(currentRange.startYear + 2).slice(-2)}`;
  const prevFy = `${String(currentRange.startYear - 1).slice(-2)}-${String(currentRange.startYear).slice(-2)}`;

  const [selectedHistoryFy, setSelectedHistoryFy] = useState(currentFy);
  const serials = data.settings?.serials || {};

  const fyList = useMemo(() => {
    const startYear = currentRange.startYear;
    const codes = [
      nextFy,
      currentFy,
      prevFy,
      `${String(startYear - 2).slice(-2)}-${String(startYear - 1).slice(-2)}`,
      `${String(startYear - 3).slice(-2)}-${String(startYear - 2).slice(-2)}`
    ];
    const invoices = (data.invoices || []).filter((i) => !i.isDeleted);
    const dcs = (data.deliveryChallans || []).filter((d) => !d.isDeleted);
    const pls = (data.packingLists || []).filter((p) => !p.isDeleted);
    const cns = (data.creditNotes || []).filter((c) => !c.isDeleted);
    const dns = (data.debitNotes || []).filter((d) => !d.isDeleted);
    const pays = (data.payments || []).filter((p) => !p.isDeleted);

    return codes.map((code) => {
      const range = fyRangeFromCode(code);
      const status = code === nextFy ? 'Upcoming' : (code === currentFy ? 'Active' : 'History');
      const tiList = invoices.filter((i) => (i.type === 'Tax Invoice' || i.invoiceNo?.includes('/IN/')) && fyFromIso(i.date || i.createdAt) === code);
      const piList = invoices.filter((i) => (i.type === 'Proforma Invoice' || i.invoiceNo?.includes('/PI/')) && fyFromIso(i.date || i.createdAt) === code);
      const dcCount = dcs.filter((d) => fyFromIso(d.date || d.createdAt) === code).length;
      const plCount = pls.filter((p) => fyFromIso(p.date || p.createdAt) === code).length;
      const cnCount = cns.filter((c) => fyFromIso(c.date || c.createdAt) === code).length;
      const dnCount = dns.filter((d) => fyFromIso(d.date || d.createdAt) === code).length;
      const rcCount = pays.filter((p) => fyFromIso(p.date || p.createdAt) === code).length;
      const tiValue = tiList.reduce((s, i) => s + (parseFloat(i.total) || 0), 0);
      const totalDocs = tiList.length + piList.length + dcCount + plCount + cnCount + dnCount + rcCount;
      return {
        code,
        ...range,
        status,
        tiCount: tiList.length,
        piCount: piList.length,
        dcCount,
        plCount,
        cnCount,
        dnCount,
        rcCount,
        totalDocs,
        tiValue
      };
    });
  }, [currentFy, nextFy, prevFy, currentRange.startYear, data.invoices, data.deliveryChallans, data.packingLists, data.creditNotes, data.debitNotes, data.payments]);

  const activeFyRow = fyList.find((f) => f.code === currentFy) || fyList[1];
  const inspectedFyRow = fyList.find((f) => f.code === selectedHistoryFy) || activeFyRow;

  const updateSerial = (key, rawVal) => {
    const num = Math.max(1, parseInt(rawVal, 10) || 1);
    setData((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        serials: {
          ...(prev.settings?.serials || {}),
          [key]: num
        }
      }
    }));
  };

  const lastDocForSeries = (def) => {
    let pool = [];
    if (def.key === 'TI') pool = (data.invoices || []).filter((i) => !i.isDeleted && (i.type === 'Tax Invoice' || i.invoiceNo?.includes('/IN/')));
    else if (def.key === 'PI') pool = (data.invoices || []).filter((i) => !i.isDeleted && (i.type === 'Proforma Invoice' || i.invoiceNo?.includes('/PI/')));
    else if (def.key === 'DC') pool = (data.deliveryChallans || []).filter((d) => !d.isDeleted);
    else if (def.key === 'PL') pool = (data.packingLists || []).filter((p) => !p.isDeleted);
    else if (def.key === 'CN') pool = (data.creditNotes || []).filter((c) => !c.isDeleted);
    else if (def.key === 'DN') pool = (data.debitNotes || []).filter((d) => !d.isDeleted);
    else if (def.key === 'MR') pool = (data.materialReceipts || []).filter((m) => !m.isDeleted);
    else if (def.key === 'BPR') pool = (data.bprs || []).filter((b) => !b.isDeleted);
    else if (def.key === 'PO') pool = (data.purchaseOrders || []).filter((p) => !p.isDeleted);
    else if (def.key === 'QTN') pool = (data.quotations || []).filter((q) => !q.isDeleted);
    else if (def.key === 'MS') pool = (data.monthlySummaries || []).filter((m) => !m.isDeleted);
    const latest = pool[pool.length - 1];
    return latest?.invoiceNo || latest?.dcNo || latest?.plNo || latest?.noteNo || latest?.receiptNo || latest?.bprNo || latest?.poNo || latest?.quotationNo || latest?.refNo || '—';
  };

  const exportFySummaryExcel = () => {
    const rows = fyList.map((f, idx) => ({
      'Sr. No.': idx + 1,
      'Financial Year': formatDisplayFy(f.code),
      'From Date': f.fromLabel,
      'To Date': f.toLabel,
      Status: f.status,
      'Tax Invoices': f.tiCount,
      'Proforma Invoices': f.piCount,
      'Delivery Challans': f.dcCount,
      'Packing Lists': f.plCount,
      'Credit Notes': f.cnCount,
      'Debit Notes': f.dnCount,
      'Receipts': f.rcCount,
      'Total Documents': f.totalDocs,
      'Invoice Value (₹)': f.tiValue
    }));
    const sheet = XLSX.utils.json_to_sheet(rows);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Financial Years');
    XLSX.writeFile(book, `Financial_Year_Summary_${currentFy}.xlsx`);
  };

  const selectedRuleDef = DOC_SERIES_DEFS.find((d) => d.key === selectedDocKey) || DOC_SERIES_DEFS[0];
  const selectedRuleSerial = serials[selectedRuleDef.key] || 1;
  const previewDateObj = previewDate ? new Date(previewDate) : new Date();
  const nextApril1 = `${currentRange.startYear + 1}-04-01`;

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Financial Year End &amp; Auto Numbering</h1>
          <p className="eway-header-sub">Continuous automatic financial year switching and document numbering — no manual year closing required.</p>
        </div>
        <div className="eway-header-actions">
          <span className="pp-badge st-processing" style={{ padding: '0.45rem 0.9rem', fontSize: '0.78rem' }}>
            <CheckCircle2 size={14} style={{ marginRight: 5 }} /> Auto FY &amp; Auto Numbering – Continuous
          </span>
        </div>
      </header>

      {/* 3 Sub-Tabs */}
      <div className="pp-tab-row" style={{ marginBottom: '0.85rem' }}>
        <button type="button" className={`pp-tab-pill${activeTab === 'setup' ? ' is-active' : ''}`} onClick={() => setActiveTab('setup')}>
          <Settings2 size={14} /> FY &amp; Numbering Setup
        </button>
        <button type="button" className={`pp-tab-pill${activeTab === 'calendar' ? ' is-active' : ''}`} onClick={() => setActiveTab('calendar')}>
          <History size={14} /> FY Calendar &amp; History
        </button>
        <button type="button" className={`pp-tab-pill${activeTab === 'preview' ? ' is-active' : ''}`} onClick={() => setActiveTab('preview')}>
          <Hash size={14} /> Numbering Preview
        </button>
      </div>

      {/* TAB 1: FY & NUMBERING SETUP */}
      {activeTab === 'setup' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <div className="pfd-panel" style={{ padding: '0.8rem 1rem', display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: '1rem', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', background: 'var(--brand-purple-light)', padding: '0.65rem 0.9rem', borderRadius: 10 }}>
              <Calendar size={22} color="var(--brand-purple)" />
              <div>
                <strong style={{ color: 'var(--brand-purple)', fontSize: '0.95rem' }}>Automatic Financial Year (No Closing Required)</strong>
                <div style={{ fontSize: '0.75rem', color: '#475569' }}>Runs continuously from 01-Apr to 31-Mar every year.</div>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.35rem 0.75rem', fontSize: '0.78rem', color: '#166534' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}><CheckCircle2 size={14} color="#16a34a" /> FY is set once and runs automatically.</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}><CheckCircle2 size={14} color="#16a34a" /> Document numbers reset to 001/0001 for the new FY.</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}><CheckCircle2 size={14} color="#16a34a" /> On 01-Apr, the system switches to the next FY.</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}><CheckCircle2 size={14} color="#16a34a" /> All previous year data remains available for reports.</div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '0.9fr 1.6fr', gap: '0.85rem', alignItems: 'start' }}>
            <section className="pre-card">
              <div className="pre-card-head"><h3 className="pre-card-title">Financial Year Setup</h3></div>
              <div className="pre-card-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', fontSize: '0.82rem' }}>
                <div className="pre-kv-row"><span>FY Start Month *</span><strong>April (01-Apr)</strong></div>
                <div className="pre-kv-row"><span>FY End Month</span><strong>March (31-Mar)</strong></div>
                <div className="pre-kv-row">
                  <span>Current Financial Year (Auto)</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <strong>{formatDisplayFy(currentFy)}</strong>
                    <span className="pp-badge st-processing">Active</span>
                  </span>
                </div>
                <div className="pre-kv-row">
                  <span>Next Financial Year (Auto)</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <strong>{formatDisplayFy(nextFy)}</strong>
                    <span className="pp-badge st-dispatch">Upcoming</span>
                  </span>
                </div>
                <div style={{ background: 'var(--brand-purple-light)', borderRadius: 8, padding: '0.6rem 0.75rem', fontSize: '0.75rem', color: 'var(--brand-purple)', display: 'flex', gap: 6 }}>
                  <Info size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>No need to close the financial year. Data for all years remains available for reports and reference.</span>
                </div>
              </div>
            </section>

            <section className="pre-card">
              <div className="pre-card-head"><h3 className="pre-card-title">Document Numbering Rules (Auto with FY)</h3></div>
              <div className="pp-table-wrap">
                <table className="pp-table">
                  <thead>
                    <tr>
                      <th>Document</th>
                      <th>Prefix</th>
                      <th>Number Format</th>
                      <th>Reset</th>
                      <th style={{ width: 110 }}>Next No.</th>
                      <th>Auto Example</th>
                    </tr>
                  </thead>
                  <tbody>
                    {DOC_SERIES_DEFS.map((def) => {
                      const nextVal = serials[def.key] || 1;
                      const width = def.key === 'MS' ? 3 : 4;
                      const example = generateDocNumber(def.code, nextVal, today);
                      return (
                        <tr key={def.key}>
                          <td style={{ fontWeight: 700 }}>{def.label}</td>
                          <td>{def.prefix}</td>
                          <td style={{ fontSize: '0.75rem', color: '#475569' }}>{def.format}</td>
                          <td>Every FY</td>
                          <td>
                            <input
                              type="number"
                              min="1"
                              className="input-field"
                              style={{ height: 30, width: 78, fontSize: '0.78rem', textAlign: 'center', padding: '0.2rem 0.4rem' }}
                              value={nextVal}
                              onChange={(e) => updateSerial(def.key, e.target.value)}
                            />
                          </td>
                          <td>
                            <span className="pp-badge days-warn" style={{ fontWeight: 800 }}>
                              {example || `${def.prefix}/${currentFy}/${formatDocSerial(nextVal, width)}`}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.15fr', gap: '0.85rem' }}>
            <section className="pre-card">
              <div className="pre-card-head"><h3 className="pre-card-title">FY Status &amp; Timeline</h3></div>
              <div className="pre-card-body" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 130, textAlign: 'center', padding: '0.75rem', borderRadius: 10, background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
                  <CheckCircle2 size={20} color="#16a34a" />
                  <div style={{ fontWeight: 800, fontSize: '1rem', marginTop: 4 }}>{formatDisplayFy(prevFy)}</div>
                  <div style={{ fontSize: '0.72rem', color: '#475569' }}>Previous FY (View Only)</div>
                </div>
                <ArrowRight size={18} color="#94a3b8" />
                <div style={{ flex: 1, minWidth: 130, textAlign: 'center', padding: '0.75rem', borderRadius: 10, background: 'var(--brand-purple-light)', border: '1px solid var(--border-color)' }}>
                  <Calendar size={20} color="var(--brand-purple)" />
                  <div style={{ fontWeight: 800, fontSize: '1rem', marginTop: 4, color: 'var(--brand-purple)' }}>{formatDisplayFy(currentFy)}</div>
                  <div style={{ fontSize: '0.72rem', color: '#475569' }}>Current FY (Active)</div>
                </div>
                <ArrowRight size={18} color="#94a3b8" />
                <div style={{ flex: 1, minWidth: 130, textAlign: 'center', padding: '0.75rem', borderRadius: 10, background: '#eff6ff', border: '1px solid #bfdbfe' }}>
                  <Calendar size={20} color="#2563eb" />
                  <div style={{ fontWeight: 800, fontSize: '1rem', marginTop: 4 }}>{formatDisplayFy(nextFy)}</div>
                  <div style={{ fontSize: '0.72rem', color: '#475569' }}>Next FY (Auto on 01-Apr)</div>
                </div>
              </div>
            </section>

            <section className="pre-card">
              <div className="pre-card-head"><h3 className="pre-card-title">Numbering Preview (Live)</h3></div>
              <div className="pp-table-wrap">
                <table className="pp-table">
                  <thead>
                    <tr><th>Date</th><th>Applicable FY</th><th>Document</th><th>Generated Number</th></tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{today.toLocaleDateString('en-GB')}</td>
                      <td>{formatDisplayFy(currentFy)}</td>
                      <td>Tax Invoice</td>
                      <td><span className="pp-badge days-warn">{generateDocNumber('IN', serials.TI || 1, today)}</span></td>
                    </tr>
                    <tr>
                      <td>{today.toLocaleDateString('en-GB')}</td>
                      <td>{formatDisplayFy(currentFy)}</td>
                      <td>Delivery Challan</td>
                      <td><span className="pp-badge days-warn">{generateDocNumber('DC', serials.DC || 1, today)}</span></td>
                    </tr>
                    <tr>
                      <td>01-Apr-{currentRange.startYear + 1}</td>
                      <td><span className="pp-badge st-processing">{formatDisplayFy(nextFy)} (Auto)</span></td>
                      <td>Tax Invoice</td>
                      <td><span className="pp-badge days-warn">{generateDocNumber('IN', 1, new Date(nextApril1))}</span></td>
                    </tr>
                    <tr>
                      <td>01-Apr-{currentRange.startYear + 1}</td>
                      <td><span className="pp-badge st-processing">{formatDisplayFy(nextFy)} (Auto)</span></td>
                      <td>Packing List</td>
                      <td><span className="pp-badge days-warn">{generateDocNumber('PL', 1, new Date(nextApril1))}</span></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: '0.85rem' }}>
            <section className="pre-card">
              <div className="pre-card-head"><h3 className="pre-card-title">Data Access &amp; Reports</h3></div>
              <div className="pre-card-body" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr auto', gap: '0.65rem', alignItems: 'end' }}>
                <div className="pp-filter-field">
                  <label>Select Financial Year</label>
                  <select className="input-field" value={reportFy} onChange={(e) => setReportFy(e.target.value)}>
                    <option value="all">All Years</option>
                    {fyList.map((f) => <option key={f.code} value={f.code}>FY {formatDisplayFy(f.code)}</option>)}
                  </select>
                </div>
                <div className="pp-filter-field">
                  <label>From Date</label>
                  <DateField className="input-field" value={reportFrom} onChange={(e) => setReportFrom(e.target.value)} />
                </div>
                <div className="pp-filter-field">
                  <label>To Date</label>
                  <DateField className="input-field" value={reportTo} onChange={(e) => setReportTo(e.target.value)} />
                </div>
                <button type="button" className="pp-search-btn" onClick={exportFySummaryExcel}>
                  <FileSpreadsheet size={14} /> Export Report
                </button>
              </div>
            </section>

            <section className="pre-card">
              <div className="pre-card-head"><h3 className="pre-card-title">Key Benefits</h3></div>
              <div className="pre-card-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.8rem', color: '#1e293b' }}>
                <div><CheckCircle2 size={13} color="#16a34a" style={{ marginRight: 6 }} />FY, document date and numbering work automatically.</div>
                <div><CheckCircle2 size={13} color="#16a34a" style={{ marginRight: 6 }} />Continuous working — no manual FY closing.</div>
                <div><CheckCircle2 size={13} color="#16a34a" style={{ marginRight: 6 }} />Easy access to current and previous year data.</div>
                <div><CheckCircle2 size={13} color="#16a34a" style={{ marginRight: 6 }} />Accurate and gap-free document numbering.</div>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: FY CALENDAR & HISTORY */}
      {activeTab === 'calendar' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '0.65rem' }}>
            <div className="pfd-kpi-card is-tint-green">
              <div className="pfd-kpi-icon" style={{ background: '#dcfce7', color: '#15803d' }}><Calendar size={18} /></div>
              <div><div className="pfd-kpi-label">Current Financial Year</div><div className="pfd-kpi-val">{formatDisplayFy(currentFy)}</div></div>
            </div>
            <div className="pfd-kpi-card is-tint-purple">
              <div className="pfd-kpi-icon" style={{ background: '#ede9fe', color: 'var(--brand-purple)' }}><Calendar size={18} /></div>
              <div><div className="pfd-kpi-label">FY Start Date</div><div className="pfd-kpi-val">{activeFyRow.fromLabel}</div></div>
            </div>
            <div className="pfd-kpi-card is-tint-blue">
              <div className="pfd-kpi-icon" style={{ background: '#dbeafe', color: '#2563eb' }}><Calendar size={18} /></div>
              <div><div className="pfd-kpi-label">FY End Date</div><div className="pfd-kpi-val">{activeFyRow.toLabel}</div></div>
            </div>
            <div className="pfd-kpi-card is-tint-purple">
              <div className="pfd-kpi-icon" style={{ background: '#ede9fe', color: 'var(--brand-purple)' }}><FileText size={18} /></div>
              <div><div className="pfd-kpi-label">Total Invoices ({formatDisplayFy(currentFy)})</div><div className="pfd-kpi-val">{activeFyRow.tiCount}</div></div>
            </div>
            <div className="pfd-kpi-card is-tint-purple">
              <div className="pfd-kpi-icon" style={{ background: '#ede9fe', color: 'var(--brand-purple)' }}><FileText size={18} /></div>
              <div><div className="pfd-kpi-label">Invoice Value ({formatDisplayFy(currentFy)})</div><div className="pfd-kpi-val">₹ {formatMoney(activeFyRow.tiValue, { grouped: true })}</div></div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 0.9fr', gap: '0.85rem', alignItems: 'start' }}>
            <section className="pre-card">
              <div className="pre-card-head"><h3 className="pre-card-title">Financial Year List (Auto Generated)</h3></div>
              <div className="pp-table-wrap">
                <table className="pp-table">
                  <thead>
                    <tr>
                      <th>Sr. No.</th>
                      <th>Financial Year</th>
                      <th>From Date</th>
                      <th>To Date</th>
                      <th>Status</th>
                      <th style={{ textAlign: 'center' }}>Invoices</th>
                      <th style={{ textAlign: 'right' }}>Total Invoice Value (₹)</th>
                      <th style={{ textAlign: 'center' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fyList.map((f, idx) => (
                      <tr key={f.code} style={{ background: f.code === selectedHistoryFy ? '#f0fdf4' : undefined }}>
                        <td style={{ fontWeight: 700 }}>{idx + 1}</td>
                        <td style={{ fontWeight: 700 }}>{formatDisplayFy(f.code)}</td>
                        <td>{f.fromLabel}</td>
                        <td>{f.toLabel}</td>
                        <td>
                          <span className={`pp-badge ${f.status === 'Active' ? 'st-processing' : f.status === 'Upcoming' ? 'st-dispatch' : 'st-planning'}`}>
                            {f.status}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center', fontWeight: 700 }}>{f.tiCount}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(f.tiValue, { grouped: true })}</td>
                        <td style={{ textAlign: 'center' }}>
                          <button type="button" className="ppf-mini-btn" onClick={() => setSelectedHistoryFy(f.code)}>
                            <Eye size={12} /> View
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="pre-card">
              <div className="pre-card-head"><h3 className="pre-card-title">Selected FY Details</h3></div>
              <div>
                <div className="pre-kv-row"><span>Financial Year</span><strong>{formatDisplayFy(inspectedFyRow.code)}</strong></div>
                <div className="pre-kv-row"><span>From Date</span><strong>{inspectedFyRow.fromLabel}</strong></div>
                <div className="pre-kv-row"><span>To Date</span><strong>{inspectedFyRow.toLabel}</strong></div>
                <div className="pre-kv-row">
                  <span>Status</span>
                  <span className={`pp-badge ${inspectedFyRow.status === 'Active' ? 'st-processing' : 'st-planning'}`}>{inspectedFyRow.status}</span>
                </div>
                <div className="pre-kv-row"><span>Total Invoices</span><strong>{inspectedFyRow.tiCount}</strong></div>
                <div className="pre-kv-row"><span>Total Invoice Value</span><strong>₹ {formatMoney(inspectedFyRow.tiValue, { grouped: true })}</strong></div>
              </div>
            </section>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1.45fr 1fr', gap: '0.85rem' }}>
            <section className="pre-card">
              <div className="pre-card-head"><h3 className="pre-card-title">Document Count – Year Wise</h3></div>
              <div className="pp-table-wrap">
                <table className="pp-table">
                  <thead>
                    <tr><th>Financial Year</th><th>TI</th><th>PI</th><th>DC</th><th>PL</th><th>CN</th><th>DN</th><th>RC</th><th>Total</th></tr>
                  </thead>
                  <tbody>
                    {fyList.slice(1, 4).map((f) => (
                      <tr key={`cnt-${f.code}`}>
                        <td style={{ fontWeight: 700 }}>{formatDisplayFy(f.code)}</td>
                        <td>{f.tiCount}</td>
                        <td>{f.piCount}</td>
                        <td>{f.dcCount}</td>
                        <td>{f.plCount}</td>
                        <td>{f.cnCount}</td>
                        <td>{f.dnCount}</td>
                        <td>{f.rcCount}</td>
                        <td style={{ fontWeight: 800, color: 'var(--brand-purple)' }}>{f.totalDocs}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="pre-card">
              <div className="pre-card-head"><h3 className="pre-card-title"><Zap size={15} /> Quick Actions</h3></div>
              <div className="pfd-quick-grid">
                <button type="button" className="pfd-quick-btn" onClick={() => navigate('/reports')}>
                  <FileText size={18} color="var(--brand-purple)" /><div><strong>View Reports</strong><span>Current &amp; Previous FY</span></div>
                </button>
                <button type="button" className="pfd-quick-btn" onClick={() => navigate('/tax-invoice')}>
                  <Search size={18} color="var(--brand-purple)" /><div><strong>Search Any FY</strong><span>Tax Invoices &amp; Docs</span></div>
                </button>
                <button type="button" className="pfd-quick-btn" onClick={exportFySummaryExcel}>
                  <FileSpreadsheet size={18} color="#16a34a" /><div><strong>Export FY Summary</strong><span>Download Excel</span></div>
                </button>
                <button type="button" className="pfd-quick-btn" onClick={() => window.print()}>
                  <Printer size={18} color="var(--brand-purple)" /><div><strong>Print FY List</strong><span>Print Summary</span></div>
                </button>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 3: NUMBERING PREVIEW */}
      {activeTab === 'preview' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <section className="pre-card">
            <div className="pre-card-body" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr auto', gap: '0.75rem', alignItems: 'end' }}>
              <div className="pp-filter-field">
                <label>Document Type</label>
                <select className="input-field" value={previewDocFilter} onChange={(e) => setPreviewDocFilter(e.target.value)}>
                  <option value="all">All Documents</option>
                  {DOC_SERIES_DEFS.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
                </select>
              </div>
              <div className="pp-filter-field">
                <label>Document Date (for Preview)</label>
                <DateField className="input-field" value={previewDate} onChange={(e) => setPreviewDate(e.target.value)} />
              </div>
              <div className="pp-filter-field">
                <label>Applicable Financial Year</label>
                <input type="text" className="input-field" readOnly value={`FY ${formatDisplayFy(fyFromIso(previewDate))}`} style={{ background: 'var(--brand-purple-light)', fontWeight: 700, color: 'var(--brand-purple)' }} />
              </div>
              <button type="button" className="pp-search-btn" onClick={() => setPreviewDate(previewDate || new Date().toISOString().slice(0, 10))}>
                <Search size={14} /> Show Preview
              </button>
            </div>
          </section>

          <div style={{ display: 'grid', gridTemplateColumns: '1.65fr 0.9fr', gap: '0.85rem', alignItems: 'start' }}>
            <section className="pre-card">
              <div className="pre-card-head">
                <h3 className="pre-card-title">Document Numbering Series (FY {formatDisplayFy(fyFromIso(previewDate))})</h3>
              </div>
              <div className="pp-table-wrap">
                <table className="pp-table">
                  <thead>
                    <tr>
                      <th>Sr. No.</th>
                      <th>Document</th>
                      <th>Prefix</th>
                      <th>Format</th>
                      <th>Last No. (This FY)</th>
                      <th>Next No.</th>
                      <th>Auto Preview</th>
                    </tr>
                  </thead>
                  <tbody>
                    {DOC_SERIES_DEFS
                      .filter((d) => previewDocFilter === 'all' || d.key === previewDocFilter)
                      .map((def, idx) => {
                        const nextVal = serials[def.key] || 1;
                        const width = def.key === 'MS' ? 3 : 4;
                        const previewNum = generateDocNumber(def.code, nextVal, previewDateObj);
                        return (
                          <tr
                            key={`prev-${def.key}`}
                            onClick={() => setSelectedDocKey(def.key)}
                            style={{ cursor: 'pointer', background: selectedDocKey === def.key ? 'var(--brand-purple-light)' : undefined }}
                          >
                            <td style={{ fontWeight: 700 }}>{idx + 1}</td>
                            <td style={{ fontWeight: 700 }}>{def.label}</td>
                            <td>{def.prefix}</td>
                            <td style={{ fontSize: '0.75rem' }}>{def.format}</td>
                            <td style={{ fontWeight: 600 }}>{lastDocForSeries(def)}</td>
                            <td><span className="pp-badge st-processing">{formatDocSerial(nextVal, width)}</span></td>
                            <td><span className="pp-badge st-planning">{previewNum}</span></td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="pre-card">
              <div className="pre-card-head"><h3 className="pre-card-title">Numbering Rule (Selected Document)</h3></div>
              <div>
                <div className="pre-kv-row"><span>Document</span><strong>{selectedRuleDef.label}</strong></div>
                <div className="pre-kv-row"><span>Prefix</span><strong>{selectedRuleDef.prefix}</strong></div>
                <div className="pre-kv-row"><span>Format</span><strong>{selectedRuleDef.format}</strong></div>
                <div className="pre-kv-row"><span>Financial Year</span><strong>{formatDisplayFy(fyFromIso(previewDate))}</strong></div>
                <div className="pre-kv-row"><span>Increment</span><strong>1 (Continuous)</strong></div>
                <div className="pre-kv-row"><span>Reset</span><strong>Auto (on new FY)</strong></div>
                <div className="pre-kv-row"><span>Next Number</span><span className="pp-badge st-processing">{formatDocSerial(selectedRuleSerial, selectedRuleDef.key === 'MS' ? 3 : 4)}</span></div>
                <div className="pre-kv-row"><span>Number Preview</span><span className="pp-badge st-planning">{generateDocNumber(selectedRuleDef.code, selectedRuleSerial, previewDateObj)}</span></div>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
};

export default FinancialYearEnd;

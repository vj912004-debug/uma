import React, { useMemo, useState } from 'react';
import {
  Users, Search, RotateCcw, Wallet, ArrowDownCircle, ArrowUpCircle, Scale,
  FileText, FileSpreadsheet, Printer, Eye, X
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAppContext } from '../context/AppContext';
import { formatMoney } from '../utils/numberFormat';
import { formatDate } from '../utils/dateUtils';
import { getFinancialYear } from '../utils/numbering';
import { promptPrintPrefs } from '../utils/promptPrintPrefs';
import { renderSupplierLedgerPdf } from '../utils/supplierLedgerPdf';
import SearchableSelect from '../components/SearchableSelect';
import DateField from '../components/DateField';

const fyRange = (fyCode) => {
  const [y1s] = String(fyCode || '26-27').split('-');
  const startYear = 2000 + (parseInt(y1s, 10) || 26);
  return {
    from: `${startYear}-04-01`,
    to: `${startYear + 1}-03-31`
  };
};

const formatDisplayFy = (fyCode) => String(fyCode || '').replace('-', ' – ');

const parseAmt = (v) => {
  const n = parseFloat(String(v ?? '').replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

const SupplierLedger = () => {
  const { data } = useAppContext();
  const currentFy = getFinancialYear(new Date());
  const startYear = 2000 + (parseInt(currentFy.split('-')[0], 10) || 26);

  const fyOptions = useMemo(() => ([
    { code: `${String(startYear + 1).slice(-2)}-${String(startYear + 2).slice(-2)}`, label: `${startYear + 1} – ${String(startYear + 2).slice(-2)} (Upcoming)` },
    { code: currentFy, label: formatDisplayFy(currentFy) },
    { code: `${String(startYear - 1).slice(-2)}-${String(startYear).slice(-2)}`, label: `${startYear - 1} – ${String(startYear).slice(-2)}` },
    { code: `${String(startYear - 2).slice(-2)}-${String(startYear - 1).slice(-2)}`, label: `${startYear - 2} – ${String(startYear - 1).slice(-2)}` },
    { code: `${String(startYear - 3).slice(-2)}-${String(startYear - 2).slice(-2)}`, label: `${startYear - 3} – ${String(startYear - 2).slice(-2)}` }
  ]), [currentFy, startYear]);

  const suppliers = useMemo(() => {
    const map = new Map();
    const upsert = (name, info = {}) => {
      const clean = String(name || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      const prev = map.get(key) || { name: clean, gstin: '', location: '' };
      map.set(key, {
        name: prev.name || clean,
        gstin: prev.gstin || info.gstin || '',
        location: prev.location || info.location || ''
      });
    };
    (data.parties || []).filter((p) => !p.isDeleted).forEach((p) => {
      upsert(p.name, {
        gstin: p.gstinBill || p.gstin || '',
        location: [p.city, p.state || p.billState].filter(Boolean).join(', ')
      });
    });
    (data.invoices || []).filter((inv) => !inv.isDeleted).forEach((inv) => {
      upsert(inv.partyName || inv.customerName, { gstin: inv.gstinBill || inv.gstin || '' });
    });
    (data.payments || []).filter((p) => !p.isDeleted).forEach((p) => {
      upsert(p.partyName || p.customerName);
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [data.parties, data.invoices, data.payments]);

  const [selectedFy, setSelectedFy] = useState(currentFy);
  const [selectedSupplier, setSelectedSupplier] = useState(() => suppliers[0]?.name || '');
  const [fromDate, setFromDate] = useState(() => fyRange(currentFy).from);
  const [toDate, setToDate] = useState(() => fyRange(currentFy).to);
  const [txType, setTxType] = useState('all');
  const [showStatementModal, setShowStatementModal] = useState(false);
  const [showSummaryModal, setShowSummaryModal] = useState(false);

  const activeSupplierName = selectedSupplier || suppliers[0]?.name || '';
  const activeSupplier = suppliers.find((s) => s.name === activeSupplierName) || { name: activeSupplierName, gstin: '—', location: '—' };

  const handleFyChange = (nextFy) => {
    setSelectedFy(nextFy);
    const r = fyRange(nextFy);
    setFromDate(r.from);
    setToDate(r.to);
  };

  const buildLedgerForSupplier = (customerName) => {
    const key = String(customerName || '').trim().toLowerCase();
    if (!key) return { opening: 0, entries: [], totalDebit: 0, totalCredit: 0, closing: 0 };

    const allEvents = [];
    // Tax Invoices -> Debit (receivable from customer)
    (data.invoices || []).filter((inv) => !inv.isDeleted).forEach((inv) => {
      const no = String(inv.invoiceNo || inv.docNo || '');
      if (no.includes('/PI/') || inv.docType === 'PI' || inv.type === 'proforma') return;
      const cName = String(inv.partyName || inv.customerName || '').trim().toLowerCase();
      if (cName !== key) return;
      const amt = parseAmt(inv.total ?? inv.grandTotal ?? inv.netAmount ?? inv.amount);
      allEvents.push({
        id: `inv-${inv.id}`,
        date: String(inv.date || inv.invoiceDate || inv.createdAt || '').slice(0, 10),
        particulars: inv.productName ? `Sales Invoice – ${inv.productName}` : 'Sales Invoice',
        docType: 'TI',
        docNo: no || '—',
        debit: amt,
        credit: 0,
        kind: 'invoice'
      });
    });

    // Receipts / Payments -> Credit (received from customer)
    (data.payments || []).filter((p) => !p.isDeleted).forEach((p) => {
      const cName = String(p.partyName || p.customerName || '').trim().toLowerCase();
      if (cName !== key) return;
      const amt = parseAmt(p.amount);
      const tds = parseAmt(p.tds);
      const date = String(p.date || p.createdAt || '').slice(0, 10);
      if (amt > 0) {
        allEvents.push({
          id: `pay-${p.id}`,
          date,
          particulars: `${p.paymentMode || 'Bank Receipt'} – Payment${p.referenceNo ? ` (UTR: ${p.referenceNo})` : ''}`,
          docType: 'RC',
          docNo: p.receiptNo || p.referenceNo || '—',
          debit: 0,
          credit: amt,
          kind: 'receipt'
        });
      }
      if (tds > 0) {
        allEvents.push({
          id: `tds-${p.id}`,
          date,
          particulars: 'TDS Deducted by Customer',
          docType: 'TDS',
          docNo: p.receiptNo || '—',
          debit: 0,
          credit: tds,
          kind: 'receipt'
        });
      }
    });

    // Debit Notes -> Debit
    (data.debitNotes || []).filter((d) => !d.isDeleted).forEach((d) => {
      const cName = String(d.partyName || '').trim().toLowerCase();
      if (cName !== key) return;
      allEvents.push({
        id: `dn-${d.id}`,
        date: String(d.date || d.createdAt || '').slice(0, 10),
        particulars: d.reason || d.particulars || 'Debit Note',
        docType: 'DN',
        docNo: d.noteNo || '—',
        debit: parseAmt(d.amount),
        credit: 0,
        kind: 'note'
      });
    });

    // Credit Notes -> Credit
    (data.creditNotes || []).filter((c) => !c.isDeleted).forEach((c) => {
      const cName = String(c.partyName || '').trim().toLowerCase();
      if (cName !== key) return;
      allEvents.push({
        id: `cn-${c.id}`,
        date: String(c.date || c.createdAt || '').slice(0, 10),
        particulars: c.reason || c.particulars || 'Credit Note',
        docType: 'CN',
        docNo: c.noteNo || '—',
        debit: 0,
        credit: parseAmt(c.amount),
        kind: 'note'
      });
    });

    allEvents.sort((a, b) => (a.date || '').localeCompare(b.date || ''));

    // Opening balance before fromDate (Dr - Cr for customer receivable)
    let opening = 0;
    const inPeriod = [];
    allEvents.forEach((ev) => {
      if (fromDate && ev.date && ev.date < fromDate) {
        opening += ev.debit - ev.credit;
        return;
      }
      if (toDate && ev.date && ev.date > toDate) return;
      if (txType !== 'all' && ev.kind !== txType) return;
      inPeriod.push(ev);
    });

    let running = opening;
    const entries = inPeriod.map((ev) => {
      running += ev.debit - ev.credit;
      return { ...ev, balance: running };
    });

    const totalDebit = entries.reduce((s, e) => s + e.debit, 0);
    const totalCredit = entries.reduce((s, e) => s + e.credit, 0);
    return { opening, entries, totalDebit, totalCredit, closing: running };
  };

  const ledger = useMemo(
    () => buildLedgerForSupplier(activeSupplierName),
    [activeSupplierName, fromDate, toDate, txType, data.invoices, data.payments, data.debitNotes, data.creditNotes]
  );

  const fmtBal = (val) => {
    const abs = formatMoney(Math.abs(val), { grouped: true });
    if (Math.abs(val) < 0.01) return `0.00`;
    return `${abs} ${val >= 0 ? 'Dr' : 'Cr'}`;
  };

  const exportCols = [
    { label: 'Date', key: 'date' },
    { label: 'Particulars', key: 'particulars' },
    { label: 'Doc Type', key: 'docType' },
    { label: 'Doc No.', key: 'docNo' },
    { label: 'Debit (₹)', key: 'debit', type: 'money' },
    { label: 'Credit (₹)', key: 'credit', type: 'money' },
    { label: 'Balance (₹)', key: 'balanceLabel' }
  ];

  const exportRows = ledger.entries.map((e) => ({
    date: e.date ? formatDate(e.date) : '—',
    particulars: e.particulars,
    docType: e.docType,
    docNo: e.docNo,
    debit: e.debit,
    credit: e.credit,
    balanceLabel: fmtBal(e.balance)
  }));

  const handleExportExcel = () => {
    const sheet = XLSX.utils.json_to_sheet(exportRows.length ? exportRows : [{ Note: 'No transactions' }]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Customer Ledger');
    XLSX.writeFile(book, `Customer_Ledger_${activeSupplierName || 'All'}_${selectedFy}.xlsx`);
  };

  const supplierSummaryRows = useMemo(
    () => suppliers.map((s) => ({ ...s, ...buildLedgerForSupplier(s.name) })),
    [suppliers, fromDate, toDate, data.invoices, data.payments, data.debitNotes, data.creditNotes]
  );

  const txTypeLabelMap = {
    all: 'All Transactions',
    invoice: 'Sales Invoices (TI)',
    receipt: 'Receipts & TDS',
    note: 'Debit / Credit Notes'
  };

  const txSummary = useMemo(() => ({
    invoices: ledger.entries.filter((e) => e.docType === 'TI').length,
    receipts: ledger.entries.filter((e) => e.docType === 'RC').length,
    tds: ledger.entries.filter((e) => e.docType === 'TDS').length,
    notes: ledger.entries.filter((e) => e.docType === 'DN' || e.docType === 'CN').length
  }), [ledger.entries]);

  const ageing = useMemo(() => {
    const out = { b0: 0, b31: 0, b61: 0, b91: 0, b180: 0, total: ledger.closing };
    if (ledger.closing <= 0) return out;
    const asOnMs = toDate ? new Date(`${toDate}T00:00:00`).getTime() : Date.now();
    let remaining = ledger.closing;
    const debits = [...ledger.entries].filter((e) => e.debit > 0).reverse();
    for (const d of debits) {
      if (remaining <= 0) break;
      const alloc = Math.min(remaining, d.debit);
      remaining -= alloc;
      const dtMs = d.date ? new Date(`${d.date}T00:00:00`).getTime() : asOnMs;
      const days = Math.max(0, Math.floor((asOnMs - dtMs) / 86400000));
      if (days <= 30) out.b0 += alloc;
      else if (days <= 60) out.b31 += alloc;
      else if (days <= 90) out.b61 += alloc;
      else if (days <= 180) out.b91 += alloc;
      else out.b180 += alloc;
    }
    if (remaining > 0) out.b180 += remaining;
    return out;
  }, [ledger.entries, ledger.closing, toDate]);

  const handleLedgerPdf = async (mode = 'save') => {
    const printPrefs = await promptPrintPrefs({ mode, docType: 'Customer Ledger' });
    if (!printPrefs) return;
    await renderSupplierLedgerPdf({
      supplier: activeSupplier,
      fyLabel: formatDisplayFy(selectedFy),
      fromDate,
      toDate,
      txTypeLabel: txTypeLabelMap[txType] || 'All Transactions',
      ledger,
      txSummary,
      ageing,
      companyProfile: data.companyProfile,
      mode,
      printPrefs
    });
  };

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Customer Ledger</h1>
          <p className="eway-header-sub">View customer-wise transactions with opening, debit, credit and closing balances (FY-wise).</p>
        </div>
      </header>

      {/* Filter Bar */}
      <div className="pfd-filter-bar" style={{ gridTemplateColumns: '0.95fr 1.35fr 0.9fr 0.9fr 1fr auto' }}>
        <div className="pp-filter-field">
          <label>Financial Year <span style={{ color: '#dc2626' }}>*</span></label>
          <select className="input-field" value={selectedFy} onChange={(e) => handleFyChange(e.target.value)}>
            {fyOptions.map((fy) => (
              <option key={fy.code} value={fy.code}>{fy.label}</option>
            ))}
          </select>
        </div>
        <div className="pp-filter-field">
          <label>Customer <span style={{ color: '#dc2626' }}>*</span></label>
          <SearchableSelect className="input-field" value={activeSupplierName} onChange={(e) => setSelectedSupplier(e.target.value)}>
            <option value="">-- Select Customer --</option>
            {suppliers.map((s) => (
              <option key={s.name} value={s.name}>{s.name}</option>
            ))}
          </SearchableSelect>
        </div>
        <div className="pp-filter-field">
          <label>From Date</label>
          <DateField className="input-field" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        </div>
        <div className="pp-filter-field">
          <label>To Date</label>
          <DateField className="input-field" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </div>
        <div className="pp-filter-field">
          <label>Transaction Type</label>
          <select className="input-field" value={txType} onChange={(e) => setTxType(e.target.value)}>
            <option value="all">All Transactions</option>
            <option value="invoice">Sales Invoices (TI)</option>
            <option value="receipt">Receipts &amp; TDS</option>
            <option value="note">Debit / Credit Notes</option>
          </select>
        </div>
        <div className="pp-filter-actions">
          <button type="button" className="pp-search-btn" onClick={() => setTxType(txType)}>
            <Search size={14} /> Search
          </button>
          <button
            type="button"
            className="pp-reset-btn"
            title="Reset Filters"
            onClick={() => {
              handleFyChange(currentFy);
              setTxType('all');
            }}
          >
            <RotateCcw size={14} />
          </button>
        </div>
      </div>

      {/* Supplier Details + 4 KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.15fr repeat(4, minmax(0, 1fr))', gap: '0.65rem', marginBottom: '0.85rem' }}>
        <div className="pfd-kpi-card" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '0.2rem' }}>
          <div style={{ fontWeight: 800, fontSize: '0.92rem', color: 'var(--brand-purple)' }}>{activeSupplier.name || 'No Customer Selected'}</div>
          <div style={{ fontSize: '0.74rem', color: '#475569' }}><strong>GSTIN:</strong> {activeSupplier.gstin || '—'}</div>
          <div style={{ fontSize: '0.74rem', color: '#475569' }}><strong>Location:</strong> {activeSupplier.location || '—'}</div>
        </div>
        <div className="pfd-kpi-card is-tint-purple">
          <div className="pfd-kpi-icon" style={{ background: '#ede9fe', color: 'var(--brand-purple)' }}><Wallet size={18} /></div>
          <div><div className="pfd-kpi-label">Opening Balance</div><div className="pfd-kpi-val">₹ {fmtBal(ledger.opening)}</div></div>
        </div>
        <div className="pfd-kpi-card is-tint-green">
          <div className="pfd-kpi-icon" style={{ background: '#dcfce7', color: '#15803d' }}><ArrowDownCircle size={18} /></div>
          <div><div className="pfd-kpi-label">Total Debit</div><div className="pfd-kpi-val">₹ {formatMoney(ledger.totalDebit, { grouped: true })}</div></div>
        </div>
        <div className="pfd-kpi-card is-tint-red">
          <div className="pfd-kpi-icon" style={{ background: '#fee2e2', color: '#dc2626' }}><ArrowUpCircle size={18} /></div>
          <div><div className="pfd-kpi-label">Total Credit</div><div className="pfd-kpi-val">₹ {formatMoney(ledger.totalCredit, { grouped: true })}</div></div>
        </div>
        <div className="pfd-kpi-card is-tint-blue">
          <div className="pfd-kpi-icon" style={{ background: '#dbeafe', color: '#2563eb' }}><Scale size={18} /></div>
          <div><div className="pfd-kpi-label">Closing Balance</div><div className="pfd-kpi-val">₹ {fmtBal(ledger.closing)}</div></div>
        </div>
      </div>

      {/* Ledger Table */}
      <div className="pp-table-card" style={{ marginBottom: '0.85rem' }}>
        <div className="pp-table-wrap">
          <table className="pp-table">
            <thead>
              <tr>
                <th style={{ width: 64 }}>Sr. No.</th>
                <th>Date</th>
                <th>Document No.</th>
                <th>Particulars</th>
                <th>Doc Type</th>
                <th style={{ textAlign: 'right' }}>Debit (₹)</th>
                <th style={{ textAlign: 'right' }}>Credit (₹)</th>
                <th style={{ textAlign: 'right' }}>Balance (₹)</th>
              </tr>
            </thead>
            <tbody>
              <tr style={{ background: '#fffbeb', fontWeight: 700 }}>
                <td />
                <td>{fromDate ? formatDate(fromDate) : '—'}</td>
                <td />
                <td style={{ color: '#92400e' }}>Opening Balance (Brought Forward)</td>
                <td />
                <td style={{ textAlign: 'right' }}>{ledger.opening < 0 ? formatMoney(Math.abs(ledger.opening), { grouped: true }) : '—'}</td>
                <td style={{ textAlign: 'right' }}>{ledger.opening > 0 ? formatMoney(ledger.opening, { grouped: true }) : '—'}</td>
                <td style={{ textAlign: 'right', color: '#92400e' }}>{fmtBal(ledger.opening)}</td>
              </tr>
              {ledger.entries.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    No ledger transactions found for {activeSupplier.name || 'this customer'} in the selected period.
                  </td>
                </tr>
              ) : ledger.entries.map((row, idx) => (
                <tr key={row.id}>
                  <td style={{ fontWeight: 700 }}>{idx + 1}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{row.date ? formatDate(row.date) : '—'}</td>
                  <td style={{ fontWeight: 600, color: 'var(--brand-purple)' }}>{row.docNo}</td>
                  <td style={{ fontWeight: 600 }}>{row.particulars}</td>
                  <td><span className="pp-badge st-planning">{row.docType}</span></td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>{row.debit > 0 ? formatMoney(row.debit, { grouped: true }) : '—'}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>{row.credit > 0 ? formatMoney(row.credit, { grouped: true }) : '—'}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{fmtBal(row.balance)}</td>
                </tr>
              ))}
              <tr style={{ background: 'var(--brand-purple-light)', fontWeight: 800 }}>
                <td colSpan={5} style={{ textAlign: 'right' }}>Total</td>
                <td style={{ textAlign: 'right', color: '#15803d' }}>{formatMoney(ledger.totalDebit, { grouped: true })}</td>
                <td style={{ textAlign: 'right', color: '#dc2626' }}>{formatMoney(ledger.totalCredit, { grouped: true })}</td>
                <td style={{ textAlign: 'right', color: 'var(--brand-purple)' }}>{fmtBal(ledger.closing)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Transaction Summary & Ageing of Outstanding */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.65fr', gap: '0.75rem', marginBottom: '0.85rem' }}>
        <div className="premium-card" style={{ padding: '0.75rem 0.9rem' }}>
          <div style={{ fontWeight: 800, fontSize: '0.82rem', color: 'var(--brand-purple)', marginBottom: '0.45rem' }}>
            Transaction Summary (FY {formatDisplayFy(selectedFy)})
          </div>
          <div style={{ display: 'grid', gap: '0.22rem', fontSize: '0.78rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>No. of Invoices (TI)</span><strong>{txSummary.invoices}</strong></div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>No. of Receipts (RC)</span><strong>{txSummary.receipts}</strong></div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>No. of TDS Entries (TDS)</span><strong>{txSummary.tds}</strong></div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>No. of Debit / Credit Notes</span><strong>{txSummary.notes}</strong></div>
          </div>
        </div>
        <div className="premium-card" style={{ padding: '0.75rem 0.9rem' }}>
          <div style={{ fontWeight: 800, fontSize: '0.82rem', color: 'var(--brand-purple)', marginBottom: '0.45rem' }}>
            Ageing of Outstanding (as on {toDate ? formatDate(toDate) : '—'})
          </div>
          <div className="pp-table-wrap">
            <table className="pp-table" style={{ fontSize: '0.76rem' }}>
              <thead>
                <tr>
                  <th>Current (0–30d)</th>
                  <th>31–60d</th>
                  <th>61–90d</th>
                  <th>91–180d</th>
                  <th>&gt; 180d</th>
                  <th>Total Outstanding</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td style={{ textAlign: 'center', fontWeight: 700 }}>₹ {formatMoney(ageing.b0, { grouped: true })}</td>
                  <td style={{ textAlign: 'center', fontWeight: 700 }}>₹ {formatMoney(ageing.b31, { grouped: true })}</td>
                  <td style={{ textAlign: 'center', fontWeight: 700 }}>₹ {formatMoney(ageing.b61, { grouped: true })}</td>
                  <td style={{ textAlign: 'center', fontWeight: 700 }}>₹ {formatMoney(ageing.b91, { grouped: true })}</td>
                  <td style={{ textAlign: 'center', fontWeight: 700 }}>₹ {formatMoney(ageing.b180, { grouped: true })}</td>
                  <td style={{ textAlign: 'center', fontWeight: 800, color: 'var(--brand-purple)' }}>₹ {fmtBal(ageing.total)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Bottom Action Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={() => setShowStatementModal(true)}>
            <Eye size={15} /> View Statement
          </button>
          <button type="button" className="btn" onClick={() => setShowSummaryModal(true)}>
            <Users size={15} /> Customer Summary
          </button>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={handleExportExcel}>
            <FileSpreadsheet size={15} /> Export Excel
          </button>
          <button
            type="button"
            className="btn btn-export-pdf"
            onClick={() => handleLedgerPdf('save')}
          >
            <FileText size={15} /> Export PDF
          </button>
          <button type="button" className="btn" onClick={() => handleLedgerPdf('print')}>
            <Printer size={15} /> Print
          </button>
        </div>
      </div>

      {/* View Statement Modal */}
      {showStatementModal && (
        <div className="page-form-overlay" onClick={() => setShowStatementModal(false)}>
          <div className="premium-card" style={{ width: 820, maxWidth: '95%', maxHeight: '88vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <h2 style={{ margin: 0, color: 'var(--brand-purple)' }}>Customer Statement — {activeSupplier.name}</h2>
              <button type="button" className="btn" onClick={() => setShowStatementModal(false)}><X size={15} /></button>
            </div>
            <p style={{ marginTop: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              FY {formatDisplayFy(selectedFy)} ({formatDate(fromDate)} to {formatDate(toDate)}) · Closing Balance: <strong>₹ {fmtBal(ledger.closing)}</strong>
            </p>
            <div className="pp-table-wrap">
              <table className="pp-table">
                <thead>
                  <tr><th>Date</th><th>Particulars</th><th>Doc No.</th><th style={{ textAlign: 'right' }}>Debit (₹)</th><th style={{ textAlign: 'right' }}>Credit (₹)</th><th style={{ textAlign: 'right' }}>Balance (₹)</th></tr>
                </thead>
                <tbody>
                  {exportRows.map((r, i) => (
                    <tr key={i}>
                      <td>{r.date}</td>
                      <td>{r.particulars}</td>
                      <td>{r.docNo}</td>
                      <td style={{ textAlign: 'right' }}>{r.debit > 0 ? formatMoney(r.debit, { grouped: true }) : '—'}</td>
                      <td style={{ textAlign: 'right' }}>{r.credit > 0 ? formatMoney(r.credit, { grouped: true }) : '—'}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>{r.balanceLabel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Supplier Summary Modal */}
      {showSummaryModal && (
        <div className="page-form-overlay" onClick={() => setShowSummaryModal(false)}>
          <div className="premium-card" style={{ width: 820, maxWidth: '95%', maxHeight: '88vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <h2 style={{ margin: 0, color: 'var(--brand-purple)' }}>All Customers Summary (FY {formatDisplayFy(selectedFy)})</h2>
              <button type="button" className="btn" onClick={() => setShowSummaryModal(false)}><X size={15} /></button>
            </div>
            <div className="pp-table-wrap">
              <table className="pp-table">
                <thead>
                  <tr><th>Sr. No.</th><th>Customer</th><th style={{ textAlign: 'right' }}>Opening</th><th style={{ textAlign: 'right' }}>Total Debit (₹)</th><th style={{ textAlign: 'right' }}>Total Credit (₹)</th><th style={{ textAlign: 'right' }}>Closing</th></tr>
                </thead>
                <tbody>
                  {supplierSummaryRows.map((s, idx) => (
                    <tr key={s.name} style={{ cursor: 'pointer' }} onClick={() => { setSelectedSupplier(s.name); setShowSummaryModal(false); }}>
                      <td>{idx + 1}</td>
                      <td style={{ fontWeight: 700, color: 'var(--brand-purple)' }}>{s.name}</td>
                      <td style={{ textAlign: 'right' }}>{fmtBal(s.opening)}</td>
                      <td style={{ textAlign: 'right' }}>{formatMoney(s.totalDebit, { grouped: true })}</td>
                      <td style={{ textAlign: 'right' }}>{formatMoney(s.totalCredit, { grouped: true })}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>{fmtBal(s.closing)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SupplierLedger;

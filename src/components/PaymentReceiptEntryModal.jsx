import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X, Plus, RefreshCw, Info, Paperclip, Save, Printer, Check, Eye, Edit2, FileText, Banknote
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { formatMoney } from '../utils/numberFormat';
import { formatDate } from '../utils/dateUtils';
import { getFinancialYear } from '../utils/numbering';
import { MoneyDecimalInput } from './QtyDecimalInput';
import SearchableSelect from './SearchableSelect';
import DateField from './DateField';

const parsePayMoney = (val) => {
  const n = parseFloat(String(val ?? '').replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

const BANK_OPTIONS = [
  'HDFC Bank',
  'ICICI Bank',
  'State Bank of India (SBI)',
  'Axis Bank',
  'Kotak Mahindra Bank',
  'Bank of Baroda',
  'Other'
];

const PAYMENT_MODES = [
  'Bank Transfer (NEFT)',
  'Bank Transfer (RTGS)',
  'Bank Transfer (IMPS)',
  'Cheque',
  'UPI',
  'Cash'
];

const TDS_SECTIONS = [
  '194C - Contract (Job Work)',
  '194J - Professional / Technical',
  '194H - Commission / Brokerage',
  'None'
];

const TDS_RATE_OPTIONS = [
  { value: '', label: '— (Invoice-wise entry)' },
  { value: '1', label: '1% (Individual / HUF)' },
  { value: '2', label: '2% (Company / 194C)' },
  { value: '5', label: '5% (194H)' },
  { value: '10', label: '10% (194J)' }
];

const PaymentReceiptEntryModal = ({
  isOpen,
  onClose,
  initialParty = '',
  billRowsOverride = null,
  onPaymentRecorded = null
}) => {
  const { data, updateData, updateItem } = useAppContext();
  const fileInputRef = useRef(null);

  const [allocationType, setAllocationType] = useState('against'); // 'against' | 'onAccount'
  const [partyName, setPartyName] = useState('');
  const [receiptDate, setReceiptDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [paymentMode, setPaymentMode] = useState('Bank Transfer (NEFT)');
  const [bankName, setBankName] = useState('HDFC Bank');
  const [referenceNo, setReferenceNo] = useState('');
  const [totalBankReceived, setTotalBankReceived] = useState('');
  const [remarks, setRemarks] = useState('');
  const [tdsSection, setTdsSection] = useState('194C - Contract (Job Work)');
  const [tdsRate, setTdsRate] = useState('');
  const [addToTdsRegister, setAddToTdsRegister] = useState(true);
  const [printReceipt, setPrintReceipt] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [allocations, setAllocations] = useState([]);
  const [viewReceipt, setViewReceipt] = useState(null);

  const currentFY = useMemo(() => {
    const d = receiptDate ? new Date(receiptDate) : new Date();
    return getFinancialYear(Number.isNaN(d.getTime()) ? new Date() : d);
  }, [receiptDate]);

  const autoReceiptNo = useMemo(() => {
    const existingCount = (data.payments || []).filter((p) => !p.isDeleted).length + 1;
    return `RC/${currentFY}/${String(existingCount).padStart(4, '0')}`;
  }, [data.payments, currentFY]);

  const partyOptions = useMemo(() => {
    const names = new Set();
    (data.parties || [])
      .filter((p) => !p.isDeleted && p.type === 'Customer' && p.name)
      .forEach((p) => names.add(String(p.name).trim()));
    (data.invoices || [])
      .filter((inv) => !inv.isDeleted && inv.partyName)
      .forEach((inv) => names.add(String(inv.partyName).trim()));
    if (Array.isArray(billRowsOverride)) {
      billRowsOverride.forEach((r) => {
        if (r?.partyName) names.add(String(r.partyName).trim());
      });
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [data.parties, data.invoices, billRowsOverride]);

  const selectedPartyObj = useMemo(() => (
    (data.parties || []).find(
      (p) => !p.isDeleted && String(p.name || '').trim().toLowerCase() === String(partyName || '').trim().toLowerCase()
    ) || null
  ), [data.parties, partyName]);

  const partyPan = useMemo(() => {
    if (selectedPartyObj?.panNumber) return selectedPartyObj.panNumber;
    const gst = String(selectedPartyObj?.gstinBill || selectedPartyObj?.gstin || '').replace(/\s/g, '');
    return gst.length >= 12 ? gst.slice(2, 12) : '—';
  }, [selectedPartyObj]);

  const buildOutstandingForParty = (targetParty) => {
    const key = String(targetParty || '').trim().toLowerCase();
    if (!key) return [];

    if (Array.isArray(billRowsOverride)) {
      return billRowsOverride
        .filter((r) => String(r.partyName || '').trim().toLowerCase() === key && parsePayMoney(r.outstanding) > 0.01)
        .map((r, idx) => {
          const inv = r.invoiceId
            ? (data.invoices || []).find((i) => String(i.id) === String(r.invoiceId))
            : null;
          return {
            key: r.txKey || `row-${idx}-${r.invoiceId || r.id}`,
            invoiceId: r.invoiceId || '',
            receiptId: inv?.receiptId || r.id || '',
            invoiceNo: inv?.invoiceNo || (r.tiNo && r.tiNo !== 'Pending' ? r.tiNo : 'Pending'),
            invoiceDate: inv?.date || r.tiDate || '',
            invoiceAmount: parsePayMoney(r.totalBill || inv?.total),
            outstanding: parsePayMoney(r.outstanding),
            amountPaid: '',
            tdsAmount: '',
            selected: true,
            sourceRow: r
          };
        });
    }

    const payments = (data.payments || []).filter((p) => !p.isDeleted);
    return (data.invoices || [])
      .filter((inv) => !inv.isDeleted && String(inv.partyName || '').trim().toLowerCase() === key)
      .map((inv) => {
        const invTotal = parsePayMoney(inv.total);
        const paid = payments
          .filter((p) => String(p.invoiceId) === String(inv.id))
          .reduce((sum, p) => sum + parsePayMoney(p.amount) + parsePayMoney(p.tds), 0);
        const due = Math.max(0, invTotal - paid);
        return {
          key: `inv-${inv.id}`,
          invoiceId: inv.id,
          receiptId: inv.receiptId || '',
          invoiceNo: inv.invoiceNo || '—',
          invoiceDate: inv.date || '',
          invoiceAmount: invTotal,
          outstanding: due,
          amountPaid: '',
          tdsAmount: '',
          selected: true,
          sourceRow: null
        };
      })
      .filter((item) => item.outstanding > 0.01);
  };

  const redistributeBank = (rows, bankTotalRaw) => {
    let remaining = Math.max(0, parsePayMoney(bankTotalRaw));
    return rows.map((row) => {
      if (!row.selected) return { ...row, amountPaid: '' };
      const tds = parsePayMoney(row.tdsAmount);
      const maxApply = Math.max(0, row.outstanding - tds);
      const apply = remaining > 0.01 && maxApply > 0.01 ? Math.min(maxApply, remaining) : 0;
      if (apply > 0) remaining = Math.max(0, remaining - apply);
      return {
        ...row,
        amountPaid: apply > 0.01 ? String(Number(apply.toFixed(2))) : ''
      };
    });
  };

  useEffect(() => {
    if (!isOpen) return;
    const preferred = String(initialParty || '').trim() || partyOptions[0] || '';
    setAllocationType('against');
    setPartyName(preferred);
    setReceiptDate(new Date().toISOString().split('T')[0]);
    setPaymentMode('Bank Transfer (NEFT)');
    setBankName('HDFC Bank');
    setReferenceNo('');
    setTotalBankReceived('');
    setRemarks('');
    setTdsSection('194C - Contract (Job Work)');
    setTdsRate('');
    setAddToTdsRegister(true);
    setPrintReceipt(false);
    setAttachments([]);
    setViewReceipt(null);
    setAllocations(preferred ? buildOutstandingForParty(preferred) : []);
  }, [isOpen, initialParty]);

  const handlePartyChange = (nextParty) => {
    setPartyName(nextParty);
    const list = buildOutstandingForParty(nextParty);
    setAllocations(totalBankReceived ? redistributeBank(list, totalBankReceived) : list);
  };

  const handleFetchOutstanding = () => {
    const list = buildOutstandingForParty(partyName);
    setAllocations(totalBankReceived ? redistributeBank(list, totalBankReceived) : list);
  };

  const handleAddManualInvoice = () => {
    setAllocations((prev) => [
      ...prev,
      {
        key: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        invoiceId: '',
        receiptId: '',
        invoiceNo: '',
        invoiceDate: receiptDate,
        invoiceAmount: 0,
        outstanding: 0,
        amountPaid: '',
        tdsAmount: '',
        selected: true,
        isManual: true,
        sourceRow: null
      }
    ]);
  };

  const handleTotalBankChange = (val) => {
    setTotalBankReceived(val);
    if (allocationType === 'against') {
      setAllocations((prev) => redistributeBank(prev, val));
    }
  };

  const toggleAllRows = (checked) => {
    setAllocations((prev) => {
      const next = prev.map((r) => ({ ...r, selected: checked }));
      return totalBankReceived ? redistributeBank(next, totalBankReceived) : next;
    });
  };

  const toggleRow = (key) => {
    setAllocations((prev) => {
      const next = prev.map((r) => (
        r.key === key
          ? { ...r, selected: !r.selected, amountPaid: !r.selected ? r.amountPaid : '', tdsAmount: !r.selected ? r.tdsAmount : '' }
          : r
      ));
      return totalBankReceived ? redistributeBank(next, totalBankReceived) : next;
    });
  };

  const patchRow = (key, field, value) => {
    setAllocations((prev) => prev.map((r) => (
      r.key === key ? { ...r, [field]: value, selected: true } : r
    )));
  };

  const patchRowTdsPct = (key, pctStr) => {
    const pct = parseFloat(pctStr);
    setAllocations((prev) => {
      const updated = prev.map((r) => {
        if (r.key !== key) return r;
        if (!Number.isFinite(pct) || pct <= 0) {
          return { ...r, tdsPct: pctStr, selected: true };
        }
        const baseAmt = parsePayMoney(r.outstanding || r.invoiceAmount);
        const tdsVal = baseAmt > 0 ? String(Number(((baseAmt * pct) / 100).toFixed(2))) : '';
        return { ...r, tdsPct: pctStr, tdsAmount: tdsVal, selected: true };
      });
      return totalBankReceived ? redistributeBank(updated, totalBankReceived) : updated;
    });
  };

  const handleTdsRateChange = (nextRate) => {
    setTdsRate(nextRate);
    const pct = parseFloat(nextRate);
    if (!Number.isFinite(pct) || pct <= 0) return;
    setAllocations((prev) => {
      const updated = prev.map((r) => {
        if (!r.selected) return r;
        const baseAmt = parsePayMoney(r.outstanding || r.invoiceAmount);
        const tdsVal = baseAmt > 0 ? String(Number(((baseAmt * pct) / 100).toFixed(2))) : '';
        return { ...r, tdsAmount: tdsVal };
      });
      return totalBankReceived ? redistributeBank(updated, totalBankReceived) : updated;
    });
  };

  const summary = useMemo(() => {
    const selectedRows = allocations.filter((r) => r.selected);
    const totalInvoiceAmt = selectedRows.reduce((s, r) => s + parsePayMoney(r.invoiceAmount || r.outstanding), 0);
    const totalOutstanding = selectedRows.reduce((s, r) => s + parsePayMoney(r.outstanding), 0);
    const totalPaid = allocationType === 'against'
      ? selectedRows.reduce((s, r) => s + parsePayMoney(r.amountPaid), 0)
      : 0;
    const totalTds = allocationType === 'against'
      ? selectedRows.reduce((s, r) => s + parsePayMoney(r.tdsAmount), 0)
      : 0;
    const totalSettlement = totalPaid + totalTds;
    const bankAmt = parsePayMoney(totalBankReceived);
    const unallocated = allocationType === 'onAccount'
      ? bankAmt
      : Math.max(0, bankAmt - totalPaid);
    const balanceDue = Math.max(0, totalOutstanding - totalSettlement);
    return {
      totalInvoiceAmt,
      totalOutstanding,
      totalPaid,
      totalTds,
      totalSettlement,
      unallocated,
      balanceDue
    };
  }, [allocations, allocationType, totalBankReceived]);

  const recentReceipts = useMemo(() => {
    const key = String(partyName || '').trim().toLowerCase();
    const list = (data.payments || []).filter((p) => {
      if (p.isDeleted) return false;
      if (!key) return true;
      return String(p.partyName || '').trim().toLowerCase() === key;
    });

    const grouped = [];
    const map = {};
    list.slice().reverse().forEach((p) => {
      const gKey = p.receiptNo || `${p.date || ''}::${p.referenceNo || ''}::${p.id}`;
      if (!map[gKey]) {
        map[gKey] = {
          id: p.id,
          receiptNo: p.receiptNo || `RC/${currentFY}/${String(p.id).slice(-4)}`,
          date: p.date,
          referenceNo: p.referenceNo || '—',
          paymentMode: p.paymentMode || 'Bank Transfer',
          received: 0,
          allocated: 0,
          tds: 0,
          onAccount: 0,
          invoiceCount: 0,
          remarks: p.remarks || '',
          partyName: p.partyName || ''
        };
        grouped.push(map[gKey]);
      }
      const amt = parsePayMoney(p.amount);
      const tds = parsePayMoney(p.tds);
      map[gKey].received += amt;
      if (p.allocationType === 'onAccount' || p.isOnAccount) {
        map[gKey].onAccount += amt;
      } else {
        map[gKey].allocated += amt;
        if (p.invoiceNo || p.invoiceId) map[gKey].invoiceCount += 1;
      }
      map[gKey].tds += tds;
    });
    return grouped.slice(0, 8);
  }, [data.payments, partyName, currentFY]);

  const handleFilePick = (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setAttachments((prev) => [
      ...prev,
      ...files.map((f) => ({
        id: `${Date.now()}-${f.name}`,
        name: f.name,
        sizeKb: Math.max(1, Math.round(f.size / 1024))
      }))
    ]);
    e.target.value = '';
  };

  const handleSaveReceipt = (e) => {
    e.preventDefault();
    if (!partyName) {
      alert('Please select a Customer / Party.');
      return;
    }
    const stamp = Date.now();
    const bankAmt = parsePayMoney(totalBankReceived);

    if (allocationType === 'onAccount') {
      if (bankAmt <= 0) {
        alert('Please enter Total Amount Received (Bank) for the On Account receipt.');
        return;
      }
      const newPayment = {
        id: `${stamp}-0`,
        receiptNo: autoReceiptNo,
        date: receiptDate,
        invoiceId: '',
        receiptId: '',
        amount: bankAmt,
        tds: 0,
        paymentMode,
        bankName,
        referenceNo,
        remarks,
        partyName,
        invoiceNo: 'On Account',
        allocationType: 'onAccount',
        isOnAccount: true,
        tdsSection: addToTdsRegister ? tdsSection : '',
        attachments
      };
      updateData('payments', newPayment);
      if (printReceipt) window.print();
      onClose?.();
      return;
    }

    const lines = allocations
      .filter((r) => r.selected)
      .map((r) => ({
        row: r,
        amount: parsePayMoney(r.amountPaid),
        tds: parsePayMoney(r.tdsAmount)
      }))
      .filter((l) => l.amount > 0 || l.tds > 0);

    if (!lines.length && bankAmt <= 0) {
      alert('Select at least one invoice and enter Amount Paid or TDS Amount.');
      return;
    }

    lines.forEach((line, idx) => {
      const { row, amount, tds } = line;
      const invoice = row.invoiceId
        ? (data.invoices || []).find((inv) => String(inv.id) === String(row.invoiceId))
        : null;
      const newPayment = {
        id: `${stamp}-${idx}`,
        receiptNo: autoReceiptNo,
        date: receiptDate,
        invoiceId: row.invoiceId || '',
        receiptId: invoice?.receiptId || row.receiptId || '',
        amount,
        tds,
        paymentMode,
        bankName,
        referenceNo,
        remarks,
        partyName,
        invoiceNo: invoice?.invoiceNo || row.invoiceNo || '',
        allocationType: 'against',
        tdsSection: addToTdsRegister && tds > 0 ? tdsSection : '',
        attachments
      };
      updateData('payments', newPayment);

      if (invoice) {
        const paidTotal = (data.payments || [])
          .filter((p) => String(p.invoiceId) === String(invoice.id))
          .reduce((sum, p) => sum + parsePayMoney(p.amount) + parsePayMoney(p.tds), 0)
          + amount + tds;
        const bill = parsePayMoney(row.invoiceAmount) || parsePayMoney(invoice.total);
        updateItem('invoices', invoice.id, {
          ...invoice,
          status: paidTotal + 0.01 >= bill && bill > 0 ? 'Paid' : 'Unpaid'
        });
      }

      if (onPaymentRecorded && row.sourceRow) {
        onPaymentRecorded({
          row: row.sourceRow,
          amount,
          tds,
          form: { date: receiptDate, referenceNo }
        });
      }
    });

    if (summary.unallocated > 0.01) {
      updateData('payments', {
        id: `${stamp}-onacc`,
        receiptNo: autoReceiptNo,
        date: receiptDate,
        invoiceId: '',
        receiptId: '',
        amount: summary.unallocated,
        tds: 0,
        paymentMode,
        bankName,
        referenceNo,
        remarks: remarks ? `${remarks} (On Account)` : 'Unallocated On Account balance',
        partyName,
        invoiceNo: 'On Account',
        allocationType: 'onAccount',
        isOnAccount: true,
        attachments
      });
    }

    if (printReceipt) window.print();
    onClose?.();
  };

  if (!isOpen) return null;

  const allSelected = allocations.length > 0 && allocations.every((r) => r.selected);

  return (
    <div className="page-form-overlay ppf-overlay" onClick={onClose}>
      <div className="pre-shell" onClick={(e) => e.stopPropagation()}>
        {/* Top Purple Header Bar */}
        <div className="pre-topbar">
          <h2 className="pre-title">
            <Banknote size={20} />
            <span>Payment Receipt Entry (Against Invoices / On Account)</span>
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <span className="ppf-meta-pill">FY : {currentFY.replace('-', ' – ')}</span>
            <button type="button" className="pp-top-btn is-ghost" style={{ padding: '0.32rem 0.65rem' }} onClick={onClose}>
              <X size={15} /> Close
            </button>
          </div>
        </div>

        {/* Mode Tabs + Info Hint */}
        <div className="pre-mode-row">
          <div className="pre-mode-tabs">
            <button
              type="button"
              className={`pre-mode-tab${allocationType === 'against' ? ' is-active' : ''}`}
              onClick={() => setAllocationType('against')}
            >
              <FileText size={15} /> Against Invoices (Adjust Payment)
            </button>
            <button
              type="button"
              className={`pre-mode-tab${allocationType === 'onAccount' ? ' is-active' : ''}`}
              onClick={() => setAllocationType('onAccount')}
            >
              <Banknote size={15} /> On Account / Advance (Not Against Invoices)
            </button>
          </div>
          <div className="pre-info-hint">
            <Info size={16} style={{ flexShrink: 0 }} />
            <span>
              Use <strong>&quot;Against Invoices&quot;</strong> to allocate received payment to one or more invoices.
              Use <strong>&quot;On Account / Advance&quot;</strong> when payment is received without invoice reference.
            </span>
          </div>
        </div>

        <form onSubmit={handleSaveReceipt} className="pre-body">
          {/* 1. Receipt Details */}
          <section className="pre-card">
            <div className="pre-card-head">
              <h3 className="pre-card-title">1. Receipt Details</h3>
            </div>
            <div className="pre-card-body">
              <div className="pre-grid-5">
                <div className="ppf-field">
                  <label>Customer / Party <span style={{ color: '#dc2626' }}>*</span></label>
                  <SearchableSelect className="input-field" value={partyName} onChange={(e) => handlePartyChange(e.target.value)}>
                    <option value="">-- Select Customer --</option>
                    {partyOptions.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </SearchableSelect>
                </div>
                <div className="ppf-field">
                  <label>Receipt Date <span style={{ color: '#dc2626' }}>*</span></label>
                  <DateField className="input-field" required value={receiptDate} onChange={(e) => setReceiptDate(e.target.value)} />
                </div>
                <div className="ppf-field">
                  <label>Receipt No. (Auto)</label>
                  <input type="text" className="input-field" value={autoReceiptNo} readOnly style={{ background: '#f1f5f9', fontWeight: 700 }} />
                </div>
                <div className="ppf-field">
                  <label>Payment Mode <span style={{ color: '#dc2626' }}>*</span></label>
                  <select className="input-field" value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)}>
                    {PAYMENT_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
                <div className="ppf-field">
                  <label>Bank Name</label>
                  <select className="input-field" value={bankName} onChange={(e) => setBankName(e.target.value)}>
                    {BANK_OPTIONS.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </div>
              </div>

              <div className="pre-grid-4">
                <div className="ppf-field">
                  <label>Bank Ref. / UTR No.</label>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="UTR / Cheque / Ref No."
                    value={referenceNo}
                    onChange={(e) => setReferenceNo(e.target.value)}
                  />
                </div>
                <div className="ppf-field pre-amount-highlight">
                  <label>Total Amount Received (Bank) <span style={{ color: '#dc2626' }}>*</span></label>
                  <MoneyDecimalInput
                    allowEmpty
                    className="input-field"
                    placeholder="₹ 0.00"
                    value={totalBankReceived}
                    onChange={handleTotalBankChange}
                  />
                </div>
                <div className="ppf-field">
                  <label>Allocation Type</label>
                  <div className="pre-alloc-toggle">
                    <button
                      type="button"
                      className={`pre-alloc-btn${allocationType === 'against' ? ' is-active' : ''}`}
                      onClick={() => setAllocationType('against')}
                    >
                      {allocationType === 'against' && <Check size={13} />} Against Invoices
                    </button>
                    <button
                      type="button"
                      className={`pre-alloc-btn${allocationType === 'onAccount' ? ' is-active' : ''}`}
                      onClick={() => setAllocationType('onAccount')}
                    >
                      {allocationType === 'onAccount' && <Check size={13} />} On Account
                    </button>
                  </div>
                </div>
                <div className="ppf-field">
                  <label>Remarks</label>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="Payment notes / TDS remarks..."
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 2. Allocate Payment to Invoices */}
          {allocationType === 'against' && (
            <section className="pre-card">
              <div className="pre-card-head">
                <h3 className="pre-card-title">2. Allocate Payment to Invoices</h3>
                <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <button type="button" className="pp-top-btn" style={{ padding: '0.3rem 0.7rem', fontSize: '0.75rem' }} onClick={handleFetchOutstanding}>
                    <RefreshCw size={13} /> Fetch Outstanding (This Party)
                  </button>
                  <button type="button" className="pp-top-btn" style={{ padding: '0.3rem 0.7rem', fontSize: '0.75rem' }} onClick={handleAddManualInvoice}>
                    <Plus size={13} /> Add Invoice Manually
                  </button>
                </div>
              </div>
              <div className="pp-table-wrap">
                <table className="pp-table">
                  <thead>
                    <tr>
                      <th style={{ width: 42, textAlign: 'center' }}>
                        <input type="checkbox" checked={allSelected} onChange={(e) => toggleAllRows(e.target.checked)} />
                      </th>
                      <th style={{ width: 64 }}>Sr. No.</th>
                      <th>Invoice No.</th>
                      <th>Invoice Date</th>
                      <th style={{ textAlign: 'right' }}>Invoice Amount (₹)</th>
                      <th style={{ textAlign: 'right' }}>Outstanding (₹)</th>
                      <th style={{ textAlign: 'right', width: 155 }}>Amount Paid (₹)</th>
                      <th style={{ textAlign: 'right', width: 215 }}>TDS Amount (₹)</th>
                      <th style={{ textAlign: 'right', width: 120 }}>Balance Due (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allocations.length === 0 ? (
                      <tr>
                        <td colSpan={9} style={{ padding: '1.35rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                          No outstanding invoices found for this party. Switch to <strong>On Account</strong> or click <strong>+ Add Invoice Manually</strong>.
                        </td>
                      </tr>
                    ) : allocations.map((row, idx) => {
                      const rowPaid = row.selected ? parsePayMoney(row.amountPaid) : 0;
                      const rowTds = row.selected ? parsePayMoney(row.tdsAmount) : 0;
                      const rowBal = Math.max(0, parsePayMoney(row.outstanding) - rowPaid - rowTds);
                      return (
                        <tr key={row.key}>
                          <td style={{ textAlign: 'center' }}>
                            <input type="checkbox" checked={row.selected} onChange={() => toggleRow(row.key)} />
                          </td>
                          <td style={{ fontWeight: 700 }}>{idx + 1}</td>
                          <td style={{ fontWeight: 700, color: '#334155' }}>
                            {row.isManual ? (
                              <input
                                type="text"
                                className="input-field"
                                style={{ height: 30, fontSize: '0.79rem' }}
                                placeholder="Invoice No."
                                value={row.invoiceNo}
                                onChange={(e) => patchRow(row.key, 'invoiceNo', e.target.value)}
                              />
                            ) : row.invoiceNo}
                          </td>
                          <td>
                            {row.isManual ? (
                              <DateField
                                className="input-field"
                                style={{ height: 30, fontSize: '0.79rem' }}
                                value={row.invoiceDate}
                                onChange={(e) => patchRow(row.key, 'invoiceDate', e.target.value)}
                              />
                            ) : (row.invoiceDate ? formatDate(row.invoiceDate) : '—')}
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 600 }}>
                            {row.isManual ? (
                              <MoneyDecimalInput
                                allowEmpty
                                className="input-field"
                                style={{ height: 30, fontSize: '0.79rem', textAlign: 'right' }}
                                value={row.invoiceAmount}
                                onChange={(v) => {
                                  patchRow(row.key, 'invoiceAmount', v);
                                  if (!row.outstanding) patchRow(row.key, 'outstanding', v);
                                }}
                              />
                            ) : formatMoney(row.invoiceAmount, { grouped: true })}
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 700 }}>
                            {row.isManual ? (
                              <MoneyDecimalInput
                                allowEmpty
                                className="input-field"
                                style={{ height: 30, fontSize: '0.79rem', textAlign: 'right' }}
                                value={row.outstanding}
                                onChange={(v) => patchRow(row.key, 'outstanding', v)}
                              />
                            ) : formatMoney(row.outstanding, { grouped: true })}
                          </td>
                          <td>
                            <MoneyDecimalInput
                              allowEmpty
                              className="input-field"
                              style={{ height: 32, fontSize: '0.8rem', textAlign: 'right', fontWeight: 700 }}
                              placeholder="0.00"
                              value={row.amountPaid}
                              onChange={(v) => patchRow(row.key, 'amountPaid', v)}
                            />
                          </td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                              <select
                                className="input-field"
                                style={{ height: 32, width: 72, fontSize: '0.76rem', flexShrink: 0 }}
                                value={row.tdsPct ?? tdsRate}
                                onChange={(e) => patchRowTdsPct(row.key, e.target.value)}
                                title="Select TDS %"
                              >
                                <option value="">%</option>
                                <option value="1">1%</option>
                                <option value="2">2%</option>
                                <option value="5">5%</option>
                                <option value="10">10%</option>
                              </select>
                              <MoneyDecimalInput
                                allowEmpty
                                className="input-field"
                                style={{ height: 32, fontSize: '0.8rem', textAlign: 'right' }}
                                placeholder="0.00"
                                value={row.tdsAmount}
                                onChange={(v) => patchRow(row.key, 'tdsAmount', v)}
                              />
                            </div>
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <span className={`pre-bal-pill ${rowBal <= 0.01 ? 'is-zero' : 'is-due'}`}>
                              {formatMoney(rowBal, { grouped: true })}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                    {allocations.length > 0 && (
                      <tr style={{ background: '#f8fafc', fontWeight: 800 }}>
                        <td colSpan={4} style={{ textAlign: 'right', padding: '0.6rem' }}>Total</td>
                        <td style={{ textAlign: 'right', padding: '0.6rem' }}>₹ {formatMoney(summary.totalInvoiceAmt, { grouped: true })}</td>
                        <td style={{ textAlign: 'right', padding: '0.6rem' }}>₹ {formatMoney(summary.totalOutstanding, { grouped: true })}</td>
                        <td style={{ textAlign: 'right', padding: '0.6rem', color: '#4c1d95' }}>₹ {formatMoney(summary.totalPaid, { grouped: true })}</td>
                        <td style={{ textAlign: 'right', padding: '0.6rem', color: '#4c1d95' }}>₹ {formatMoney(summary.totalTds, { grouped: true })}</td>
                        <td style={{ textAlign: 'right', padding: '0.6rem' }}>
                          <span className={`pre-bal-pill ${summary.balanceDue <= 0.01 ? 'is-zero' : 'is-due'}`}>
                            ₹ {formatMoney(summary.balanceDue, { grouped: true })}
                          </span>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* 3-Column Summary Row */}
          <div className="pre-summary-grid">
            {/* 3. Allocation Summary */}
            <section className="pre-card">
              <div className="pre-card-head">
                <h3 className="pre-card-title">3. Allocation Summary</h3>
              </div>
              <div>
                <div className="pre-kv-row">
                  <span>Total Invoice Amount</span>
                  <strong>₹ {formatMoney(summary.totalInvoiceAmt, { grouped: true })}</strong>
                </div>
                <div className="pre-kv-row">
                  <span>Total Amount Paid (Allocated)</span>
                  <strong>₹ {formatMoney(summary.totalPaid, { grouped: true })}</strong>
                </div>
                <div className="pre-kv-row">
                  <span>Total TDS Amount</span>
                  <strong>₹ {formatMoney(summary.totalTds, { grouped: true })}</strong>
                </div>
                <div className="pre-kv-row">
                  <span>Total Settlement (Paid + TDS)</span>
                  <strong>₹ {formatMoney(summary.totalSettlement, { grouped: true })}</strong>
                </div>
                <div className="pre-kv-row">
                  <span>Unallocated Amount (To On Account)</span>
                  <strong>₹ {formatMoney(summary.unallocated, { grouped: true })}</strong>
                </div>
                <div className="pre-kv-row is-green">
                  <span>Balance Due</span>
                  <strong>₹ {formatMoney(summary.balanceDue, { grouped: true })}</strong>
                </div>
              </div>
            </section>

            {/* TDS Details (for TDS Register) */}
            <section className="pre-card">
              <div className="pre-card-head">
                <h3 className="pre-card-title">TDS Details (for TDS Register)</h3>
              </div>
              <div>
                <div className="pre-kv-row">
                  <span>Party PAN</span>
                  <strong>{partyPan}</strong>
                </div>
                <div className="pre-kv-row" style={{ gap: '0.5rem' }}>
                  <span>TDS Section</span>
                  <select
                    className="input-field"
                    style={{ height: 34, fontSize: '0.78rem', width: 225 }}
                    value={tdsSection}
                    onChange={(e) => setTdsSection(e.target.value)}
                  >
                    {TDS_SECTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div className="pre-kv-row" style={{ gap: '0.5rem' }}>
                  <span>TDS Rate</span>
                  <select
                    className="input-field"
                    style={{ height: 34, fontSize: '0.78rem', width: 225 }}
                    value={tdsRate}
                    onChange={(e) => handleTdsRateChange(e.target.value)}
                  >
                    {TDS_RATE_OPTIONS.map((opt) => (
                      <option key={opt.value || 'manual'} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>
                <div className="pre-kv-row">
                  <span>Total TDS Amount</span>
                  <strong>₹ {formatMoney(summary.totalTds, { grouped: true })}</strong>
                </div>
                <div className="pre-kv-row">
                  <span>Financial Year</span>
                  <strong>{currentFY.replace('-', ' – ')}</strong>
                </div>
                <div style={{ padding: '0.5rem 0.65rem' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', margin: 0, fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer' }}>
                    <input type="checkbox" checked={addToTdsRegister} onChange={(e) => setAddToTdsRegister(e.target.checked)} />
                    <span>Add to TDS Register</span>
                  </label>
                </div>
              </div>
            </section>

            {/* On Account + Attachments + Save */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', justifyContent: 'space-between' }}>
              <div className="pre-card" style={{ padding: '0.65rem 0.85rem' }}>
                <div style={{ fontWeight: 800, fontSize: '0.82rem', color: '#4c1d95', marginBottom: '0.25rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Info size={14} /> On Account / Advance (Not Against Invoices)
                </div>
                <div style={{ fontSize: '0.75rem', color: '#475569', lineHeight: 1.4 }}>
                  If any part of the received amount is not adjusted against invoices, it will be recorded as On Account / Advance and will be available for future invoice adjustment.
                </div>
              </div>

              <div className="pre-card" style={{ padding: '0.65rem 0.85rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: attachments.length ? '0.45rem' : 0 }}>
                  <span style={{ fontWeight: 700, fontSize: '0.8rem', color: '#4c1d95', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Paperclip size={14} /> Attachments (Optional)
                  </span>
                  <input ref={fileInputRef} type="file" multiple style={{ display: 'none' }} onChange={handleFilePick} />
                  <button type="button" className="ppf-mini-btn" onClick={() => fileInputRef.current?.click()}>
                    <Plus size={12} /> Add File
                  </button>
                </div>
                {attachments.map((att) => (
                  <div key={att.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.75rem', padding: '0.2rem 0' }}>
                    <span style={{ color: '#334155', fontWeight: 600 }}>{att.name}</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#64748b' }}>
                      {att.sizeKb} KB
                      <button type="button" onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))} style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', padding: 0 }}>
                        <X size={13} />
                      </button>
                    </span>
                  </div>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.65rem', flexWrap: 'wrap', paddingTop: '0.15rem' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', margin: 0, fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer' }}>
                  <input type="checkbox" checked={printReceipt} onChange={(e) => setPrintReceipt(e.target.checked)} />
                  <span>Print Receipt</span>
                </label>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button type="submit" className="pp-search-btn" style={{ height: 38, padding: '0 1.1rem' }}>
                    <Save size={15} /> Save Receipt
                  </button>
                  <button type="button" className="btn" style={{ height: 38 }} onClick={onClose}>
                    <X size={14} /> Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Recent Payment Receipts (This Party) */}
          <section className="pre-card">
            <div className="pre-card-head">
              <h3 className="pre-card-title">Recent Payment Receipts {partyName ? `(This Party)` : ''}</h3>
            </div>
            <div className="pp-table-wrap">
              <table className="pp-table">
                <thead>
                  <tr>
                    <th>Receipt No.</th>
                    <th>Receipt Date</th>
                    <th>Bank Ref. / UTR</th>
                    <th>Mode</th>
                    <th style={{ textAlign: 'right' }}>Received (₹)</th>
                    <th style={{ textAlign: 'right' }}>Allocated (₹)</th>
                    <th style={{ textAlign: 'right' }}>TDS (₹)</th>
                    <th style={{ textAlign: 'right' }}>On Account (₹)</th>
                    <th style={{ textAlign: 'center' }}>No. of Invoices</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'center' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {recentReceipts.length === 0 ? (
                    <tr>
                      <td colSpan={11} style={{ padding: '1rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                        No previous payment receipts recorded for this party.
                      </td>
                    </tr>
                  ) : recentReceipts.map((rec) => {
                    const isOnAcc = rec.onAccount > 0 && rec.allocated <= 0;
                    return (
                      <tr key={rec.id}>
                        <td style={{ fontWeight: 700, color: '#4c1d95' }}>{rec.receiptNo}</td>
                        <td>{rec.date ? formatDate(rec.date) : '—'}</td>
                        <td>{rec.referenceNo}</td>
                        <td>{rec.paymentMode}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(rec.received, { grouped: true })}</td>
                        <td style={{ textAlign: 'right' }}>{formatMoney(rec.allocated, { grouped: true })}</td>
                        <td style={{ textAlign: 'right' }}>{formatMoney(rec.tds, { grouped: true })}</td>
                        <td style={{ textAlign: 'right' }}>{formatMoney(rec.onAccount, { grouped: true })}</td>
                        <td style={{ textAlign: 'center', fontWeight: 700 }}>{rec.invoiceCount}</td>
                        <td>
                          <span className={`pp-badge ${isOnAcc ? 'st-planning' : 'st-processing'}`}>
                            {isOnAcc ? 'On Account' : 'Adjusted'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <div className="pp-action-group">
                            <button type="button" className="pp-icon-btn is-view" title="View Receipt" onClick={() => setViewReceipt(rec)}>
                              <Eye size={13} />
                            </button>
                            <button type="button" className="pp-icon-btn is-del" title="Print Receipt" onClick={() => window.print()}>
                              <Printer size={13} />
                            </button>
                            <button
                              type="button"
                              className="pp-icon-btn is-edit"
                              title="Reuse Details"
                              onClick={() => {
                                setReferenceNo(rec.referenceNo !== '—' ? rec.referenceNo : '');
                                setPaymentMode(rec.paymentMode || 'Bank Transfer (NEFT)');
                                setRemarks(rec.remarks || '');
                              }}
                            >
                              <Edit2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </form>

        {viewReceipt && (
          <div className="page-form-overlay" onClick={() => setViewReceipt(null)}>
            <div className="premium-card" style={{ width: 460, maxWidth: '95%' }} onClick={(e) => e.stopPropagation()}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                <h3 style={{ margin: 0, color: '#4c1d95' }}>Receipt — {viewReceipt.receiptNo}</h3>
                <button type="button" className="btn" onClick={() => setViewReceipt(null)}><X size={15} /></button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem', fontSize: '0.85rem' }}>
                <div><strong>Party:</strong> {viewReceipt.partyName || '—'}</div>
                <div><strong>Date:</strong> {viewReceipt.date ? formatDate(viewReceipt.date) : '—'}</div>
                <div><strong>Mode:</strong> {viewReceipt.paymentMode}</div>
                <div><strong>Ref / UTR:</strong> {viewReceipt.referenceNo}</div>
                <div><strong>Received:</strong> ₹ {formatMoney(viewReceipt.received, { grouped: true })}</div>
                <div><strong>TDS:</strong> ₹ {formatMoney(viewReceipt.tds, { grouped: true })}</div>
                <div><strong>Allocated:</strong> ₹ {formatMoney(viewReceipt.allocated, { grouped: true })}</div>
                <div><strong>On Account:</strong> ₹ {formatMoney(viewReceipt.onAccount, { grouped: true })}</div>
                {viewReceipt.remarks && <div style={{ gridColumn: 'span 2' }}><strong>Remarks:</strong> {viewReceipt.remarks}</div>}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default PaymentReceiptEntryModal;

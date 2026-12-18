import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import DateField from '../components/DateField';
import { MoneyDecimalInput } from '../components/QtyDecimalInput';
import ListFilterBar, { uniqueSortedOptions } from '../components/ListFilterBar';
import StatusTabBar from '../components/StatusTabBar';
import {
  Eye,
  ArrowLeft,
  FileDown,
  Mail,
  Phone,
  MessageSquare,
  MessageCircle,
  IndianRupee,
  Users,
  AlertCircle,
  FileSpreadsheet,
  Printer,
  History,
  Handshake,
  Plus,
  FileText,
  Search,
  CheckCircle2,
  AlertTriangle,
  Download
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { formatDate, getDefaultFiscalYearRange, newestFirst } from '../utils/dateUtils';
import { mergeCompanyProfile } from '../utils/companyProfile';
import ExportButton from '../components/ExportButton';
import DocDownloadButtons from '../components/DocDownloadButtons';
import { downloadDocumentPdf, downloadTablesExcel, downloadTablesWord } from '../utils/documentFileExport';
import SearchableSelect from '../components/SearchableSelect';
import {
  buildCustomerOutstanding,
  buildOutstandingInvoices,
  buildTdsInvoiceRows,
  collectPartyInvoiceRows,
  followUpsDueOn,
  promisesDueOnOrBefore,
  moneyINR,
  money,
  todayISO,
  addDaysISO
} from '../utils/paymentFollowUpData';
import {
  buildPaymentFollowUpStatementHtml,
  renderPaymentFollowUpStatementPdf
} from '../utils/paymentFollowUpPdf';
import { applyPrintPrefsToHtml } from '../utils/printPrefs';
import { promptPrintPrefs } from '../utils/promptPrintPrefs';
import WhatsAppConnectModal from '../components/WhatsAppConnectModal';
import {
  checkApiHealth,
  getAuthToken,
  whatsappSend,
  whatsappStatus
} from '../api/client';

const FILTER_STATUS = [
  { key: 'all', label: 'All Status' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'due_today', label: 'Follow-Up Due Today' },
  { key: 'due_tomorrow', label: 'Follow-Up Due Tomorrow' },
  { key: 'promised', label: 'Has Promise' }
];

/** Digits for wa.me; prepends India 91 when given a 10-digit mobile. */
const toWhatsAppDigits = (phone) => {
  let digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) digits = `91${digits}`;
  return digits;
};

const emptyFollowForm = (customer, invoices = []) => ({
  date: todayISO(),
  method: 'Phone',
  status: 'Called',
  invoiceNos: invoices.map((i) => i.invoiceNo).join(', '),
  outstandingAmount: invoices.reduce((s, i) => s + (i.outstanding || 0), 0),
  nextFollowUpDate: addDaysISO(todayISO(), 3),
  remarks: ''
});

const emptyPromiseForm = (customer) => ({
  partyId: customer?.partyId || '',
  partyName: customer?.partyName || '',
  promiseDate: addDaysISO(todayISO(), 7),
  promiseAmount: customer?.outstandingAmount || 0,
  remarks: ''
});

const StatCard = ({ label, value, icon: Icon, accent }) => {
  const tone = accent === '#ef4444' ? 'tone-pending' : (label?.toLowerCase().includes('customer') ? 'tone-total' : (label?.toLowerCase().includes('pending') ? 'tone-dc' : 'tone-ti'));
  return (
    <div className={`eway-kpi-card ${tone}`} style={{ cursor: 'default' }}>
      <span className="eway-kpi-icon"><Icon size={20} /></span>
      <span className="eway-kpi-body">
        <span className="eway-kpi-label">{label}</span>
        <span className="eway-kpi-value" style={accent ? { color: accent } : undefined}>{value}</span>
      </span>
    </div>
  );
};

const ModalShell = ({ title, onClose, children }) => (
  <div className="page-form-overlay">
    <div className="erp-form-shell">
      <div className="erp-form-topbar">
        <div className="erp-form-topbar-left">
          <button type="button" className="erp-back-btn" onClick={onClose}>
            ← Back
          </button>
          <h2 className="erp-form-title">{title}</h2>
        </div>
      </div>
      <div className="erp-section-card">
        {children}
      </div>
    </div>
  </div>
);

const fyRange = getDefaultFiscalYearRange();
const currentFyLabel = `FY : ${fyRange.rangeFrom.slice(0, 4)} – ${fyRange.rangeTo.slice(2, 4)}`;

const PaymentFollowUp = () => {
  const { data, updateData } = useAppContext();
  const navigate = useNavigate();
  const [view, setView] = useState('dashboard'); // dashboard | customers | invoices | promises | aging | followups | tds | tds-statement | detail | history
  const [asOnDate, setAsOnDate] = useState(todayISO());
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [statusTab, setStatusTab] = useState('all');
  const [selectedPartyId, setSelectedPartyId] = useState(null);
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState([]);

  const [pdfOpen, setPdfOpen] = useState(false);
  const [pdfHtml, setPdfHtml] = useState('');
  const [statementPrintPrefs, setStatementPrintPrefs] = useState(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [followOpen, setFollowOpen] = useState(false);
  const [waConnectOpen, setWaConnectOpen] = useState(false);
  const [waSending, setWaSending] = useState(false);
  const [promiseOpen, setPromiseOpen] = useState(false);
  const [followForm, setFollowForm] = useState(emptyFollowForm());
  const [promiseForm, setPromiseForm] = useState(emptyPromiseForm());
  const [emailForm, setEmailForm] = useState({ to: '', cc: '', subject: '', body: '' });
  const [tdsParty, setTdsParty] = useState('');
  const [tdsFrom, setTdsFrom] = useState(fyRange.rangeFrom);
  const [tdsTo, setTdsTo] = useState(fyRange.rangeTo);
  const [tdsSection, setTdsSection] = useState('');
  const [tdsStatus, setTdsStatus] = useState('');
  const [tdsSelected, setTdsSelected] = useState([]);
  const [stmtParty, setStmtParty] = useState('');
  const [stmtFy, setStmtFy] = useState(currentFyLabel);
  const [stmtFrom, setStmtFrom] = useState(fyRange.rangeFrom);
  const [stmtTo, setStmtTo] = useState(fyRange.rangeTo);
  const [stmtReady, setStmtReady] = useState(false);

  const customers = useMemo(
    () => buildCustomerOutstanding(data, asOnDate),
    [data, asOnDate]
  );
  const allInvoices = useMemo(
    () => buildOutstandingInvoices(data, asOnDate),
    [data, asOnDate]
  );
  const tdsRows = useMemo(() => buildTdsInvoiceRows(data), [data]);
  const tdsPartyOptions = useMemo(() => uniqueSortedOptions(tdsRows.map((row) => row.partyName)), [tdsRows]);
  const tdsSectionOptions = useMemo(() => uniqueSortedOptions(tdsRows.map((row) => row.tdsSection)), [tdsRows]);
  const filteredTdsRows = useMemo(() => tdsRows.filter((row) => {
    const day = String(row.invoiceDate || '').slice(0, 10);
    if (tdsParty && row.partyName !== tdsParty) return false;
    if (tdsSection && row.tdsSection !== tdsSection) return false;
    if (tdsStatus && row.status !== tdsStatus) return false;
    if (day && tdsFrom && day < tdsFrom) return false;
    if (day && tdsTo && day > tdsTo) return false;
    return true;
  }), [tdsRows, tdsParty, tdsSection, tdsStatus, tdsFrom, tdsTo]);
  const statementRows = useMemo(() => tdsRows.filter((row) => {
    const day = String(row.invoiceDate || '').slice(0, 10);
    if (stmtParty && row.partyName !== stmtParty) return false;
    if (day && stmtFrom && day < stmtFrom) return false;
    if (day && stmtTo && day > stmtTo) return false;
    return true;
  }), [tdsRows, stmtParty, stmtFrom, stmtTo]);
  const companyProfile = mergeCompanyProfile(data.companyProfile);
  const followUpCount = (data.paymentFollowUps || []).length;

  const today = todayISO();
  const tomorrow = addDaysISO(today, 1);
  const dueToday = useMemo(() => followUpsDueOn(customers, today), [customers, today]);
  const dueTomorrow = useMemo(() => followUpsDueOn(customers, tomorrow), [customers, tomorrow]);
  const promises = data.paymentPromises || [];
  const promisesDue = useMemo(
    () => promisesDueOnOrBefore(promises, today).map((p) => ({
      ...p,
      partyName: p.partyName || customers.find((c) => c.partyId === p.partyId)?.partyName || '—'
    })),
    [promises, today, customers]
  );

  const summary = useMemo(() => {
    const overdueInvoices = allInvoices.filter((i) => i.overdue).length;
    const partyMasterCount = (data.parties || []).filter((p) => !p.isDeleted).length;
    const fromCustomers = customers.reduce((s, c) => s + (parseFloat(c.outstandingAmount) || 0), 0);
    const fromInvoices = allInvoices.reduce((s, i) => s + (parseFloat(i.outstanding) || 0), 0);
    return {
      totalCustomers: partyMasterCount,
      totalOutstanding: fromCustomers > 0.01 ? fromCustomers : fromInvoices,
      pendingInvoices: allInvoices.length,
      overdueInvoices
    };
  }, [customers, allInvoices, data.parties]);

  const promisedPartyIds = useMemo(
    () => new Set((promises || []).filter((p) => !p.cleared).map((p) => p.partyId)),
    [promises]
  );

  const isCustomerPending = (c) => (parseFloat(c.outstandingAmount) || 0) > 0.01;

  const tabCustomers = useMemo(() => {
    const pendingIds = new Set(customers.map((c) => String(c.partyId)));
    const settled = (data.parties || [])
      .filter((p) => !p.isDeleted && !pendingIds.has(String(p.id)))
      .map((p) => ({
        partyId: p.id,
        partyName: p.name,
        outstandingAmount: 0,
        overdueAmount: 0,
        pendingInvoices: 0,
        invoices: [],
        phone: p.phone1 || p.mobile || '',
        email: p.email1 || p.email || '',
        lastFollowUp: '',
        nextFollowUp: ''
      }));
    return [...customers, ...settled];
  }, [customers, data.parties]);

  const partyOptions = useMemo(() => uniqueSortedOptions(tabCustomers.map((c) => c.partyName)), [tabCustomers]);

  const pendingCount = tabCustomers.filter(isCustomerPending).length;
  const completedCount = tabCustomers.filter((c) => !isCustomerPending(c)).length;

  const filteredCustomers = useMemo(() => {
    const s = searchTerm.trim().toLowerCase();
    return newestFirst(tabCustomers.filter((c) => {
      if (statusTab === 'pending' && !isCustomerPending(c)) return false;
      if (statusTab === 'completed' && isCustomerPending(c)) return false;
      if (partyFilter && (c.partyName || '') !== partyFilter) return false;
      if (statusFilter === 'overdue' && c.overdueAmount < 0.01) return false;
      if (statusFilter === 'due_today' && c.nextFollowUp !== today) return false;
      if (statusFilter === 'due_tomorrow' && c.nextFollowUp !== tomorrow) return false;
      if (statusFilter === 'promised' && !promisedPartyIds.has(c.partyId)) return false;
      if (!s) return true;
      return (
        c.partyName.toLowerCase().includes(s) ||
        (c.phone || '').includes(s) ||
        (c.email || '').toLowerCase().includes(s)
      );
    }), (c) => ({ id: c.partyId, date: c.lastFollowUp || c.nextFollowUp || '' }));
  }, [tabCustomers, statusTab, searchTerm, partyFilter, statusFilter, today, tomorrow, promisedPartyIds]);

  const selectedCustomer = useMemo(() => {
    if (!selectedPartyId) return null;
    return tabCustomers.find((c) => String(c.partyId) === String(selectedPartyId))
      || tabCustomers.find((c) => c.partyName === selectedPartyId)
      || null;
  }, [tabCustomers, selectedPartyId]);

  const customerInvoices = useMemo(() => {
    if (!selectedCustomer) return [];
    if ((selectedCustomer.invoices || []).length > 0) return selectedCustomer.invoices;
    const party = (data.parties || []).find((p) => String(p.id) === String(selectedCustomer.partyId))
      || { id: selectedCustomer.partyId, name: selectedCustomer.partyName };
    const linked = collectPartyInvoiceRows(data, party, asOnDate);
    if (linked.length) {
      const total = selectedCustomer.outstandingAmount || 0;
      const sum = linked.reduce((s, i) => s + (parseFloat(i.outstanding) || 0), 0);
      if (total > 0.01 && sum < 0.01 && linked.length === 1) {
        return [{
          ...linked[0],
          outstanding: total,
          invoiceAmount: (parseFloat(linked[0].invoiceAmount) || 0) > 0.01 ? linked[0].invoiceAmount : total
        }];
      }
      return linked;
    }
    return [];
  }, [selectedCustomer, asOnDate, data]);

  const selectedInvoices = customerInvoices.filter((i) => selectedInvoiceIds.includes(i.id));
  const selectedOutstanding = selectedInvoices.reduce((s, i) => s + i.outstanding, 0);

  const customerHistory = useMemo(() => {
    if (!selectedPartyId) return [];
    return (data.paymentFollowUps || [])
      .filter((f) => String(f.partyId) === String(selectedPartyId))
      .slice()
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [data.paymentFollowUps, selectedPartyId]);

  const openCustomer = (partyId) => {
    const cust = tabCustomers.find((c) => String(c.partyId) === String(partyId))
      || tabCustomers.find((c) => c.partyName === partyId);
    setSelectedPartyId(cust?.partyId || partyId);
    const invs = (cust?.invoices || []).length
      ? cust.invoices
      : ((cust?.outstandingAmount || 0) > 0.01
        ? [{ id: `override-${cust.partyId}` }]
        : []);
    setSelectedInvoiceIds(invs.map((i) => i.id));
    setView('detail');
  };

  const toggleInvoice = (id) => {
    setSelectedInvoiceIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleAllInvoices = () => {
    if (selectedInvoiceIds.length === customerInvoices.length) {
      setSelectedInvoiceIds([]);
    } else {
      setSelectedInvoiceIds(customerInvoices.map((i) => i.id));
    }
  };

  const buildStatementInvoices = () =>
    [...(selectedInvoices.length ? selectedInvoices : customerInvoices)].sort((a, b) =>
      String(a.invoiceDate || '').localeCompare(String(b.invoiceDate || ''))
      || String(a.invoiceNo || '').localeCompare(String(b.invoiceNo || ''), undefined, { numeric: true }));

  const openPdfPreview = async () => {
    if (!selectedCustomer) return;
    const printPrefs = await promptPrintPrefs({ mode: 'view', docType: 'Payment Follow-Up' });
    if (!printPrefs) return;
    setStatementPrintPrefs(printPrefs);
    const invoices = buildStatementInvoices();
    const html = applyPrintPrefsToHtml(
      buildPaymentFollowUpStatementHtml({
        customer: selectedCustomer,
        invoices,
        asOnDate,
        profileInput: data.companyProfile
      }),
      printPrefs
    );
    setPdfHtml(html);
    setPdfOpen(true);
  };

  const statementSheets = () => [{
    name: 'Statement',
    rows: buildStatementInvoices().map((i) => ({
      'Invoice No': i.invoiceNo || '',
      'Invoice Date': formatDate(i.invoiceDate),
      'Invoice Amount': i.invoiceAmount ?? '',
      'Paid Amount': i.paidAmount ?? '',
      Outstanding: i.outstanding ?? '',
      'Days Overdue': i.daysOverdue ?? ''
    }))
  }];

  const statementFileName = () => `FollowUp_${String(selectedCustomer?.partyName || 'Statement').replace(/[\\/:*?"<>|]+/g, '-')}`;

  const downloadStatementExcel = async () => {
    if (!selectedCustomer) return;
    let printPrefs = statementPrintPrefs;
    if (!printPrefs) {
      printPrefs = await promptPrintPrefs({ mode: 'save', docType: 'Payment Follow-Up' });
      if (!printPrefs) return;
      setStatementPrintPrefs(printPrefs);
    }
    try {
      const captured = await renderPaymentFollowUpStatementPdf({
        customer: selectedCustomer,
        invoices: buildStatementInvoices(),
        asOnDate,
        companyProfile: data.companyProfile,
        mode: 'save',
        printPrefs,
        output: 'sheet'
      });
      if (!captured?.blocks?.length) {
        alert('Excel export failed: the print page could not be built.');
        return;
      }
      const { downloadPrintPagesExcel } = await import('../utils/printExcel');
      await downloadPrintPagesExcel(statementFileName(), captured.blocks, {
        orientation: captured.orientation,
        sheetName: selectedCustomer.partyName || 'Statement'
      });
    } catch (err) {
      alert(`Excel export failed: ${err?.message || err}`);
    }
  };

  const downloadStatementWord = () => {
    if (!selectedCustomer) return;
    return downloadTablesWord(statementFileName(), `Payment Follow-Up — ${selectedCustomer.partyName}`, statementSheets());
  };

  const downloadStatementPdf = async () => {
    if (!selectedCustomer) return;
    // Reuse font/size from preview when available; otherwise ask on download
    let printPrefs = statementPrintPrefs;
    if (!printPrefs) {
      printPrefs = await promptPrintPrefs({ mode: 'save', docType: 'Payment Follow-Up' });
      if (!printPrefs) return;
      setStatementPrintPrefs(printPrefs);
    }
    await renderPaymentFollowUpStatementPdf({
      customer: selectedCustomer,
      invoices: buildStatementInvoices(),
      asOnDate,
      companyProfile: data.companyProfile,
      mode: 'save',
      printPrefs
    });
  };

  const openEmailModal = () => {
    if (!selectedCustomer) return;
    const invoices = buildStatementInvoices();
    const total = invoices.reduce((s, i) => s + i.outstanding, 0);
    const tableText = invoices
      .map((i) => `${i.invoiceNo} | ${formatDate(i.invoiceDate)} | Outstanding ₹ ${money(i.outstanding)}`)
      .join('\n');
    setEmailForm({
      to: selectedCustomer.email || '',
      cc: data.companyProfile?.email || '',
      subject: `Payment Follow-up - Outstanding Invoices - ${selectedCustomer.partyName}`,
      body:
        `Dear Sir/Madam,\n\n` +
        `Please find below the outstanding payment summary for ${selectedCustomer.partyName} as on ${formatDate(asOnDate)}.\n\n` +
        `${tableText}\n\n` +
        `Total Outstanding: ₹ ${money(total)}\n\n` +
        `Kindly arrange payment at the earliest.\n\n` +
        `Regards,\n${data.companyProfile?.companyName || 'UMA MICRON'}`
    });
    setEmailOpen(true);
  };

  const sendEmail = () => {
    if (!emailForm.to.trim()) {
      alert('Please enter recipient email (To).');
      return;
    }
    const mailto = `mailto:${encodeURIComponent(emailForm.to)}`
      + (emailForm.cc ? `?cc=${encodeURIComponent(emailForm.cc)}&` : '?')
      + `subject=${encodeURIComponent(emailForm.subject)}`
      + `&body=${encodeURIComponent(emailForm.body)}`;
    window.open(mailto, '_blank');
    // Log automatic follow-up entry for email send
    updateData('paymentFollowUps', {
      id: Date.now().toString(),
      partyId: selectedCustomer.partyId,
      partyName: selectedCustomer.partyName,
      date: todayISO(),
      method: 'Email',
      status: 'Email Sent',
      invoiceNos: buildStatementInvoices().map((i) => i.invoiceNo).join(', '),
      outstandingAmount: selectedOutstanding || selectedCustomer.outstandingAmount,
      nextFollowUpDate: addDaysISO(todayISO(), 3),
      remarks: 'Statement emailed via Payment Follow-Up module.'
    });
    setEmailOpen(false);
    alert('Email composer opened. Attach the downloaded PDF before sending.');
  };

  const buildWhatsAppText = () => {
    const invoices = buildStatementInvoices();
    const total = invoices.reduce((s, i) => s + (i.outstanding || 0), 0);
    const lines = invoices
      .map((i) => `• ${i.invoiceNo} (${formatDate(i.invoiceDate)}): ₹ ${money(i.outstanding)}`)
      .join('\n');
    const company = data.companyProfile?.companyName || 'UMA MICRON';
    return (
      `Dear Sir/Madam,\n\n` +
      `Payment follow-up for *${selectedCustomer.partyName}* as on ${formatDate(asOnDate)}:\n\n` +
      `${lines}\n\n` +
      `*Total Outstanding: ₹ ${money(total)}*\n\n` +
      `Kindly arrange payment at the earliest.\n\n` +
      `Regards,\n${company}`
    );
  };

  const logWhatsAppFollowUp = (invoices) => {
    updateData('paymentFollowUps', {
      id: Date.now().toString(),
      partyId: selectedCustomer.partyId,
      partyName: selectedCustomer.partyName,
      date: todayISO(),
      method: 'WhatsApp',
      status: 'WhatsApp Sent',
      invoiceNos: invoices.map((i) => i.invoiceNo).join(', '),
      outstandingAmount: selectedOutstanding || selectedCustomer.outstandingAmount,
      nextFollowUpDate: addDaysISO(todayISO(), 3),
      remarks: 'WhatsApp message sent via Uma ERP integration.'
    });
  };

  const openWhatsApp = async () => {
    if (!selectedCustomer) return;
    const phone = toWhatsAppDigits(selectedCustomer.phone);
    if (!phone) {
      alert('No phone number on file for this customer. Add phone1 in Parties, then try again.');
      return;
    }

    const healthy = await checkApiHealth();
    if (!healthy || !getAuthToken()) {
      alert('WhatsApp integration needs the backend running and API login.\n\n1. Start server: cd server && npm run dev\n2. Log in while API is online\n3. Link WhatsApp by scanning QR');
      setWaConnectOpen(true);
      return;
    }

    setWaSending(true);
    try {
      let status = await whatsappStatus();
      if (!status?.ready && status?.status !== 'connected') {
        setWaConnectOpen(true);
        alert('Link WhatsApp first: scan the QR with your phone, then click WhatsApp again to send.');
        return;
      }

      const invoices = buildStatementInvoices();
      const text = buildWhatsAppText();
      await whatsappSend({ phone, text });
      logWhatsAppFollowUp(invoices);
      alert('WhatsApp message sent successfully.');
    } catch (err) {
      const msg = err?.message || 'Failed to send WhatsApp message.';
      if (/not connected/i.test(msg)) {
        setWaConnectOpen(true);
      }
      alert(msg);
    } finally {
      setWaSending(false);
    }
  };

  const openFollowModal = () => {
    if (!selectedCustomer) return;
    setFollowForm(emptyFollowForm(selectedCustomer, buildStatementInvoices()));
    setFollowOpen(true);
  };

  const saveFollowUp = (e) => {
    e.preventDefault();
    updateData('paymentFollowUps', {
      id: Date.now().toString(),
      partyId: selectedCustomer.partyId,
      partyName: selectedCustomer.partyName,
      date: followForm.date,
      method: followForm.method,
      status: followForm.status,
      invoiceNos: followForm.invoiceNos,
      outstandingAmount: parseFloat(followForm.outstandingAmount) || 0,
      nextFollowUpDate: followForm.nextFollowUpDate,
      remarks: followForm.remarks
    });
    setFollowOpen(false);
  };

  const openPromiseModal = (customer = selectedCustomer) => {
    setPromiseForm(emptyPromiseForm(customer || { partyId: '', partyName: '', outstandingAmount: 0 }));
    setPromiseOpen(true);
  };

  const savePromise = (e) => {
    e.preventDefault();
    if (!promiseForm.partyId && !promiseForm.partyName) {
      alert('Select a customer.');
      return;
    }
    updateData('paymentPromises', {
      id: Date.now().toString(),
      partyId: promiseForm.partyId,
      partyName: promiseForm.partyName,
      promiseDate: promiseForm.promiseDate,
      promiseAmount: parseFloat(promiseForm.promiseAmount) || 0,
      remarks: promiseForm.remarks,
      createdAt: todayISO(),
      cleared: false
    });
    setPromiseOpen(false);
  };

  const customerExportCols = [
    { label: 'Customer Name', key: 'partyName' },
    { label: 'Pending Invoices', key: 'pendingInvoices' },
    { label: 'Outstanding Amount', key: 'outstandingAmount' },
    { label: 'Overdue Amount', key: 'overdueAmount' },
    { label: 'Last Follow-Up', key: 'lastFollowUp' },
    { label: 'Next Follow-Up', key: 'nextFollowUp' }
  ];

  const renderMiniList = (title, items, emptyText) => (
    <div className="eway-table-card" style={{ padding: '0.9rem 1rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
        <h3 className="eway-table-title" style={{ margin: 0, fontSize: '0.95rem' }}>{title}</h3>
        <button type="button" className="btn qtn-section-toggle" onClick={() => setView('customers')}>
          View All
        </button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', maxHeight: 260, overflowY: 'auto' }}>
        {items.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>{emptyText}</div>}
        {items.slice(0, 8).map((item) => (
          <button
            key={item.partyId || item.id}
            type="button"
            onClick={() => openCustomer(item.partyId)}
            style={{
              textAlign: 'left',
              background: 'var(--input-bg)',
              border: '1px solid var(--border-color)',
              borderRadius: 8,
              padding: '0.65rem 0.75rem',
              cursor: 'pointer',
              color: 'var(--text-main)'
            }}
          >
            <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>{item.partyName}</div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 2 }}>
              {moneyINR(item.outstandingAmount ?? item.promiseAmount)}
              {item.promiseDate ? ` · Promise ${formatDate(item.promiseDate)}` : ''}
              {item.nextFollowUp ? ` · Next ${formatDate(item.nextFollowUp)}` : ''}
            </div>
          </button>
        ))}
      </div>
    </div>
  );

  /* ───────── VIEW: DASHBOARD ───────── */
  const renderDashboard = () => (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '1rem', marginBottom: '1.25rem' }}>
        <StatCard label="Total Customers" value={summary.totalCustomers} icon={Users} />
        <StatCard label="Total Outstanding" value={moneyINR(summary.totalOutstanding)} icon={IndianRupee} />
        <StatCard label="Pending Invoices" value={summary.pendingInvoices} icon={FileSpreadsheet} />
        <StatCard label="Overdue Invoices" value={summary.overdueInvoices} icon={AlertCircle} accent="#ef4444" />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1.25rem' }}>
        {renderMiniList('Follow-Up Due Today', dueToday, 'No follow-ups due today.')}
        {renderMiniList('Follow-Up Due Tomorrow', dueTomorrow, 'No follow-ups due tomorrow.')}
        {renderMiniList('Payment Promises Due', promisesDue, 'No payment promises due.')}
      </div>

      <div className="eway-table-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem', flexWrap: 'wrap', gap: '0.75rem' }}>
          <h3 className="eway-table-title" style={{ margin: 0 }}>Customers with Pending Amount</h3>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <ExportButton data={filteredCustomers} columns={customerExportCols} filename="Pending_Customers" title="Customers with Pending Amount" />
            <button type="button" className="btn bpr-create-pill-btn" onClick={() => setView('customers')}>Customer Wise List</button>
            <button type="button" className="btn bpr-log-pill-btn" onClick={() => openPromiseModal(null)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Handshake size={14} /> Add Promise
            </button>
          </div>
        </div>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th>Sr. No</th>
                <th>Customer Name</th>
                <th>Pending Invoices</th>
                <th>Outstanding Amount</th>
                <th>Last Follow-Up</th>
                <th>Next Follow-Up</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredCustomers.map((c, idx) => (
                <tr key={c.partyId || c.partyName}>
                  <td>{idx + 1}</td>
                  <td style={{ fontWeight: 600 }}>{c.partyName}</td>
                  <td>{c.pendingInvoices || c.invoices?.length || 0}</td>
                  <td style={{ fontWeight: 700, color: '#ef4444' }}>{moneyINR(c.outstandingAmount)}</td>
                  <td>{c.lastFollowUp ? formatDate(c.lastFollowUp) : '—'}</td>
                  <td>{c.nextFollowUp ? formatDate(c.nextFollowUp) : '—'}</td>
                  <td>
                    <button type="button" title="View" onClick={() => openCustomer(c.partyId || c.partyName)} style={{ background: 'transparent', border: 'none', color: 'var(--accent-primary)', cursor: 'pointer' }}>
                      <Eye size={16} />
                    </button>
                  </td>
                </tr>
              ))}
              {filteredCustomers.length === 0 && (
                <tr><td colSpan={7} style={{ textAlign: 'center', padding: '1.75rem', color: 'var(--text-muted)' }}>No pending amounts found. Check Tax Invoices / Processing Sheet outstanding.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );

  /* ───────── VIEW: CUSTOMER LIST ───────── */
  const renderCustomers = () => (
    <div className="premium-card">
      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem', alignItems: 'flex-end' }}>
        <div>
          <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Status</label>
          <SearchableSelect className="input-field" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            {FILTER_STATUS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </SearchableSelect>
        </div>
        <div>
          <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>As On Date</label>
          <DateField className="input-field" value={asOnDate} onChange={(e) => setAsOnDate(e.target.value)} />
        </div>
        <ExportButton data={filteredCustomers} columns={customerExportCols} filename="Customer_Wise_Outstanding" title="Customer Wise Outstanding" />
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table className="data-table" style={{ minWidth: 980 }}>
          <thead>
            <tr>
              <th>Sr. No</th>
              <th>Customer Name</th>
              <th>Pending Invoices</th>
              <th>Outstanding Amount</th>
              <th>Overdue Amount</th>
              <th>Last Follow-Up</th>
              <th>Next Follow-Up</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {filteredCustomers.map((c, idx) => (
              <tr key={c.partyId}>
                <td>{idx + 1}</td>
                <td>
                  <div style={{ fontWeight: 600 }}>{c.partyName}</div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                    {c.phone && <span style={{ marginRight: 8 }}><Phone size={11} style={{ display: 'inline' }} /> {c.phone}</span>}
                    {c.email && <span><Mail size={11} style={{ display: 'inline' }} /> {c.email}</span>}
                  </div>
                </td>
                <td>{c.pendingInvoices}</td>
                <td style={{ fontWeight: 600 }}>{moneyINR(c.outstandingAmount)}</td>
                <td style={{ color: c.overdueAmount > 0 ? '#ef4444' : undefined }}>{moneyINR(c.overdueAmount)}</td>
                <td>{c.lastFollowUp ? formatDate(c.lastFollowUp) : '—'}</td>
                <td>{c.nextFollowUp ? formatDate(c.nextFollowUp) : '—'}</td>
                <td>
                  <button type="button" title="View invoices" onClick={() => openCustomer(c.partyId)} style={{ background: 'transparent', border: 'none', color: 'var(--accent-primary)', cursor: 'pointer' }}>
                    <Eye size={16} />
                  </button>
                </td>
              </tr>
            ))}
            {filteredCustomers.length === 0 && (
              <tr><td colSpan={8} style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>No customers matched.</td></tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td />
              <td style={{ fontWeight: 700 }}>TOTAL</td>
              <td style={{ fontWeight: 700 }}>{filteredCustomers.reduce((s, c) => s + c.pendingInvoices, 0)}</td>
              <td style={{ fontWeight: 700 }}>{moneyINR(filteredCustomers.reduce((s, c) => s + c.outstandingAmount, 0))}</td>
              <td style={{ fontWeight: 700 }}>{moneyINR(filteredCustomers.reduce((s, c) => s + c.overdueAmount, 0))}</td>
              <td colSpan={3} />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );

  /* ───────── VIEW: CUSTOMER DETAIL ───────── */
  const renderDetail = () => {
    if (!selectedCustomer) return null;
    return (
      <>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div>
            <button type="button" className="btn" onClick={() => setView('customers')} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
              <ArrowLeft size={14} /> Back
            </button>
            <h2 style={{ margin: 0 }}>{selectedCustomer.partyName}</h2>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={downloadStatementExcel} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><FileSpreadsheet size={14} /> Excel</button>
            <button type="button" className="btn" onClick={openPdfPreview} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><FileDown size={14} /> PDF</button>
            <button type="button" className="btn" onClick={downloadStatementWord} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><FileDown size={14} /> Word</button>
            <button type="button" className="btn" onClick={openEmailModal} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Mail size={14} /> Send Email</button>
            <button type="button" className="btn" onClick={() => setWaConnectOpen(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><MessageCircle size={14} /> Link WhatsApp</button>
            <button type="button" className="btn" disabled={waSending} onClick={openWhatsApp} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#25D366', borderColor: '#25D366', color: '#fff', opacity: waSending ? 0.7 : 1 }}><MessageCircle size={14} /> {waSending ? 'Sending…' : 'WhatsApp'}</button>
            <button type="button" className="btn btn-primary" onClick={openFollowModal} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><MessageSquare size={14} /> Record Follow-Up</button>
            <button type="button" className="btn" onClick={() => setView('history')} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><History size={14} /> History</button>
            <button type="button" className="btn" onClick={() => openPromiseModal(selectedCustomer)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Handshake size={14} /> Promise</button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
          <StatCard label="Total Pending Invoices" value={selectedCustomer.pendingInvoices} icon={FileSpreadsheet} />
          <StatCard label="Total Outstanding" value={moneyINR(selectedCustomer.outstandingAmount)} icon={IndianRupee} accent="#ef4444" />
        </div>

        <div className="premium-card">
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table" style={{ minWidth: 960 }}>
              <thead>
                <tr>
                  <th>
                    <input type="checkbox" checked={selectedInvoiceIds.length === customerInvoices.length && customerInvoices.length > 0} onChange={toggleAllInvoices} />
                  </th>
                  <th>Sr. No</th>
                  <th>Invoice No.</th>
                  <th>Invoice Date</th>
                  <th>Invoice Amount</th>
                  <th>Paid Amount</th>
                  <th>TDS Amount</th>
                  <th>Outstanding</th>
                  <th>Days Overdue</th>
                  <th>Downloads</th>
                </tr>
              </thead>
              <tbody>
                {customerInvoices.map((inv, idx) => (
                  <tr key={inv.id}>
                    <td><input type="checkbox" checked={selectedInvoiceIds.includes(inv.id)} onChange={() => toggleInvoice(inv.id)} /></td>
                    <td>{idx + 1}</td>
                    <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{inv.invoiceNo}</td>
                    <td>{formatDate(inv.invoiceDate)}</td>
                    <td>{moneyINR(inv.invoiceAmount)}</td>
                    <td>{moneyINR(inv.paidAmount)}</td>
                    <td>{moneyINR(inv.tdsAmount)}</td>
                    <td style={{ fontWeight: 700 }}>{moneyINR(inv.outstanding)}</td>
                    <td>
                      <span style={{
                        padding: '0.15rem 0.5rem',
                        borderRadius: 999,
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        background: inv.overdue ? 'rgba(239,68,68,0.15)' : 'rgba(34,197,94,0.12)',
                        color: inv.overdue ? '#ef4444' : '#16a34a'
                      }}>
                        {inv.ageDays ?? '—'}
                      </span>
                    </td>
                    <td>
                      <DocDownloadButtons
                        docType={(data.invoices || []).some((x) => x.invoiceNo === inv.invoiceNo && !x.isDeleted) ? 'TI' : 'Invoice'}
                        title={inv.invoiceNo || 'Invoice'}
                        getData={() => (data.invoices || []).find((x) => x.invoiceNo === inv.invoiceNo && !x.isDeleted) || inv}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: '1rem', fontWeight: 700 }}>
            Total Selected Outstanding: {moneyINR(selectedOutstanding)}
          </div>
        </div>
      </>
    );
  };

  /* ───────── VIEW: HISTORY ───────── */
  const renderHistory = () => (
    <div className="premium-card">
      <button type="button" className="btn" onClick={() => setView('detail')} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: '1rem' }}>
        <ArrowLeft size={14} /> Back
      </button>
      <h2 style={{ marginTop: 0 }}>Follow-Up History — {selectedCustomer?.partyName}</h2>
      <div style={{ overflowX: 'auto' }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Sr. No</th>
              <th>Follow-Up Date</th>
              <th>Method</th>
              <th>Invoices</th>
              <th>Amount</th>
              <th>Status</th>
              <th>Next Follow-Up</th>
              <th>Remarks</th>
            </tr>
          </thead>
          <tbody>
            {customerHistory.map((f, idx) => (
              <tr key={f.id}>
                <td>{idx + 1}</td>
                <td>{formatDate(f.date)}</td>
                <td>{f.method || '—'}</td>
                <td style={{ maxWidth: 220 }}>{f.invoiceNos || '—'}</td>
                <td>{moneyINR(f.outstandingAmount)}</td>
                <td>{f.status || '—'}</td>
                <td>{f.nextFollowUpDate ? formatDate(f.nextFollowUpDate) : '—'}</td>
                <td>{f.remarks || f.note || '—'}</td>
              </tr>
            ))}
            {customerHistory.length === 0 && (
              <tr><td colSpan={8} style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>No follow-up history yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  const tdsExportRows = (rows) => rows.map((row) => ({
    'Invoice No.': row.invoiceNo,
    'Invoice Date': formatDate(row.invoiceDate),
    'Party Name': row.partyName,
    'Invoice Amount (₹)': row.invoiceAmount,
    'TDS Section': row.tdsSection,
    'TDS Rate': `${Number(row.tdsRate).toFixed(2)}%`,
    'TDS Amount (₹)': row.tdsExpected,
    'TDS Received (₹)': row.tdsReceived,
    'Balance (₹)': row.tdsBalance,
    Status: row.status,
    'Receipt / UTR No.': row.receiptNo || '',
    'Received Date': row.receivedDate ? formatDate(row.receivedDate) : ''
  }));

  const exportTdsExcel = (rows, filename) => {
    downloadTablesExcel(filename, [{ name: 'TDS', rows: tdsExportRows(rows) }]);
  };

  const exportTdsPdf = (rows, title) => {
    downloadDocumentPdf(title, { rows: tdsExportRows(rows) }, title);
  };

  const openTdsStatement = (partyName = '') => {
    const nextParty = partyName || stmtParty || tdsParty || tdsPartyOptions[0] || '';
    setStmtParty(nextParty);
    setStmtReady(Boolean(nextParty));
    setView('tds-statement');
  };

  const printTdsStatement = () => {
    const rows = statementRows;
    const totalInvoice = rows.reduce((s, row) => s + row.invoiceAmount, 0);
    const totalExpected = rows.reduce((s, row) => s + row.tdsExpected, 0);
    const totalReceived = rows.reduce((s, row) => s + row.tdsReceived, 0);
    const totalBalance = rows.reduce((s, row) => s + row.tdsBalance, 0);
    const body = rows.map((row, idx) => `<tr>
      <td>${idx + 1}</td><td>${row.invoiceNo}</td><td>${formatDate(row.invoiceDate)}</td>
      <td>${money(row.invoiceAmount)}</td><td>${row.tdsSection}</td><td>${Number(row.tdsRate).toFixed(2)}%</td>
      <td>${money(row.tdsExpected)}</td><td>${money(row.tdsReceived)}</td><td>${money(row.tdsBalance)}</td>
      <td>${row.receiptNo || '—'}</td><td>${row.receivedDate ? formatDate(row.receivedDate) : '—'}</td>
    </tr>`).join('');
    const html = `<!doctype html><html><head><title>TDS Statement</title>
      <style>body{font-family:Arial,sans-serif;padding:24px;color:#1f2937}h1,h2{margin:0;text-align:center}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{border:1px solid #ddd;padding:6px;font-size:12px}th{background:#5b1c85;color:#fff}.sum{margin-top:12px}</style>
      </head><body>
      <h1>${companyProfile.companyName || 'UMA MICRON'}</h1>
      <h2>TDS Statement</h2>
      <p style="text-align:center">Party: ${stmtParty || '—'}<br/>Period: ${formatDate(stmtFrom)} to ${formatDate(stmtTo)} | ${stmtFy}</p>
      <div class="sum">Total Invoices: ${rows.length} &nbsp; Total Invoice Amount: ₹ ${money(totalInvoice)} &nbsp; Total TDS Deducted: ₹ ${money(totalExpected)} &nbsp; TDS Received: ₹ ${money(totalReceived)} &nbsp; TDS Balance: ₹ ${money(totalBalance)}</div>
      <table><thead><tr><th>Sr. No.</th><th>Invoice No.</th><th>Invoice Date</th><th>Invoice Amount (₹)</th><th>TDS Section</th><th>TDS Rate</th><th>TDS Amount (₹)</th><th>TDS Received (₹)</th><th>Balance (₹)</th><th>Receipt / UTR No.</th><th>Received Date</th></tr></thead>
      <tbody>${body || '<tr><td colspan="11">No invoices in this period.</td></tr>'}</tbody></table>
      </body></html>`;
    const win = window.open('', '_blank');
    if (!win) return;
    win.document.write(html);
    win.document.close();
    win.focus();
    win.print();
  };

  const renderInvoiceWise = () => (
    <div className="eway-table-card">
      <h3 className="eway-table-title">Invoice Wise Outstanding</h3>
      <div className="eway-table-wrap">
        <table className="eway-table">
          <thead>
            <tr>
              <th>Sr. No.</th><th>Invoice No.</th><th>Invoice Date</th><th>Party Name</th>
              <th style={{ textAlign: 'right' }}>Invoice Amount (₹)</th>
              <th style={{ textAlign: 'right' }}>TDS (₹)</th>
              <th style={{ textAlign: 'right' }}>Outstanding (₹)</th>
              <th>Age (Days)</th>
            </tr>
          </thead>
          <tbody>
            {allInvoices.map((inv, idx) => (
              <tr key={inv.id}>
                <td>{idx + 1}</td>
                <td style={{ fontWeight: 700, color: 'var(--accent-primary)' }}>{inv.invoiceNo}</td>
                <td>{inv.invoiceDate ? formatDate(inv.invoiceDate) : '—'}</td>
                <td>{inv.partyName}</td>
                <td style={{ textAlign: 'right' }}>{money(inv.invoiceAmount)}</td>
                <td style={{ textAlign: 'right' }}>{money(inv.tdsAmount)}</td>
                <td style={{ textAlign: 'right', fontWeight: 700 }}>{money(inv.outstanding)}</td>
                <td>{inv.ageDays ?? '—'}</td>
              </tr>
            ))}
            {allInvoices.length === 0 && <tr><td colSpan="8" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>No outstanding invoices.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderPromiseRegister = () => (
    <div className="eway-table-card">
      <h3 className="eway-table-title">Promise Register</h3>
      <div className="eway-table-wrap">
        <table className="eway-table">
          <thead><tr><th>Sr. No.</th><th>Customer</th><th>Promise Date</th><th style={{ textAlign: 'right' }}>Promise Amount (₹)</th><th>Remarks</th><th>Status</th></tr></thead>
          <tbody>
            {(data.paymentPromises || []).map((promise, idx) => (
              <tr key={promise.id}>
                <td>{idx + 1}</td>
                <td>{promise.partyName || '—'}</td>
                <td>{promise.promiseDate ? formatDate(promise.promiseDate) : '—'}</td>
                <td style={{ textAlign: 'right' }}>{money(promise.promiseAmount)}</td>
                <td>{promise.remarks || '—'}</td>
                <td>{promise.cleared ? 'Cleared' : 'Open'}</td>
              </tr>
            ))}
            {(data.paymentPromises || []).length === 0 && <tr><td colSpan="6" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>No payment promises yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderAgingReport = () => {
    const buckets = [
      { label: '0 – 30 Days', test: (days) => days <= 30 },
      { label: '31 – 60 Days', test: (days) => days >= 31 && days <= 60 },
      { label: '61 – 90 Days', test: (days) => days >= 61 && days <= 90 },
      { label: '> 90 Days', test: (days) => days > 90 }
    ];
    return (
      <div className="eway-table-card">
        <h3 className="eway-table-title">Aging Report</h3>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead><tr><th>Age</th><th>Invoices</th><th style={{ textAlign: 'right' }}>Outstanding (₹)</th></tr></thead>
            <tbody>
              {buckets.map((bucket) => {
                const rows = allInvoices.filter((inv) => bucket.test(inv.ageDays || 0));
                return (
                  <tr key={bucket.label}>
                    <td>{bucket.label}</td>
                    <td>{rows.length}</td>
                    <td style={{ textAlign: 'right' }}>{money(rows.reduce((s, inv) => s + inv.outstanding, 0))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  const renderFollowUpLog = () => (
    <div className="eway-table-card">
      <h3 className="eway-table-title">Follow-up Log</h3>
      <div className="eway-table-wrap">
        <table className="eway-table">
          <thead><tr><th>Date</th><th>Customer</th><th>Method</th><th>Status</th><th>Next Follow-Up</th><th>Remarks</th></tr></thead>
          <tbody>
            {newestFirst(data.paymentFollowUps || []).map((item) => (
              <tr key={item.id}>
                <td>{item.date ? formatDate(item.date) : '—'}</td>
                <td>{item.partyName || '—'}</td>
                <td>{item.method || '—'}</td>
                <td>{item.status || '—'}</td>
                <td>{item.nextFollowUpDate ? formatDate(item.nextFollowUpDate) : '—'}</td>
                <td>{item.remarks || item.note || '—'}</td>
              </tr>
            ))}
            {(data.paymentFollowUps || []).length === 0 && <tr><td colSpan="6" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>No follow-ups recorded yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderTdsReconciliation = () => {
    const totalInvoice = filteredTdsRows.reduce((s, row) => s + row.invoiceAmount, 0);
    const totalExpected = filteredTdsRows.reduce((s, row) => s + row.tdsExpected, 0);
    const totalReceived = filteredTdsRows.reduce((s, row) => s + row.tdsReceived, 0);
    const totalBalance = filteredTdsRows.reduce((s, row) => s + row.tdsBalance, 0);
    const allSelected = filteredTdsRows.length > 0 && filteredTdsRows.every((row) => tdsSelected.includes(row.id));
    return (
      <>
        <div className="eway-table-card pf-tds-card">
          <div className="pf-tds-head">
            <div>
              <h3 className="eway-table-title" style={{ margin: 0 }}>TDS Reconciliation</h3>
              <p className="eway-header-sub">Track TDS deducted against invoices, receipts and outstanding TDS.</p>
            </div>
            <div className="pf-tds-actions">
              <button type="button" className="btn bpr-log-pill-btn" onClick={() => openTdsStatement()}><FileText size={14} /> TDS Statement (Printable)</button>
              <button type="button" className="btn btn-export-excel" onClick={() => exportTdsExcel(filteredTdsRows, 'TDS_Reconciliation')}><FileSpreadsheet size={14} /> Export Excel</button>
              <button type="button" className="btn btn-export-pdf" onClick={() => exportTdsPdf(filteredTdsRows, 'TDS Reconciliation')}><FileText size={14} /> Export PDF</button>
            </div>
          </div>
          <div className="eway-filter-bar">
            <div className="pf-filter-field">
              <label>Customer</label>
              <SearchableSelect className="input-field" value={tdsParty} onChange={(e) => setTdsParty(e.target.value)} placeholder="All Parties" remember={false}>
                <option value="">All Parties</option>
                {tdsPartyOptions.map((name) => <option key={name} value={name}>{name}</option>)}
              </SearchableSelect>
            </div>
            <div className="eway-date-group"><label>From Date</label><DateField className="input-field" value={tdsFrom} onChange={(e) => setTdsFrom(e.target.value)} /></div>
            <div className="eway-date-group"><label>To Date</label><DateField className="input-field" value={tdsTo} onChange={(e) => setTdsTo(e.target.value)} /></div>
            <div className="pf-filter-field">
              <label>TDS Section</label>
              <SearchableSelect className="input-field" value={tdsSection} onChange={(e) => setTdsSection(e.target.value)} placeholder="All" remember={false}>
                <option value="">All</option>
                {tdsSectionOptions.map((name) => <option key={name} value={name}>{name}</option>)}
              </SearchableSelect>
            </div>
            <div className="pf-filter-field">
              <label>Status</label>
              <SearchableSelect className="input-field" value={tdsStatus} onChange={(e) => setTdsStatus(e.target.value)} placeholder="All" remember={false}>
                <option value="">All</option>
                <option value="Reconciled">Reconciled</option>
                <option value="Pending">Pending</option>
              </SearchableSelect>
            </div>
            <div className="eway-filter-actions">
              <button type="button" className="btn btn-primary eway-search-btn"><Search size={14} /> Search</button>
            </div>
          </div>
          <div className="eway-kpi-grid">
            <div className="eway-kpi-card tone-total"><span className="eway-kpi-icon"><FileText size={20} /></span><span className="eway-kpi-body"><span className="eway-kpi-label">Total Invoices</span><span className="eway-kpi-value">{filteredTdsRows.length}</span></span></div>
            <div className="eway-kpi-card tone-value"><span className="eway-kpi-icon"><IndianRupee size={20} /></span><span className="eway-kpi-body"><span className="eway-kpi-label">Gross Invoice Amount</span><span className="eway-kpi-value">₹ {money(totalInvoice)}</span></span></div>
            <div className="eway-kpi-card tone-balance"><span className="eway-kpi-icon"><IndianRupee size={20} /></span><span className="eway-kpi-body"><span className="eway-kpi-label">Total TDS (Expected)</span><span className="eway-kpi-value">₹ {money(totalExpected)}</span></span></div>
            <div className="eway-kpi-card tone-generated"><span className="eway-kpi-icon"><CheckCircle2 size={20} /></span><span className="eway-kpi-body"><span className="eway-kpi-label">TDS Received / Adjusted</span><span className="eway-kpi-value">₹ {money(totalReceived)}</span></span></div>
            <div className="eway-kpi-card tone-pending"><span className="eway-kpi-icon"><AlertTriangle size={20} /></span><span className="eway-kpi-body"><span className="eway-kpi-label">TDS Balance / Unreconciled</span><span className="eway-kpi-value">₹ {money(totalBalance)}</span></span></div>
          </div>
          <div className="eway-table-wrap">
            <table className="eway-table">
              <thead>
                <tr>
                  <th><input type="checkbox" checked={allSelected} onChange={() => setTdsSelected(allSelected ? [] : filteredTdsRows.map((row) => row.id))} /></th>
                  <th>Sr. No.</th><th>Invoice No.</th><th>Invoice Date</th><th>Party Name</th>
                  <th style={{ textAlign: 'right' }}>Invoice Amount (₹)</th><th>TDS Section</th><th>TDS Rate</th>
                  <th style={{ textAlign: 'right' }}>TDS Amount (₹)</th><th style={{ textAlign: 'right' }}>TDS Received (₹)</th>
                  <th style={{ textAlign: 'right' }}>Balance (₹)</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredTdsRows.map((row, idx) => (
                  <tr key={row.id}>
                    <td><input type="checkbox" checked={tdsSelected.includes(row.id)} onChange={() => setTdsSelected((prev) => prev.includes(row.id) ? prev.filter((id) => id !== row.id) : [...prev, row.id])} /></td>
                    <td>{idx + 1}</td>
                    <td style={{ fontWeight: 700, color: 'var(--accent-primary)' }}>{row.invoiceNo}</td>
                    <td>{row.invoiceDate ? formatDate(row.invoiceDate) : '—'}</td>
                    <td>{row.partyName}</td>
                    <td style={{ textAlign: 'right' }}>{money(row.invoiceAmount)}</td>
                    <td>{row.tdsSection}</td>
                    <td>{Number(row.tdsRate).toFixed(2)}%</td>
                    <td style={{ textAlign: 'right' }}>{money(row.tdsExpected)}</td>
                    <td style={{ textAlign: 'right' }}>{money(row.tdsReceived)}</td>
                    <td style={{ textAlign: 'right' }}>{money(row.tdsBalance)}</td>
                    <td><span className={`eway-status-pill ${row.status === 'Reconciled' ? 'is-generated' : 'is-pending'}`}>{row.status}</span></td>
                  </tr>
                ))}
                {filteredTdsRows.length === 0 && <tr><td colSpan="12" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>No TDS invoices found.</td></tr>}
                {filteredTdsRows.length > 0 && (
                  <tr className="eway-total-row">
                    <td colSpan="5">Total</td>
                    <td style={{ textAlign: 'right' }}>{money(totalInvoice)}</td>
                    <td colSpan="2"></td>
                    <td style={{ textAlign: 'right' }}>{money(totalExpected)}</td>
                    <td style={{ textAlign: 'right' }}>{money(totalReceived)}</td>
                    <td style={{ textAlign: 'right' }}>{money(totalBalance)}</td>
                    <td></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </>
    );
  };

  const renderTdsStatement = () => {
    const rows = stmtReady ? statementRows : [];
    const totalInvoice = rows.reduce((s, row) => s + row.invoiceAmount, 0);
    const totalExpected = rows.reduce((s, row) => s + row.tdsExpected, 0);
    const totalReceived = rows.reduce((s, row) => s + row.tdsReceived, 0);
    const totalBalance = rows.reduce((s, row) => s + row.tdsBalance, 0);
    const fyStart = Number(fyRange.rangeFrom.slice(0, 4));
    const fyChoices = [fyStart - 1, fyStart, fyStart + 1].map((year) => `FY : ${year} – ${String(year + 1).slice(-2)}`);
    return (
      <div className="pf-statement-layout">
        <div className="eway-table-card">
          <h3 className="eway-table-title">TDS Statement (Party Wise)</h3>
          <div className="eway-filter-bar">
            <div className="eway-filter-select">
              <label>Customer</label>
              <SearchableSelect className="input-field" value={stmtParty} onChange={(e) => setStmtParty(e.target.value)} placeholder="Select customer" remember={false}>
                <option value="">Select customer</option>
                {tdsPartyOptions.map((name) => <option key={name} value={name}>{name}</option>)}
              </SearchableSelect>
            </div>
            <div className="eway-filter-select">
              <label>Financial Year</label>
              <SearchableSelect className="input-field" value={stmtFy} onChange={(e) => {
                const label = e.target.value;
                setStmtFy(label);
                const year = Number(String(label).match(/(\d{4})/)?.[1]);
                if (year) {
                  setStmtFrom(`${year}-04-01`);
                  setStmtTo(`${year + 1}-03-31`);
                }
              }} remember={false}>
                {fyChoices.map((label) => <option key={label} value={label}>{label}</option>)}
              </SearchableSelect>
            </div>
            <div className="eway-date-group"><label>From Date</label><DateField className="input-field" value={stmtFrom} onChange={(e) => setStmtFrom(e.target.value)} /></div>
            <div className="eway-date-group"><label>To Date</label><DateField className="input-field" value={stmtTo} onChange={(e) => setStmtTo(e.target.value)} /></div>
            <button type="button" className="btn btn-primary" onClick={() => setStmtReady(Boolean(stmtParty))}>Generate</button>
            <button type="button" className="btn" onClick={printTdsStatement}><Printer size={14} /> Print</button>
          </div>
          {stmtReady && (
            <div className="pf-statement-sheet">
              <div className="pf-statement-brand">
                <div>
                  <strong>{companyProfile.companyName || 'UMA MICRON'}</strong>
                  <div>Experts in Micronization</div>
                </div>
                <div className="pf-statement-title">
                  <h2>TDS Statement</h2>
                  <div>Party: {stmtParty}</div>
                  <div>Period: {formatDate(stmtFrom)} to {formatDate(stmtTo)} | {stmtFy}</div>
                </div>
                <div className="pf-statement-sum">
                  <div><span>Total Invoices</span><strong>{rows.length}</strong></div>
                  <div><span>Total Invoice Amount</span><strong>₹ {money(totalInvoice)}</strong></div>
                  <div><span>Total TDS Deducted</span><strong>₹ {money(totalExpected)}</strong></div>
                  <div><span>TDS Received / Adjusted</span><strong>₹ {money(totalReceived)}</strong></div>
                  <div><span>TDS Balance</span><strong>₹ {money(totalBalance)}</strong></div>
                </div>
              </div>
              <div className="eway-table-wrap">
                <table className="eway-table">
                  <thead>
                    <tr>
                      <th>Sr. No.</th><th>Invoice No.</th><th>Invoice Date</th>
                      <th style={{ textAlign: 'right' }}>Invoice Amount (₹)</th><th>TDS Section</th><th>TDS Rate</th>
                      <th style={{ textAlign: 'right' }}>TDS Amount (₹)</th><th style={{ textAlign: 'right' }}>TDS Received (₹)</th>
                      <th style={{ textAlign: 'right' }}>Balance (₹)</th><th>Receipt / UTR No.</th><th>Received Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, idx) => (
                      <tr key={row.id}>
                        <td>{idx + 1}</td>
                        <td>{row.invoiceNo}</td>
                        <td>{row.invoiceDate ? formatDate(row.invoiceDate) : '—'}</td>
                        <td style={{ textAlign: 'right' }}>{money(row.invoiceAmount)}</td>
                        <td>{row.tdsSection}</td>
                        <td>{Number(row.tdsRate).toFixed(2)}%</td>
                        <td style={{ textAlign: 'right' }}>{money(row.tdsExpected)}</td>
                        <td style={{ textAlign: 'right' }}>{money(row.tdsReceived)}</td>
                        <td style={{ textAlign: 'right' }}>{money(row.tdsBalance)}</td>
                        <td>{row.receiptNo || '—'}</td>
                        <td>{row.receivedDate ? formatDate(row.receivedDate) : '—'}</td>
                      </tr>
                    ))}
                    {rows.length === 0 && <tr><td colSpan="11" style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-muted)' }}>No invoices for this customer in the selected period.</td></tr>}
                    {rows.length > 0 && (
                      <tr className="eway-total-row">
                        <td colSpan="3">Total</td>
                        <td style={{ textAlign: 'right' }}>{money(totalInvoice)}</td>
                        <td colSpan="2"></td>
                        <td style={{ textAlign: 'right' }}>{money(totalExpected)}</td>
                        <td style={{ textAlign: 'right' }}>{money(totalReceived)}</td>
                        <td style={{ textAlign: 'right' }}>{money(totalBalance)}</td>
                        <td colSpan="2"></td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
        <aside className="dn-panel">
          <h3 className="dn-panel-title">Other TDS Reports</h3>
          <div className="dn-quick-actions">
            <button type="button" className="dn-quick-btn" onClick={() => openTdsStatement(stmtParty)}><FileText size={14} /> Party-wise TDS Statement</button>
            <button type="button" className="dn-quick-btn" onClick={() => exportTdsExcel(tdsRows, 'Invoice_wise_TDS_Report')}><FileSpreadsheet size={14} /> Invoice-wise TDS Report</button>
            <button type="button" className="dn-quick-btn" onClick={() => exportTdsExcel(tdsRows, 'TDS_Register_All_Parties')}><FileText size={14} /> TDS Register (All Parties)</button>
            <button type="button" className="dn-quick-btn" onClick={() => exportTdsExcel(tdsRows.filter((row) => row.status === 'Pending'), 'TDS_Outstanding_Report')}><AlertTriangle size={14} /> TDS Outstanding Report</button>
            <button type="button" className="dn-quick-btn" onClick={() => exportTdsPdf(filteredTdsRows, 'TDS Reconciliation Summary')}><CheckCircle2 size={14} /> TDS Reconciliation Summary</button>
            <button type="button" className="dn-quick-btn" onClick={() => exportTdsExcel(stmtReady ? statementRows : filteredTdsRows, 'TDS_Export')}><Download size={14} /> Export to Excel / PDF</button>
          </div>
        </aside>
      </div>
    );
  };

  return (
    <div className="eway-page pf-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Payment Follow-Up</h1>
          <p className="eway-header-sub">
            Outstanding tracking, statements, email, follow-ups &amp; payment promises.
          </p>
        </div>
        <div className="eway-header-actions">
          <button type="button" className="btn bpr-create-pill-btn" onClick={() => navigate('/payments')}><Plus size={14} /> Record Payment</button>
          <button type="button" className="btn" onClick={() => openPromiseModal(null)}><Handshake size={14} /> Add Payment Promise</button>
          <button type="button" className="btn bpr-log-pill-btn" onClick={() => setView('followups')}><History size={14} /> Follow-up Log ({followUpCount})</button>
          <button type="button" className="btn" onClick={() => openTdsStatement()}><FileText size={14} /> TDS Statement</button>
        </div>
      </header>

      <div className="pi-tabs pf-main-tabs">
        <button type="button" className={`pi-tab ${view === 'dashboard' ? 'is-active' : ''}`} onClick={() => setView('dashboard')}>Dashboard</button>
        <button type="button" className={`pi-tab ${(view === 'customers' || view === 'detail' || view === 'history') ? 'is-active' : ''}`} onClick={() => setView('customers')}>Customer Wise</button>
        <button type="button" className={`pi-tab ${view === 'invoices' ? 'is-active' : ''}`} onClick={() => setView('invoices')}>Invoice Wise</button>
        <button type="button" className={`pi-tab ${view === 'promises' ? 'is-active' : ''}`} onClick={() => setView('promises')}>Promise Register</button>
        <button type="button" className={`pi-tab ${view === 'aging' ? 'is-active' : ''}`} onClick={() => setView('aging')}>Aging Report</button>
        <button type="button" className={`pi-tab ${view === 'tds' || view === 'tds-statement' ? 'is-active' : ''}`} onClick={() => setView('tds')}>TDS Reconciliation</button>
      </div>

      {(view === 'dashboard' || view === 'customers') && (
        <>
          <StatusTabBar
            value={statusTab}
            onChange={setStatusTab}
            allCount={tabCustomers.length}
            pendingCount={pendingCount}
            completedCount={completedCount}
          />
          <ListFilterBar
            searchTerm={searchTerm}
            onSearchChange={setSearchTerm}
            placeholder="Search customer, phone or email…"
            partyFilter={partyFilter}
            onPartyChange={setPartyFilter}
            partyOptions={partyOptions}
            showProduct={false}
          />
        </>
      )}

      {view === 'dashboard' && renderDashboard()}
      {view === 'customers' && renderCustomers()}
      {view === 'invoices' && renderInvoiceWise()}
      {view === 'promises' && renderPromiseRegister()}
      {view === 'aging' && renderAgingReport()}
      {view === 'followups' && renderFollowUpLog()}
      {view === 'tds' && renderTdsReconciliation()}
      {view === 'tds-statement' && renderTdsStatement()}
      {view === 'detail' && renderDetail()}
      {view === 'history' && renderHistory()}

      {/* PDF Preview Modal */}
      {pdfOpen && (
        <ModalShell title="Payment Follow-Up Statement — Preview" onClose={() => setPdfOpen(false)} width="860px">
          <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={downloadStatementExcel} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <FileSpreadsheet size={14} /> Download Excel
            </button>
            <button type="button" className="btn btn-primary" onClick={downloadStatementPdf} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <FileDown size={14} /> Download PDF
            </button>
            <button type="button" className="btn" onClick={downloadStatementWord} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <FileDown size={14} /> Download Word
            </button>
            <button
              type="button"
              className="btn"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              onClick={() => {
                const w = window.open('', '_blank');
                if (w) {
                  w.document.write(pdfHtml);
                  w.document.close();
                  w.focus();
                  w.print();
                }
              }}
            >
              <Printer size={14} /> Print
            </button>
            <button type="button" className="btn" onClick={openEmailModal} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Mail size={14} /> Email
            </button>
            <button
              type="button"
              className="btn"
              disabled={waSending}
              onClick={openWhatsApp}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#25D366', borderColor: '#25D366', color: '#fff', opacity: waSending ? 0.7 : 1 }}
            >
              <MessageCircle size={14} /> {waSending ? 'Sending…' : 'WhatsApp'}
            </button>
          </div>
          <div style={{ border: '1px solid var(--border-color)', borderRadius: 8, overflow: 'hidden', background: '#fff' }}>
            <iframe title="statement-preview" srcDoc={pdfHtml} style={{ width: '100%', height: '70vh', border: 'none' }} />
          </div>
        </ModalShell>
      )}

      {/* Email Modal */}
      {emailOpen && (
        <ModalShell title="Send Email — Payment Follow-Up" onClose={() => setEmailOpen(false)} width="700px">
          <div style={{ display: 'grid', gap: '0.75rem' }}>
            <div>
              <label>To</label>
              <input className="input-field" value={emailForm.to} onChange={(e) => setEmailForm({ ...emailForm, to: e.target.value })} />
            </div>
            <div>
              <label>CC</label>
              <input className="input-field" value={emailForm.cc} onChange={(e) => setEmailForm({ ...emailForm, cc: e.target.value })} />
            </div>
            <div>
              <label>Subject</label>
              <input className="input-field" value={emailForm.subject} onChange={(e) => setEmailForm({ ...emailForm, subject: e.target.value })} />
            </div>
            <div>
              <label>Email Body</label>
              <textarea className="input-field" rows={10} value={emailForm.body} onChange={(e) => setEmailForm({ ...emailForm, body: e.target.value })} />
            </div>
            <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
              Attachment: Download the PDF first, then attach it in your email client.
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button type="button" className="btn" onClick={() => setEmailOpen(false)}>Cancel</button>
              <button type="button" className="btn" onClick={downloadStatementExcel}>Download Excel</button>
              <button type="button" className="btn" onClick={downloadStatementPdf}>Download PDF</button>
              <button type="button" className="btn" onClick={downloadStatementWord}>Download Word</button>
              <button type="button" className="btn btn-primary" onClick={sendEmail}>Send Email</button>
            </div>
          </div>
        </ModalShell>
      )}

      {/* Record Follow-Up Modal */}
      {followOpen && (
        <ModalShell title="Record Follow-Up Details" onClose={() => setFollowOpen(false)} width="640px">
          <form onSubmit={saveFollowUp} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
            <div>
              <label>Follow-Up Date</label>
              <DateField className="input-field" required value={followForm.date} onChange={(e) => setFollowForm({ ...followForm, date: e.target.value })} />
            </div>
            <div>
              <label>Method</label>
              <SearchableSelect className="input-field" value={followForm.method} onChange={(e) => setFollowForm({ ...followForm, method: e.target.value })}>
                <option>Phone</option>
                <option>Email</option>
                <option>Meeting</option>
                <option>WhatsApp</option>
                <option>Visit</option>
              </SearchableSelect>
            </div>
            <div>
              <label>Status</label>
              <SearchableSelect className="input-field" value={followForm.status} onChange={(e) => setFollowForm({ ...followForm, status: e.target.value })}>
                <option>Called</option>
                <option>Email Sent</option>
                <option>No Response</option>
                <option>Promised</option>
                <option>Partial Paid</option>
                <option>Disputed</option>
              </SearchableSelect>
            </div>
            <div>
              <label>Next Follow-Up Date</label>
              <DateField className="input-field" value={followForm.nextFollowUpDate} onChange={(e) => setFollowForm({ ...followForm, nextFollowUpDate: e.target.value })} />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label>Invoice(s) Followed</label>
              <input className="input-field" value={followForm.invoiceNos} onChange={(e) => setFollowForm({ ...followForm, invoiceNos: e.target.value })} />
            </div>
            <div>
              <label>Outstanding Amount</label>
              <MoneyDecimalInput allowEmpty value={followForm.outstandingAmount} onChange={(v) => setFollowForm({ ...followForm, outstandingAmount: v })} />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label>Remarks</label>
              <textarea className="input-field" rows={3} value={followForm.remarks} onChange={(e) => setFollowForm({ ...followForm, remarks: e.target.value })} />
            </div>
            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button type="button" className="btn" onClick={() => setFollowOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Save Follow-Up</button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Payment Promise Modal */}
      {promiseOpen && (
        <ModalShell title="Payment Promise" onClose={() => setPromiseOpen(false)} width="520px">
          <form onSubmit={savePromise} style={{ display: 'grid', gap: '0.85rem' }}>
            <div>
              <label>Customer</label>
              <SearchableSelect
                className="input-field"
                required
                value={promiseForm.partyId}
                onChange={(e) => {
                  const c = customers.find((x) => x.partyId === e.target.value);
                  setPromiseForm({
                    ...promiseForm,
                    partyId: e.target.value,
                    partyName: c?.partyName || '',
                    promiseAmount: c?.outstandingAmount || promiseForm.promiseAmount
                  });
                }}
              >
                <option value="">Select customer</option>
                {customers.map((c) => (
                  <option key={c.partyId} value={c.partyId}>{c.partyName}</option>
                ))}
              </SearchableSelect>
            </div>
            <div>
              <label>Promise Date</label>
              <DateField className="input-field" required value={promiseForm.promiseDate} onChange={(e) => setPromiseForm({ ...promiseForm, promiseDate: e.target.value })} />
            </div>
            <div>
              <label>Promise Amount</label>
              <MoneyDecimalInput required value={promiseForm.promiseAmount} onChange={(v) => setPromiseForm({ ...promiseForm, promiseAmount: v })} />
            </div>
            <div>
              <label>Remarks</label>
              <textarea className="input-field" rows={3} value={promiseForm.remarks} onChange={(e) => setPromiseForm({ ...promiseForm, remarks: e.target.value })} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button type="button" className="btn" onClick={() => setPromiseOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Save Promise</button>
            </div>
          </form>
        </ModalShell>
      )}

      <WhatsAppConnectModal
        open={waConnectOpen}
        onClose={() => setWaConnectOpen(false)}
      />
    </div>
  );
};

export default PaymentFollowUp;

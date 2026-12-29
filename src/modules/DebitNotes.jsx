import { formatMoney, formatQty, formatQtyGrouped, toNumber } from '../utils/numberFormat';
import QtyDecimalInput, { MoneyDecimalInput } from '../components/QtyDecimalInput';
import { formatDate, getDefaultFiscalYearRange, newestFirst } from '../utils/dateUtils';
import { keepStaffWindow } from '../utils/staffDataWindow';
import { useIsStaff } from '../hooks/useIsStaff';
import React, { useState, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import {
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  Eye,
  FileMinus,
  FileSpreadsheet,
  FileText,
  Hourglass,
  IndianRupee,
  List,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Trash2,
  Wallet
} from 'lucide-react';
import DocCreationLogModal from '../components/DocCreationLogModal';
import { generateDocNumber } from '../utils/numbering';
import { viewPDF } from '../utils/pdfExport';
import { downloadDocumentPdf, downloadDocumentWord } from '../utils/documentFileExport';
import DocDownloadButtons from '../components/DocDownloadButtons';
import ExportButton from '../components/ExportButton';
import DateField from '../components/DateField';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import {
  STANDARD_CHARGES_LIST,
  OTHER_CHARGE_ITEM,
  qtyInputValue,
  rateInputValue
} from '../utils/documentCharges';
import { calcNoteLines } from '../utils/debitCreditNoteHtml';
import SearchableSelect from '../components/SearchableSelect';
import { GST_TYPE_CGST_SGST, GST_TYPE_IGST, normalizeGstType } from '../utils/taxInvoiceLayout';

const blankLine = () => ({ id: Date.now() + Math.random(), description: '', qty: '', rate: '' });

const linesFromNote = (note) => {
  if (Array.isArray(note.customCharges) && note.customCharges.length) {
    return note.customCharges.map((c) => ({
      id: c.id || Date.now() + Math.random(),
      description: c.description || '',
      qty: c.qty ?? '',
      rate: (c.rate === 0 || c.rate == null || c.rate === '') ? '' : c.rate
    }));
  }
  const migrated = [];
  [...STANDARD_CHARGES_LIST, OTHER_CHARGE_ITEM].forEach((c) => {
    if (!note.charges?.[c.key]) return;
    const rawRate = note.rates?.[c.key];
    migrated.push({
      id: `${c.key}-${Date.now()}`,
      description: c.label || c.key,
      qty: note.qtys?.[c.key] ?? '',
      rate: (rawRate === 0 || rawRate == null || rawRate === '') ? '' : rawRate
    });
  });
  return migrated.length ? migrated : [blankLine()];
};

const noteListFields = (note) => {
  const lines = linesFromNote(note).filter((line) => String(line.description || '').trim());
  const product = [...new Set(lines.map((line) => line.description.trim()))].join(', ')
    || String(note.productName || note.particulars || '').trim()
    || '—';
  const qtyLines = lines.filter((line) => line.qty !== '' && line.qty != null);
  const qty = qtyLines.reduce((sum, line) => sum + (parseFloat(line.qty) || 0), 0);
  return { product, qty: qtyLines.length ? qty : '' };
};

const isCancelledNote = (note) => note?.cancelled === true || /cancel/i.test(String(note?.status || ''));

const isNotePending = (note) => !isCancelledNote(note) && !String(note.refInvoice || note.invoiceNo || '').trim();

const noteStatus = (note) => {
  if (isCancelledNote(note)) return 'Cancelled';
  return isNotePending(note) ? 'Pending' : 'Completed';
};

const noteReference = (note) => String(note.refInvoice || note.reference || note.poNo || note.dcNo || '').trim();

const linkedProductName = (note, data) => {
  const refs = [note.refInvoice, note.reference, note.poNo, note.dcNo]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  if (!refs.length) return '';
  const pools = [
    ...(data.invoices || []),
    ...(data.deliveryChallans || []),
    ...(data.purchaseOrders || [])
  ];
  for (const ref of refs) {
    const hit = pools.find((doc) => doc && !doc.isDeleted && [doc.invoiceNo, doc.dcNo, doc.poNo].some((no) => String(no || '').trim() === ref));
    const product = String(hit?.productName || '').trim();
    if (product) return product;
  }
  return '';
};

const noteAgeDays = (value) => {
  const day = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return 0;
  const then = new Date(`${day}T00:00:00`);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((today - then) / 86400000));
};

const noteMetrics = (note, data) => {
  const calc = calcNoteLines(note);
  const fields = noteListFields(note);
  const taxable = toNumber(note.subtotal) || calc.totalAmt || 0;
  const gst = toNumber(note.taxAmount) || ((calc.totalSgst || 0) + (calc.totalCgst || 0) + (calc.totalIgst || 0));
  const total = toNumber(note.amount) || calc.roundedTotal || (taxable + gst);
  const qty = calc.totalQty || toNumber(fields.qty) || 0;
  const product = linkedProductName(note, data)
    || String(note.productName || '').trim()
    || String(note.particulars || '').trim()
    || (fields.product === '—' ? '' : fields.product);
  const reason = String(note.reason || '').trim()
    || String(note.particulars || '').trim()
    || (fields.product === '—' ? '' : fields.product);
  return {
    product: product || '—',
    reason: reason || '—',
    reference: noteReference(note),
    qty,
    taxable,
    gst,
    total,
    status: noteStatus(note)
  };
};

const downloadSheet = (rows, filename, sheetName) => {
  const sheet = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Note: 'No records' }]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  XLSX.writeFile(book, filename);
};

const notePrintPayload = (note, party = {}) => {
  const billAddress = note.billAddress || note.address || party.billAddress || '';
  const shipAddress = note.shipAddress || billAddress || party.shipAddress || '';
  return {
    ...note,
    partyName: note.partyName || party.name || '',
    address: billAddress,
    billAddress,
    shipAddress,
    billState: note.billState || note.state || party.billState || party.state || '',
    billStateCode: note.billStateCode || note.stateCode || party.stateCode || '',
    state: note.state || note.billState || party.state || '',
    stateCode: note.stateCode || note.billStateCode || party.stateCode || '',
    gstin: note.gstin || note.gstinBill || party.gstinBill || '',
    gstinBill: note.gstinBill || note.gstin || party.gstinBill || ''
  };
};

const DebitNotes = () => {
  const { data, updateData, updateItem, deleteItemSoftly, incrementSerial, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [statusTab, setStatusTab] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [fromDate, setFromDate] = useState(() => getDefaultFiscalYearRange().rangeFrom);
  const [toDate, setToDate] = useState(() => getDefaultFiscalYearRange().rangeTo);
  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [showCreationLog, setShowCreationLog] = useState(false);

  const [form, setForm] = useState({
    noteNo: '',
    date: new Date().toISOString().split('T')[0],
    partyId: '',
    partyName: '',
    address: '',
    billAddress: '',
    shipAddress: '',
    gstin: '',
    state: 'GUJARAT',
    stateCode: '24',
    refInvoice: '',
    refInvoiceDate: '',
    poNo: '',
    reference: '',
    reason: '',
    particulars: '',
    customCharges: [blankLine()],
    discount: 0,
    taxRate: 18,
    gstType: GST_TYPE_CGST_SGST
  });

  const handlePartySelect = (e) => {
    const name = e.target.value || '';
    const party = (data.parties || []).find(p =>
      !p.isDeleted && (p.name || '').trim().toLowerCase() === name.trim().toLowerCase()
    );
    if (party) {
      const bill = party.billAddress || '';
      const ship = party.shipAddress || bill;
      setForm(prev => ({
        ...prev,
        partyId: party.id,
        partyName: party.name || name,
        address: bill || prev.address || '',
        billAddress: bill || prev.billAddress || '',
        shipAddress: ship || prev.shipAddress || '',
        gstin: party.gstinBill || prev.gstin || '',
        state: party.state || prev.state || 'GUJARAT',
        stateCode: party.stateCode || prev.stateCode || '24'
      }));
      return;
    }
    setForm(prev => ({ ...prev, partyId: '', partyName: name }));
  };

  const handleOpenModal = () => {
    setDraftId(null);
    const serial = data.settings?.serials?.DN || 1;
    setForm({
      noteNo: generateDocNumber('DN', serial, new Date()),
      date: new Date().toISOString().split('T')[0],
      partyId: '',
      partyName: '',
      address: '',
      billAddress: '',
      shipAddress: '',
      gstin: '',
      state: 'GUJARAT',
      stateCode: '24',
      refInvoice: '',
      refInvoiceDate: '',
      poNo: '',
      reference: '',
      reason: '',
      particulars: '',
      customCharges: [blankLine()],
      discount: 0,
      taxRate: 18,
      gstType: GST_TYPE_CGST_SGST
    });
    setIsEditing(null);
    setIsModalOpen(true);
  };

  const handleEdit = (note) => {
    if (!guardEdit({ moduleKey: 'debitNotes', moduleLabel: 'Debit Note', record: note, label: note?.noteNo, path: '/debit-notes' })) return;
    setDraftId(null);
    const party = data.parties?.find(p => p.id === note.partyId) || {};
    const bill = note.billAddress || note.address || party.billAddress || '';
    const ship = note.shipAddress || bill || party.shipAddress || '';
    setForm({
      ...note,
      partyName: note.partyName || party.name || '',
      address: bill,
      billAddress: bill,
      shipAddress: ship,
      gstin: note.gstin || note.gstinBill || party.gstinBill || '',
      state: note.state || note.billState || 'GUJARAT',
      stateCode: note.stateCode || note.billStateCode || '24',
      customCharges: linesFromNote(note),
      discount: note.discount || 0,
      taxRate: note.taxRate ?? 18,
      gstType: normalizeGstType(note.gstType)
    });
    setIsEditing(note.id);
    setIsModalOpen(true);
  };

  const addCustomCharge = () => {
    setForm(prev => ({
      ...prev,
      customCharges: [...(prev.customCharges || []), blankLine()]
    }));
  };

  const updateCustomCharge = (id, field, value) => {
    setForm(prev => ({
      ...prev,
      customCharges: prev.customCharges.map(c => c.id === id ? { ...c, [field]: value } : c)
    }));
  };

  const removeCustomCharge = (id) => {
    setForm(prev => {
      const next = (prev.customCharges || []).filter(c => c.id !== id);
      return { ...prev, customCharges: next.length ? next : [blankLine()] };
    });
  };

  const noteTotals = calcNoteLines(form);

  const handleSubmit = (e) => {
    e.preventDefault();
    const calc = calcNoteLines(form);
    const billAddress = (form.billAddress || form.address || '').trim();
    const shipAddress = (form.shipAddress || billAddress).trim();
    const finalDoc = {
      ...form,
      address: billAddress,
      billAddress,
      shipAddress,
      billState: form.billState || form.state || '',
      billStateCode: form.billStateCode || form.stateCode || '',
      gstinBill: form.gstinBill || form.gstin || '',
      charges: {},
      rates: {},
      qtys: {},
      customCharges: (form.customCharges || []).filter(
        (c) => (c.description || '').trim() || (parseFloat(c.qty) || 0) * (parseFloat(c.rate) || 0)
      ),
      subtotal: calc.grossAmt,
      taxAmount: calc.totalSgst + calc.totalCgst + calc.totalIgst,
      amount: calc.roundedTotal
    };

    if (isEditing) {
      if (!saveLockedEdit('debitNotes', isEditing, { ...finalDoc, id: isEditing }, { moduleLabel: 'Debit Note', label: finalDoc.noteNo, path: '/debit-notes' })) return;
    } else {
      updateData('debitNotes', { ...finalDoc, id: Date.now().toString() });
      incrementSerial('DN');
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setIsModalOpen(false);
    setIsEditing(null);
  };

  const notesList = keepStaffWindow(newestFirst((data.debitNotes || []).filter(n => !n.isDeleted)), staff);
  const listRows = notesList.map((note) => ({ note, ...noteMetrics(note, data) }));
  const partyOptions = useMemo(() => uniqueSortedOptions(listRows.map((row) => row.note.partyName)), [listRows]);
  const productOptions = useMemo(() => uniqueSortedOptions(listRows.map((row) => row.product).filter((name) => name && name !== '—')), [listRows]);
  const openRows = listRows.filter((row) => row.status !== 'Cancelled');
  const pendingCount = openRows.filter((row) => row.status === 'Pending').length;
  const completedCount = openRows.filter((row) => row.status === 'Completed').length;
  const cancelledCount = listRows.filter((row) => row.status === 'Cancelled').length;
  const activeStatus = statusFilter !== 'all' ? statusFilter : statusTab;
  const dnFilteredDated = listRows.filter((row) => {
    if (partyFilter && (row.note.partyName || '') !== partyFilter) return false;
    if (productFilter && row.product !== productFilter) return false;
    if (activeStatus === 'pending' && row.status !== 'Pending') return false;
    if (activeStatus === 'completed' && row.status !== 'Completed') return false;
    if (activeStatus === 'cancelled' && row.status !== 'Cancelled') return false;
    if (activeStatus === 'all' && row.status === 'Cancelled') return false;
    const d = String(row.note.date || row.note.createdAt || '').slice(0, 10);
    if (d && fromDate && d < fromDate) return false;
    if (d && toDate && d > toDate) return false;
    if (!searchTerm) return true;
    const q = searchTerm.toLowerCase();
    return (
      String(row.note.noteNo || '').toLowerCase().includes(q) ||
      String(row.note.partyName || '').toLowerCase().includes(q) ||
      row.product.toLowerCase().includes(q) ||
      row.reference.toLowerCase().includes(q) ||
      row.reason.toLowerCase().includes(q) ||
      String(row.note.poNo || '').toLowerCase().includes(q)
    );
  });
  const dnTotalPages = Math.max(1, Math.ceil(dnFilteredDated.length / pageSize));
  const dnSafePage = Math.min(currentPage, dnTotalPages);
  const dnPaged = dnFilteredDated.slice((dnSafePage - 1) * pageSize, dnSafePage * pageSize);
  const pageQty = dnPaged.reduce((s, row) => s + row.qty, 0);
  const pageTaxable = dnPaged.reduce((s, row) => s + row.taxable, 0);
  const pageGst = dnPaged.reduce((s, row) => s + row.gst, 0);
  const pageTotal = dnPaged.reduce((s, row) => s + row.total, 0);
  const totalDnValue = openRows.reduce((s, row) => s + row.total, 0);
  const pendingValue = openRows.filter((row) => row.status === 'Pending').reduce((s, row) => s + row.total, 0);
  const completedValue = openRows.filter((row) => row.status === 'Completed').reduce((s, row) => s + row.total, 0);
  const summaryTaxable = openRows.reduce((s, row) => s + row.taxable, 0);
  const summaryGst = openRows.reduce((s, row) => s + row.gst, 0);
  const pendingAging = openRows.filter((row) => row.status === 'Pending');
  const agingCounts = {
    d7: pendingAging.filter((row) => noteAgeDays(row.note.date || row.note.createdAt) <= 7).length,
    d15: pendingAging.filter((row) => {
      const days = noteAgeDays(row.note.date || row.note.createdAt);
      return days >= 8 && days <= 15;
    }).length,
    d30: pendingAging.filter((row) => {
      const days = noteAgeDays(row.note.date || row.note.createdAt);
      return days >= 16 && days <= 30;
    }).length,
    older: pendingAging.filter((row) => noteAgeDays(row.note.date || row.note.createdAt) > 30).length
  };

  const setListStatus = (next) => {
    setStatusTab(next);
    setStatusFilter(next);
    setCurrentPage(1);
  };

  const exportNoteRows = (rows) => rows.map((row) => ({
    'Debit Note No.': row.note.noteNo || '',
    'DN Date': formatDate(row.note.date),
    'Party Name': row.note.partyName || '',
    'Reference (Inv/DC/PO)': row.reference,
    Product: row.product,
    'Reason / Charge Type': row.reason,
    'Qty (Kg)': row.qty,
    'Amount (₹)': row.taxable,
    'GST (₹)': row.gst,
    'Total (₹)': row.total,
    Status: row.status
  }));

  const downloadRegister = () => downloadSheet(exportNoteRows(dnFilteredDated), 'Debit_Note_Register.xlsx', 'Debit Notes');

  const downloadPartySummary = () => {
    const groups = new Map();
    openRows.forEach((row) => {
      const key = row.note.partyName || '—';
      const current = groups.get(key) || { Party: key, Count: 0, 'Amount (₹)': 0, 'GST (₹)': 0, 'Total (₹)': 0 };
      current.Count += 1;
      current['Amount (₹)'] += row.taxable;
      current['GST (₹)'] += row.gst;
      current['Total (₹)'] += row.total;
      groups.set(key, current);
    });
    downloadSheet([...groups.values()], 'Debit_Note_Party_Summary.xlsx', 'Party Summary');
  };

  const downloadGstReport = () => {
    const rows = openRows.map((row) => {
      const party = (data.parties || []).find((item) => item.id === row.note.partyId) || {};
      return {
        'Debit Note No.': row.note.noteNo || '',
        Date: formatDate(row.note.date),
        Party: row.note.partyName || '',
        GSTIN: row.note.gstin || row.note.gstinBill || party.gstinBill || '',
        'Taxable Amount (₹)': row.taxable,
        'GST (₹)': row.gst,
        'Total (₹)': row.total
      };
    });
    downloadSheet(rows, 'Debit_Note_GST_Report.xlsx', 'GST Report');
  };

  const dnExportCols = [
    { label: 'Debit Note No.', key: 'noteNo' },
    { label: 'DN Date', key: 'date', type: 'date' },
    { label: 'Party Name', key: 'partyName' },
    { label: 'Reference', key: 'reference' },
    { label: 'Product', key: 'product' },
    { label: 'Reason', key: 'reason' },
    { label: 'Qty (Kg)', key: 'qty', type: 'number', total: true },
    { label: 'Amount (₹)', key: 'taxable', type: 'money', total: true },
    { label: 'GST (₹)', key: 'gst', type: 'money', total: true },
    { label: 'Total (₹)', key: 'total', type: 'money', total: true },
    { label: 'Status', key: 'status' }
  ];
  const dnExportRows = dnFilteredDated.map((row) => ({
    noteNo: row.note.noteNo,
    date: row.note.date,
    partyName: row.note.partyName,
    reference: row.reference,
    product: row.product,
    reason: row.reason,
    qty: row.qty,
    taxable: row.taxable,
    gst: row.gst,
    total: row.total,
    status: row.status
  }));

  return (
    <div className="eway-page">
      {!isModalOpen && (
      <>
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Debit Notes</h1>
          <p className="eway-header-sub">Manage financial debit notes with GST calculations (e.g., additional charges, short quantity, reprocessing, etc.).</p>
        </div>
        <div className="eway-header-actions">
          <ExportButton data={dnExportRows} columns={dnExportCols} filename="Debit_Notes" title="Debit Notes" docType="DN" />
          <button type="button" className="btn btn-export-pdf" onClick={() => downloadDocumentPdf({ rows: dnExportRows, columns: dnExportCols, filename: 'Debit_Notes', title: 'Debit Notes' })}>
            <FileText size={15} /> Export PDF
          </button>
          <button type="button" className="btn btn-export-word" onClick={() => downloadDocumentWord({ rows: dnExportRows, columns: dnExportCols, filename: 'Debit_Notes', title: 'Debit Notes' })}>
            <FileSpreadsheet size={15} /> Export Word
          </button>
          {!staff && (
            <button type="button" className="btn bpr-log-pill-btn" onClick={() => setShowCreationLog(true)}>
              <List size={15} /> Debit Note Log ({notesList.length})
            </button>
          )}
          <button type="button" className="btn bpr-create-pill-btn" onClick={handleOpenModal}>
            <Plus size={15} /> Add Debit Note
          </button>
        </div>
      </header>
      <DraftTray module="debitNotes" onOpen={(draft) => {
        const payload = draft.payload || {};
        const source = draft.sourceId
          ? (data.debitNotes || []).find((row) => String(row.id) === String(draft.sourceId) && !row.isDeleted)
          : null;
        setForm((prev) => ({ ...prev, ...payload }));
        setIsEditing(source ? source.id : null);
        setDraftId(draft.id);
        setIsModalOpen(true);
      }} />

      <div className="pi-kpi-strip dn-kpi-strip">
        <button type="button" className={`eway-kpi-card pi-kpi-card tone-total ${activeStatus === 'all' ? 'is-active' : ''}`} onClick={() => setListStatus('all')}>
          <span className="eway-kpi-icon"><FileText size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Debit Notes</span>
            <span className="eway-kpi-value">{openRows.length.toLocaleString('en-IN')}</span>
          </span>
        </button>
        <button type="button" className={`eway-kpi-card pi-kpi-card tone-pending ${activeStatus === 'pending' ? 'is-active' : ''}`} onClick={() => setListStatus('pending')}>
          <span className="eway-kpi-icon"><Hourglass size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Pending</span>
            <span className="eway-kpi-value">{pendingCount.toLocaleString('en-IN')}</span>
          </span>
        </button>
        <button type="button" className={`eway-kpi-card pi-kpi-card tone-generated ${activeStatus === 'completed' ? 'is-active' : ''}`} onClick={() => setListStatus('completed')}>
          <span className="eway-kpi-icon"><CheckCircle2 size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Completed</span>
            <span className="eway-kpi-value">{completedCount.toLocaleString('en-IN')}</span>
          </span>
        </button>
        <div className="pi-kpi-divider" aria-hidden="true" />
        <div className="eway-kpi-card pi-kpi-card tone-value" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><IndianRupee size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total DN Value</span>
            <span className="eway-kpi-value">₹ {formatMoney(totalDnValue, { grouped: true })}</span>
          </span>
        </div>
        <div className="eway-kpi-card pi-kpi-card tone-balance" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><Wallet size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Pending Value</span>
            <span className="eway-kpi-value">₹ {formatMoney(pendingValue, { grouped: true })}</span>
          </span>
        </div>
        <div className="eway-kpi-card pi-kpi-card tone-generated" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><IndianRupee size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Completed Value</span>
            <span className="eway-kpi-value">₹ {formatMoney(completedValue, { grouped: true })}</span>
          </span>
        </div>
      </div>

      <DocCreationLogModal
        open={showCreationLog}
        onClose={() => setShowCreationLog(false)}
        title="Debit Note Log"
        rows={notesList}
        auditLogs={data.auditLogs}
        module="debitNotes"
        searchPlaceholder="Search by note no, party, or done by..."
        getSearchText={(row) => `${row.noteNo || ''} ${row.partyName || ''} ${row.refInvoice || ''} ${row.particulars || ''}`}
        onEdit={(row) => {
          setShowCreationLog(false);
          handleEdit(row);
        }}
        onDelete={(row) => deleteItemSoftly('debitNotes', row.id)}
        columns={[
          { key: 'noteNo', label: 'Note No' },
          { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
          { key: 'partyName', label: 'Party' },
          { key: 'refInvoice', label: 'Ref Invoice' },
          { key: 'particulars', label: 'Particulars' },
          {
            key: 'amount',
            label: 'Amount (₹)',
            render: (r) => formatMoney(r.amount || 0, { grouped: true })
          }
        ]}
      />

      <div className="eway-filter-bar">
        <div className="eway-search-box">
          <Search size={16} className="eway-search-icon" />
          <input
            type="text"
            className="input-field"
            placeholder="Search by Debit Note No., Party, Product or Reference..."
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
        <div className="eway-filter-select">
          <SearchableSelect className="input-field" value={productFilter} onChange={(e) => { setProductFilter(e.target.value); setCurrentPage(1); }} placeholder="All Products" remember={false}>
            <option value="">All Products</option>
            {productOptions.map((p) => <option key={p} value={p}>{p}</option>)}
          </SearchableSelect>
        </div>
        <div className="eway-filter-select">
          <SearchableSelect className="input-field" value={statusFilter} onChange={(e) => setListStatus(e.target.value || 'all')} placeholder="All Status" remember={false}>
            <option value="all">All Status</option>
            <option value="pending">Pending</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </SearchableSelect>
        </div>
        <div className="eway-date-group">
          <label>From Date</label>
          <DateField className="input-field" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setCurrentPage(1); }} />
        </div>
        <div className="eway-date-group">
          <label>To Date</label>
          <DateField className="input-field" value={toDate} onChange={(e) => { setToDate(e.target.value); setCurrentPage(1); }} />
        </div>
        <div className="eway-filter-actions">
          <button type="button" className="btn btn-primary eway-search-btn" onClick={() => setCurrentPage(1)}>
            <Search size={14} /> Search
          </button>
          <button type="button" className="eway-reset-btn" title="Reset filters" onClick={() => { setSearchTerm(''); setPartyFilter(''); setProductFilter(''); setStatusTab('all'); setStatusFilter('all'); const r = getDefaultFiscalYearRange(); setFromDate(r.rangeFrom); setToDate(r.rangeTo); setCurrentPage(1); }}>
            <RotateCw size={15} />
          </button>
        </div>
      </div>

      <div className="pi-tabs">
        <button type="button" className={`pi-tab ${activeStatus === 'all' ? 'is-active' : ''}`} onClick={() => setListStatus('all')}>All ({openRows.length})</button>
        <button type="button" className={`pi-tab ${activeStatus === 'pending' ? 'is-active' : ''}`} onClick={() => setListStatus('pending')}>Pending ({pendingCount})</button>
        <button type="button" className={`pi-tab ${activeStatus === 'completed' ? 'is-active' : ''}`} onClick={() => setListStatus('completed')}>Completed ({completedCount})</button>
        <button type="button" className={`pi-tab ${activeStatus === 'cancelled' ? 'is-active' : ''}`} onClick={() => setListStatus('cancelled')}>Cancelled ({cancelledCount})</button>
      </div>

      <div className="eway-table-card">
        <h3 className="eway-table-title">Debit Notes</h3>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th style={{ width: '52px', textAlign: 'center' }}>Sr. No.</th>
                <th>Debit Note No.</th>
                <th>DN Date</th>
                <th>Party Name</th>
                <th>Reference (Inv/DC/PO)</th>
                <th>Product</th>
                <th>Reason / Charge Type</th>
                <th style={{ textAlign: 'right' }}>Qty (Kg)</th>
                <th style={{ textAlign: 'right' }}>Amount (₹)</th>
                <th style={{ textAlign: 'right' }}>GST (₹)</th>
                <th style={{ textAlign: 'right' }}>Total (₹)</th>
                <th>Status</th>
                <th style={{ textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {dnPaged.length === 0 ? (
                <tr><td colSpan="13" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>No Debit Notes logged.</td></tr>
              ) : (
                <>
                  {dnPaged.map((row, idx) => {
                    const note = row.note;
                    const party = data.parties?.find(p => p.id === note.partyId) || {};
                    return (
                      <tr key={note.id}>
                        <td style={{ textAlign: 'center', fontWeight: 600 }}>{(dnSafePage - 1) * pageSize + idx + 1}</td>
                        <td>
                          {!staff ? (
                            <button type="button" className="eway-doc-link" onClick={() => viewPDF('DN', notePrintPayload(note, party))}>{note.noteNo || '—'}</button>
                          ) : (
                            <span style={{ fontWeight: 700, color: 'var(--accent-primary)' }}>{note.noteNo || '—'}</span>
                          )}
                        </td>
                        <td>{note.date ? formatDate(note.date) : '—'}</td>
                        <td className="eway-wrap-cell" style={{ fontWeight: 600 }}>{note.partyName || '—'}</td>
                        <td>{row.reference || '—'}</td>
                        <td className="eway-wrap-cell">{row.product}</td>
                        <td className="eway-wrap-cell">{row.reason}</td>
                        <td style={{ textAlign: 'right' }}>{row.qty ? formatQty(row.qty) : '—'}</td>
                        <td style={{ textAlign: 'right' }}>{formatMoney(row.taxable, { grouped: true })}</td>
                        <td style={{ textAlign: 'right' }}>{formatMoney(row.gst, { grouped: true })}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(row.total, { grouped: true })}</td>
                        <td>
                          {row.status === 'Pending' ? (
                            <span className="eway-status-pill is-pending"><Hourglass size={12} /> Pending</span>
                          ) : row.status === 'Cancelled' ? (
                            <span className="eway-status-pill is-cancelled">Cancelled</span>
                          ) : (
                            <span className="eway-status-pill is-generated"><CheckCircle2 size={12} /> Completed</span>
                          )}
                        </td>
                        <td>
                          <div className="eway-row-actions">
                            {!staff && <button type="button" className="eway-action-btn" title="View Debit Note" onClick={() => viewPDF('DN', notePrintPayload(note, party))}><Eye size={14} /></button>}
                            <DocDownloadButtons docType="DN" title="Debit Note" getData={() => notePrintPayload(note, party)} />
                            {!staff && <button type="button" className="eway-action-btn" title="Edit Debit Note" onClick={() => handleEdit(note)}><Pencil size={14} /></button>}
                            {!staff && <button type="button" className="eway-action-btn is-delete" title="Delete Debit Note" onClick={() => deleteItemSoftly('debitNotes', note.id)}><Trash2 size={14} /></button>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="eway-total-row">
                    <td colSpan="7" style={{ fontWeight: 700 }}>Total</td>
                    <td style={{ textAlign: 'right' }}>{formatQtyGrouped(pageQty) || '0.000'}</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(pageTaxable, { grouped: true })}</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(pageGst, { grouped: true })}</td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(pageTotal, { grouped: true })}</td>
                    <td colSpan="2"></td>
                  </tr>
                </>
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
            <button type="button" className="eway-page-btn" disabled={dnSafePage <= 1} onClick={() => setCurrentPage(1)}><ChevronsLeft size={14} /></button>
            <button type="button" className="eway-page-btn" disabled={dnSafePage <= 1} onClick={() => setCurrentPage(dnSafePage - 1)}><ChevronLeft size={14} /></button>
            {Array.from({ length: dnTotalPages }, (_, i) => i + 1)
              .filter((p) => Math.abs(p - dnSafePage) <= 2)
              .map((p) => (
                <button key={p} type="button" className={`eway-page-btn ${p === dnSafePage ? 'is-active' : ''}`} onClick={() => setCurrentPage(p)}>{p}</button>
              ))}
            <button type="button" className="eway-page-btn" disabled={dnSafePage >= dnTotalPages} onClick={() => setCurrentPage(dnSafePage + 1)}><ChevronRight size={14} /></button>
            <button type="button" className="eway-page-btn" disabled={dnSafePage >= dnTotalPages} onClick={() => setCurrentPage(dnTotalPages)}><ChevronsRight size={14} /></button>
          </div>
        </div>
      </div>

      <div className="dn-bottom-grid">
        <section className="dn-panel">
          <h3 className="dn-panel-title"><FileText size={16} /> Debit Note Summary</h3>
          <div className="dn-summary-grid">
            <div>
              <div className="dn-summary-row"><span>Total Debit Notes</span><strong>{openRows.length}</strong></div>
              <div className="dn-summary-row"><span>Pending Debit Notes</span><strong>{pendingCount}</strong></div>
              <div className="dn-summary-row"><span>Completed Debit Notes</span><strong>{completedCount}</strong></div>
            </div>
            <div>
              <div className="dn-summary-row"><span>Total Amount (₹)</span><strong>{formatMoney(summaryTaxable, { grouped: true })}</strong></div>
              <div className="dn-summary-row"><span>Total GST (₹)</span><strong>{formatMoney(summaryGst, { grouped: true })}</strong></div>
              <div className="dn-summary-row"><span>Total Value (₹)</span><strong>{formatMoney(totalDnValue, { grouped: true })}</strong></div>
            </div>
          </div>
        </section>
        <section className="dn-panel">
          <h3 className="dn-panel-title"><Hourglass size={16} /> Pending Debit Notes – Aging</h3>
          <table className="dn-aging-table">
            <thead>
              <tr><th>Age (Days)</th><th>Count</th></tr>
            </thead>
            <tbody>
              <tr><td>0 – 7 Days</td><td>{agingCounts.d7}</td></tr>
              <tr><td>8 – 15 Days</td><td>{agingCounts.d15}</td></tr>
              <tr><td>16 – 30 Days</td><td>{agingCounts.d30}</td></tr>
              <tr><td>&gt; 30 Days</td><td>{agingCounts.older}</td></tr>
            </tbody>
          </table>
        </section>
        <section className="dn-panel">
          <h3 className="dn-panel-title"><BarChart3 size={16} /> Quick Actions</h3>
          <div className="dn-quick-actions">
            <button type="button" className="dn-quick-btn" onClick={downloadRegister}><FileSpreadsheet size={14} /> Debit Note Register</button>
            <button type="button" className="dn-quick-btn" onClick={downloadPartySummary}><BarChart3 size={14} /> Party-wise DN Summary</button>
            <button type="button" className="dn-quick-btn" onClick={downloadGstReport}><Download size={14} /> Export GST Report</button>
          </div>
        </section>
      </div>
      </>
      )}

      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="erp-form-shell">
            <div className="erp-form-topbar">
              <div className="erp-form-topbar-left">
                <button type="button" className="erp-back-btn" onClick={() => { setDraftId(null); setIsModalOpen(false); }}>
                  <ArrowLeft size={14} /> Back
                </button>
                <h2 className="erp-form-title">{isEditing ? 'Edit Debit Note' : 'Create Debit Note'}</h2>
              </div>
              <div className="erp-doc-badge">
                <span>Note No. :</span>
                <span className="erp-doc-value">{form.noteNo || '—'}</span>
              </div>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <FileMinus size={14} /> 1. Party &amp; Debit Note Details
                  </span>
                </div>
                <div className="erp-grid-4">
                <div>
                  <label>Note Number *</label>
                  <input type="text" className="input-field" required value={form.noteNo} onChange={e => setForm({...form, noteNo: e.target.value})} style={{ background: 'var(--glass-bg)', color: 'var(--accent-primary)', fontWeight: 600 }} />
                </div>
                <div>
                  <label>Date *</label>
                  <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Party Name *</label>
                  <SearchableSelect
                    allowCustom
                    className="input-field"
                    required
                    placeholder="Select or type party name"
                    value={form.partyName}
                    onChange={handlePartySelect}
                  >
                    <option value="">Select or type party name</option>
                    {(data.parties || []).filter(p => !p.isDeleted).map(p => (
                      <option key={p.id} value={p.name}>{p.name}</option>
                    ))}
                  </SearchableSelect>
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Bill To Address</label>
                  <textarea
                    className="input-field"
                    rows="3"
                    placeholder="Type bill-to address manually"
                    value={form.billAddress || form.address || ''}
                    onChange={e => setForm(prev => ({
                      ...prev,
                      billAddress: e.target.value,
                      address: e.target.value
                    }))}
                  />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Ship To Address</label>
                  <textarea
                    className="input-field"
                    rows="3"
                    placeholder="Type ship-to address manually"
                    value={form.shipAddress || ''}
                    onChange={e => setForm(prev => ({ ...prev, shipAddress: e.target.value }))}
                  />
                </div>
                <div>
                  <label>GSTIN</label>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="Party GSTIN"
                    value={form.gstin || ''}
                    onChange={e => setForm(prev => ({ ...prev, gstin: e.target.value }))}
                  />
                </div>
                <div>
                  <label>State</label>
                  <input
                    type="text"
                    className="input-field"
                    value={form.state || ''}
                    onChange={e => setForm(prev => ({ ...prev, state: e.target.value }))}
                  />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Ref Invoice (Optional)</label>
                  <input type="text" className="input-field" value={form.refInvoice} onChange={e => setForm({...form, refInvoice: e.target.value})} />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Ref Invoice Date</label>
                  <DateField className="input-field" value={form.refInvoiceDate} onChange={e => setForm({...form, refInvoiceDate: e.target.value})} />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Customer Purchase Order Number</label>
                  <input type="text" className="input-field" value={form.poNo} onChange={e => setForm({...form, poNo: e.target.value})} />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Reference</label>
                  <input type="text" className="input-field" value={form.reference} onChange={e => setForm({...form, reference: e.target.value})} />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Reason for Debit Note</label>
                  <SearchableSelect className="input-field" value={form.reason} onChange={e => setForm({...form, reason: e.target.value})}>
                    <option value="">-- Select Reason --</option>
                    <option value="Additional Charges">Additional Charges</option>
                    <option value="Rate Revision">Rate Revision</option>
                    <option value="Packing Charges">Packing Charges</option>
                    <option value="Freight Charges">Freight Charges</option>
                    <option value="Material Shortage">Material Shortage</option>
                    <option value="Others">Others</option>
                  </SearchableSelect>
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label>Particulars / Other Reason *</label>
                  <textarea className="input-field" rows="1" required value={form.particulars} onChange={e => setForm({...form, particulars: e.target.value})} />
                </div>
              </div>
              </div>

              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <IndianRupee size={14} /> 2. Line Items &amp; GST Calculations
                  </span>
                  <button type="button" className="btn qtn-section-toggle" onClick={addCustomCharge}>
                    <Plus size={13} /> Add Row
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 0.95fr', gap: '1rem' }}>
                <div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 95px 105px 115px 30px', gap: '0.5rem', marginBottom: '0.5rem', fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    <span>Description</span>
                    <span>Qty</span>
                    <span>Rate (₹)</span>
                    <span>Amount (₹)</span>
                    <span />
                  </div>
                  {(form.customCharges || []).map(c => {
                    const rowAmt = (parseFloat(c.qty) || 0) * (parseFloat(c.rate) || 0);
                    return (
                      <div key={c.id} style={{ display: 'grid', gridTemplateColumns: '1fr 95px 105px 115px 30px', gap: '0.5rem', marginBottom: '0.5rem', alignItems: 'center' }}>
                        <input type="text" className="input-field" placeholder="Enter description" value={c.description} onChange={e => updateCustomCharge(c.id, 'description', e.target.value)} />
                        <QtyDecimalInput allowEmpty className="input-field" placeholder="NIL" value={c.qty} onChange={(v) => updateCustomCharge(c.id, 'qty', v)} />
                        <MoneyDecimalInput allowEmpty className="input-field" placeholder="Rate" value={c.rate} onChange={(v) => updateCustomCharge(c.id, 'rate', v)} />
                        <input type="text" className="input-field" readOnly value={formatMoney(rowAmt)} style={{ textAlign: 'right', fontWeight: 700, color: 'var(--accent-primary)', background: 'var(--glass-bg)' }} />
                        <button type="button" style={{ background: 'transparent', border: 'none', color: 'rgba(239, 68, 68, 0.8)', cursor: 'pointer', padding: '0.25rem', display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => removeCustomCharge(c.id)}>
                          <Trash2 size={16} />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div style={{ background: 'var(--input-bg)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  <h4 style={{ margin: 0, fontSize: '0.9rem', color: 'var(--accent-primary)' }}>GST Tax Calculations</h4>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                    <span>Subtotal:</span>
                    <span style={{ fontWeight: 600 }}>₹{formatMoney(noteTotals.grossAmt)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem' }}>
                    <span>Discount (₹):</span>
                    <MoneyDecimalInput className="input-field" style={{ width: '100px', padding: '0.2rem', height: 'auto' }} value={form.discount} onChange={(v) => setForm({ ...form, discount: v || 0 })} />
                  </div>
                  {noteTotals.discount > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                      <span>Taxable Amount:</span>
                      <span>₹{formatMoney(noteTotals.totalAmt)}</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem' }}>
                    <span>GST Type:</span>
                    <SearchableSelect className="input-field" style={{ width: '160px', padding: '0.2rem', height: 'auto' }} value={normalizeGstType(form.gstType)} onChange={e => setForm({...form, gstType: e.target.value})}>
                      <option value={GST_TYPE_CGST_SGST}>CGST + SGST</option>
                      <option value={GST_TYPE_IGST}>IGST</option>
                    </SearchableSelect>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem' }}>
                    <span>GST Rate (%):</span>
                    <SearchableSelect className="input-field" style={{ width: '100px', padding: '0.2rem', height: 'auto' }} value={form.taxRate} onChange={e => setForm({...form, taxRate: parseInt(e.target.value) || 0})}>
                      <option value="18">18%</option>
                      <option value="12">12%</option>
                      <option value="5">5%</option>
                      <option value="0">0%</option>
                    </SearchableSelect>
                  </div>
                  {normalizeGstType(form.gstType) === GST_TYPE_IGST ? (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                      <span>IGST @{noteTotals.taxRate}%:</span>
                      <span>₹{formatMoney(noteTotals.totalIgst)}</span>
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                        <span>CGST @{noteTotals.displayRate}%:</span>
                        <span>₹{formatMoney(noteTotals.totalCgst)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                        <span>SGST @{noteTotals.displayRate}%:</span>
                        <span>₹{formatMoney(noteTotals.totalSgst)}</span>
                      </div>
                    </>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                    <span>Round Off:</span>
                    <span>₹{formatMoney(noteTotals.roundOff)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--border-color)', paddingTop: '0.5rem', fontSize: '1rem', fontWeight: 'bold', color: 'var(--text-main)' }}>
                    <span>Grand Total:</span>
                    <span>₹{formatMoney(noteTotals.roundedTotal)}</span>
                  </div>
                </div>
              </div>
              </div>

              <div className="erp-form-actions">
                <button type="button" className="btn" onClick={() => { setDraftId(null); setIsModalOpen(false); }}>Cancel</button>
                <SaveDraftButton
                  module="debitNotes"
                  title={form.partyName || form.noteNo || 'Debit Note'}
                  payload={form}
                  draftId={draftId}
                  sourceId={isEditing || ''}
                  onSaved={() => { setDraftId(null); setIsModalOpen(false); }}
                />
                <button type="submit" className="btn erp-primary-btn">{isEditing ? 'Update Debit Note' : 'Save & Generate'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default DebitNotes;

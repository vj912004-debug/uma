import { formatQty, formatQtyGrouped, toNumber } from '../utils/numberFormat';
import { formatDate, getDefaultFiscalYearRange, newestFirst } from '../utils/dateUtils';
import { useState, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { useAuth } from '../context/AuthContext';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ExternalLink,
  Eye,
  FileText,
  Hourglass,
  Layers,
  Link2,
  List,
  Pencil,
  RotateCw,
  Search,
  Truck,
  X
} from 'lucide-react';
import DocCreationLogModal from '../components/DocCreationLogModal';
import SearchableSelect from '../components/SearchableSelect';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import DateField from '../components/DateField';
import StatusTabBar from '../components/StatusTabBar';
import ExportButton from '../components/ExportButton';
import { getEwayTypeAccess } from '../utils/moduleAccess';
import { keepStaffWindow } from '../utils/staffDataWindow';
import { useIsStaff } from '../hooks/useIsStaff';
import { getDocProductLabel, receiptProductOptions } from '../utils/receiptProducts';
import { enrichTIForPrint } from '../utils/documentCharges';
import { viewPDF } from '../utils/pdfExport';

const DEFAULT_RANGE = getDefaultFiscalYearRange();

const toIsoDay = (value) => {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  const text = String(value).trim();
  const isoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const dmyMatch = text.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (dmyMatch) return `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`;
};

const formatDashDate = (value) => {
  const iso = toIsoDay(value);
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y}`;
};

const inDateRange = (day, from, to) => {
  if (!day) return true;
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
};

const resolveRowQty = (doc) => {
  const direct = toNumber(doc?.qty);
  if (direct != null) return direct;
  if (Array.isArray(doc?.productSummaries) && doc.productSummaries.length) {
    return doc.productSummaries.reduce((sum, p) => sum + (toNumber(p?.qty) || 0), 0);
  }
  return null;
};

const buildPageNumbers = (current, total) => {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages = new Set([1, total, current - 1, current, current + 1]);
  if (current <= 3) {
    pages.add(2);
    pages.add(3);
    pages.add(4);
    pages.add(5);
  } else if (current >= total - 2) {
    pages.add(total - 1);
    pages.add(total - 2);
    pages.add(total - 3);
    pages.add(total - 4);
  }
  const sorted = [...pages].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const items = [];
  sorted.forEach((p, idx) => {
    if (idx > 0 && p - sorted[idx - 1] > 1) items.push(`gap-${p}`);
    items.push(p);
  });
  return items;
};

const EWay = () => {
  const { data, updateItem, deleteDraft } = useAppContext();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const { currentUser } = useAuth();
  const staff = useIsStaff();
  const ewayAccess = getEwayTypeAccess(currentUser);

  const defaultTypeTab = useMemo(() => {
    if (ewayAccess.dc && !ewayAccess.ti) return 'dc';
    if (ewayAccess.ti && !ewayAccess.dc) return 'ti';
    return 'all';
  }, [ewayAccess.dc, ewayAccess.ti]);

  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [typeTab, setTypeTab] = useState(defaultTypeTab);
  const [statusTab, setStatusTab] = useState('all');
  const [fromDate, setFromDate] = useState(DEFAULT_RANGE.rangeFrom);
  const [toDate, setToDate] = useState(DEFAULT_RANGE.rangeTo);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  const [showCreationLog, setShowCreationLog] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const [viewRow, setViewRow] = useState(null);
  const [draftId, setDraftId] = useState(null);

  const [form, setForm] = useState({
    ewayBillNo: '',
    ewayBillDate: new Date().toISOString().split('T')[0],
    ewayValidUpto: '',
    ewayBillPurpose: 'Others - Job Work'
  });

  const effectiveTypeTab = useMemo(() => {
    if (typeTab === 'dc' && !ewayAccess.dc) return ewayAccess.ti ? 'ti' : 'all';
    if (typeTab === 'ti' && !ewayAccess.ti) return ewayAccess.dc ? 'dc' : 'all';
    if (typeTab === 'all' && ewayAccess.dc && !ewayAccess.ti) return 'dc';
    if (typeTab === 'all' && ewayAccess.ti && !ewayAccess.dc) return 'ti';
    return typeTab;
  }, [ewayAccess.dc, ewayAccess.ti, typeTab]);

  const rows = useMemo(() => {
    const mrById = new Map(
      (data.materialReceipts || [])
        .filter((mr) => !mr.isDeleted)
        .map((mr) => [String(mr.id), mr])
    );
    const dcByReceiptId = new Map();
    (data.deliveryChallans || [])
      .filter((dc) => !dc.isDeleted && dc.receiptId)
      .forEach((dc) => {
        const key = String(dc.receiptId);
        if (!dcByReceiptId.has(key)) dcByReceiptId.set(key, dc);
      });

    const dcRows = ewayAccess.dc
      ? (data.deliveryChallans || [])
          .filter((dc) => !dc.isDeleted)
          .map((dc) => {
            const mr = dc.receiptId ? mrById.get(String(dc.receiptId)) : null;
            const prodOpts = mr ? receiptProductOptions(mr, data) : {};
            const productName = getDocProductLabel(dc, mr, prodOpts) || '—';
            const docDate = dc.date || dc.dcDate || dc.createdAt || '';
            const vehicleNo = dc.vehicleNo || mr?.vehicleNo || '';
            const qty = resolveRowQty(dc);
            return {
              id: `dc-${dc.id}`,
              sourceId: dc.id,
              type: 'DC',
              collection: 'deliveryChallans',
              docNo: dc.dcNo || '—',
              docDate,
              docDay: toIsoDay(docDate),
              partyName: dc.partyName || '',
              productName,
              vehicleNo,
              qty,
              detail: vehicleNo || '—',
              detailLabel: 'Vehicle',
              ewayBillNo: dc.ewayBillNo || '',
              ewayBillDate: dc.ewayBillDate || '',
              ewayValidUpto: dc.ewayValidUpto || '',
              ewayBillPurpose: dc.ewayBillPurpose || 'Others - Job Work',
              raw: dc
            };
          })
      : [];

    const tiRows = ewayAccess.ti
      ? (data.invoices || [])
          .filter((inv) => !inv.isDeleted && inv.invoiceNo?.includes('/IN/'))
          .map((inv) => {
            const mr = inv.receiptId ? mrById.get(String(inv.receiptId)) : null;
            const linkedDc = inv.receiptId ? dcByReceiptId.get(String(inv.receiptId)) : null;
            const prodOpts = mr ? receiptProductOptions(mr, data) : {};
            const productName = getDocProductLabel(inv, mr, prodOpts) || '—';
            const docDate = inv.date || inv.invoiceDate || inv.createdAt || '';
            const vehicleNo = inv.vehicleNo || linkedDc?.vehicleNo || mr?.vehicleNo || '';
            const qty = resolveRowQty(inv);
            return {
              id: `ti-${inv.id}`,
              sourceId: inv.id,
              type: 'TI',
              collection: 'invoices',
              docNo: inv.invoiceNo || '—',
              docDate,
              docDay: toIsoDay(docDate),
              partyName: inv.partyName || '',
              productName,
              vehicleNo,
              qty,
              detail: qty != null ? `${formatQty(qty)} Kg` : '—',
              detailLabel: 'Qty',
              ewayBillNo: inv.ewayBillNo || '',
              ewayBillDate: inv.ewayBillDate || '',
              ewayValidUpto: inv.ewayValidUpto || '',
              ewayBillPurpose: '',
              raw: inv
            };
          })
      : [];

    return keepStaffWindow(
      newestFirst([...dcRows, ...tiRows], (row) => row.raw || row),
      staff,
      (row) => row.raw || row
    );
  }, [data, ewayAccess.dc, ewayAccess.ti, staff]);

  const dateScopedRows = useMemo(
    () => rows.filter((row) => inDateRange(row.docDay, fromDate, toDate)),
    [rows, fromDate, toDate]
  );

  const partyOptions = useMemo(
    () => uniqueSortedOptions(dateScopedRows.map((r) => r.partyName)),
    [dateScopedRows]
  );

  const kpiStats = useMemo(() => {
    const total = dateScopedRows.length;
    const pending = dateScopedRows.filter((r) => !r.ewayBillNo).length;
    const generated = dateScopedRows.filter((r) => !!r.ewayBillNo).length;
    const againstDc = dateScopedRows.filter((r) => r.type === 'DC').length;
    const againstTi = dateScopedRows.filter((r) => r.type === 'TI').length;
    return { total, pending, generated, againstDc, againstTi };
  }, [dateScopedRows]);

  const typedRows = useMemo(() => {
    if (effectiveTypeTab === 'dc') return dateScopedRows.filter((r) => r.type === 'DC');
    if (effectiveTypeTab === 'ti') return dateScopedRows.filter((r) => r.type === 'TI');
    return dateScopedRows;
  }, [dateScopedRows, effectiveTypeTab]);

  const pendingCount = useMemo(() => typedRows.filter((r) => !r.ewayBillNo).length, [typedRows]);
  const completedCount = useMemo(() => typedRows.filter((r) => !!r.ewayBillNo).length, [typedRows]);

  const ewayLogRows = useMemo(
    () => rows
      .filter((row) => row.ewayBillNo)
      .map((row) => ({
        ...row,
        date: row.ewayBillDate || row.raw?.date,
        doneBy: row.raw?.ewayDoneBy || row.raw?.doneBy || row.raw?.createdBy,
        createdAt: row.raw?.ewayLinkedAt || row.raw?.updatedAt || row.raw?.createdAt
      })),
    [rows]
  );

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return typedRows.filter((row) => {
      const isDone = !!row.ewayBillNo;
      if (statusTab === 'pending' && isDone) return false;
      if (statusTab === 'completed' && !isDone) return false;
      if (partyFilter && (row.partyName || '') !== partyFilter) return false;
      if (!q) return true;
      return (
        (row.docNo || '').toLowerCase().includes(q) ||
        (row.partyName || '').toLowerCase().includes(q) ||
        (row.productName || '').toLowerCase().includes(q) ||
        (row.vehicleNo || '').toLowerCase().includes(q) ||
        (row.ewayBillNo || '').toLowerCase().includes(q) ||
        (row.type || '').toLowerCase().includes(q)
      );
    });
  }, [typedRows, statusTab, partyFilter, searchTerm]);

  const totalQty = useMemo(
    () => filteredRows.reduce((sum, row) => sum + (row.qty || 0), 0),
    [filteredRows]
  );

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const pageSafe = Math.min(page, totalPages);
  const paginatedRows = useMemo(
    () => filteredRows.slice((pageSafe - 1) * pageSize, pageSafe * pageSize),
    [filteredRows, pageSafe, pageSize]
  );
  const pageItems = useMemo(() => buildPageNumbers(pageSafe, totalPages), [pageSafe, totalPages]);

  const handleEdit = (row) => {
    if (row.ewayBillNo && !guardEdit({ moduleKey: row.collection, moduleLabel: 'E-Way Bill', record: { ...row, id: row.sourceId }, label: row.docNo, path: '/eway' })) return;
    setDraftId(null);
    setSelected(row);
    setForm({
      ewayBillNo: row.ewayBillNo || '',
      ewayBillDate: row.ewayBillDate || new Date().toISOString().split('T')[0],
      ewayValidUpto: row.ewayValidUpto || '',
      ewayBillPurpose: row.ewayBillPurpose || 'Others - Job Work'
    });
    setIsModalOpen(true);
  };

  const handlePreviewPdf = (row) => {
    if (!row?.raw || staff) return;
    if (row.type === 'DC') {
      viewPDF('DC', row.raw);
    } else {
      viewPDF('TI', enrichTIForPrint(row.raw, data));
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!selected) return;
    const patch = {
      ...selected.raw,
      ewayBillNo: form.ewayBillNo.trim(),
      ewayBillDate: form.ewayBillDate,
      ewayValidUpto: form.ewayValidUpto || ''
    };
    if (selected.type === 'DC') {
      patch.ewayBillPurpose = form.ewayBillPurpose;
    }
    patch.ewayDoneBy = currentUser?.name || currentUser?.username || '';
    patch.ewayLinkedAt = new Date().toISOString();
    if (selected.ewayBillNo) {
      if (!saveLockedEdit(selected.collection, selected.sourceId, patch, { moduleLabel: 'E-Way Bill', label: selected.docNo, path: '/eway' })) return;
    } else {
      updateItem(selected.collection, selected.sourceId, patch);
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setIsModalOpen(false);
    setSelected(null);
  };

  const handleResetFilters = () => {
    setSearchTerm('');
    setPartyFilter('');
    setTypeTab(defaultTypeTab);
    setStatusTab('all');
    setFromDate(DEFAULT_RANGE.rangeFrom);
    setToDate(DEFAULT_RANGE.rangeTo);
    setPage(1);
  };

  const exportRows = useMemo(
    () => filteredRows.map((row) => ({
      type: row.type,
      docNo: row.docNo,
      docDate: formatDashDate(row.docDate),
      partyName: row.partyName,
      productName: row.productName,
      vehicleNo: row.vehicleNo || '—',
      qty: row.qty != null ? row.qty : '',
      ewayBillNo: row.ewayBillNo || '',
      ewayBillDate: row.ewayBillDate ? formatDashDate(row.ewayBillDate) : '',
      ewayValidUpto: row.ewayValidUpto ? formatDashDate(row.ewayValidUpto) : '',
      status: row.ewayBillNo ? 'Generated' : 'Pending'
    })),
    [filteredRows]
  );

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">E-Way Bills</h1>
          <p className="eway-header-sub">
            Log government E-Way Bill numbers for Delivery Challans and Tax Invoices in one place.
          </p>
        </div>
        <div className="eway-header-actions">
          <ExportButton
            data={exportRows}
            columns={[
              { label: 'Type', key: 'type' },
              { label: 'Doc No', key: 'docNo' },
              { label: 'Doc Date', key: 'docDate' },
              { label: 'Customer', key: 'partyName' },
              { label: 'Product', key: 'productName' },
              { label: 'Vehicle No.', key: 'vehicleNo' },
              { label: 'Qty (Kg)', key: 'qty', type: 'number', total: true },
              { label: 'E-Way Bill No.', key: 'ewayBillNo' },
              { label: 'E-Way Date', key: 'ewayBillDate' },
              { label: 'Valid Upto', key: 'ewayValidUpto' },
              { label: 'E-Way Status', key: 'status' }
            ]}
            filename="EWay_Bills"
            title="E-Way Bills"
          />
          {!staff && (
            <button type="button" className="btn btn-primary" onClick={() => setShowCreationLog(true)}>
              <List size={18} /> E-Way Bill Log ({ewayLogRows.length})
            </button>
          )}
        </div>
      </header>

      <DraftTray
        module="ewayBills"
        onOpen={(draft) => {
          const meta = draft.meta || {};
          const row = rows.find((item) => item.collection === meta.collection && String(item.sourceId) === String(meta.sourceId)) || null;
          setSelected(row);
          setForm((prev) => ({ ...prev, ...(draft.payload || {}) }));
          setDraftId(draft.id);
          setIsModalOpen(true);
        }}
      />

      <DocCreationLogModal
        open={showCreationLog}
        onClose={() => setShowCreationLog(false)}
        title="E-Way Bill Log"
        rows={ewayLogRows}
        auditLogs={data.auditLogs}
        searchPlaceholder="Search by doc no, E-Way no, party, or done by..."
        getSearchText={(row) => `${row.type || ''} ${row.docNo || ''} ${row.partyName || ''} ${row.productName || ''} ${row.ewayBillNo || ''} ${row.vehicleNo || ''}`}
        onEdit={(row) => {
          setShowCreationLog(false);
          handleEdit(row);
        }}
        columns={[
          { key: 'type', label: 'Type' },
          { key: 'docNo', label: 'Doc No' },
          { key: 'partyName', label: 'Customer' },
          { key: 'productName', label: 'Product' },
          { key: 'vehicleNo', label: 'Vehicle No', render: (r) => r.vehicleNo || '—' },
          { key: 'ewayBillNo', label: 'E-Way No' },
          { key: 'date', label: 'E-Way Date', render: (r) => formatDate(r.ewayBillDate || r.date) }
        ]}
      />

      {/* 5 KPI Summary Cards */}
      <div className="eway-kpi-grid">
        <button
          type="button"
          className={`eway-kpi-card tone-total${effectiveTypeTab === defaultTypeTab && statusTab === 'all' ? ' is-active' : ''}`}
          onClick={() => { setTypeTab(defaultTypeTab); setStatusTab('all'); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <Layers size={22} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total E-Way Bills</span>
            <span className="eway-kpi-value">{kpiStats.total}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card tone-pending${statusTab === 'pending' ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('pending'); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <Hourglass size={22} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Pending</span>
            <span className="eway-kpi-value">{kpiStats.pending}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card tone-generated${statusTab === 'completed' ? ' is-active' : ''}`}
          onClick={() => { setStatusTab('completed'); setPage(1); }}
        >
          <span className="eway-kpi-icon">
            <CheckCircle2 size={22} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Generated</span>
            <span className="eway-kpi-value">{kpiStats.generated}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card tone-dc${effectiveTypeTab === 'dc' ? ' is-active' : ''}`}
          onClick={() => {
            if (!ewayAccess.dc) return;
            setTypeTab('dc');
            setPage(1);
          }}
        >
          <span className="eway-kpi-icon">
            <Truck size={22} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Against DC</span>
            <span className="eway-kpi-value">{kpiStats.againstDc}</span>
          </span>
        </button>

        <button
          type="button"
          className={`eway-kpi-card tone-ti${effectiveTypeTab === 'ti' ? ' is-active' : ''}`}
          onClick={() => {
            if (!ewayAccess.ti) return;
            setTypeTab('ti');
            setPage(1);
          }}
        >
          <span className="eway-kpi-icon">
            <FileText size={22} />
          </span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Against Tax Invoice</span>
            <span className="eway-kpi-value">{kpiStats.againstTi}</span>
          </span>
        </button>
      </div>

      {/* Type + Status Pill Tabs */}
      <div className="eway-tabs-stack">
        <div className="tab-bar">
          {[
            ewayAccess.dc && ewayAccess.ti ? { id: 'all', label: `All (${kpiStats.total})` } : null,
            ewayAccess.dc ? { id: 'dc', label: `Delivery Challan (${kpiStats.againstDc})` } : null,
            ewayAccess.ti ? { id: 'ti', label: `Tax Invoice (${kpiStats.againstTi})` } : null
          ].filter(Boolean).map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`tab-btn${effectiveTypeTab === tab.id ? ' active' : ''}`}
              onClick={() => { setTypeTab(tab.id); setPage(1); }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <StatusTabBar
          value={statusTab}
          onChange={(val) => { setStatusTab(val); setPage(1); }}
          allCount={typedRows.length}
          pendingCount={pendingCount}
          completedCount={completedCount}
          completedLabel="Generated"
        />
      </div>

      {/* Search, Party, Status & Date Range Filter Bar */}
      <form
        className="eway-filter-bar"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
        }}
      >
        <div className="eway-search-box">
          <Search size={16} className="eway-search-icon" />
          <input
            type="text"
            className="input-field"
            placeholder="Search by Doc No., Customer, E-Way Bill No., Vehicle..."
            value={searchTerm}
            onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
          />
        </div>

        <div className="eway-filter-select">
          <SearchableSelect
            className="input-field"
            value={partyFilter}
            onChange={(e) => { setPartyFilter(e.target.value); setPage(1); }}
          >
            <option value="">All Parties</option>
            {partyOptions.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </SearchableSelect>
        </div>

        <div className="eway-filter-select">
          <SearchableSelect
            className="input-field"
            value={statusTab}
            onChange={(e) => { setStatusTab(e.target.value); setPage(1); }}
          >
            <option value="all">All Status</option>
            <option value="pending">Pending</option>
            <option value="completed">Generated</option>
          </SearchableSelect>
        </div>

        <div className="eway-date-group">
          <label>From Date</label>
          <DateField
            className="input-field"
            value={fromDate}
            onChange={(e) => { setFromDate(e.target.value); setPage(1); }}
          />
        </div>

        <div className="eway-date-group">
          <label>To Date</label>
          <DateField
            className="input-field"
            value={toDate}
            onChange={(e) => { setToDate(e.target.value); setPage(1); }}
          />
        </div>

        <div className="eway-filter-actions">
          <button type="submit" className="btn btn-primary eway-search-btn">
            <Search size={15} /> Search
          </button>
          <button
            type="button"
            className="eway-reset-btn"
            title="Reset filters"
            aria-label="Reset filters"
            onClick={handleResetFilters}
          >
            <RotateCw size={16} />
          </button>
        </div>
      </form>

      {/* Main E-Way Bills Table Card */}
      <div className="eway-table-card">
        <h2 className="eway-table-title">E-Way Bills</h2>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th style={{ textAlign: 'center' }}>SR.<br />NO.</th>
                <th style={{ textAlign: 'center' }}>TYPE</th>
                <th>DOC NO.<br />(DC / TI)</th>
                <th>DOC DATE</th>
                <th>CUSTOMER</th>
                <th>PRODUCT</th>
                <th>VEHICLE NO.</th>
                <th style={{ textAlign: 'right' }}>QTY (KG)</th>
                <th>E-WAY BILL NO.</th>
                <th>E-WAY DATE</th>
                <th>VALID UPTO</th>
                <th style={{ textAlign: 'center' }}>E-WAY STATUS</th>
                <th style={{ textAlign: 'center' }}>ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {paginatedRows.length === 0 ? (
                <tr>
                  <td colSpan="13" style={{ padding: '2.25rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    No E-Way records match this filter.
                  </td>
                </tr>
              ) : (
                <>
                  {paginatedRows.map((row, idx) => {
                    const isGenerated = !!row.ewayBillNo;
                    const srNo = (pageSafe - 1) * pageSize + idx + 1;
                    return (
                      <tr key={row.id}>
                        <td style={{ textAlign: 'center', fontWeight: 600 }}>{srNo}</td>
                        <td style={{ textAlign: 'center' }}>
                          <span className={`eway-type-badge ${row.type === 'DC' ? 'is-dc' : 'is-ti'}`}>
                            {row.type}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="eway-doc-link"
                            onClick={() => setViewRow(row)}
                            title="View E-Way Details"
                          >
                            {row.docNo}
                          </button>
                        </td>
                        <td>{formatDashDate(row.docDate)}</td>
                        <td className="eway-wrap-cell" style={{ fontWeight: 600 }}>{row.partyName || '—'}</td>
                        <td className="eway-wrap-cell">{row.productName || '—'}</td>
                        <td>{row.vehicleNo || '—'}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                          {row.qty != null ? formatQty(row.qty) : '—'}
                        </td>
                        <td style={{ fontWeight: isGenerated ? 700 : 400, color: isGenerated ? 'var(--text-main)' : 'var(--text-muted)' }}>
                          {row.ewayBillNo || '—'}
                        </td>
                        <td style={{ color: row.ewayBillDate ? 'var(--text-main)' : 'var(--text-muted)' }}>
                          {row.ewayBillDate ? formatDashDate(row.ewayBillDate) : '—'}
                        </td>
                        <td style={{ color: row.ewayValidUpto ? 'var(--text-main)' : 'var(--text-muted)' }}>
                          {row.ewayValidUpto ? formatDashDate(row.ewayValidUpto) : '—'}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <span className={`eway-status-pill ${isGenerated ? 'is-generated' : 'is-pending'}`}>
                            {isGenerated ? <CheckCircle2 size={13} /> : <Hourglass size={13} />}
                            {isGenerated ? 'Generated' : 'Pending'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <div className="eway-row-actions">
                            <button
                              type="button"
                              className="eway-action-btn"
                              title="View E-Way Details"
                              aria-label="View E-Way Details"
                              onClick={() => setViewRow(row)}
                            >
                              <Eye size={15} />
                            </button>
                            {isGenerated ? (
                              <button
                                type="button"
                                className="eway-action-btn"
                                title={staff ? 'View Details' : `Preview ${row.type} PDF`}
                                aria-label={staff ? 'View Details' : `Preview ${row.type} PDF`}
                                onClick={() => (staff ? setViewRow(row) : handlePreviewPdf(row))}
                              >
                                <ExternalLink size={15} />
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="eway-action-btn"
                                title="Link E-Way Bill"
                                aria-label="Link E-Way Bill"
                                onClick={() => handleEdit(row)}
                              >
                                <Link2 size={15} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="eway-action-btn"
                              title={isGenerated ? 'Edit E-Way Bill' : 'Update E-Way Bill'}
                              aria-label={isGenerated ? 'Edit E-Way Bill' : 'Update E-Way Bill'}
                              onClick={() => handleEdit(row)}
                            >
                              <Pencil size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="eway-total-row">
                    <td colSpan="7">Total</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {formatQtyGrouped(totalQty) || '0.000'}
                    </td>
                    <td colSpan="5" />
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination Bar */}
      <div className="eway-pagination-bar">
        <div className="eway-page-size">
          <span>Show</span>
          <select
            className="eway-page-size-select"
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            aria-label="Entries per page"
          >
            {[10, 25, 50, 100].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
          <span>entries</span>
        </div>

        <div className="eway-pager">
          <button
            type="button"
            className="eway-page-btn"
            disabled={pageSafe <= 1}
            onClick={() => setPage(1)}
            title="First page"
            aria-label="First page"
          >
            <ChevronsLeft size={14} />
          </button>
          <button
            type="button"
            className="eway-page-btn"
            disabled={pageSafe <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            title="Previous page"
            aria-label="Previous page"
          >
            <ChevronLeft size={14} />
          </button>

          {pageItems.map((item) => (
            typeof item === 'string' ? (
              <span key={item} style={{ padding: '0 0.25rem', color: 'var(--text-muted)', fontSize: '0.82rem' }}>…</span>
            ) : (
              <button
                key={item}
                type="button"
                className={`eway-page-btn${pageSafe === item ? ' is-active' : ''}`}
                onClick={() => setPage(item)}
              >
                {item}
              </button>
            )
          ))}

          <button
            type="button"
            className="eway-page-btn"
            disabled={pageSafe >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            title="Next page"
            aria-label="Next page"
          >
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            className="eway-page-btn"
            disabled={pageSafe >= totalPages}
            onClick={() => setPage(totalPages)}
            title="Last page"
            aria-label="Last page"
          >
            <ChevronsRight size={14} />
          </button>
        </div>
      </div>

      {/* View E-Way Bill Details Modal */}
      {viewRow && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: '640px', maxWidth: '95%' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', gap: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                <span className={`eway-type-badge ${viewRow.type === 'DC' ? 'is-dc' : 'is-ti'}`}>{viewRow.type}</span>
                <h2 style={{ margin: 0 }}>{viewRow.docNo}</h2>
              </div>
              <button type="button" className="btn" onClick={() => setViewRow(null)}>
                <X size={15} /> Close
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
              <div>
                <label>Doc Type</label>
                <div style={{ fontWeight: 600 }}>{viewRow.type === 'DC' ? 'Delivery Challan' : 'Tax Invoice'}</div>
              </div>
              <div>
                <label>Doc Date</label>
                <div style={{ fontWeight: 600 }}>{formatDashDate(viewRow.docDate)}</div>
              </div>
              <div>
                <label>Customer</label>
                <div style={{ fontWeight: 600 }}>{viewRow.partyName || '—'}</div>
              </div>
              <div>
                <label>Product</label>
                <div style={{ fontWeight: 600 }}>{viewRow.productName || '—'}</div>
              </div>
              <div>
                <label>Vehicle No.</label>
                <div style={{ fontWeight: 600 }}>{viewRow.vehicleNo || '—'}</div>
              </div>
              <div>
                <label>Qty (Kg)</label>
                <div style={{ fontWeight: 600 }}>{viewRow.qty != null ? `${formatQty(viewRow.qty)} Kg` : '—'}</div>
              </div>
              <div>
                <label>E-Way Status</label>
                <div>
                  <span className={`eway-status-pill ${viewRow.ewayBillNo ? 'is-generated' : 'is-pending'}`}>
                    {viewRow.ewayBillNo ? <CheckCircle2 size={13} /> : <Hourglass size={13} />}
                    {viewRow.ewayBillNo ? 'Generated' : 'Pending'}
                  </span>
                </div>
              </div>
              <div>
                <label>E-Way Bill No.</label>
                <div style={{ fontWeight: 700 }}>{viewRow.ewayBillNo || '—'}</div>
              </div>
              <div>
                <label>E-Way Date</label>
                <div style={{ fontWeight: 600 }}>{viewRow.ewayBillDate ? formatDashDate(viewRow.ewayBillDate) : '—'}</div>
              </div>
              <div>
                <label>Valid Upto</label>
                <div style={{ fontWeight: 600 }}>{viewRow.ewayValidUpto ? formatDashDate(viewRow.ewayValidUpto) : '—'}</div>
              </div>
              {viewRow.type === 'DC' && (
                <div>
                  <label>E-Way Purpose</label>
                  <div style={{ fontWeight: 600 }}>{viewRow.ewayBillPurpose || '—'}</div>
                </div>
              )}
              {viewRow.raw?.ewayDoneBy && (
                <div>
                  <label>Updated By</label>
                  <div style={{ fontWeight: 600 }}>{viewRow.raw.ewayDoneBy}</div>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', flexWrap: 'wrap', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
              {!staff && (
                <button type="button" className="btn" onClick={() => handlePreviewPdf(viewRow)}>
                  <Eye size={15} /> Preview {viewRow.type} PDF
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const target = viewRow;
                  setViewRow(null);
                  handleEdit(target);
                }}
              >
                <Pencil size={14} /> {viewRow.ewayBillNo ? 'Edit E-Way Bill' : 'Link E-Way Bill'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Link / Edit E-Way Bill Modal */}
      {isModalOpen && selected && (
        <div className="page-form-overlay">
          <div className="erp-form-shell">
            <div className="erp-form-topbar">
              <div className="erp-form-topbar-left">
                <button
                  type="button"
                  className="erp-back-btn"
                  onClick={() => { setDraftId(null); setIsModalOpen(false); }}
                >
                  <ArrowLeft size={14} /> Back
                </button>
                <h2 className="erp-form-title">
                  {selected.ewayBillNo ? 'Edit' : 'Link'} E-Way Bill ({selected.type === 'DC' ? 'Delivery Challan' : 'Tax Invoice'})
                </h2>
              </div>
              <div className="erp-doc-badge">
                <span>Doc No. :</span>
                <span className="erp-doc-value">{selected.docNo}</span>
              </div>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <FileText size={14} /> 1. Document &amp; E-Way Details
                  </span>
                </div>
                <div className="erp-grid-4">
                  <div className="erp-field">
                    <label>{selected.type === 'DC' ? 'Delivery Challan' : 'Tax Invoice'}</label>
                    <input type="text" className="input-field" readOnly value={selected.docNo} style={{ fontWeight: 700 }} />
                  </div>
                  <div className="erp-field">
                    <label>Customer</label>
                    <input type="text" className="input-field" readOnly value={selected.partyName || '—'} />
                  </div>
                  <div className="erp-field">
                    <label>Vehicle No.</label>
                    <input type="text" className="input-field" readOnly value={selected.vehicleNo || '—'} />
                  </div>
                  <div className="erp-field">
                    <label>Product</label>
                    <input type="text" className="input-field" readOnly value={selected.productName || '—'} />
                  </div>
                  {selected.type === 'DC' && (
                    <div className="erp-field">
                      <label>E-Way Bill Purpose *</label>
                      <SearchableSelect
                        className="input-field"
                        value={form.ewayBillPurpose}
                        onChange={(e) => setForm({ ...form, ewayBillPurpose: e.target.value })}
                      >
                        <option value="Others - Job Work">Others - Job Work</option>
                        <option value="Supply">Supply</option>
                        <option value="Export">Export</option>
                      </SearchableSelect>
                    </div>
                  )}
                  <div className="erp-field">
                    <label>E-Way Bill Number *</label>
                    <input
                      type="text"
                      className="input-field"
                      required
                      placeholder="12 digit number"
                      value={form.ewayBillNo}
                      onChange={(e) => setForm({ ...form, ewayBillNo: e.target.value })}
                    />
                  </div>
                  <div className="erp-field">
                    <label>E-Way Bill Date *</label>
                    <DateField
                      className="input-field"
                      required
                      value={form.ewayBillDate}
                      onChange={(e) => setForm({ ...form, ewayBillDate: e.target.value })}
                    />
                  </div>
                  <div className="erp-field">
                    <label>Valid Upto</label>
                    <DateField
                      className="input-field"
                      value={form.ewayValidUpto}
                      onChange={(e) => setForm({ ...form, ewayValidUpto: e.target.value })}
                    />
                  </div>
                </div>
              </div>

              <div className="erp-form-actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() => { setDraftId(null); setIsModalOpen(false); }}
                >
                  Cancel
                </button>
                <SaveDraftButton
                  module="ewayBills"
                  title={selected?.docNo || selected?.partyName || 'E-Way Bill'}
                  payload={form}
                  draftId={draftId}
                  sourceId={selected?.sourceId || ''}
                  meta={{ collection: selected?.collection || '', sourceId: selected?.sourceId || '', type: selected?.type || '' }}
                  onSaved={() => { setDraftId(null); setIsModalOpen(false); }}
                />
                <button type="submit" className="btn erp-primary-btn">
                  {selected.ewayBillNo ? 'Save Changes' : 'Link E-Way Bill'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default EWay;

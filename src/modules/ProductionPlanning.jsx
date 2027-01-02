import { formatDateAndTime } from '../utils/dateUtils';
import { formatQty } from '../utils/numberFormat';
import QtyDecimalInput from '../components/QtyDecimalInput';
import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAppContext } from '../context/AppContext';
import {
  Plus, Edit2, Trash2, Clock, Search, RotateCcw, Eye, Layers,
  PlayCircle, CheckCircle2, PauseCircle, AlertTriangle, ChevronDown, ChevronUp,
  Lock, Unlock, History, Settings, Wrench, Bell, BarChart3, FileBarChart,
  ExternalLink, RefreshCw, Columns, Flame, FileText
} from 'lucide-react';
import ExportButton from '../components/ExportButton';
import SearchableSelect from '../components/SearchableSelect';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import StatusTabBar from '../components/StatusTabBar';
import DateField from '../components/DateField';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import TimeField from '../components/TimeField';
import ProductionGantt from '../components/ProductionGantt';
import {
  ImpactPreviewModal,
  MachineManagementModal,
  ProductionReportsModal,
  ReschedulingHistoryModal,
  SchedulingSettingsModal
} from '../components/ProductionPlanningExtras';
import { formatVendorCode } from '../utils/numbering';
import { isEmptyDrumsBatch } from '../utils/receiptProducts';
import {
  normalizePlanTime,
  normalizePlanDate,
  parsePlanDateTime,
  isPlanDispatched,
  performCarryForward,
  normalizeDelayHistory,
  delayDurationMinutes,
  formatDelayDurationLabel,
  applyDelayAdjustment,
  totalDelayMinutes
} from '../utils/productionSchedule';
import {
  DEFAULT_TIMEZONE,
  computeDashboardStats,
  computeDerivedIndicators,
  computePlanDelaysAndVariances,
  durationFromHoursMinutes,
  formatDurationCompact,
  formatPartsInTz,
  formatSignedDuration,
  isEligibleForQueue,
  isProtectedExecutionStatus,
  mergeNotifications,
  mergeSchedulingSettings,
  normalizePlanForEngine,
  normalizePlanStatus,
  normalizePriority,
  parseDateTimeInTz,
  previewManualPlanChange,
  prioritizeLotRemainingBatches,
  recalculateMachineQueue,
  splitDurationMinutes,
  syncLegacyTimingFields,
  toIsoInTz,
  validateMachineCompatibility
} from '../utils/schedulingEngine';
import { hasProductionActionPermission } from '../utils/moduleAccess';
import {
  getAuthToken,
  isApiModeEnabled,
  ppAddDowntime,
  ppConfirmReschedule,
  ppCreatePlan,
  ppMarkNotificationRead,
  ppPreviewReschedule,
  ppPrioritizeLot,
  ppRecalculateMachine,
  ppSaveMachine,
  ppSaveSettings,
  ppToggleLock,
  ppUpdatePlan
} from '../api/client';

export { performCarryForward } from '../utils/productionSchedule';

const PAGE_SIZE = 10;

const normalizeStatus = (status) => normalizePlanStatus(status);

const statusPillStyle = (status) => {
  const s = normalizeStatus(status);
  if (s === 'Completed') return { background: 'rgba(16, 185, 129, 0.12)', color: '#059669' };
  if (s === 'In Process') return { background: 'rgba(59, 130, 246, 0.12)', color: '#2563eb' };
  if (s === 'BPR Generated') return { background: 'rgba(139, 92, 246, 0.14)', color: '#6d28d9' };
  if (s === 'Scheduled') return { background: 'rgba(14, 165, 233, 0.12)', color: '#0284c7' };
  if (s === 'On Hold' || s === 'Cancelled') return { background: 'rgba(249, 115, 22, 0.14)', color: '#ea580c' };
  return { background: 'rgba(234, 179, 8, 0.16)', color: '#a16207' };
};

const priorityPillStyle = (priority) => {
  const p = normalizePriority(priority);
  if (p === 'Urgent') return { background: 'rgba(220, 38, 38, 0.12)', color: '#dc2626' };
  if (p === 'High') return { background: 'rgba(236, 72, 153, 0.12)', color: '#db2777' };
  if (p === 'Normal') return { background: 'rgba(16, 185, 129, 0.12)', color: '#059669' };
  return { background: 'rgba(148, 163, 184, 0.16)', color: '#64748b' };
};

const StatCard = ({ label, value, sub, icon: Icon, color, bg, onClick }) => (
  <div
    onClick={onClick}
    style={{
      flex: '1 1 145px',
      minWidth: 145,
      background: '#fff',
      border: '1px solid var(--border-color)',
      borderRadius: 12,
      padding: '0.85rem 1rem',
      display: 'flex',
      alignItems: 'center',
      gap: '0.75rem',
      boxShadow: '0 1px 2px rgba(91, 28, 133, 0.04)',
      cursor: onClick ? 'pointer' : 'default'
    }}
  >
    <div style={{
      width: 38, height: 38, borderRadius: 10, background: bg,
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0
    }}>
      <Icon size={18} color={color} />
    </div>
    <div>
      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: '1.22rem', fontWeight: 800, color: 'var(--text-main)', lineHeight: 1.2 }}>{value}</div>
      {sub && <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>{sub}</div>}
    </div>
  </div>
);

const resolvePlan = (plan, materialReceipts = [], parties = [], machines = [], settings = {}) => {
  const resolved = {
    ...plan,
    customer: plan.customer || plan.partyName || '',
    productName: plan.productName || plan.product || '',
    productNickName: plan.productNickName || plan.nickName || '',
    batchNo: plan.batchNo || plan.batchNumber || '',
    psdReq: plan.psdReq || plan.psdRequirement || '',
    psdNote: plan.psdNote || ''
  };

  if (plan.receiptId) {
    const mr = materialReceipts.find((r) => r.id === plan.receiptId);
    if (mr) {
      resolved.customer = resolved.customer || mr.partyName || '';
      resolved.productName = resolved.productName || mr.productName || '';
      resolved.productNickName = resolved.productNickName || mr.nickName || '';
      const batchIdx = plan.id?.includes('_batch_') ? parseInt(plan.id.split('_batch_')[1], 10) : -1;
      const batch = !isNaN(batchIdx) && mr.batches?.[batchIdx]
        ? mr.batches[batchIdx]
        : (mr.batches || []).find((b) => b.batchNo && b.batchNo === plan.batchNo) || mr.batches?.[0];
      if (batch) {
        resolved.batchNo = resolved.batchNo || batch.batchNo || '';
        resolved.psdReq = resolved.psdReq || batch.psdReq || '';
        if (!resolved.qty && batch.qty) resolved.qty = batch.qty;
      }
    }
  }

  if ((!resolved.customer || !resolved.productName) && resolved.productNickName) {
    for (const party of parties) {
      const prod = (party.products || []).find(
        (p) => p.nickname === resolved.productNickName || p.name === resolved.productNickName
      );
      if (prod) {
        resolved.customer = resolved.customer || party.name;
        resolved.productName = resolved.productName || prod.name;
        resolved.psdReq = resolved.psdReq || prod.psdReq || '';
        resolved.psdNote = resolved.psdNote || prod.psdNote || '';
        break;
      }
    }
  }

  return normalizePlanForEngine(resolved, machines, settings);
};

const ALL_COLUMNS = [
  { label: 'Plan No', key: 'planNo' },
  { label: 'Customer Name', key: 'customer' },
  { label: 'Material Entry No', key: 'receiptNo' },
  { label: 'Material Lot No', key: 'lotNo' },
  { label: 'Product Name', key: 'productName' },
  { label: 'Product Nickname', key: 'productNickName' },
  { label: 'Batch Number', key: 'batchNo' },
  { label: 'Qty', key: 'qty' },
  { label: 'Machine', key: 'machineName' },
  { label: 'Sequence', key: 'revisedSequence' },
  { label: 'Priority', key: 'priorityLevel' },
  { label: 'Original Start', key: 'originalStartAt' },
  { label: 'Original Completion', key: 'originalEndAt' },
  { label: 'Revised Start', key: 'startDate' },
  { label: 'Revised Completion', key: 'endDate' },
  { label: 'Actual Start', key: 'actualStartAt' },
  { label: 'Actual Completion', key: 'actualEndAt' },
  { label: 'Est. Duration', key: 'estDuration' },
  { label: 'Actual Duration', key: 'actualDuration' },
  { label: 'Start Delay', key: 'startDelay' },
  { label: 'Completion Delay', key: 'completionDelay' },
  { label: 'Pending Variance', key: 'pendingVariance' },
  { label: 'Status', key: 'status' },
  { label: 'BPR No', key: 'bprNo' },
  { label: 'Lock Status', key: 'lockStatus' },
  { label: 'Reschedules', key: 'reschedulingCount' },
  { label: 'Rescheduling Reason', key: 'latestReschedulingReason' },
  { label: 'Last Updated', key: 'updatedAt' },
  { label: 'PSD Req.', key: 'psdReq' },
  { label: 'PSD Note', key: 'psdNote' },
  { label: 'Special Notes', key: 'specialInstructions' },
  { label: 'Supervisor Name', key: 'supervisor' },
  { label: 'Delay Reason', key: 'delayReason' }
];

const DEFAULT_ADMIN_COLS = [
  'planNo', 'customer', 'productName', 'batchNo', 'qty', 'machineName', 'priorityLevel',
  'startDate', 'endDate', 'estDuration', 'startDelay', 'completionDelay', 'status', 'bprNo', 'lockStatus'
];

const ProductionPlanning = () => {
  const { data, updateData, updateItem, deleteItemSoftly, setData, deleteDraft } = useAppContext();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [viewPlan, setViewPlan] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [page, setPage] = useState(1);
  const [showGantt, setShowGantt] = useState(true);
  const [showColumnPicker, setShowColumnPicker] = useState(false);
  const [isColumnModalOpen, setIsColumnModalOpen] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyFilterPlan, setHistoryFilterPlan] = useState(null);
  const [showMachinesModal, setShowMachinesModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showReportsModal, setShowReportsModal] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [previewState, setPreviewState] = useState(null); // { planId, patch, preview }
  const [previewReason, setPreviewReason] = useState('');

  const [draftFilters, setDraftFilters] = useState({
    customer: '',
    product: '',
    batchNo: '',
    bprNo: '',
    machineId: '',
    status: '',
    priority: '',
    delayStatus: '',
    lockedStatus: '',
    rescheduledOnly: false,
    dateFrom: '',
    dateTo: ''
  });
  const [filters, setFilters] = useState(draftFilters);
  const [autoCarryForward, setAutoCarryForward] = useState(true);
  const [statusTab, setStatusTab] = useState('pending');

  const userRole = data.settings?.userRole || 'Admin';
  const currentUser = data.currentUser;
  const canCreate = hasProductionActionPermission(currentUser, 'create', userRole);
  const canEdit = hasProductionActionPermission(currentUser, 'edit', userRole);
  const canReschedule = hasProductionActionPermission(currentUser, 'reschedule', userRole);
  const canLock = hasProductionActionPermission(currentUser, 'lock', userRole);
  const canChangePriority = hasProductionActionPermission(currentUser, 'priority', userRole);
  const canViewHistory = hasProductionActionPermission(currentUser, 'history', userRole);
  const canSettings = hasProductionActionPermission(currentUser, 'settings', userRole);
  const canExport = hasProductionActionPermission(currentUser, 'export', userRole);

  const schedSettings = useMemo(
    () => mergeSchedulingSettings(data.settings?.productionScheduling),
    [data.settings?.productionScheduling]
  );
  const tz = schedSettings.timezone || DEFAULT_TIMEZONE;
  const machines = data.machines || [];
  const machineDowntimes = data.machineDowntimes || [];
  const reschedulingHistory = data.productionReschedulingHistory || [];
  const notifications = data.productionNotifications || [];
  const unreadNotifs = notifications.filter((n) => !n.isRead).length;

  const staffVisibleColumns = data.settings?.productionPlanningVisibleColumnsForStaff;
  const [adminVisibleColumns, setAdminVisibleColumns] = useState(() => {
    const saved = data.settings?.productionPlanningVisibleColumns;
    return Array.isArray(saved) && saved.length ? saved : DEFAULT_ADMIN_COLS;
  });

  const [formData, setFormData] = useState({
    partyId: '',
    customer: '',
    productName: '',
    productNickName: '',
    psdReq: '',
    psdNote: '',
    batchNo: '',
    qty: '',
    machineId: '',
    machineName: '',
    priorityLevel: 'Normal',
    specialInstructions: '',
    startDate: '',
    startTime: '',
    estimatedHours: '',
    estimatedMinutes: '',
    endDate: '',
    endTime: '',
    hours: '',
    status: 'Pending',
    notes: '',
    supervisor: '',
    isLocked: false,
    lockReason: '',
    delayReason: '',
    delayDate: '',
    delayTime: '',
    delayHours: '',
    delayMinutes: '',
    delayHistory: [],
    appliedDelayMinutes: 0,
    partyCode: ''
  });

  // Auto-calculate endDate/endTime from start + estimatedHours/estimatedMinutes
  useEffect(() => {
    const startDate = normalizePlanDate(formData.startDate);
    const startTime = normalizePlanTime(formData.startTime);
    const estH = parseInt(formData.estimatedHours, 10);
    const estM = parseInt(formData.estimatedMinutes, 10);
    if (startDate && startTime && (Number.isFinite(estH) || Number.isFinite(estM))) {
      const durMin = durationFromHoursMinutes(estH || 0, estM || 0);
      if (durMin > 0) {
        const startMs = parseDateTimeInTz(startDate, startTime, tz);
        if (startMs != null) {
          const endParts = formatPartsInTz(startMs + durMin * 60000, tz);
          const nextHours = (durMin / 60).toFixed(2);
          setFormData((prev) => {
            if (prev.endDate === endParts.date && prev.endTime === endParts.time && prev.hours === nextHours) return prev;
            return { ...prev, endDate: endParts.date, endTime: endParts.time, hours: nextHours };
          });
          return;
        }
      }
    }

    const endDate = normalizePlanDate(formData.endDate);
    const endTime = normalizePlanTime(formData.endTime);
    if (!startDate || !startTime || !endDate || !endTime) {
      if (formData.hours) setFormData((prev) => (prev.hours ? { ...prev, hours: '' } : prev));
      return;
    }
    const startMs = parseDateTimeInTz(startDate, startTime, tz);
    const endMs = parseDateTimeInTz(endDate, endTime, tz);
    if (startMs == null || endMs == null) return;
    const diffMs = endMs - startMs;
    const nextHours = diffMs > 0 ? (diffMs / 3600000).toFixed(2) : '0.00';
    setFormData((prev) => (prev.hours === nextHours ? prev : { ...prev, hours: nextHours }));
  }, [formData.startDate, formData.startTime, formData.estimatedHours, formData.estimatedMinutes, formData.endDate, formData.endTime, tz]);

  const handleEdit = (plan) => {
    const resolved = resolvePlan(plan, data.materialReceipts, data.parties, machines, schedSettings);
    const { hours: estH, minutes: estM } = splitDurationMinutes(resolved.revisedDurationMinutes);
    setFormData({
      ...resolved,
      startDate: normalizePlanDate(resolved.startDate),
      endDate: normalizePlanDate(resolved.endDate),
      startTime: normalizePlanTime(resolved.startTime),
      endTime: normalizePlanTime(resolved.endTime),
      estimatedHours: resolved.revisedDurationMinutes > 0 ? String(estH) : '',
      estimatedMinutes: resolved.revisedDurationMinutes > 0 ? String(estM) : '',
      delayHistory: normalizeDelayHistory(resolved),
      delayDate: '',
      delayTime: '',
      delayHours: '',
      delayMinutes: '',
      delayReason: '',
      appliedDelayMinutes: Math.max(0, Math.round(Number(resolved.appliedDelayMinutes) || 0)),
      partyCode: formatVendorCode(resolved.partyCode || '')
    });
    setDraftId(null);
    setIsEditing(plan.id);
    setIsModalOpen(true);
  };

  useEffect(() => {
    const planIdParam = searchParams.get('planId');
    if (!planIdParam) return;
    const target = (data.productionPlans || []).find((p) => !p.isDeleted && String(p.id) === String(planIdParam));
    if (target) {
      setViewPlan(resolvePlan(target, data.materialReceipts, data.parties, machines, schedSettings));
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, data.productionPlans]);

  const deletePlan = (id) => {
    if (window.confirm('Delete this production plan?')) {
      deleteItemSoftly('productionPlans', id);
    }
  };

  const handleOpenModal = () => {
    setFormData({
      partyId: '',
      customer: '',
      productName: '',
      productNickName: '',
      psdReq: '',
      psdNote: '',
      batchNo: '',
      qty: '',
      machineId: machines[0]?.id || '',
      machineName: machines[0]?.name || '',
      priorityLevel: 'Normal',
      specialInstructions: '',
      startDate: '',
      startTime: '',
      estimatedHours: '',
      estimatedMinutes: '',
      endDate: '',
      endTime: '',
      hours: '',
      status: 'Pending',
      notes: '',
      supervisor: '',
      isLocked: false,
      lockReason: '',
      delayReason: '',
      delayDate: '',
      delayTime: '',
      delayHours: '',
      delayMinutes: '',
      delayHistory: [],
      appliedDelayMinutes: 0,
      partyCode: ''
    });
    setIsEditing(null);
    setDraftId(null);
    setIsModalOpen(true);
  };

  const handlePartySelect = (e) => {
    const partyId = e.target.value;
    const party = data.parties.find((p) => p.id === partyId);
    if (party) {
      setFormData((prev) => ({
        ...prev,
        partyId,
        partyCode: formatVendorCode(party.vendorCode || ''),
        customer: party.name,
        productName: '',
        productNickName: '',
        psdReq: '',
        psdNote: ''
      }));
    }
  };

  const handleProductSelect = (e) => {
    const productName = e.target.value;
    const party = data.parties.find((p) => p.id === formData.partyId);
    const prodConfig = (party?.products || []).find((p) => p.name === productName);
    if (prodConfig) {
      setFormData((prev) => ({
        ...prev,
        productName,
        productNickName: prodConfig.nickname || prev.productNickName,
        psdReq: prodConfig.psdReq || prev.psdReq,
        psdNote: prodConfig.psdNote || prev.psdNote
      }));
    } else {
      setFormData((prev) => ({ ...prev, productName }));
    }
  };

  const handleNicknameChange = (nick) => {
    setFormData((prev) => {
      const next = { ...prev, productNickName: nick };
      for (const party of data.parties || []) {
        const prod = (party.products || []).find((p) => p.nickname === nick);
        if (prod) {
          return {
            ...next,
            partyId: party.id,
            partyCode: formatVendorCode(party.vendorCode || ''),
            customer: party.name,
            productName: prod.name,
            psdReq: prod.psdReq || next.psdReq,
            psdNote: prod.psdNote || next.psdNote
          };
        }
      }
      return next;
    });
  };

  const patchDelayRow = (id, patch) => {
    setFormData((prev) => ({
      ...prev,
      delayHistory: (prev.delayHistory || []).map((row) => {
        if (row.id !== id) return row;
        const next = { ...row, ...patch };
        const hours = Math.max(0, parseInt(next.hours, 10) || 0);
        let minutes = parseInt(next.minutes, 10);
        if (!Number.isFinite(minutes) || minutes < 0) minutes = 0;
        if (minutes > 59) minutes = 59;
        return {
          ...next,
          hours,
          minutes,
          durationMinutes: delayDurationMinutes(hours, minutes),
          reason: String(next.reason || '')
        };
      })
    }));
  };

  const removeDelayRow = (id) => {
    setFormData((prev) => ({
      ...prev,
      delayHistory: (prev.delayHistory || []).filter((row) => row.id !== id)
    }));
  };

  const handlePreviewFromForm = async () => {
    if (!isEditing) return;
    const durMin = durationFromHoursMinutes(formData.estimatedHours, formData.estimatedMinutes);
    const patch = {
      machineId: formData.machineId,
      startDate: normalizePlanDate(formData.startDate),
      startTime: normalizePlanTime(formData.startTime),
      revisedDurationMinutes: durMin || undefined,
      priorityLevel: formData.priorityLevel,
      status: formData.status
    };
    let preview;
    if (isApiModeEnabled() && getAuthToken()) {
      try {
        preview = await ppPreviewReschedule({ planId: isEditing, patch });
      } catch {
        preview = previewManualPlanChange({
          planId: isEditing,
          patch,
          plans: data.productionPlans || [],
          machines,
          machineDowntimes,
          settings: schedSettings
        });
      }
    } else {
      preview = previewManualPlanChange({
        planId: isEditing,
        patch,
        plans: data.productionPlans || [],
        machines,
        machineDowntimes,
        settings: schedSettings
      });
    }
    setPreviewReason('');
    setPreviewState({ planId: isEditing, patch, preview });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const parties = data.parties || [];
      const party = parties.find((p) => p.id === formData.partyId)
        || parties.find((p) => String(p.name || '').trim().toLowerCase() === String(formData.customer || '').trim().toLowerCase());

      const targetMachine = machines.find((m) => m.id === formData.machineId);
      const compat = validateMachineCompatibility(formData, targetMachine);
      if (!compat.ok) {
        alert(compat.reason);
        return;
      }

      const draftMinutes = delayDurationMinutes(formData.delayHours, formData.delayMinutes);
      const draftReason = String(formData.delayReason || '').trim();
      const draftDate = normalizePlanDate(formData.delayDate);
      const draftTime = normalizePlanTime(formData.delayTime);
      let history = normalizeDelayHistory({ delayHistory: formData.delayHistory, delayReason: '' });
      const hasNewDelay = draftMinutes > 0 || Boolean(draftReason) || Boolean(draftDate) || Boolean(draftTime);
      if (hasNewDelay) {
        const hours = Math.max(0, parseInt(formData.delayHours, 10) || 0);
        let minutes = parseInt(formData.delayMinutes, 10);
        if (!Number.isFinite(minutes) || minutes < 0) minutes = 0;
        if (minutes > 59) minutes = 59;
        history = [...history, {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          delayDate: draftDate,
          delayTime: draftTime,
          hours,
          minutes,
          durationMinutes: draftMinutes,
          reason: draftReason,
          createdAt: new Date().toISOString()
        }];
      }
      const latestReason = [...history].reverse().find((row) => String(row.reason || '').trim())?.reason || '';
      const rest = { ...formData };
      ['delayHours', 'delayMinutes', 'delayDate', 'delayTime', 'delayReason', 'delayHistory'].forEach((key) => {
        delete rest[key];
      });

      const normStartD = normalizePlanDate(formData.startDate);
      const normStartT = normalizePlanTime(formData.startTime);
      const durMin = durationFromHoursMinutes(formData.estimatedHours, formData.estimatedMinutes);
      const startMs = parseDateTimeInTz(normStartD, normStartT, tz);
      const endMs = startMs != null && durMin > 0
        ? startMs + durMin * 60000
        : parseDateTimeInTz(normalizePlanDate(formData.endDate), normalizePlanTime(formData.endTime), tz);

      // Overlap validation if machine is assigned and slot is locked or manual
      if (targetMachine && startMs != null && endMs != null) {
        const preview = previewManualPlanChange({
          planId: isEditing || '__new__',
          patch: {
            machineId: targetMachine.id,
            revisedStartAt: toIsoInTz(startMs, tz),
            revisedEndAt: toIsoInTz(endMs, tz),
            revisedDurationMinutes: durMin || Math.round((endMs - startMs) / 60000)
          },
          plans: isEditing ? (data.productionPlans || []) : [...(data.productionPlans || []), { id: '__new__', status: 'Pending' }],
          machines,
          machineDowntimes,
          settings: schedSettings
        });
        if (!preview.valid && formData.isLocked) {
          alert(`Scheduling Conflict: ${preview.conflicts[0]?.reason}`);
          return;
        }
      }

      const existing = isEditing ? (data.productionPlans || []).find((p) => p.id === isEditing) : null;
      const isNew = !existing;
      const hasInitialTimings = startMs != null && endMs != null;
      const planNo = existing?.planNo || `PP-${String(data.settings?.serials?.PP || ((data.productionPlans || []).length + 1)).padStart(4, '0')}`;

      const savedPlan = syncLegacyTimingFields({
        ...rest,
        id: existing?.id || Date.now().toString(),
        planNo,
        partyId: party?.id || formData.partyId || '',
        partyCode: formatVendorCode(party?.vendorCode || formData.partyCode || ''),
        customer: formData.customer || party?.name || '',
        machineId: targetMachine?.id || formData.machineId || '',
        machineName: targetMachine?.name || formData.machineName || '',
        priorityLevel: normalizePriority(formData.priorityLevel),
        revisedStartAt: startMs != null ? toIsoInTz(startMs, tz) : existing?.revisedStartAt || null,
        revisedEndAt: endMs != null ? toIsoInTz(endMs, tz) : existing?.revisedEndAt || null,
        revisedDurationMinutes: durMin || (startMs != null && endMs != null ? Math.round((endMs - startMs) / 60000) : 0),
        originalStartAt: existing?.originalStartAt || (isNew && hasInitialTimings ? toIsoInTz(startMs, tz) : null),
        originalEndAt: existing?.originalEndAt || (isNew && hasInitialTimings ? toIsoInTz(endMs, tz) : null),
        originalDurationMinutes: existing?.originalDurationMinutes ?? (isNew && hasInitialTimings ? (durMin || Math.round((endMs - startMs) / 60000)) : null),
        originalMachineId: existing?.originalMachineId || (isNew && targetMachine?.id ? targetMachine.id : null),
        baselineStatus: existing?.baselineStatus || (hasInitialTimings ? 'valid' : 'unavailable'),
        delayHistory: history,
        delayReason: latestReason,
        createdAt: existing?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        appliedDelayMinutes: Math.max(0, Math.round(Number(existing?.appliedDelayMinutes ?? formData.appliedDelayMinutes) || 0)),
        schedulingVersion: (Number(existing?.schedulingVersion) || 1) + 1
      }, tz);

      const finalSaved = { ...savedPlan, ...computePlanDelaysAndVariances(savedPlan, tz) };

      if (isApiModeEnabled() && getAuthToken()) {
        try {
          const res = isEditing
            ? await ppUpdatePlan(isEditing, finalSaved)
            : await ppCreatePlan(finalSaved);
          if (res?.plans) {
            setData((prev) => ({
              ...prev,
              productionPlans: res.plans,
              productionReschedulingHistory: [...(res.historyEntries || []), ...(prev.productionReschedulingHistory || [])].slice(0, 2000),
              productionNotifications: mergeNotifications(prev.productionNotifications, res.notifications || [])
            }));
            if (draftId) deleteDraft(draftId);
            setDraftId(null);
            setIsModalOpen(false);
            setIsEditing(null);
            return;
          }
        } catch (apiErr) {
          alert(apiErr.message || 'Backend scheduling validation failed.');
          return;
        }
      }

      let allPlans = isEditing
        ? (data.productionPlans || []).map((p) => (p.id === isEditing ? finalSaved : p))
        : [...(data.productionPlans || []), finalSaved];

      let nextHistory = [];
      let nextNotifs = [];

      if (autoCarryForward && schedSettings.autoRescheduleEnabled !== false) {
        if (finalSaved.machineId) {
          const recalc = recalculateMachineQueue({
            machineId: finalSaved.machineId,
            plans: allPlans,
            machines,
            machineDowntimes,
            settings: schedSettings,
            triggeringEvent: isNew ? 'PLAN_CREATED' : 'PLAN_UPDATED',
            reason: isNew ? 'Initial automatic scheduling' : 'Pending plan updated',
            updatedByType: 'User',
            username: currentUser?.username || userRole,
            anchorPlanId: finalSaved.id
          });
          allPlans = recalc.plans;
          nextHistory = recalc.historyEntries;
          nextNotifs = recalc.notifications;
        } else if (finalSaved.endDate && finalSaved.endTime) {
          const carried = performCarryForward(finalSaved, allPlans, data.deliveryChallans || []);
          allPlans = carried.nextPlans;
        }
        const delayed = applyDelayAdjustment(finalSaved, allPlans, {
          parties,
          deliveryChallans: data.deliveryChallans || []
        });
        allPlans = delayed.nextPlans;
      }

      setData((prev) => ({
        ...prev,
        productionPlans: allPlans,
        productionReschedulingHistory: [...nextHistory, ...(prev.productionReschedulingHistory || [])].slice(0, 2000),
        productionNotifications: mergeNotifications(prev.productionNotifications, nextNotifs),
        settings: isNew
          ? { ...prev.settings, serials: { ...(prev.settings?.serials || {}), PP: (Number(prev.settings?.serials?.PP) || 1) + 1 } }
          : prev.settings
      }));
      if (draftId) deleteDraft(draftId);
      setDraftId(null);
      setIsModalOpen(false);
      setIsEditing(null);
    } catch (error) {
      console.error(error);
      alert('Error saving production plan.');
    }
  };

  const handleToggleLock = async (plan) => {
    if (!canLock) return;
    const nextLocked = !plan.isLocked;
    const lockReason = nextLocked ? (window.prompt('Lock reason (optional):', plan.lockReason || '') ?? '') : '';
    if (isApiModeEnabled() && getAuthToken()) {
      try {
        const res = await ppToggleLock(plan.id, nextLocked, lockReason);
        if (res?.plans) {
          setData((prev) => ({ ...prev, productionPlans: res.plans }));
          return;
        }
      } catch (err) {
        alert(err.message);
        return;
      }
    }
    setData((prev) => ({
      ...prev,
      productionPlans: (prev.productionPlans || []).map((p) =>
        p.id === plan.id
          ? { ...p, isLocked: nextLocked, lockReason, lockedBy: nextLocked ? (currentUser?.username || userRole) : null, lockedAt: nextLocked ? new Date().toISOString() : null }
          : p
      )
    }));
  };

  const handleQuickPriority = (plan, priorityLevel) => {
    if (!canChangePriority || isProtectedExecutionStatus(plan.status)) return;
    const preview = previewManualPlanChange({
      planId: plan.id,
      patch: { priorityLevel },
      plans: data.productionPlans || [],
      machines,
      machineDowntimes,
      settings: schedSettings
    });
    setPreviewReason(`Priority changed to ${priorityLevel}`);
    setPreviewState({ planId: plan.id, patch: { priorityLevel }, preview });
  };

  const handlePrioritizeLot = async (plan) => {
    if (!canChangePriority || !plan) return;
    const lotLabel = plan.lotNo || plan.receiptNo || plan.receiptId || 'this lot';
    if (!window.confirm(`Prioritize all remaining eligible pending batches for ${plan.customer || 'Party'} · ${plan.productName || 'Product'} (Lot: ${lotLabel})?`)) {
      return;
    }
    if (isApiModeEnabled() && getAuthToken()) {
      try {
        const res = await ppPrioritizeLot(plan.id, {
          receiptId: plan.receiptId,
          lotNo: plan.lotNo,
          productName: plan.productName,
          partyId: plan.partyId,
          customer: plan.customer
        });
        if (res?.plans) {
          setData((prev) => ({
            ...prev,
            productionPlans: res.plans,
            productionReschedulingHistory: [...(res.historyEntries || []), ...(prev.productionReschedulingHistory || [])].slice(0, 2000),
            productionNotifications: mergeNotifications(prev.productionNotifications || [], res.notifications || [])
          }));
          return;
        }
      } catch (err) {
        alert(err.message);
        return;
      }
    }
    setData((prev) => {
      const res = prioritizeLotRemainingBatches({
        planId: plan.id,
        receiptId: plan.receiptId,
        lotNo: plan.lotNo,
        productName: plan.productName,
        partyId: plan.partyId,
        customer: plan.customer,
        plans: prev.productionPlans || [],
        machines: prev.machines || [],
        machineDowntimes: prev.machineDowntimes || [],
        settings: prev.settings?.productionScheduling,
        username: currentUser?.username || userRole
      });
      return {
        ...prev,
        productionPlans: res.plans,
        productionReschedulingHistory: [...(res.historyEntries || []), ...(prev.productionReschedulingHistory || [])].slice(0, 2000),
        productionNotifications: mergeNotifications(prev.productionNotifications || [], res.notifications || [])
      };
    });
  };

  const handleDropReschedule = async (plan, targetMachineId, newDate, newTime) => {
    if (!canReschedule) return;
    const patch = {
      machineId: targetMachineId || plan.machineId,
      startDate: newDate,
      startTime: newTime
    };
    let preview;
    if (isApiModeEnabled() && getAuthToken()) {
      try {
        preview = await ppPreviewReschedule({ planId: plan.id, patch });
      } catch {
        preview = previewManualPlanChange({
          planId: plan.id,
          patch,
          plans: data.productionPlans || [],
          machines,
          machineDowntimes,
          settings: schedSettings
        });
      }
    } else {
      preview = previewManualPlanChange({
        planId: plan.id,
        patch,
        plans: data.productionPlans || [],
        machines,
        machineDowntimes,
        settings: schedSettings
      });
    }
    setPreviewReason('');
    setPreviewState({ planId: plan.id, patch, preview });
  };

  const handleConfirmPreview = async () => {
    if (!previewState) return;
    const { planId, patch, preview } = previewState;
    if (!String(previewReason || '').trim()) return;

    if (isApiModeEnabled() && getAuthToken()) {
      try {
        const res = await ppConfirmReschedule({ planId, patch, reason: previewReason });
        if (res?.plans) {
          setData((prev) => ({
            ...prev,
            productionPlans: res.plans,
            productionReschedulingHistory: [res.historyEntry, ...(prev.productionReschedulingHistory || [])].slice(0, 2000)
          }));
          setPreviewState(null);
          setIsModalOpen(false);
          return;
        }
      } catch (err) {
        alert(err.message);
        return;
      }
    }

    const prevPlan = (data.productionPlans || []).find((p) => p.id === planId);
    const nextPlan = preview.previewPlans.find((p) => p.id === planId);
    const historyEntry = {
      historyId: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      eventId: `manual-${Date.now()}`,
      planId,
      batchNo: nextPlan?.batchNo || '',
      machineId: nextPlan?.machineId || null,
      originalStartAt: nextPlan?.originalStartAt || null,
      originalEndAt: nextPlan?.originalEndAt || null,
      previousRevisedStartAt: prevPlan?.revisedStartAt || null,
      previousRevisedEndAt: prevPlan?.revisedEndAt || null,
      newRevisedStartAt: nextPlan?.revisedStartAt || null,
      newRevisedEndAt: nextPlan?.revisedEndAt || null,
      previousDurationMinutes: prevPlan?.revisedDurationMinutes ?? null,
      newDurationMinutes: nextPlan?.revisedDurationMinutes ?? null,
      previousSequence: prevPlan?.revisedSequence ?? null,
      newSequence: nextPlan?.revisedSequence ?? null,
      delayMinutes: nextPlan?.pendingStartVarianceMinutes ?? 0,
      reason: previewReason.trim(),
      triggeringEvent: 'MANUAL_RESCHEDULE',
      bprId: nextPlan?.bprId || null,
      bprNo: nextPlan?.bprNo || null,
      affectedPlanIds: [planId, ...(preview.affectedPlans || []).map((a) => a.planId)],
      updatedByType: 'User',
      username: currentUser?.username || userRole,
      createdAt: new Date().toISOString()
    };

    setData((prev) => ({
      ...prev,
      productionPlans: preview.previewPlans,
      productionReschedulingHistory: [historyEntry, ...(prev.productionReschedulingHistory || [])].slice(0, 2000)
    }));
    setPreviewState(null);
    setIsModalOpen(false);
  };

  const handleRecalculateMachine = async (machineId) => {
    if (!machineId) {
      alert('Assign a machine first to recalculate its queue.');
      return;
    }
    if (isApiModeEnabled() && getAuthToken()) {
      try {
        const res = await ppRecalculateMachine(machineId);
        if (res?.plans) {
          setData((prev) => ({
            ...prev,
            productionPlans: res.plans,
            productionReschedulingHistory: [...(res.historyEntries || []), ...(prev.productionReschedulingHistory || [])].slice(0, 2000),
            productionNotifications: mergeNotifications(prev.productionNotifications, res.notifications || [])
          }));
          alert('Machine queue recalculated.');
          return;
        }
      } catch (err) {
        alert(err.message);
        return;
      }
    }
    const res = recalculateMachineQueue({
      machineId,
      plans: data.productionPlans || [],
      machines,
      machineDowntimes,
      settings: schedSettings,
      triggeringEvent: 'MANUAL_RECALCULATE',
      reason: 'Manual machine queue recalculation',
      updatedByType: 'User',
      username: currentUser?.username || userRole
    });
    setData((prev) => ({
      ...prev,
      productionPlans: res.plans,
      productionReschedulingHistory: [...res.historyEntries, ...(prev.productionReschedulingHistory || [])].slice(0, 2000),
      productionNotifications: mergeNotifications(prev.productionNotifications, res.notifications)
    }));
    alert('Machine queue recalculated.');
  };

  const handleCarryForwardForPlan = (plan) => {
    if (plan.machineId) {
      handleRecalculateMachine(plan.machineId);
      return;
    }
    const resolved = resolvePlan(plan, data.materialReceipts, data.parties, machines, schedSettings);
    const { nextPlans, shiftedCount } = performCarryForward(resolved, data.productionPlans || [], data.deliveryChallans || []);
    if (shiftedCount > 0) {
      setData((prev) => ({ ...prev, productionPlans: nextPlans }));
      alert(`Carried forward ${shiftedCount} subsequent pending plan(s).`);
    } else {
      alert('All pending plans are already scheduled after this plan.');
    }
  };

  const handleCarryForwardAll = () => {
    const plans = data.productionPlans || [];
    if (!plans.length) return alert('No production plans available.');
    let nextPlans = [...plans];
    let totalHist = [];
    let totalNotifs = [];
    for (const m of machines) {
      const res = recalculateMachineQueue({
        machineId: m.id,
        plans: nextPlans,
        machines,
        machineDowntimes,
        settings: schedSettings,
        triggeringEvent: 'CARRY_FORWARD_ALL',
        reason: 'Global machine-wise queue recalculation',
        updatedByType: 'User',
        username: currentUser?.username || userRole
      });
      nextPlans = res.plans;
      totalHist.push(...res.historyEntries);
      totalNotifs.push(...res.notifications);
    }
    setData((prev) => ({
      ...prev,
      productionPlans: nextPlans,
      productionReschedulingHistory: [...totalHist, ...(prev.productionReschedulingHistory || [])].slice(0, 2000),
      productionNotifications: mergeNotifications(prev.productionNotifications, totalNotifs)
    }));
    alert('All machine-wise production queues recalculated.');
  };

  const productNicknames = Array.from(new Set((data.parties || []).flatMap((p) => p.products || []).map((prod) => prod?.nickname).filter(Boolean)));

  const plansList = useMemo(() => {
    const list = (data.productionPlans || []).filter((p) => !p.isDeleted && !isEmptyDrumsBatch(p));
    const createdMillis = (item, index) => {
      const fromCreated = Date.parse(item?.createdAt);
      if (!Number.isNaN(fromCreated) && fromCreated > 0) return fromCreated;
      const idNum = Number(String(item?.id || '').match(/\d{12,}/)?.[0]);
      if (Number.isFinite(idNum) && idNum > 1e11) return idNum;
      return index;
    };
    return list
      .map((item, index) => ({ item, index, time: createdMillis(item, index) }))
      .sort((a, b) => (b.time - a.time) || (b.index - a.index))
      .map(({ item }) => item);
  }, [data.productionPlans]);

  const resolvedPlans = useMemo(
    () => plansList.map((p) => resolvePlan(p, data.materialReceipts, data.parties, machines, schedSettings)),
    [plansList, data.materialReceipts, data.parties, machines, schedSettings]
  );

  const deliveryChallans = data.deliveryChallans || [];
  const partyOptions = useMemo(() => uniqueSortedOptions([
    ...resolvedPlans.map((p) => p.customer),
    ...(data.parties || []).map((p) => p.name)
  ]), [resolvedPlans, data.parties]);
  const productOptions = useMemo(() => uniqueSortedOptions([
    ...resolvedPlans.map((p) => p.productName),
    ...(data.parties || []).flatMap((p) => (p.products || []).map((prod) => prod.name))
  ]), [resolvedPlans, data.parties]);

  const isCompleted = (p) => {
    if (isPlanDispatched(p, deliveryChallans)) return true;
    return normalizeStatus(p.status) === 'Completed';
  };

  const pendingPlans = useMemo(() => resolvedPlans.filter((p) => !isCompleted(p)), [resolvedPlans, deliveryChallans]);
  const completedPlans = useMemo(() => resolvedPlans.filter((p) => isCompleted(p)), [resolvedPlans, deliveryChallans]);
  const tabPlans = statusTab === 'completed' ? completedPlans : statusTab === 'all' ? resolvedPlans : pendingPlans;

  const dashboard = useMemo(
    () => computeDashboardStats({ plans: resolvedPlans, machines, machineDowntimes, settings: schedSettings }),
    [resolvedPlans, machines, machineDowntimes, schedSettings]
  );

  const filteredPlans = useMemo(() => tabPlans.filter((p) => {
    const ind = computeDerivedIndicators(p, { timeZone: tz });
    if (filters.customer && (p.customer || '') !== filters.customer) return false;
    if (filters.product && (p.productName || '') !== filters.product) return false;
    if (filters.machineId && (p.machineId || '') !== filters.machineId) return false;
    if (filters.batchNo && !(p.batchNo || '').toLowerCase().includes(filters.batchNo.trim().toLowerCase())) return false;
    if (filters.bprNo && !(p.bprNo || '').toLowerCase().includes(filters.bprNo.trim().toLowerCase())) return false;
    if (filters.status) {
      if (filters.status === 'Delayed') {
        if (!ind.delayed) return false;
      } else if (filters.status === 'Completed') {
        if (!isCompleted(p)) return false;
      } else if (normalizeStatus(p.status) !== filters.status) {
        return false;
      }
    }
    if (filters.priority && normalizePriority(p.priorityLevel) !== filters.priority) return false;
    if (filters.delayStatus === 'delayed' && !ind.delayed) return false;
    if (filters.delayStatus === 'early' && !ind.earlyCompletion) return false;
    if (filters.delayStatus === 'conflict' && !ind.schedulingConflict) return false;
    if (filters.lockedStatus === 'locked' && !p.isLocked) return false;
    if (filters.lockedStatus === 'unlocked' && p.isLocked) return false;
    if (filters.rescheduledOnly && !ind.rescheduled) return false;
    if (filters.dateFrom && p.startDate && p.startDate < filters.dateFrom) return false;
    if (filters.dateTo && p.startDate && p.startDate > filters.dateTo) return false;
    return true;
  }), [tabPlans, filters, deliveryChallans, tz]);

  const totalPages = Math.max(1, Math.ceil(filteredPlans.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pagedPlans = filteredPlans.slice(pageStart, pageStart + PAGE_SIZE);

  useEffect(() => { setPage(1); }, [filters, statusTab]);

  const applySearch = () => setFilters({ ...draftFilters });
  const resetFilters = () => {
    const blank = {
      customer: '', product: '', batchNo: '', bprNo: '', machineId: '',
      status: '', priority: '', delayStatus: '', lockedStatus: '', rescheduledOnly: false,
      dateFrom: '', dateTo: ''
    };
    setDraftFilters(blank);
    setFilters(blank);
    setPage(1);
  };

  const drillDownFilter = (patch, targetTab = 'all') => {
    setStatusTab(targetTab);
    const next = { ...draftFilters, ...patch };
    setDraftFilters(next);
    setFilters(next);
  };

  const effectiveVisibleColumns = userRole === 'Admin'
    ? adminVisibleColumns
    : (Array.isArray(staffVisibleColumns) && staffVisibleColumns.length
      ? staffVisibleColumns
      : ['customer', 'productName', 'batchNo', 'qty', 'machineName', 'status']);

  const visibleExportColumns = ALL_COLUMNS.filter((c) => effectiveVisibleColumns.includes(c.key));
  const showCol = (key) => effectiveVisibleColumns.includes(key);
  const colCount = 3 + effectiveVisibleColumns.length;

  const fmtIso = (iso) => (iso ? formatPartsInTz(Date.parse(iso), tz).display : '—');
  const trunc = (text, n = 36) => {
    const t = String(text || '').trim();
    if (!t) return '—';
    return t.length > n ? `${t.slice(0, n)}…` : t;
  };

  return (
    <div>
      <header className="page-header">
        <div>
          <h1 className="page-title">Production Planning & Scheduling</h1>
          <p className="page-subtitle">24-hour machine-wise dynamic scheduling, Gantt timeline, and real-time BPR integration.</p>
        </div>
        <div className="page-toolbar" style={{ flex: '1 1 560px', justifyContent: 'flex-end', minWidth: 0, flexWrap: 'wrap' }}>
          <button type="button" className={`btn ${showGantt ? 'btn-primary' : ''}`} onClick={() => setShowGantt((v) => !v)}>
            <BarChart3 size={15} /> {showGantt ? 'Hide Timeline' : 'Gantt Timeline'}
          </button>
          <div style={{ position: 'relative' }}>
            <button type="button" className="btn" onClick={() => setShowNotifications((v) => !v)}>
              <Bell size={15} /> Alerts {unreadNotifs > 0 && <span style={{ marginLeft: 4, background: '#dc2626', color: '#fff', borderRadius: 999, padding: '0 6px', fontSize: '0.7rem' }}>{unreadNotifs}</span>}
            </button>
            {showNotifications && (
              <div className="premium-card" style={{ position: 'absolute', right: 0, top: '110%', width: 340, maxHeight: 360, overflowY: 'auto', zIndex: 50, padding: '0.75rem' }}>
                <div style={{ fontWeight: 700, fontSize: '0.85rem', marginBottom: '0.5rem' }}>Scheduling Notifications</div>
                {notifications.length === 0 ? (
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>No notifications.</div>
                ) : notifications.slice(0, 20).map((n) => (
                  <div
                    key={n.id}
                    onClick={() => {
                      setData((prev) => ({
                        ...prev,
                        productionNotifications: (prev.productionNotifications || []).map((x) => x.id === n.id ? { ...x, isRead: true } : x)
                      }));
                      if (isApiModeEnabled() && getAuthToken()) ppMarkNotificationRead(n.id).catch(() => {});
                    }}
                    style={{
                      padding: '0.5rem', borderRadius: 6, marginBottom: 4, cursor: 'pointer',
                      background: n.isRead ? 'transparent' : 'rgba(124, 58, 237, 0.08)',
                      border: '1px solid var(--border-color)'
                    }}
                  >
                    <div style={{ fontSize: '0.76rem', fontWeight: 700, color: n.severity === 'error' ? '#dc2626' : '#5b1c85' }}>{n.title}</div>
                    <div style={{ fontSize: '0.74rem' }}>{n.message}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
          {canViewHistory && (
            <button type="button" className="btn" onClick={() => { setHistoryFilterPlan(null); setShowHistoryModal(true); }}>
              <History size={15} /> History
            </button>
          )}
          {canSettings && (
            <button type="button" className="btn" onClick={() => setShowMachinesModal(true)}>
              <Wrench size={15} /> Machines
            </button>
          )}
          {canSettings && (
            <button type="button" className="btn" onClick={() => setShowSettingsModal(true)}>
              <Settings size={15} /> Rules
            </button>
          )}
          {canExport && (
            <button type="button" className="btn" onClick={() => setShowReportsModal(true)}>
              <FileBarChart size={15} /> Reports
            </button>
          )}
          {canExport && (
            <ExportButton
              data={filteredPlans.map((p) => ({
                ...p,
                originalStartAt: fmtIso(p.originalStartAt),
                originalEndAt: fmtIso(p.originalEndAt),
                startDate: formatDateAndTime(p.startDate, p.startTime) || p.startDate || '',
                endDate: formatDateAndTime(p.endDate, p.endTime) || p.endDate || '',
                actualStartAt: fmtIso(p.actualStartAt),
                actualEndAt: fmtIso(p.actualEndAt),
                estDuration: formatDurationCompact(p.revisedDurationMinutes),
                actualDuration: formatDurationCompact(p.actualDurationMinutes),
                startDelay: formatSignedDuration(p.startDelayMinutes),
                completionDelay: formatSignedDuration(p.completionDelayMinutes),
                pendingVariance: formatSignedDuration(p.pendingStartVarianceMinutes),
                lockStatus: p.isLocked ? 'Locked' : 'Unlocked'
              }))}
              columns={visibleExportColumns}
              filename="Production_Plan"
              title="Production Plan Report"
            />
          )}
          {canReschedule && (
            <button className="btn" onClick={handleCarryForwardAll} title="Recalculate all machine queues">
              <RefreshCw size={15} /> Recalculate All
            </button>
          )}
          {userRole === 'Admin' && (
            <button className="btn" onClick={() => setShowColumnPicker((v) => !v)}>
              <Columns size={15} /> Columns
            </button>
          )}
          {userRole === 'Admin' && (
            <button className="btn" onClick={() => setIsColumnModalOpen(true)}>
              Staff View
            </button>
          )}
          {canCreate && (
            <button className="btn btn-primary" onClick={handleOpenModal}>
              <Plus size={18} /> Add Plan
            </button>
          )}
        </div>
      </header>

      <DraftTray module="productionPlans" onOpen={(draft) => {
        const sourceId = draft.sourceId && (data.productionPlans || []).some((row) => String(row.id) === String(draft.sourceId) && !row.isDeleted)
          ? draft.sourceId
          : null;
        setFormData((prev) => ({ ...prev, ...(draft.payload || {}) }));
        setIsEditing(sourceId);
        setDraftId(draft.id);
        setIsModalOpen(true);
      }} />

      {/* Compact Production Summary Dashboard with Drill-Down */}
      <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <StatCard label="Total Plans" value={dashboard.totalPlans} icon={Layers} color="#7c3aed" bg="rgba(124, 58, 237, 0.12)" onClick={() => drillDownFilter({ status: '', priority: '', delayStatus: '' }, 'all')} />
        <StatCard label="Pending" value={dashboard.pendingBatches} icon={Clock} color="#a16207" bg="rgba(234, 179, 8, 0.14)" onClick={() => drillDownFilter({ status: '' }, 'pending')} />
        <StatCard label="In Process" value={dashboard.runningBatches} icon={PlayCircle} color="#2563eb" bg="rgba(37, 99, 235, 0.12)" onClick={() => drillDownFilter({ status: 'In Process' }, 'pending')} />
        <StatCard label="Completed" value={dashboard.completedBatches} icon={CheckCircle2} color="#059669" bg="rgba(5, 150, 105, 0.12)" onClick={() => drillDownFilter({ status: '' }, 'completed')} />
        <StatCard label="Delayed" value={dashboard.delayedBatches} sub={`Total: ${formatDurationCompact(dashboard.totalDelayMinutes)}`} icon={AlertTriangle} color="#dc2626" bg="rgba(220, 38, 38, 0.12)" onClick={() => drillDownFilter({ delayStatus: 'delayed' }, 'all')} />
        <StatCard label="Urgent" value={dashboard.urgentBatches} icon={AlertTriangle} color="#db2777" bg="rgba(236, 72, 153, 0.12)" onClick={() => drillDownFilter({ priority: 'Urgent' }, 'pending')} />
        <StatCard label="Machines" value={`${dashboard.availableMachines}/${machines.length}`} sub={`${dashboard.occupiedMachines} busy · ${dashboard.maintenanceMachines} maint`} icon={Wrench} color="#0284c7" bg="rgba(14, 165, 233, 0.12)" onClick={() => canSettings && setShowMachinesModal(true)} />
        <StatCard label="Scheduled Hrs" value={`${dashboard.totalScheduledHours}h`} sub={dashboard.avgUtilizationPct != null ? `${dashboard.avgUtilizationPct}% 24h util` : undefined} icon={BarChart3} color="#5b1c85" bg="rgba(91, 28, 133, 0.1)" />
        {dashboard.schedulingConflicts > 0 && (
          <StatCard label="Conflicts" value={dashboard.schedulingConflicts} icon={AlertTriangle} color="#dc2626" bg="rgba(220, 38, 38, 0.18)" onClick={() => drillDownFilter({ delayStatus: 'conflict' }, 'all')} />
        )}
      </div>

      {/* Interactive Gantt Timeline */}
      {showGantt && (
        <ProductionGantt
          plans={resolvedPlans}
          machines={machines}
          downtimes={machineDowntimes}
          timeZone={tz}
          canDragReschedule={canReschedule}
          onSelectPlan={(plan) => setViewPlan(plan)}
          onNavigateBpr={(bprIdOrNo) => navigate(`/bpr?bprId=${encodeURIComponent(bprIdOrNo)}`)}
          onRequestDropReschedule={handleDropReschedule}
        />
      )}

      {/* Column Visibility Bar for Admin */}
      {showColumnPicker && userRole === 'Admin' && (
        <div className="premium-card" style={{ marginBottom: '1rem', padding: '0.85rem' }}>
          <div style={{ fontWeight: 700, fontSize: '0.85rem', marginBottom: '0.5rem' }}>Visible Table Columns</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {ALL_COLUMNS.map((col) => {
              const checked = adminVisibleColumns.includes(col.key);
              return (
                <label key={col.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.76rem', padding: '0.25rem 0.5rem', borderRadius: 6, border: '1px solid var(--border-color)', cursor: 'pointer', margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...adminVisibleColumns, col.key]
                        : adminVisibleColumns.filter((k) => k !== col.key);
                      setAdminVisibleColumns(next);
                      setData((prev) => ({
                        ...prev,
                        settings: { ...prev.settings, productionPlanningVisibleColumns: next }
                      }));
                    }}
                  />
                  {col.label}
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Extended Filters */}
      <div className="premium-card" style={{ marginBottom: '1rem', padding: '1rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: '0.65rem', alignItems: 'end' }}>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Customer</label>
            <SearchableSelect className="input-field" value={draftFilters.customer} onChange={(e) => setDraftFilters((f) => ({ ...f, customer: e.target.value }))}>
              <option value="">All Customers</option>
              {partyOptions.map((name) => <option key={name} value={name}>{name}</option>)}
            </SearchableSelect>
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Product</label>
            <SearchableSelect className="input-field" value={draftFilters.product} onChange={(e) => setDraftFilters((f) => ({ ...f, product: e.target.value }))}>
              <option value="">All Products</option>
              {productOptions.map((name) => <option key={name} value={name}>{name}</option>)}
            </SearchableSelect>
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Machine</label>
            <SearchableSelect className="input-field" value={draftFilters.machineId} onChange={(e) => setDraftFilters((f) => ({ ...f, machineId: e.target.value }))}>
              <option value="">All Machines</option>
              {machines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </SearchableSelect>
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Batch No</label>
            <input className="input-field" placeholder="Batch no." value={draftFilters.batchNo} onChange={(e) => setDraftFilters((f) => ({ ...f, batchNo: e.target.value }))} />
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>BPR No</label>
            <input className="input-field" placeholder="BPR no." value={draftFilters.bprNo} onChange={(e) => setDraftFilters((f) => ({ ...f, bprNo: e.target.value }))} />
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Status</label>
            <SearchableSelect className="input-field" value={draftFilters.status} onChange={(e) => setDraftFilters((f) => ({ ...f, status: e.target.value }))}>
              <option value="">All Status</option>
              <option value="Pending">Pending</option>
              <option value="Scheduled">Scheduled</option>
              <option value="BPR Generated">BPR Generated</option>
              <option value="In Process">In Process</option>
              <option value="On Hold">On Hold</option>
              <option value="Completed">Completed</option>
              <option value="Delayed">Delayed</option>
              <option value="Cancelled">Cancelled</option>
            </SearchableSelect>
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Priority</label>
            <SearchableSelect className="input-field" value={draftFilters.priority} onChange={(e) => setDraftFilters((f) => ({ ...f, priority: e.target.value }))}>
              <option value="">All</option>
              <option value="Urgent">Urgent</option>
              <option value="High">High</option>
              <option value="Normal">Normal</option>
              <option value="Low">Low</option>
            </SearchableSelect>
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Delay / Lock</label>
            <select className="input-field" value={draftFilters.delayStatus || draftFilters.lockedStatus} onChange={(e) => {
              const v = e.target.value;
              if (v === 'locked' || v === 'unlocked') setDraftFilters((f) => ({ ...f, lockedStatus: v, delayStatus: '' }));
              else setDraftFilters((f) => ({ ...f, delayStatus: v, lockedStatus: '' }));
            }}>
              <option value="">All</option>
              <option value="delayed">Delayed Only</option>
              <option value="early">Early Completion</option>
              <option value="conflict">Conflicts</option>
              <option value="locked">Locked Only</option>
              <option value="unlocked">Unlocked Only</option>
            </select>
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>From Date</label>
            <DateField className="input-field" value={draftFilters.dateFrom} onChange={(e) => setDraftFilters((f) => ({ ...f, dateFrom: e.target.value }))} />
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>To Date</label>
            <DateField className="input-field" value={draftFilters.dateTo} onChange={(e) => setDraftFilters((f) => ({ ...f, dateTo: e.target.value }))} />
          </div>
          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={applySearch}><Search size={14} /> Search</button>
            <button type="button" className="btn" onClick={resetFilters}><RotateCcw size={14} /> Reset</button>
          </div>
        </div>
      </div>

      <StatusTabBar
        value={statusTab}
        onChange={setStatusTab}
        allCount={resolvedPlans.length}
        pendingCount={pendingPlans.length}
        completedCount={completedPlans.length}
      />

      <div className="premium-card">
        <div className="data-table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 32 }} />
                <th>Sr.</th>
                {showCol('planNo') && <th>Plan No</th>}
                {showCol('customer') && <th>Customer</th>}
                {showCol('receiptNo') && <th>MR No</th>}
                {showCol('lotNo') && <th>Lot No</th>}
                {showCol('productName') && <th>Product</th>}
                {showCol('productNickName') && <th>Nickname</th>}
                {showCol('batchNo') && <th>Batch No</th>}
                {showCol('qty') && <th>Qty</th>}
                {showCol('machineName') && <th>Machine</th>}
                {showCol('revisedSequence') && <th>Seq</th>}
                {showCol('priorityLevel') && <th>Priority</th>}
                {showCol('originalStartAt') && <th>Orig. Start</th>}
                {showCol('originalEndAt') && <th>Orig. End</th>}
                {showCol('startDate') && <th>Rev. Start</th>}
                {showCol('endDate') && <th>Rev. End</th>}
                {showCol('actualStartAt') && <th>Actual Start</th>}
                {showCol('actualEndAt') && <th>Actual End</th>}
                {showCol('estDuration') && <th>Est. Dur</th>}
                {showCol('actualDuration') && <th>Act. Dur</th>}
                {showCol('startDelay') && <th>Start Delay</th>}
                {showCol('completionDelay') && <th>Comp. Delay</th>}
                {showCol('pendingVariance') && <th>Variance</th>}
                {showCol('status') && <th>Status</th>}
                {showCol('bprNo') && <th>BPR</th>}
                {showCol('lockStatus') && <th>Lock</th>}
                {showCol('reschedulingCount') && <th>Resched.</th>}
                {showCol('latestReschedulingReason') && <th>Reschedule Reason</th>}
                {showCol('updatedAt') && <th>Updated</th>}
                {showCol('psdReq') && <th>PSD Req.</th>}
                {showCol('psdNote') && <th>PSD Note</th>}
                {showCol('specialInstructions') && <th>Special Notes</th>}
                {showCol('supervisor') && <th>Supervisor</th>}
                {showCol('delayReason') && <th>Delay Reason</th>}
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pagedPlans.length === 0 ? (
                <tr>
                  <td colSpan={colCount} style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    No production plans match these filters.
                  </td>
                </tr>
              ) : pagedPlans.map((plan, idx) => {
                const open = expandedId === plan.id;
                const ind = computeDerivedIndicators(plan, { timeZone: tz });
                const displayStatus = isPlanDispatched(plan, deliveryChallans) ? 'Completed' : normalizeStatus(plan.status);

                return (
                  <React.Fragment key={plan.id}>
                    <tr style={{ background: ind.schedulingConflict ? 'rgba(220,38,38,0.05)' : open ? 'rgba(155, 98, 196, 0.04)' : undefined }}>
                      <td>
                        <button type="button" onClick={() => setExpandedId(open ? null : plan.id)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--accent-primary)', padding: 2 }}>
                          {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        </button>
                      </td>
                      <td>{pageStart + idx + 1}</td>
                      {showCol('planNo') && <td style={{ fontSize: '0.78rem', fontWeight: 700 }}>{plan.planNo || '—'}</td>}
                      {showCol('customer') && <td style={{ fontWeight: 600 }}>{plan.customer || '—'}</td>}
                      {showCol('receiptNo') && <td style={{ fontSize: '0.76rem' }}>{plan.receiptNo || '—'}</td>}
                      {showCol('lotNo') && <td style={{ fontSize: '0.76rem' }}>{plan.lotNo || '—'}</td>}
                      {showCol('productName') && <td>{plan.productName || '—'}</td>}
                      {showCol('productNickName') && <td>{plan.productNickName || '—'}</td>}
                      {showCol('batchNo') && (
                        <td>
                          <button type="button" onClick={() => setViewPlan(plan)} style={{ background: 'none', border: 'none', padding: 0, color: '#2563eb', fontWeight: 700, cursor: 'pointer' }}>
                            {plan.batchNo || '—'}
                          </button>
                        </td>
                      )}
                      {showCol('qty') && <td>{plan.qty === '' || plan.qty == null ? '—' : formatQty(plan.qty)}</td>}
                      {showCol('machineName') && <td style={{ fontSize: '0.8rem', fontWeight: 600 }}>{plan.machineName || 'Unassigned'}</td>}
                      {showCol('revisedSequence') && <td style={{ textAlign: 'center', fontWeight: 700, fontSize: '0.78rem' }}>{plan.revisedSequence ? `#${plan.revisedSequence}` : '—'}</td>}
                      {showCol('priorityLevel') && (
                        <td>
                          {canChangePriority && !isProtectedExecutionStatus(displayStatus) ? (
                            <select
                              value={normalizePriority(plan.priorityLevel)}
                              onChange={(e) => handleQuickPriority(plan, e.target.value)}
                              style={{ ...priorityPillStyle(plan.priorityLevel), border: 'none', borderRadius: 999, padding: '0.18rem 0.5rem', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer' }}
                            >
                              <option value="Urgent">Urgent</option>
                              <option value="High">High</option>
                              <option value="Normal">Normal</option>
                              <option value="Low">Low</option>
                            </select>
                          ) : (
                            <span style={{ ...priorityPillStyle(plan.priorityLevel), padding: '0.2rem 0.6rem', borderRadius: 999, fontSize: '0.72rem', fontWeight: 700 }}>
                              {normalizePriority(plan.priorityLevel)}
                            </span>
                          )}
                        </td>
                      )}
                      {showCol('originalStartAt') && <td style={{ fontSize: '0.76rem', whiteSpace: 'nowrap' }}>{plan.originalStartAt ? fmtIso(plan.originalStartAt) : (plan.baselineStatus === 'unavailable' ? 'Unavailable' : 'Migrated')}</td>}
                      {showCol('originalEndAt') && <td style={{ fontSize: '0.76rem', whiteSpace: 'nowrap' }}>{fmtIso(plan.originalEndAt)}</td>}
                      {showCol('startDate') && <td style={{ fontSize: '0.78rem', whiteSpace: 'nowrap' }}>{plan.startDate ? formatDateAndTime(plan.startDate, plan.startTime) : '—'}</td>}
                      {showCol('endDate') && <td style={{ fontSize: '0.78rem', whiteSpace: 'nowrap' }}>{plan.endDate ? formatDateAndTime(plan.endDate, plan.endTime) : '—'}</td>}
                      {showCol('actualStartAt') && <td style={{ fontSize: '0.76rem', whiteSpace: 'nowrap' }}>{fmtIso(plan.actualStartAt)}</td>}
                      {showCol('actualEndAt') && <td style={{ fontSize: '0.76rem', whiteSpace: 'nowrap' }}>{fmtIso(plan.actualEndAt)}</td>}
                      {showCol('estDuration') && <td style={{ fontSize: '0.78rem' }}>{formatDurationCompact(plan.revisedDurationMinutes)}</td>}
                      {showCol('actualDuration') && <td style={{ fontSize: '0.78rem' }}>{formatDurationCompact(plan.actualDurationMinutes)}</td>}
                      {showCol('startDelay') && <td style={{ fontSize: '0.76rem', fontWeight: 700, color: (plan.startDelayMinutes || 0) > 0 ? '#dc2626' : '#059669' }}>{formatSignedDuration(plan.startDelayMinutes)}</td>}
                      {showCol('completionDelay') && <td style={{ fontSize: '0.76rem', fontWeight: 700, color: (plan.completionDelayMinutes || 0) > 0 ? '#dc2626' : '#059669' }}>{formatSignedDuration(plan.completionDelayMinutes)}</td>}
                      {showCol('pendingVariance') && <td style={{ fontSize: '0.76rem', fontWeight: 700, color: (plan.pendingStartVarianceMinutes || 0) > 0 ? '#ea580c' : '#059669' }}>{formatSignedDuration(plan.pendingStartVarianceMinutes)}</td>}
                      {showCol('status') && (
                        <td>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            <span style={{ padding: '0.18rem 0.55rem', borderRadius: 999, fontSize: '0.7rem', fontWeight: 700, ...statusPillStyle(displayStatus) }}>
                              {displayStatus}
                            </span>
                            {ind.delayed && <span style={{ padding: '0.15rem 0.45rem', borderRadius: 999, fontSize: '0.66rem', fontWeight: 700, background: 'rgba(220,38,38,0.12)', color: '#dc2626' }}>Delayed</span>}
                            {ind.earlyCompletion && <span style={{ padding: '0.15rem 0.45rem', borderRadius: 999, fontSize: '0.66rem', fontWeight: 700, background: 'rgba(16,185,129,0.14)', color: '#059669' }}>Early</span>}
                            {ind.overdue && <span style={{ padding: '0.15rem 0.45rem', borderRadius: 999, fontSize: '0.66rem', fontWeight: 700, background: 'rgba(220,38,38,0.18)', color: '#991b1b' }}>Overdue</span>}
                            {ind.schedulingConflict && <span style={{ padding: '0.15rem 0.45rem', borderRadius: 999, fontSize: '0.66rem', fontWeight: 700, background: '#dc2626', color: '#fff' }}>Conflict</span>}
                          </div>
                        </td>
                      )}
                      {showCol('bprNo') && (
                        <td>
                          {plan.bprNo ? (
                            <button type="button" className="btn" style={{ padding: '0.15rem 0.45rem', fontSize: '0.72rem', display: 'inline-flex', alignItems: 'center', gap: 3 }} onClick={() => navigate(`/bpr?bprId=${encodeURIComponent(plan.bprId || plan.bprNo)}`)}>
                              {plan.bprNo} <ExternalLink size={11} />
                            </button>
                          ) : '—'}
                        </td>
                      )}
                      {showCol('lockStatus') && (
                        <td>
                          <button
                            type="button"
                            disabled={!canLock}
                            onClick={() => handleToggleLock(plan)}
                            className="btn"
                            style={{ padding: '0.18rem 0.45rem', fontSize: '0.72rem', color: plan.isLocked ? '#b45309' : 'var(--text-muted)' }}
                            title={plan.isLocked ? (plan.lockReason || 'Locked') : 'Click to lock'}
                          >
                            {plan.isLocked ? <Lock size={13} /> : <Unlock size={13} />}
                          </button>
                        </td>
                      )}
                      {showCol('reschedulingCount') && <td style={{ textAlign: 'center', fontSize: '0.78rem' }}>{plan.reschedulingCount || 0}</td>}
                      {showCol('latestReschedulingReason') && <td title={plan.latestReschedulingReason || ''}>{trunc(plan.latestReschedulingReason)}</td>}
                      {showCol('updatedAt') && <td style={{ fontSize: '0.74rem', whiteSpace: 'nowrap' }}>{fmtIso(plan.updatedAt)}</td>}
                      {showCol('psdReq') && <td>{plan.psdReq || '—'}</td>}
                      {showCol('psdNote') && <td title={plan.psdNote || ''}>{trunc(plan.psdNote)}</td>}
                      {showCol('specialInstructions') && <td title={plan.specialInstructions || ''}>{trunc(plan.specialInstructions)}</td>}
                      {showCol('supervisor') && <td>{plan.supervisor || '—'}</td>}
                      {showCol('delayReason') && <td title={plan.delayReason || ''}>{trunc(plan.delayReason)}</td>}
                      <td>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          <button type="button" className="btn" style={{ padding: '0.2rem 0.4rem', fontSize: '0.72rem' }} onClick={() => setViewPlan(plan)} title="View Details"><Eye size={12} /></button>
                          {canEdit && !isProtectedExecutionStatus(displayStatus) && (
                            <button type="button" className="btn" style={{ padding: '0.2rem 0.4rem', fontSize: '0.72rem' }} onClick={() => handleEdit(plan)} title="Edit Plan"><Edit2 size={12} /></button>
                          )}
                          {canChangePriority && isEligibleForQueue(plan) && (
                            <button type="button" className="btn" style={{ padding: '0.2rem 0.4rem', fontSize: '0.72rem', color: '#dc2626' }} onClick={() => handlePrioritizeLot(plan)} title="Prioritize All Remaining Batches (Same Lot)"><Flame size={12} /></button>
                          )}
                          {plan.receiptId && (
                            <button type="button" className="btn" style={{ padding: '0.2rem 0.4rem', fontSize: '0.72rem' }} onClick={() => navigate('/material-receipt')} title="View Linked Material Entry"><FileText size={12} /></button>
                          )}
                          {canViewHistory && (
                            <button type="button" className="btn" style={{ padding: '0.2rem 0.4rem', fontSize: '0.72rem' }} onClick={() => { setHistoryFilterPlan(plan); setShowHistoryModal(true); }} title="Rescheduling History"><History size={12} /></button>
                          )}
                          {canReschedule && plan.machineId && (
                            <button type="button" className="btn" style={{ padding: '0.2rem 0.4rem', fontSize: '0.72rem' }} onClick={() => handleRecalculateMachine(plan.machineId)} title="Recalculate Machine Queue"><RefreshCw size={12} /></button>
                          )}
                          {userRole === 'Admin' && !isProtectedExecutionStatus(displayStatus) && (
                            <button type="button" className="btn" style={{ padding: '0.2rem 0.4rem', fontSize: '0.72rem', color: '#dc2626' }} onClick={() => deletePlan(plan.id)} title="Delete"><Trash2 size={12} /></button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={colCount} style={{ background: 'rgba(155, 98, 196, 0.06)', padding: '0.85rem 1rem' }}>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.6rem 1rem', fontSize: '0.8rem' }}>
                            <div><strong>Sequence:</strong> Orig #{plan.originalSequence || '—'} · Rev #{plan.revisedSequence || '—'} · Act #{plan.actualSequence || '—'}</div>
                            <div><strong>Latest Reschedule:</strong> {plan.latestReschedulingReason || '—'}</div>
                            <div><strong>PSD Req:</strong> {plan.psdReq || '—'}</div>
                            <div><strong>Special Notes:</strong> {plan.specialInstructions || '—'}</div>
                            {plan.schedulingConflictReason && (
                              <div style={{ gridColumn: '1 / -1', color: '#dc2626', fontWeight: 700 }}>Conflict: {plan.schedulingConflictReason}</div>
                            )}
                          </div>
                          {canReschedule && isEligibleForQueue(plan) && (
                            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
                              <button type="button" className="btn" style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }} onClick={() => handleCarryForwardForPlan(plan)}>
                                <Clock size={12} /> Recalculate Queue From Here
                              </button>
                              {canChangePriority && (
                                <button type="button" className="btn" style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem', color: '#dc2626', borderColor: 'rgba(220,38,38,0.3)' }} onClick={() => handlePrioritizeLot(plan)}>
                                  <Flame size={12} /> Prioritize All Remaining Batches
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap', padding: '0.85rem 0.25rem 0.15rem' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
            {filteredPlans.length === 0 ? 'Showing 0 records' : `Showing ${pageStart + 1} to ${Math.min(pageStart + PAGE_SIZE, filteredPlans.length)} of ${filteredPlans.length} records`}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn" disabled={safePage <= 1} onClick={() => setPage(1)} style={{ padding: '0.3rem 0.55rem', fontSize: '0.75rem' }}>First</button>
            <button type="button" className="btn" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} style={{ padding: '0.3rem 0.55rem', fontSize: '0.75rem' }}>Prev</button>
            <span style={{ padding: '0.3rem 0.7rem', borderRadius: 6, background: '#5b1c85', color: '#fff', fontSize: '0.75rem', fontWeight: 700 }}>{safePage}</span>
            <button type="button" className="btn" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} style={{ padding: '0.3rem 0.55rem', fontSize: '0.75rem' }}>Next</button>
            <button type="button" className="btn" disabled={safePage >= totalPages} onClick={() => setPage(totalPages)} style={{ padding: '0.3rem 0.55rem', fontSize: '0.75rem' }}>Last</button>
          </div>
        </div>
      </div>

      {/* View Plan Modal */}
      {viewPlan && (
        <div className="page-form-overlay" onClick={() => setViewPlan(null)}>
          <div className="premium-card" style={{ width: 640, maxWidth: '95%', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginTop: 0 }}>{viewPlan.planNo || 'Plan'} — {viewPlan.batchNo || viewPlan.productName || 'Batch'}</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem 1rem', fontSize: '0.86rem' }}>
              <div><strong>Customer</strong><div>{viewPlan.customer || '—'}</div></div>
              <div><strong>Product</strong><div>{viewPlan.productName || '—'}</div></div>
              <div><strong>Machine</strong><div>{viewPlan.machineName || 'Unassigned'}</div></div>
              <div><strong>Priority</strong><div>{normalizePriority(viewPlan.priorityLevel)}</div></div>
              <div><strong>Original Start / End</strong><div>{fmtIso(viewPlan.originalStartAt)} → {fmtIso(viewPlan.originalEndAt)}</div></div>
              <div><strong>Revised Start / End</strong><div>{fmtIso(viewPlan.revisedStartAt)} → {fmtIso(viewPlan.revisedEndAt)}</div></div>
              <div><strong>Actual Start / End</strong><div>{fmtIso(viewPlan.actualStartAt)} → {fmtIso(viewPlan.actualEndAt)}</div></div>
              <div><strong>Start / Completion Delay</strong><div>{formatSignedDuration(viewPlan.startDelayMinutes)} / {formatSignedDuration(viewPlan.completionDelayMinutes)}</div></div>
              <div><strong>Status</strong><div>{normalizeStatus(viewPlan.status)}</div></div>
              <div><strong>BPR Number</strong><div>{viewPlan.bprNo || 'Not Generated'}</div></div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.25rem' }}>
              <button type="button" className="btn" onClick={() => setViewPlan(null)}>Close</button>
              {viewPlan.bprNo && (
                <button type="button" className="btn" onClick={() => { setViewPlan(null); navigate(`/bpr?bprId=${encodeURIComponent(viewPlan.bprId || viewPlan.bprNo)}`); }}>
                  Open BPR
                </button>
              )}
              {canEdit && !isProtectedExecutionStatus(viewPlan.status) && (
                <button type="button" className="btn btn-primary" onClick={() => { setViewPlan(null); handleEdit(viewPlan); }}>Edit</button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Staff Visible Columns Modal */}
      {isColumnModalOpen && userRole === 'Admin' && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: 700, maxWidth: '95%', maxHeight: '90vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '1rem' }}>Staff Visible Columns (Boss Control)</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
              {ALL_COLUMNS.map((col) => {
                const checked = Array.isArray(staffVisibleColumns) ? staffVisibleColumns.includes(col.key) : false;
                return (
                  <label key={col.key} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.45rem', border: '1px solid var(--border-color)', borderRadius: 8, cursor: 'pointer', margin: 0 }}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = new Set(Array.isArray(staffVisibleColumns) ? staffVisibleColumns : []);
                        if (e.target.checked) next.add(col.key);
                        else next.delete(col.key);
                        setData((prev) => ({
                          ...prev,
                          settings: { ...prev.settings, productionPlanningVisibleColumnsForStaff: Array.from(next) }
                        }));
                      }}
                    />
                    {col.label}
                  </label>
                );
              })}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
              <button className="btn" onClick={() => setIsColumnModalOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Plan Modal */}
      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: 840, maxWidth: '95%', maxHeight: '90vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '1.25rem' }}>{isEditing ? 'Modify Production Plan' : 'Schedule New Batch'}</h2>
            <form onSubmit={handleSubmit}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.85rem', marginBottom: '1rem' }}>
                <div>
                  <label>Select Party</label>
                  <SearchableSelect className="input-field" value={formData.partyId || ''} onChange={handlePartySelect}>
                    <option value="">-- Select Party --</option>
                    {(data.parties || []).filter((p) => p.type === 'Customer').map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </SearchableSelect>
                </div>
                <div>
                  <label>Customer</label>
                  <input type="text" className="input-field" value={formData.customer} onChange={(e) => setFormData({ ...formData, customer: e.target.value })} />
                </div>
                <div>
                  <label>Product Name</label>
                  <input type="text" className="input-field" value={formData.productName} onChange={(e) => setFormData({ ...formData, productName: e.target.value })} />
                </div>
                <div>
                  <label>Product Nickname</label>
                  <input type="text" className="input-field" value={formData.productNickName} onChange={(e) => handleNicknameChange(e.target.value)} list="nicknames" />
                  <datalist id="nicknames">{productNicknames.map((nick, idx) => <option key={idx} value={nick} />)}</datalist>
                </div>
                <div>
                  <label>Batch No</label>
                  <input type="text" className="input-field" value={formData.batchNo} onChange={(e) => setFormData({ ...formData, batchNo: e.target.value })} />
                </div>
                <div>
                  <label>Quantity (Kg)</label>
                  <QtyDecimalInput allowEmpty value={formData.qty} onChange={(qty) => setFormData({ ...formData, qty })} />
                </div>
                <div>
                  <label>Assigned Machine</label>
                  <select className="input-field" value={formData.machineId || ''} onChange={(e) => {
                    const m = machines.find((x) => x.id === e.target.value);
                    setFormData({ ...formData, machineId: e.target.value, machineName: m?.name || '' });
                  }}>
                    <option value="">-- Unassigned --</option>
                    {machines.filter((m) => m.active !== false).map((m) => (
                      <option key={m.id} value={m.id}>{m.name} ({m.code})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label>Priority Level</label>
                  <select className="input-field" value={formData.priorityLevel || 'Normal'} onChange={(e) => setFormData({ ...formData, priorityLevel: e.target.value })}>
                    <option value="Urgent">Urgent</option>
                    <option value="High">High</option>
                    <option value="Normal">Normal</option>
                    <option value="Low">Low</option>
                  </select>
                </div>
                <div>
                  <label>Planning Status</label>
                  <select className="input-field" value={formData.status || 'Pending'} onChange={(e) => setFormData({ ...formData, status: e.target.value })}>
                    <option value="Pending">Pending</option>
                    <option value="Scheduled">Scheduled</option>
                    <option value="BPR Generated">BPR Generated</option>
                    <option value="In Process">In Process</option>
                    <option value="On Hold">On Hold</option>
                    <option value="Completed">Completed</option>
                    <option value="Cancelled">Cancelled</option>
                  </select>
                </div>
                <div>
                  <label>Processing Start Date</label>
                  <DateField className="input-field" value={formData.startDate} onChange={(e) => setFormData({ ...formData, startDate: e.target.value })} />
                </div>
                <div>
                  <label>Processing Start Time</label>
                  <TimeField className="input-field" value={formData.startTime} onChange={(e) => setFormData({ ...formData, startTime: e.target.value })} />
                </div>
                <div>
                  <label>Est. Processing Duration (Hrs / Min)</label>
                  <div style={{ display: 'flex', gap: '0.4rem' }}>
                    <input type="number" min="0" className="input-field" placeholder="Hrs" value={formData.estimatedHours} onChange={(e) => setFormData({ ...formData, estimatedHours: e.target.value })} />
                    <input type="number" min="0" max="59" className="input-field" placeholder="Min" value={formData.estimatedMinutes} onChange={(e) => setFormData({ ...formData, estimatedMinutes: e.target.value })} />
                  </div>
                </div>
                <div>
                  <label>Planned Completion Date</label>
                  <DateField className="input-field" value={formData.endDate} onChange={(e) => setFormData({ ...formData, endDate: e.target.value })} />
                </div>
                <div>
                  <label>Planned Completion Time</label>
                  <TimeField className="input-field" value={formData.endTime} onChange={(e) => setFormData({ ...formData, endTime: e.target.value })} />
                </div>
                <div>
                  <label>Total Hours (Auto)</label>
                  <input type="text" className="input-field" value={formData.hours || ''} readOnly style={{ fontWeight: 700, color: 'var(--accent-primary)' }} />
                </div>
                <div style={{ gridColumn: 'span 3' }}>
                  <label>Special Instructions</label>
                  <input type="text" className="input-field" value={formData.specialInstructions} onChange={(e) => setFormData({ ...formData, specialInstructions: e.target.value })} />
                </div>
                <div style={{ gridColumn: 'span 3', display: 'flex', gap: '1.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', cursor: 'pointer', margin: 0, fontWeight: 600, fontSize: '0.84rem' }}>
                    <input type="checkbox" checked={autoCarryForward} onChange={(e) => setAutoCarryForward(e.target.checked)} />
                    Automatically schedule subsequent pending plans on this machine
                  </label>
                  {canLock && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', cursor: 'pointer', margin: 0, fontWeight: 600, fontSize: '0.84rem' }}>
                      <input type="checkbox" checked={Boolean(formData.isLocked)} onChange={(e) => setFormData({ ...formData, isLocked: e.target.checked })} />
                      Lock this production slot
                    </label>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
                <button type="button" className="btn" onClick={() => { setDraftId(null); setIsModalOpen(false); setIsEditing(null); }}>Cancel</button>
                {isEditing && canReschedule && (
                  <button type="button" className="btn" onClick={handlePreviewFromForm}>Preview Impact</button>
                )}
                <SaveDraftButton
                  module="productionPlans"
                  title={formData.customer || formData.productName || 'Production Plan'}
                  payload={formData}
                  draftId={draftId}
                  sourceId={isEditing || ''}
                  onSaved={() => { setIsModalOpen(false); }}
                />
                <button type="submit" className="btn btn-primary">{isEditing ? 'Save Changes' : 'Confirm Plan'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ImpactPreviewModal
        preview={previewState?.preview}
        reason={previewReason}
        setReason={setPreviewReason}
        onCancel={() => setPreviewState(null)}
        onConfirm={handleConfirmPreview}
      />

      <ReschedulingHistoryModal
        isOpen={showHistoryModal}
        onClose={() => setShowHistoryModal(false)}
        history={reschedulingHistory}
        filterPlan={historyFilterPlan}
        machines={machines}
        timeZone={tz}
      />

      <MachineManagementModal
        isOpen={showMachinesModal}
        onClose={() => setShowMachinesModal(false)}
        machines={machines}
        downtimes={machineDowntimes}
        onSaveMachine={async (machine) => {
          if (isApiModeEnabled() && getAuthToken()) ppSaveMachine(machine).catch(() => {});
          setData((prev) => ({
            ...prev,
            machines: [...(prev.machines || []).filter((m) => m.id !== machine.id), machine]
          }));
        }}
        onAddDowntime={async (dt) => {
          if (isApiModeEnabled() && getAuthToken()) ppAddDowntime(dt).catch(() => {});
          setData((prev) => {
            const nextDowntimes = [dt, ...(prev.machineDowntimes || [])];
            const recalc = recalculateMachineQueue({
              machineId: dt.machineId,
              plans: prev.productionPlans || [],
              machines: prev.machines || [],
              machineDowntimes: nextDowntimes,
              settings: schedSettings,
              triggeringEvent: dt.kind === 'breakdown' ? 'MACHINE_BREAKDOWN' : 'MACHINE_MAINTENANCE',
              reason: dt.reason || 'Machine downtime recorded',
              updatedByType: 'System',
              username: currentUser?.username || userRole
            });
            return {
              ...prev,
              machineDowntimes: nextDowntimes,
              productionPlans: recalc.plans,
              productionReschedulingHistory: [...recalc.historyEntries, ...(prev.productionReschedulingHistory || [])].slice(0, 2000),
              productionNotifications: mergeNotifications(prev.productionNotifications, recalc.notifications)
            };
          });
        }}
        onRemoveDowntime={(dtId) => {
          setData((prev) => ({
            ...prev,
            machineDowntimes: (prev.machineDowntimes || []).filter((d) => d.id !== dtId)
          }));
        }}
      />

      <SchedulingSettingsModal
        isOpen={showSettingsModal}
        onClose={() => setShowSettingsModal(false)}
        settings={schedSettings}
        onSave={(nextCfg) => {
          if (isApiModeEnabled() && getAuthToken()) ppSaveSettings(nextCfg).catch(() => {});
          setData((prev) => ({
            ...prev,
            settings: { ...prev.settings, productionScheduling: nextCfg }
          }));
        }}
      />

      <ProductionReportsModal
        isOpen={showReportsModal}
        onClose={() => setShowReportsModal(false)}
        plans={resolvedPlans}
        machines={machines}
        history={reschedulingHistory}
        timeZone={tz}
      />
    </div>
  );
};

export default ProductionPlanning;

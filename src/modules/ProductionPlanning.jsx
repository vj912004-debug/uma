import { formatDateAndTime } from '../utils/dateUtils';
import { formatQty } from '../utils/numberFormat';
import { useIsStaff } from '../hooks/useIsStaff';
import QtyDecimalInput from '../components/QtyDecimalInput';
import React, { useState, useEffect, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import {
  ArrowLeft, Plus, Edit2, Trash2, Clock, Search, RotateCcw, Eye, Layers,
  PlayCircle, CheckCircle2, PauseCircle, AlertTriangle, ChevronDown, ChevronUp
} from 'lucide-react';
import ExportButton from '../components/ExportButton';
import SearchableSelect from '../components/SearchableSelect';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import StatusTabBar from '../components/StatusTabBar';
import DateField from '../components/DateField';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import TimeField from '../components/TimeField';
import { formatVendorCode } from '../utils/numbering';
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
  totalDelayMinutes,
  latestSavedPlan,
  delayFreshPlanAfterPrevious
} from '../utils/productionSchedule';
import { isEmptyDrumsBatch, isEmptyDrumsLabel } from '../utils/receiptProducts';

export { performCarryForward } from '../utils/productionSchedule';

const PAGE_SIZE = 10;

const isEmptyDrumsPlan = (plan) =>
  !!plan?.isEmptyDrums
  || isEmptyDrumsBatch(plan)
  || isEmptyDrumsLabel(plan?.productName)
  || isEmptyDrumsLabel(plan?.product)
  || isEmptyDrumsLabel(plan?.batchNo)
  || isEmptyDrumsLabel(plan?.batchNumber);

const normalizeStatus = (status) => {
  const s = String(status || '').trim();
  if (!s) return 'Pending';
  if (s === 'Done') return 'Completed';
  return s;
};

const statusPillStyle = (status) => {
  const s = normalizeStatus(status);
  if (s === 'Completed' || s === 'Done') {
    return { background: 'rgba(16, 185, 129, 0.12)', color: '#059669' };
  }
  if (s === 'In Progress') {
    return { background: 'rgba(59, 130, 246, 0.12)', color: '#2563eb' };
  }
  if (s === 'On Hold' || s === 'Cancel') {
    return { background: 'rgba(249, 115, 22, 0.14)', color: '#ea580c' };
  }
  return { background: 'rgba(234, 179, 8, 0.16)', color: '#a16207' };
};

const priorityPillStyle = (priority) => {
  const p = String(priority || '').trim();
  if (p === 'Super Urgent' || p === 'Urgent') {
    return { background: 'rgba(220, 38, 38, 0.12)', color: '#dc2626' };
  }
  if (p === 'High') {
    return { background: 'rgba(236, 72, 153, 0.12)', color: '#db2777' };
  }
  if (p === 'Normal') {
    return { background: 'rgba(16, 185, 129, 0.12)', color: '#059669' };
  }
  return { background: 'rgba(148, 163, 184, 0.16)', color: '#64748b' };
};

const StatCard = ({ label, value, icon: Icon, color, bg }) => (
  <div style={{
    flex: '1 1 140px',
    minWidth: 140,
    background: '#fff',
    border: '1px solid var(--border-color)',
    borderRadius: 12,
    padding: '1rem 1.1rem',
    display: 'flex',
    alignItems: 'center',
    gap: '0.85rem',
    boxShadow: '0 1px 2px rgba(91, 28, 133, 0.04)'
  }}>
    <div style={{
      width: 42, height: 42, borderRadius: 10, background: bg,
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0
    }}>
      <Icon size={20} color={color} />
    </div>
    <div>
      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--text-main)', lineHeight: 1.2 }}>{value}</div>
    </div>
  </div>
);

const buildPlansFromReceipt = (receipt, parties) => {
  const party = parties.find(p => p.id === receipt.partyId);

  return (receipt.batches || [])
    .filter((b) => !isEmptyDrumsBatch(b))
    .map((batch, idx) => {
      const batchProduct = batch.productName || receipt.productName || '';
      const prodConfig = (party?.products || []).find(p => p.name === batchProduct);
      return {
        id: `${receipt.id}_batch_${idx}`,
        receiptId: receipt.id,
        createdAt: receipt.createdAt || new Date().toISOString(),
        customer: receipt.partyName || party?.name || '',
        productName: batchProduct,
        productNickName: batch.nickName || prodConfig?.nickname || receipt.nickName || '',
        psdReq: batch.psdReq || prodConfig?.psdReq || '',
        psdNote: prodConfig?.psdNote || '',
        batchNo: batch.batchNo || '',
        qty: batch.qty ?? '',
        priorityLevel: '',
        specialInstructions: '',
        status: '',
        startDate: '',
        startTime: '',
        endDate: '',
        endTime: '',
        hours: '',
        notes: '',
        supervisor: '',
        delayReason: '',
        delayHistory: [],
        appliedDelayMinutes: 0,
        partyId: receipt.partyId || party?.id || '',
        partyCode: formatVendorCode(party?.vendorCode || '')
      };
    });
};

const resolvePlan = (plan, materialReceipts = [], parties = []) => {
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
    const mr = materialReceipts.find(r => r.id === plan.receiptId);
    if (mr) {
      resolved.customer = resolved.customer || mr.partyName || '';
      resolved.productName = resolved.productName || mr.productName || '';
      resolved.productNickName = resolved.productNickName || mr.nickName || '';

      const batchIdx = plan.id?.includes('_batch_') ? parseInt(plan.id.split('_batch_')[1], 10) : -1;
      const batch = !isNaN(batchIdx) && mr.batches?.[batchIdx]
        ? mr.batches[batchIdx]
        : (mr.batches || []).find(b => b.batchNo && b.batchNo === plan.batchNo) || mr.batches?.[0];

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
        p => p.nickname === resolved.productNickName || p.name === resolved.productNickName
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

  return resolved;
};

const ProductionPlanning = () => {
  const { data, updateData, updateItem, deleteItemSoftly, setData, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit, ensureEditGrant, consumeEditGrant } = useEditApproval();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [viewPlan, setViewPlan] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [page, setPage] = useState(1);
  const [draftFilters, setDraftFilters] = useState({
    customer: '',
    product: '',
    batchNo: '',
    status: '',
    priority: '',
    dateFrom: '',
    dateTo: ''
  });
  const [filters, setFilters] = useState(draftFilters);
  const [isColumnModalOpen, setIsColumnModalOpen] = useState(false);
  const [autoCarryForward, setAutoCarryForward] = useState(true);
  const [statusTab, setStatusTab] = useState('all');

  const userRole = data.settings?.userRole || 'Admin';
  const staffVisibleColumns = data.settings?.productionPlanningVisibleColumnsForStaff;

  const [formData, setFormData] = useState({
    partyId: '',
    customer: '',
    productName: '',
    productNickName: '',
    psdReq: '',
    psdNote: '',
    batchNo: '',
    qty: '',
    priorityLevel: '',
    specialInstructions: '',
    startDate: '',
    startTime: '',
    endDate: '',
    endTime: '',
    hours: '',
    status: '',
    notes: '',
    supervisor: '',
    delayReason: '',
    delayDate: '',
    delayTime: '',
    delayHours: '',
    delayMinutes: '',
    delayHistory: [],
    appliedDelayMinutes: 0,
    partyCode: ''
  });

  useEffect(() => {
    const startDate = normalizePlanDate(formData.startDate);
    const endDate = normalizePlanDate(formData.endDate);
    const startTime = normalizePlanTime(formData.startTime);
    const endTime = normalizePlanTime(formData.endTime);
    if (!startDate || !startTime || !endDate || !endTime) {
      if (formData.hours) setFormData(prev => (prev.hours ? { ...prev, hours: '' } : prev));
      return;
    }
    const startDateTime = parsePlanDateTime(startDate, startTime);
    const endDateTime = parsePlanDateTime(endDate, endTime);
    if (!startDateTime || !endDateTime) return;
    const diffMs = endDateTime - startDateTime;
    const nextHours = diffMs > 0 ? (diffMs / (1000 * 60 * 60)).toFixed(2) : '0.00';
    setFormData(prev => (prev.hours === nextHours ? prev : { ...prev, hours: nextHours }));
  }, [formData.startDate, formData.startTime, formData.endDate, formData.endTime]);

  const handleEdit = (plan) => {
    if (!guardEdit({ moduleKey: 'productionPlans', moduleLabel: 'Production Plan', record: plan, label: plan?.batchNo || plan?.productName, path: '/production-planning' })) return;
    const resolved = resolvePlan(plan, data.materialReceipts, data.parties);
    setFormData({
      ...resolved,
      startDate: normalizePlanDate(resolved.startDate),
      endDate: normalizePlanDate(resolved.endDate),
      startTime: normalizePlanTime(resolved.startTime),
      endTime: normalizePlanTime(resolved.endTime),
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

  const deletePlan = (id) => {
    if (window.confirm("Delete this production plan?")) {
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
      priorityLevel: '',
      specialInstructions: '',
      startDate: '',
      startTime: '',
      endDate: '',
      endTime: '',
      hours: '',
      status: '',
      notes: '',
      supervisor: '',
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
    const party = data.parties.find(p => p.id === partyId);
    if (party) {
      setFormData(prev => ({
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
    const party = data.parties.find(p => p.id === formData.partyId);
    const prodConfig = (party?.products || []).find(p => p.name === productName);
    if (prodConfig) {
      setFormData(prev => ({
        ...prev,
        productName,
        productNickName: prodConfig.nickname || prev.productNickName,
        psdReq: prodConfig.psdReq || prev.psdReq,
        psdNote: prodConfig.psdNote || prev.psdNote
      }));
    } else {
      setFormData(prev => ({ ...prev, productName }));
    }
  };

  const handleNicknameChange = (nick) => {
    setFormData(prev => {
      const next = { ...prev, productNickName: nick };
      for (const party of data.parties || []) {
        const prod = (party.products || []).find(p => p.nickname === nick);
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

  const handleSubmit = (e) => {
    e.preventDefault();
    try {
      if (isEmptyDrumsPlan(formData)) {
        alert('Empty Drums are not part of production planning. Choose a product batch instead.');
        return;
      }
      const parties = data.parties || [];
      const party = parties.find((p) => p.id === formData.partyId)
        || parties.find((p) => String(p.name || '').trim().toLowerCase() === String(formData.customer || '').trim().toLowerCase());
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
      const normalizedTimes = {
        startDate: normalizePlanDate(formData.startDate),
        endDate: normalizePlanDate(formData.endDate),
        startTime: normalizePlanTime(formData.startTime),
        endTime: normalizePlanTime(formData.endTime)
      };
      const base = {
        ...rest,
        ...normalizedTimes,
        partyId: party?.id || formData.partyId || '',
        partyCode: formatVendorCode(party?.vendorCode || formData.partyCode || ''),
        customer: formData.customer || party?.name || '',
        delayHistory: history,
        delayReason: latestReason
      };

      let savedPlan;
      let allPlans = data.productionPlans || [];
      if (isEditing) {
        const existing = allPlans.find((p) => p.id === isEditing);
        savedPlan = {
          ...base,
          id: isEditing,
          createdAt: existing?.createdAt || formData.createdAt || new Date().toISOString(),
          appliedDelayMinutes: Math.max(0, Math.round(Number(existing?.appliedDelayMinutes ?? formData.appliedDelayMinutes) || 0)),
          manualSchedule: true
        };
        allPlans = allPlans.map((p) => (p.id === isEditing ? savedPlan : p));
      } else {
        savedPlan = {
          ...base,
          id: Date.now().toString(),
          createdAt: new Date().toISOString(),
          appliedDelayMinutes: 0,
          manualSchedule: false
        };
        allPlans = [...allPlans, savedPlan];
      }

      let nextPlans = allPlans;
      let carryCount = 0;
      let delayCount = 0;
      let delayDelta = 0;
      let freshDelayed = false;
      if (!isEditing && autoCarryForward) {
        const previous = latestSavedPlan(nextPlans, savedPlan, parties);
        const placed = delayFreshPlanAfterPrevious(savedPlan, previous);
        if (placed.delayed) {
          freshDelayed = true;
          savedPlan = placed.plan;
          nextPlans = nextPlans.map((p) => (p.id === savedPlan.id ? savedPlan : p));
        } else if (!previous?.manualSchedule && savedPlan.endDate && savedPlan.endTime) {
          const carried = performCarryForward(savedPlan, nextPlans, data.deliveryChallans || []);
          nextPlans = carried.nextPlans;
          carryCount = carried.shiftedCount;
          savedPlan = nextPlans.find((p) => p.id === savedPlan.id) || savedPlan;
        }
      }
      if (!isEditing || (hasNewDelay && draftMinutes > 0)) {
        const delayed = applyDelayAdjustment(savedPlan, nextPlans, {
          parties,
          deliveryChallans: data.deliveryChallans || []
        });
        nextPlans = delayed.nextPlans;
        delayCount = delayed.shiftedCount;
        delayDelta = delayed.deltaMinutes;
      }

      if (isEditing && !ensureEditGrant('productionPlans', isEditing, {
        moduleLabel: 'Production Plan',
        label: savedPlan?.batchNo || savedPlan?.productName || 'Production Plan',
        path: '/production-planning'
      })) return;
      setData((prev) => ({ ...prev, productionPlans: nextPlans }));
      if (isEditing) consumeEditGrant('productionPlans', isEditing);
      if (draftId) deleteDraft(draftId);
      setDraftId(null);
      const notes = [];
      if (freshDelayed) notes.push('This plan was delayed to start after the previous fresh plan');
      if (carryCount > 0) notes.push(`${carryCount} subsequent pending plan(s) were carried forward`);
      if (delayCount > 0 && delayDelta) {
        const direction = delayDelta > 0 ? 'later' : 'earlier';
        notes.push(`${delayCount} pending plan(s) in this party queue moved ${formatDelayDurationLabel(delayDelta)} ${direction}`);
      }
      if (notes.length) alert(`Plan saved. ${notes.join('. ')}.`);
      setIsModalOpen(false);
      setIsEditing(null);
    } catch (error) {
      console.error(error);
      alert("Error saving production plan.");
    }
  };

  const handleCarryForwardForPlan = (plan) => {
    const resolved = resolvePlan(plan, data.materialReceipts, data.parties);
    const { nextPlans, shiftedCount } = performCarryForward(resolved, data.productionPlans || [], data.deliveryChallans || []);
    if (shiftedCount > 0) {
      setData(prev => ({ ...prev, productionPlans: nextPlans }));
      alert(`Carried forward ${shiftedCount} subsequent pending plan(s) starting after ${resolved.batchNo || resolved.productName || 'selected plan'} (${formatDateAndTime(resolved.endDate, resolved.endTime)}).`);
    } else {
      alert('All pending plans are already scheduled after this plan. No shifting needed.');
    }
  };

  const handleCarryForwardAll = () => {
    const plans = data.productionPlans || [];
    if (!plans.length) {
      alert("No production plans available.");
      return;
    }

    const candidates = [...plans]
      .filter(p => !p.isDeleted && p.endDate && p.endTime)
      .sort((a, b) => {
        const dtA = parsePlanDateTime(a.endDate, a.endTime) || new Date(0);
        const dtB = parsePlanDateTime(b.endDate, b.endTime) || new Date(0);
        return dtB - dtA;
      });

    const anchor = candidates[0];
    if (!anchor) {
      alert("No completed or scheduled plan with end date/time found to use as anchor.");
      return;
    }

    const { nextPlans, shiftedCount } = performCarryForward(anchor, plans, data.deliveryChallans || []);
    if (shiftedCount > 0) {
      setData(prev => ({ ...prev, productionPlans: nextPlans }));
      alert(`Queue updated! Shifted ${shiftedCount} pending plan(s) based on ${anchor.batchNo || anchor.productName || 'latest plan'} (${formatDateAndTime(anchor.endDate, anchor.endTime)}).`);
    } else {
      alert("All pending plans are already scheduled after the latest completion date.");
    }
  };

  const productNicknames = Array.from(new Set(
    (data.parties || [])
      .flatMap((p) => p.products || [])
      .filter((prod) => !isEmptyDrumsLabel(prod?.name))
      .map((prod) => prod?.nickname)
      .filter(Boolean)
  ));

  // Newest *created* first — edits must not reshuffle the list
  const plansList = useMemo(() => {
    const list = (data.productionPlans || []).filter((p) => !p.isDeleted && !isEmptyDrumsPlan(p));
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
    () => plansList
      .map((p) => resolvePlan(p, data.materialReceipts, data.parties))
      .filter((p) => !isEmptyDrumsPlan(p)),
    [plansList, data.materialReceipts, data.parties]
  );
  const deliveryChallans = data.deliveryChallans || [];
  const partyOptions = useMemo(() => uniqueSortedOptions([
    ...resolvedPlans.map((p) => p.customer),
    ...(data.parties || []).map((p) => p.name)
  ]), [resolvedPlans, data.parties]);
  const productOptions = useMemo(() => uniqueSortedOptions([
    ...resolvedPlans.map((p) => p.productName),
    ...(data.parties || []).flatMap((p) => (p.products || []).map((prod) => prod.name))
  ].filter((name) => !isEmptyDrumsLabel(name))), [resolvedPlans, data.parties]);

  const isPlanPending = (p) => {
    if (isPlanDispatched(p, deliveryChallans)) return false;
    const s = normalizeStatus(p.status);
    return s !== 'Completed' && s !== 'Done' && s !== 'Cancel';
  };
  const isPlanDelayed = (p) => {
    if (String(p.delayReason || '').trim()) return true;
    return (p.delayHistory || []).some((row) => String(row?.reason || '').trim() || Number(row?.durationMinutes) > 0);
  };
  const delayRowsOf = (plan) => {
    if (Array.isArray(plan?.delayHistory) && plan.delayHistory.length) return plan.delayHistory;
    const reason = String(plan?.delayReason || '').trim();
    if (!reason) return [];
    return [{ id: `legacy-${plan.id}`, delayDate: '', delayTime: '', durationMinutes: 0, reason }];
  };
  const isInProgress = (p) => {
    if (isPlanDispatched(p, deliveryChallans)) return false;
    return normalizeStatus(p.status) === 'In Progress';
  };
  const isCompleted = (p) => {
    if (isPlanDispatched(p, deliveryChallans)) return true;
    const s = normalizeStatus(p.status);
    return s === 'Completed' || s === 'Done';
  };
  const isOnHold = (p) => {
    const s = normalizeStatus(p.status);
    return s === 'On Hold' || s === 'Cancel';
  };

  const pendingPlans = useMemo(
    () => resolvedPlans.filter((p) => !isCompleted(p)),
    [resolvedPlans, deliveryChallans]
  );
  const completedPlans = useMemo(
    () => resolvedPlans.filter((p) => isCompleted(p)),
    [resolvedPlans, deliveryChallans]
  );
  const tabPlans = statusTab === 'completed'
    ? completedPlans
    : statusTab === 'all'
      ? resolvedPlans
      : pendingPlans;

  const summary = useMemo(() => ({
    total: resolvedPlans.length,
    inProgress: resolvedPlans.filter(isInProgress).length,
    completed: completedPlans.length,
    onHold: resolvedPlans.filter(isOnHold).length,
    delayed: resolvedPlans.filter(isPlanDelayed).length
  }), [resolvedPlans, completedPlans]);

  const filteredPlans = useMemo(() => tabPlans.filter((p) => {
    if (filters.customer && (p.customer || '') !== filters.customer) return false;
    if (filters.product && (p.productName || '') !== filters.product) return false;
    if (filters.batchNo) {
      const q = filters.batchNo.trim().toLowerCase();
      if (!(p.batchNo || '').toLowerCase().includes(q)) return false;
    }
    if (filters.status) {
      if (filters.status === 'Delayed') {
        if (!isPlanDelayed(p)) return false;
      } else if (filters.status === 'Completed' || filters.status === 'Done') {
        if (!isCompleted(p)) return false;
      } else if (normalizeStatus(p.status) !== filters.status && p.status !== filters.status) {
        return false;
      }
    }
    if (filters.priority && (p.priorityLevel || '') !== filters.priority) return false;
    if (filters.dateFrom && p.startDate && p.startDate < filters.dateFrom) return false;
    if (filters.dateTo && p.startDate && p.startDate > filters.dateTo) return false;
    return true;
  }), [tabPlans, filters, deliveryChallans]);

  const totalPages = Math.max(1, Math.ceil(filteredPlans.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pagedPlans = filteredPlans.slice(pageStart, pageStart + PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [filters, statusTab]);

  const applySearch = () => setFilters({ ...draftFilters });
  const resetFilters = () => {
    const blank = {
      customer: '', product: '', batchNo: '', status: '', priority: '', dateFrom: '', dateTo: ''
    };
    setDraftFilters(blank);
    setFilters(blank);
    setPage(1);
  };

  const exportColumns = [
    { label: 'Customer Name', key: 'customer' },
    { label: 'Product Name', key: 'productName' },
    { label: 'Product Nickname', key: 'productNickName' },
    { label: 'PSD Req.', key: 'psdReq' },
    { label: 'PSD Note', key: 'psdNote' },
    { label: 'Batch Number', key: 'batchNo' },
    { label: 'Qty', key: 'qty' },
    { label: 'Processing Start', key: 'startDate' },
    { label: 'Complete Date', key: 'endDate' },
    { label: 'Processing Hours', key: 'hours' },
    { label: 'Delay Reason', key: 'delayReason' },
    { label: 'Supervisor Name', key: 'supervisor' },
    { label: 'Priority Level', key: 'priorityLevel' },
    { label: 'Special Notes', key: 'specialInstructions' },
    { label: 'Status', key: 'status' }
  ];

  const allColumnKeys = exportColumns.map(c => c.key);
  const effectiveVisibleColumns = userRole === 'Admin'
    ? allColumnKeys
    : (Array.isArray(staffVisibleColumns) && staffVisibleColumns.length ? staffVisibleColumns : ['customer', 'productName', 'productNickName', 'batchNo', 'qty', 'status']);

  const visibleExportColumns = exportColumns.filter(c => effectiveVisibleColumns.includes(c.key));

  const showCol = (key) => effectiveVisibleColumns.includes(key);
  const colCount = 2
    + (showCol('customer') ? 1 : 0)
    + (showCol('productName') ? 1 : 0)
    + (showCol('productNickName') ? 1 : 0)
    + (showCol('batchNo') ? 1 : 0)
    + (showCol('qty') ? 1 : 0)
    + (showCol('psdReq') ? 1 : 0)
    + (showCol('psdNote') ? 1 : 0)
    + (showCol('specialInstructions') ? 1 : 0)
    + (showCol('startDate') ? 1 : 0)
    + (showCol('endDate') ? 1 : 0)
    + (showCol('status') ? 1 : 0)
    + (showCol('priorityLevel') ? 1 : 0)
    + 1;

  const trunc = (text, n = 42) => {
    const t = String(text || '').trim();
    if (!t) return '—';
    return t.length > n ? `${t.slice(0, n)}…` : t;
  };

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Production Planning</h1>
          <p className="eway-header-sub">Schedule milling batches and track processing. Dispatched jobs leave this list automatically.</p>
        </div>
        <div className="eway-header-actions">
          <ExportButton
            data={filteredPlans.map((p) => ({
              ...p,
              startDate: formatDateAndTime(p.startDate, p.startTime) || p.startDate || '',
              endDate: formatDateAndTime(p.endDate, p.endTime) || p.endDate || ''
            }))}
            columns={visibleExportColumns}
            filename="Production_Plan"
            title="Production Plan Report"
          />
          {userRole === 'Admin' && (
            <button type="button" className="btn" onClick={handleCarryForwardAll} title="Shift all pending plans forward chronologically">
              <Clock size={15} /> Carry Forward Queue
            </button>
          )}
          {userRole === 'Admin' && (
            <button type="button" className="btn bpr-log-pill-btn" onClick={() => setIsColumnModalOpen(true)}>
              Configure Staff View
            </button>
          )}
          {userRole === 'Admin' && (
            <button type="button" className="btn bpr-create-pill-btn" onClick={handleOpenModal}>
              <Plus size={15} /> Add Plan Manually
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

      <div className="premium-card" style={{ marginBottom: '1rem', padding: '1rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem', alignItems: 'end' }}>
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
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Batch Number</label>
            <input className="input-field" placeholder="Batch no." value={draftFilters.batchNo} onChange={(e) => setDraftFilters((f) => ({ ...f, batchNo: e.target.value }))} />
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Status</label>
            <SearchableSelect className="input-field" value={draftFilters.status} onChange={(e) => setDraftFilters((f) => ({ ...f, status: e.target.value }))}>
              <option value="">All Status</option>
              <option value="Pending">Pending</option>
              <option value="In Progress">In Progress</option>
              <option value="Completed">Completed</option>
              <option value="On Hold">On Hold</option>
              <option value="Delayed">Delayed</option>
              <option value="Cancel">Cancel</option>
            </SearchableSelect>
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Priority</label>
            <SearchableSelect className="input-field" value={draftFilters.priority} onChange={(e) => setDraftFilters((f) => ({ ...f, priority: e.target.value }))}>
              <option value="">All</option>
              <option value="Normal">Normal</option>
              <option value="High">High</option>
              <option value="Urgent">Urgent</option>
              <option value="Super Urgent">Super Urgent</option>
            </SearchableSelect>
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>From Date</label>
            <DateField className="input-field" value={draftFilters.dateFrom} onChange={(e) => setDraftFilters((f) => ({ ...f, dateFrom: e.target.value }))} />
          </div>
          <div>
            <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>To Date</label>
            <DateField className="input-field" value={draftFilters.dateTo} onChange={(e) => setDraftFilters((f) => ({ ...f, dateTo: e.target.value }))} />
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={applySearch} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Search size={15} /> Search
            </button>
            <button type="button" className="btn" onClick={resetFilters} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <RotateCcw size={15} /> Reset
            </button>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <StatCard label="Total Batches" value={summary.total} icon={Layers} color="#7c3aed" bg="rgba(124, 58, 237, 0.12)" />
        <StatCard label="In Progress" value={summary.inProgress} icon={PlayCircle} color="#2563eb" bg="rgba(37, 99, 235, 0.12)" />
        <StatCard label="Completed" value={summary.completed} icon={CheckCircle2} color="#059669" bg="rgba(5, 150, 105, 0.12)" />
        <StatCard label="On Hold" value={summary.onHold} icon={PauseCircle} color="#ea580c" bg="rgba(234, 88, 12, 0.12)" />
        <StatCard label="Delayed" value={summary.delayed} icon={AlertTriangle} color="#dc2626" bg="rgba(220, 38, 38, 0.12)" />
      </div>

      <StatusTabBar
        value={statusTab}
        onChange={setStatusTab}
        allCount={resolvedPlans.length}
        pendingCount={pendingPlans.length}
        completedCount={completedPlans.length}
      />

      <div className="eway-table-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
          <h3 className="eway-table-title" style={{ margin: 0 }}>
            {statusTab === 'completed' ? 'Completed Plans' : statusTab === 'all' ? 'All Plans' : 'Pending Plans'}
          </h3>
        </div>
        <div className="eway-table-wrap">
          <table className="eway-table">
            <thead>
              <tr>
                <th style={{ width: 36 }} />
                <th>Sr.</th>
                {showCol('customer') && <th>Customer</th>}
                {showCol('productName') && <th>Product Name</th>}
                {showCol('productNickName') && <th>Product Nickname</th>}
                {showCol('batchNo') && <th>Batch Number</th>}
                {showCol('qty') && <th>Qty</th>}
                {showCol('psdReq') && <th>PSD Requirement</th>}
                {showCol('psdNote') && <th>PSD Note</th>}
                {showCol('specialInstructions') && <th>Special Notes</th>}
                {showCol('startDate') && <th>Processing Start</th>}
                {showCol('endDate') && <th>Completion Date</th>}
                {showCol('status') && <th>Status</th>}
                {showCol('priorityLevel') && <th>Priority</th>}
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pagedPlans.length === 0 ? (
                <tr>
                  <td colSpan={colCount} style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    {statusTab === 'completed'
                      ? 'No completed plans yet. Generate a Delivery Challan or mark a plan as Done / Completed to move it here.'
                      : 'No production plans match these filters.'}
                  </td>
                </tr>
              ) : pagedPlans.map((plan, idx) => {
                const open = expandedId === plan.id;
                const displayStatus = isPlanDispatched(plan, deliveryChallans)
                  ? 'Completed'
                  : (isPlanDelayed(plan) && !isCompleted(plan)
                    ? (normalizeStatus(plan.status) === 'Pending' ? 'Pending' : normalizeStatus(plan.status))
                    : normalizeStatus(plan.status));
                return (
                  <React.Fragment key={plan.id}>
                    <tr style={{ background: open ? 'rgba(155, 98, 196, 0.04)' : undefined }}>
                      <td>
                        <button
                          type="button"
                          onClick={() => setExpandedId(open ? null : plan.id)}
                          style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--accent-primary)', padding: 2 }}
                          title={open ? 'Hide details' : 'Show details'}
                        >
                          {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        </button>
                      </td>
                      <td>{pageStart + idx + 1}</td>
                      {showCol('customer') && <td style={{ fontWeight: 600 }}>{plan.customer || '—'}</td>}
                      {showCol('productName') && <td>{plan.productName || '—'}</td>}
                      {showCol('productNickName') && <td>{plan.productNickName || '—'}</td>}
                      {showCol('batchNo') && (
                        <td>
                          <button
                            type="button"
                            onClick={() => setViewPlan(plan)}
                            style={{ background: 'none', border: 'none', padding: 0, color: '#2563eb', fontWeight: 700, cursor: 'pointer' }}
                          >
                            {plan.batchNo || '—'}
                          </button>
                        </td>
                      )}
                      {showCol('qty') && <td>{plan.qty === '' || plan.qty == null ? '—' : formatQty(plan.qty)}</td>}
                      {showCol('psdReq') && <td>{plan.psdReq || '—'}</td>}
                      {showCol('psdNote') && <td title={plan.psdNote || ''}>{trunc(plan.psdNote)}</td>}
                      {showCol('specialInstructions') && <td title={plan.specialInstructions || ''}>{trunc(plan.specialInstructions)}</td>}
                      {showCol('startDate') && (
                        <td style={{ whiteSpace: 'nowrap', fontSize: '0.82rem' }}>
                          {plan.startDate ? formatDateAndTime(plan.startDate, plan.startTime) : '—'}
                        </td>
                      )}
                      {showCol('endDate') && (
                        <td style={{ whiteSpace: 'nowrap', fontSize: '0.82rem' }}>
                          {plan.endDate ? formatDateAndTime(plan.endDate, plan.endTime) : '—'}
                        </td>
                      )}
                      {showCol('status') && (
                        <td>
                          <span style={{
                            display: 'inline-block',
                            padding: '0.2rem 0.65rem',
                            borderRadius: 999,
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            ...statusPillStyle(displayStatus)
                          }}>
                            {displayStatus}
                          </span>
                          {isPlanDelayed(plan) && (
                            <span style={{
                              display: 'inline-block',
                              marginLeft: 6,
                              padding: '0.15rem 0.45rem',
                              borderRadius: 999,
                              fontSize: '0.68rem',
                              fontWeight: 700,
                              background: 'rgba(220, 38, 38, 0.12)',
                              color: '#dc2626'
                            }}>
                              Delayed
                            </span>
                          )}
                        </td>
                      )}
                      {showCol('priorityLevel') && (
                        <td>
                          {plan.priorityLevel ? (
                            <span style={{
                              display: 'inline-block',
                              padding: '0.2rem 0.65rem',
                              borderRadius: 999,
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              ...priorityPillStyle(plan.priorityLevel)
                            }}>
                              {plan.priorityLevel}
                            </span>
                          ) : '—'}
                        </td>
                      )}
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 72 }}>
                          <button type="button" className="btn" style={{ padding: '0.2rem 0.45rem', fontSize: '0.72rem', display: 'inline-flex', alignItems: 'center', gap: 4 }} onClick={() => setViewPlan(plan)}>
                            <Eye size={12} /> View
                          </button>
                          {userRole === 'Admin' && (
                            <button type="button" className="btn" style={{ padding: '0.2rem 0.45rem', fontSize: '0.72rem', display: 'inline-flex', alignItems: 'center', gap: 4 }} onClick={() => handleEdit(plan)}>
                              <Edit2 size={12} /> Edit
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={colCount} style={{ background: 'rgba(155, 98, 196, 0.06)', padding: '0.85rem 1rem' }}>
                          <div style={{ fontWeight: 700, color: '#5b1c85', marginBottom: '0.55rem', fontSize: '0.82rem' }}>Additional Details</div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem 1.25rem', fontSize: '0.82rem' }}>
                            <div><span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>PSD Requirement: </span>{plan.psdReq || '—'}</div>
                            <div><span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>PSD Note: </span>{plan.psdNote || '—'}</div>
                            <div><span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Special Notes: </span>{plan.specialInstructions || '—'}</div>
                            {plan.delayReason?.trim() && (
                              <div><span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Delay Reason: </span>{plan.delayReason}</div>
                            )}
                            {plan.supervisor && (
                              <div><span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Supervisor: </span>{plan.supervisor}</div>
                            )}
                            {plan.hours && (
                              <div><span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Hours: </span>{plan.hours}</div>
                            )}
                            {delayRowsOf(plan).length > 0 && (
                              <div style={{ gridColumn: '1 / -1' }}>
                                <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Delay History: </span>
                                {delayRowsOf(plan).map((row) => (
                                  <div key={row.id} style={{ marginTop: 4 }}>
                                    {(row.delayDate || row.delayTime) ? `${formatDateAndTime(row.delayDate, row.delayTime) || '—'} · ` : ''}
                                    {Number(row.durationMinutes) > 0 ? `${formatDelayDurationLabel(row.durationMinutes)} · ` : ''}
                                    {row.reason || '—'}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                          {userRole === 'Admin' && isPlanPending(plan) && plan.delayReason?.trim() && (
                            <button type="button" className="btn" style={{ marginTop: '0.75rem', padding: '0.3rem 0.65rem', fontSize: '0.75rem' }} onClick={() => handleCarryForwardForPlan(plan)}>
                              <Clock size={12} /> Carry Forward Queue
                            </button>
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
            {filteredPlans.length === 0
              ? 'Showing 0 records'
              : `Showing ${pageStart + 1} to ${Math.min(pageStart + PAGE_SIZE, filteredPlans.length)} of ${filteredPlans.length} records`}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn" disabled={safePage <= 1} onClick={() => setPage(1)} style={{ padding: '0.3rem 0.55rem', fontSize: '0.75rem' }}>First</button>
            <button type="button" className="btn" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} style={{ padding: '0.3rem 0.55rem', fontSize: '0.75rem' }}>Prev</button>
            <span style={{ padding: '0.3rem 0.7rem', borderRadius: 6, background: '#5b1c85', color: '#fff', fontSize: '0.75rem', fontWeight: 700 }}>{safePage}</span>
            <button type="button" className="btn" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} style={{ padding: '0.3rem 0.55rem', fontSize: '0.75rem' }}>Next</button>
            <button type="button" className="btn" disabled={safePage >= totalPages} onClick={() => setPage(totalPages)} style={{ padding: '0.3rem 0.55rem', fontSize: '0.75rem' }}>Last</button>
          </div>
        </div>
      </div>

      {viewPlan && (
        <div className="page-form-overlay" onClick={() => setViewPlan(null)}>
          <div className="premium-card" style={{ width: 560, maxWidth: '95%', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginTop: 0 }}>Plan Details — {viewPlan.batchNo || viewPlan.productName || 'Batch'}</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem 1rem', fontSize: '0.88rem' }}>
              <div><strong>Customer</strong><div>{viewPlan.customer || '—'}</div></div>
              <div><strong>Product</strong><div>{viewPlan.productName || '—'}</div></div>
              <div><strong>Nickname</strong><div>{viewPlan.productNickName || '—'}</div></div>
              <div><strong>Qty</strong><div>{viewPlan.qty === '' || viewPlan.qty == null ? '—' : formatQty(viewPlan.qty)}</div></div>
              <div><strong>Status</strong><div>{isPlanDispatched(viewPlan, deliveryChallans) ? 'Completed' : normalizeStatus(viewPlan.status)}</div></div>
              <div><strong>Priority</strong><div>{viewPlan.priorityLevel || '—'}</div></div>
              <div style={{ gridColumn: 'span 2' }}><strong>PSD Requirement</strong><div>{viewPlan.psdReq || '—'}</div></div>
              <div style={{ gridColumn: 'span 2' }}><strong>PSD Note</strong><div>{viewPlan.psdNote || '—'}</div></div>
              <div style={{ gridColumn: 'span 2' }}><strong>Special Notes</strong><div>{viewPlan.specialInstructions || '—'}</div></div>
              <div><strong>Processing Start</strong><div>{viewPlan.startDate ? formatDateAndTime(viewPlan.startDate, viewPlan.startTime) : '—'}</div></div>
              <div><strong>Completion</strong><div>{viewPlan.endDate ? formatDateAndTime(viewPlan.endDate, viewPlan.endTime) : '—'}</div></div>
              <div><strong>Total Processing Hours</strong><div>{viewPlan.hours || '—'}</div></div>
              {delayRowsOf(viewPlan).length > 0 && (
                <div style={{ gridColumn: 'span 2' }}>
                  <strong>Delay History</strong>
                  <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {delayRowsOf(viewPlan).map((row) => (
                      <div key={row.id} style={{ padding: '0.4rem 0.55rem', borderRadius: 8, background: 'rgba(155, 98, 196, 0.06)', border: '1px solid var(--border-color)' }}>
                        {(row.delayDate || row.delayTime) ? <div>{formatDateAndTime(row.delayDate, row.delayTime) || '—'}</div> : null}
                        {Number(row.durationMinutes) > 0 ? <div style={{ color: '#5b1c85', fontWeight: 700 }}>{formatDelayDurationLabel(row.durationMinutes)}</div> : null}
                        {row.reason ? <div>{row.reason}</div> : null}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.25rem' }}>
              <button type="button" className="btn" onClick={() => setViewPlan(null)}>Close</button>
              {userRole === 'Admin' && (
                <button type="button" className="btn btn-primary" onClick={() => { setViewPlan(null); handleEdit(viewPlan); }}>Edit</button>
              )}
            </div>
          </div>
        </div>
      )}

      {isColumnModalOpen && userRole === 'Admin' && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: '700px', maxWidth: '95%', maxHeight: '90vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '1rem' }}>Staff Visible Columns (Boss Control)</h2>
            <p style={{ color: 'var(--text-muted)', marginTop: 0 }}>Staff members can view only selected columns. Admin always sees all columns.</p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginTop: '1rem' }}>
              {exportColumns.map(col => {
                const checked = Array.isArray(staffVisibleColumns)
                  ? staffVisibleColumns.includes(col.key)
                  : false;
                return (
                  <label key={col.key} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem', border: '1px solid rgba(255,255,255,0.06)', borderRadius: '8px', background: 'var(--glass-bg)', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = new Set(Array.isArray(staffVisibleColumns) ? staffVisibleColumns : []);
                        if (e.target.checked) next.add(col.key);
                        else next.delete(col.key);
                        setData(prev => ({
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
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '1.5rem', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '1rem' }}>
              <button className="btn" onClick={() => setIsColumnModalOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="erp-form-shell">
            <div className="erp-form-topbar">
              <div className="erp-form-topbar-left">
                <button type="button" className="erp-back-btn" onClick={() => { setDraftId(null); setIsModalOpen(false); setIsEditing(null); }}>
                  <ArrowLeft size={14} /> Back
                </button>
                <h2 className="erp-form-title">{isEditing ? 'Modify Plan Entry' : 'Schedule New Batch'}</h2>
              </div>
              {formData.batchNo && (
                <div className="erp-doc-badge">
                  <span>Batch No. :</span>
                  <span className="erp-doc-value">{formData.batchNo}</span>
                </div>
              )}
            </div>
            <form onSubmit={handleSubmit}>
              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <Layers size={14} /> 1. Party, Product &amp; Schedule Details
                  </span>
                </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.85rem' }}>
                <div>
                  <label>Select Party</label>
                  <SearchableSelect className="input-field" value={formData.partyId || ''} onChange={handlePartySelect}>
                    <option value="">-- Select Party --</option>
                    {(data.parties || []).filter(p => p.type === 'Customer').map(p => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </SearchableSelect>
                </div>
                <div>
                  <label>Customer</label>
                  <input type="text" className="input-field" value={formData.customer} onChange={e => setFormData({...formData, customer: e.target.value})} />
                </div>
                <div>
                  <label>Product Name</label>
                  {(() => {
                    const party = data.parties.find(p => p.id === formData.partyId);
                    const products = (party?.products || []).filter((p) => !isEmptyDrumsLabel(p?.name));
                    return products.length > 0 ? (
                      <SearchableSelect className="input-field" value={formData.productName} onChange={handleProductSelect}>
                        <option value="">-- Select Product --</option>
                        {products.map((p, idx) => (
                          <option key={idx} value={p.name}>{p.name}{p.nickname ? ` (${p.nickname})` : ''}</option>
                        ))}
                      </SearchableSelect>
                    ) : (
                      <input type="text" className="input-field" value={formData.productName} onChange={e => setFormData({...formData, productName: e.target.value})} />
                    );
                  })()}
                </div>
                <div>
                  <label>Product Nickname</label>
                  <input type="text" className="input-field" value={formData.productNickName} onChange={e => handleNicknameChange(e.target.value)} list="nicknames" />
                  <datalist id="nicknames">
                    {productNicknames.map((nick, idx) => <option key={idx} value={nick} />)}
                  </datalist>
                </div>
                <div>
                  <label>Batch No</label>
                  <input type="text" className="input-field" value={formData.batchNo} onChange={e => setFormData({...formData, batchNo: e.target.value})} />
                </div>
                <div>
                  <label>Quantity (Kg)</label>
                  <QtyDecimalInput allowEmpty value={formData.qty} onChange={(qty) => setFormData({ ...formData, qty })} />
                </div>
                <div>
                  <label>Priority Level</label>
                  <SearchableSelect className="input-field" value={formData.priorityLevel} onChange={e => setFormData({...formData, priorityLevel: e.target.value})}>
                    <option value="">-- Select --</option>
                    <option value="Normal">Normal</option>
                    <option value="High">High</option>
                    <option value="Urgent">Urgent</option>
                    <option value="Super Urgent">Super Urgent</option>
                  </SearchableSelect>
                </div>
                <div style={{ gridColumn: 'span 3' }}>
                  <label>PSD Note / Material Requirement</label>
                  <input type="text" className="input-field" value={formData.psdNote} onChange={e => setFormData({...formData, psdNote: e.target.value})} />
                </div>
                <div style={{ gridColumn: 'span 3' }}>
                  <label>PSD Requirement</label>
                  <input type="text" className="input-field" value={formData.psdReq || ''} onChange={e => setFormData({ ...formData, psdReq: e.target.value })} />
                </div>
                <div style={{ gridColumn: 'span 3' }}>
                  <label>Special Instructions</label>
                  <input type="text" className="input-field" value={formData.specialInstructions} onChange={e => setFormData({...formData, specialInstructions: e.target.value})} />
                </div>
                <div>
                  <label>Supervisor</label>
                  <SearchableSelect className="input-field" value={formData.supervisor} onChange={e => setFormData({...formData, supervisor: e.target.value})}>
                    <option value="">-- Select --</option>
                    <option value="Supervisor 1">Supervisor 1</option>
                    <option value="Supervisor 2">Supervisor 2</option>
                  </SearchableSelect>
                </div>
                <div>
                  <label>Delay Date</label>
                  <DateField className="input-field" value={formData.delayDate || ''} onChange={e => setFormData({ ...formData, delayDate: e.target.value })} />
                </div>
                <div>
                  <label>Delay Time</label>
                  <TimeField className="input-field" value={formData.delayTime || ''} onChange={e => setFormData({ ...formData, delayTime: e.target.value })} />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.3rem' }}>
                    <label style={{ margin: 0 }}>Delay Reason (If Any)</label>
                    {(formData.delayReason?.trim() || (formData.delayHistory || []).length > 0) && (
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#ef4444', background: 'rgba(239, 68, 68, 0.15)', padding: '0.1rem 0.4rem', borderRadius: '4px' }}>
                        ⚠️ Delay Reason Updated
                      </span>
                    )}
                  </div>
                  <input type="text" className="input-field" value={formData.delayReason} onChange={e => setFormData({...formData, delayReason: e.target.value})} placeholder="Machine breakdown, power failure, material shortage..." />
                </div>
                <div>
                  <label>Delay Duration</label>
                  <div style={{ display: 'flex', gap: '0.4rem' }}>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      className="input-field"
                      placeholder="Hours"
                      value={formData.delayHours}
                      onChange={e => setFormData({ ...formData, delayHours: e.target.value })}
                      title="Delay hours"
                    />
                    <input
                      type="number"
                      min="0"
                      max="59"
                      step="1"
                      className="input-field"
                      placeholder="Min"
                      value={formData.delayMinutes}
                      onChange={e => setFormData({ ...formData, delayMinutes: e.target.value })}
                      title="Delay minutes"
                    />
                  </div>
                </div>

                {(formData.delayHistory || []).length > 0 && (
                  <div style={{ gridColumn: 'span 3', background: 'rgba(155, 98, 196, 0.04)', padding: '0.75rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem' }}>
                      <label style={{ margin: 0, color: '#5b1c85' }}>Delay History</label>
                      <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#5b1c85' }}>
                        Total {formatDelayDurationLabel(totalDelayMinutes(formData.delayHistory))}
                      </span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                      {(formData.delayHistory || []).map((row) => (
                        <div key={row.id} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 72px 72px 1.3fr 32px', gap: '0.35rem', alignItems: 'center' }}>
                          <DateField className="input-field" value={row.delayDate || ''} onChange={(e) => patchDelayRow(row.id, { delayDate: e.target.value })} />
                          <TimeField className="input-field" value={row.delayTime || ''} onChange={(e) => patchDelayRow(row.id, { delayTime: e.target.value })} />
                          <input type="number" min="0" step="1" className="input-field" title="Hours" value={row.hours} onChange={(e) => patchDelayRow(row.id, { hours: e.target.value })} />
                          <input type="number" min="0" max="59" step="1" className="input-field" title="Minutes" value={row.minutes} onChange={(e) => patchDelayRow(row.id, { minutes: e.target.value })} />
                          <input type="text" className="input-field" placeholder="Reason" value={row.reason || ''} onChange={(e) => patchDelayRow(row.id, { reason: e.target.value })} />
                          <button type="button" className="btn" title="Remove this delay record" style={{ padding: '0.25rem', color: '#ef4444', background: 'transparent' }} onClick={() => removeDelayRow(row.id)}>
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div>
                  <label>Processing Start Date</label>
                  <DateField className="input-field" value={formData.startDate} onChange={e => setFormData({...formData, startDate: e.target.value})} />
                </div>
                <div>
                  <label>Processing Start Time</label>
                  <TimeField className="input-field" value={formData.startTime} onChange={e => setFormData({...formData, startTime: e.target.value})} />
                </div>
                <div>
                  <label>Planning Status</label>
                  <SearchableSelect className="input-field" value={formData.status} onChange={e => setFormData({...formData, status: e.target.value})}>
                    <option value="">-- Select --</option>
                    <option value="Pending">Pending</option>
                    <option value="In Progress">In Progress</option>
                    <option value="On Hold">On Hold</option>
                    <option value="Done">Done / Completed</option>
                    <option value="Cancel">Cancel</option>
                  </SearchableSelect>
                </div>

                <div>
                  <label>Complete Date</label>
                  <DateField className="input-field" value={formData.endDate} onChange={e => setFormData({...formData, endDate: e.target.value})} />
                </div>
                <div>
                  <label>Complete Time</label>
                  <TimeField className="input-field" value={formData.endTime} onChange={e => setFormData({...formData, endTime: e.target.value})} />
                </div>
                <div>
                  <label>Total Processing Hours</label>
                  <input type="text" className="input-field" value={formData.hours || ''} readOnly placeholder="Auto-calculated" style={{ fontWeight: 600, color: 'var(--accent-primary)', background: 'var(--glass-bg)' }} />
                </div>

                <div style={{ gridColumn: 'span 3', background: 'rgba(155, 98, 196, 0.04)', padding: '0.75rem', borderRadius: '8px', border: '1px solid var(--border-color)', marginTop: '0.5rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', margin: 0, fontWeight: 600, fontSize: '0.85rem' }}>
                    <input
                      type="checkbox"
                      checked={isEditing ? false : autoCarryForward}
                      disabled={Boolean(isEditing)}
                      onChange={e => setAutoCarryForward(e.target.checked)}
                    />
                    <span>
                      {isEditing
                        ? 'This plan is edited by hand, so the next saved plan is not delayed automatically'
                        : 'A new plan is delayed to start after the previous fresh plan. After you edit a plan by hand, the next saved plan is not delayed'}
                    </span>
                  </label>
                </div>
              </div>
              </div>
              <div className="erp-form-actions">
                <button type="button" className="btn" onClick={() => { setDraftId(null); setIsModalOpen(false); setIsEditing(null); }}>Cancel</button>
                <SaveDraftButton
                  module="productionPlans"
                  title={formData.customer || formData.productName || 'Production Plan'}
                  payload={formData}
                  draftId={draftId}
                  sourceId={isEditing || ''}
                  onSaved={() => { setIsModalOpen(false); }}
                />
                <button type="submit" className="btn erp-primary-btn">{isEditing ? 'Save Changes' : 'Confirm Plan'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default ProductionPlanning;

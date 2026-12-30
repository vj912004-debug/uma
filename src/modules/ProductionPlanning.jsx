import { formatDateAndTime } from '../utils/dateUtils';
import { formatQty } from '../utils/numberFormat';
import { useIsStaff } from '../hooks/useIsStaff';
import QtyDecimalInput from '../components/QtyDecimalInput';
import React, { useState, useEffect, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import {
  ArrowLeft, ArrowRight, Plus, Edit2, Trash2, Clock, Search, RotateCcw, Eye, Layers,
  PlayCircle, CheckCircle2, PauseCircle, AlertTriangle, ChevronDown, ChevronUp,
  Calendar, CalendarPlus, Package, Truck, Cog, Copy, Play, BarChart3, ListFilter, X,
  Printer, Check, FileText, Hourglass
} from 'lucide-react';
import ExportButton from '../components/ExportButton';
import SearchableSelect from '../components/SearchableSelect';
import { uniqueSortedOptions } from '../components/ListFilterBar';
import DateField from '../components/DateField';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import TimeField from '../components/TimeField';
import { formatVendorCode, getFinancialYear } from '../utils/numbering';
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
import { docCoversProduct, isEmptyDrumsBatch, isEmptyDrumsLabel } from '../utils/receiptProducts';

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

const docMatchesPlan = (doc, plan) => {
  if (!doc || doc.isDeleted || !plan) return false;
  if (plan.receiptId && doc.receiptId && String(doc.receiptId) === String(plan.receiptId)) {
    const planProd = String(plan.productName || '').trim();
    if (!planProd) return true;
    if (!doc.productName && !(doc.productSummaries || []).length && !(doc.selectedProducts || []).length) return true;
    return docCoversProduct(doc, planProd);
  }
  return false;
};

const getPlanningStage = (plan, deliveryChallans = [], docs = null) => {
  const s = normalizeStatus(plan?.status);
  if (docs) {
    const hasTI = (docs.invoices || []).some(
      (inv) => !inv.isDeleted && (inv.type === 'Tax Invoice' || String(inv.invoiceNo || '').includes('/IN/')) && docMatchesPlan(inv, plan)
    );
    if (hasTI) return 'Completed';
  }
  if (isPlanDispatched(plan, deliveryChallans)) return 'Ready for Dispatch';
  if (docs) {
    if ((docs.packingLists || []).some((pl) => docMatchesPlan(pl, plan))) return 'Under Packing';
    if ((docs.bprs || []).some((b) => docMatchesPlan(b, plan)) || (docs.psds || []).some((p) => docMatchesPlan(p, plan))) {
      return s === 'On Hold' || s === 'Cancel' ? 'On Hold' : 'In Processing';
    }
  }
  if (s === 'Completed') return 'Completed';
  if (s === 'Ready for Dispatch' || s === 'Dispatch') return 'Ready for Dispatch';
  if (s === 'Under Packing' || s === 'Packing') return 'Under Packing';
  if (s === 'In Progress' || s === 'In Processing' || s === 'Processing') return 'In Processing';
  if (s === 'On Hold' || s === 'Cancel') return 'On Hold';
  return 'Planning';
};

const stageBadgeClass = (stage) => {
  if (stage === 'Completed' || stage === 'Ready for Dispatch') return 'st-dispatch';
  if (stage === 'Under Packing') return 'st-packing';
  if (stage === 'In Processing') return 'st-processing';
  if (stage === 'On Hold') return 'st-hold';
  return 'st-planning';
};

const priorityBadgeClass = (priority) => {
  const p = String(priority || '').trim();
  if (p === 'Super Urgent' || p === 'Urgent') return 'prio-urgent';
  if (p === 'High') return 'prio-high';
  if (p === 'Normal') return 'prio-normal';
  if (p === 'Low') return 'prio-low';
  return 'prio-none';
};

const getPlanFYCode = (plan) => {
  const raw = plan?.startDate || plan?.createdAt;
  const d = raw ? new Date(raw) : new Date();
  return getFinancialYear(Number.isNaN(d.getTime()) ? new Date() : d);
};

const getPlanFYLabel = (plan) => `FY ${getPlanFYCode(plan).replace('-', ' - ')}`;

const getPlanDisplayNo = (plan, index) => {
  if (plan?.planNo) return plan.planNo;
  const fy = getPlanFYCode(plan);
  const seq = String(Math.max(1, index + 1)).padStart(4, '0');
  return `PP/${fy}/${seq}`;
};

const getPendingDays = (plan) => {
  const raw = plan?.holdSince || plan?.startDate || plan?.createdAt;
  if (!raw) return 0;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return 0;
  const diff = Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
  return diff > 0 ? diff : 0;
};

const formatDisplayDate = (dateStr) => {
  const norm = normalizePlanDate(dateStr);
  if (!norm) return '—';
  const [y, m, d] = norm.split('-');
  if (!y || !m || !d) return norm;
  return `${d}-${m}-${y}`;
};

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
        psdMethod: batch.psdMethod || prodConfig?.psdMethodDefault || '',
        psdNote: prodConfig?.psdNote || '',
        specialNote: prodConfig?.specialNote || receipt.specialNote || '',
        batchNo: batch.batchNo || '',
        qty: batch.qty ?? '',
        priorityLevel: '',
        specialInstructions: prodConfig?.specialNote || receipt.specialNote || receipt.remarks || '',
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
    psdMethod: plan.psdMethod || '',
    psdNote: plan.psdNote || '',
    specialInstructions: plan.specialInstructions || plan.specialNote || ''
  };

  if (plan.receiptId) {
    const mr = materialReceipts.find(r => r.id === plan.receiptId);
    if (mr) {
      resolved.customer = resolved.customer || mr.partyName || '';
      resolved.productName = resolved.productName || mr.productName || '';
      resolved.productNickName = resolved.productNickName || mr.nickName || '';
      resolved.specialInstructions = resolved.specialInstructions || mr.specialNote || '';

      const batchIdx = plan.id?.includes('_batch_') ? parseInt(plan.id.split('_batch_')[1], 10) : -1;
      const batch = !isNaN(batchIdx) && mr.batches?.[batchIdx]
        ? mr.batches[batchIdx]
        : (mr.batches || []).find(b => b.batchNo && b.batchNo === plan.batchNo) || mr.batches?.[0];

      if (batch) {
        resolved.batchNo = resolved.batchNo || batch.batchNo || '';
        resolved.psdReq = resolved.psdReq || batch.psdReq || '';
        resolved.psdMethod = resolved.psdMethod || batch.psdMethod || '';
        if (!resolved.qty && batch.qty) resolved.qty = batch.qty;
      }

      if (!resolved.specialInstructions || !resolved.psdNote || !resolved.psdMethod) {
        const mrParty = parties.find(p => p.id === mr.partyId || p.name === (resolved.customer || mr.partyName));
        const normName = String(resolved.productName || '').trim().toLowerCase();
        const normMicron = String(resolved.psdReq || '').trim().toLowerCase();
        const partyProds = mrParty?.products || [];
        const prodCfg = (normMicron && partyProds.find(p => String(p.name || '').trim().toLowerCase() === normName && String(p.psdReq || '').trim().toLowerCase() === normMicron))
          || partyProds.find(p => String(p.name || '').trim().toLowerCase() === normName);
        if (prodCfg) {
          resolved.psdMethod = resolved.psdMethod || prodCfg.psdMethodDefault || '';
          resolved.psdNote = resolved.psdNote || prodCfg.psdNote || '';
          resolved.specialInstructions = resolved.specialInstructions || prodCfg.specialNote || '';
        }
      }
      if (!resolved.specialInstructions && mr.remarks) {
        resolved.specialInstructions = mr.remarks;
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
        resolved.psdMethod = resolved.psdMethod || prod.psdMethodDefault || '';
        resolved.psdNote = resolved.psdNote || prod.psdNote || '';
        resolved.specialInstructions = resolved.specialInstructions || prod.specialNote || '';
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
    fy: '',
    customer: '',
    product: '',
    batchNo: '',
    status: '',
    priority: '',
    dateFrom: '',
    dateTo: '',
    search: ''
  });
  const [filters, setFilters] = useState(draftFilters);
  const [isColumnModalOpen, setIsColumnModalOpen] = useState(false);
  const [autoCarryForward, setAutoCarryForward] = useState(true);
  const [statusTab, setStatusTab] = useState('all');
  const [holdSectionTab, setHoldSectionTab] = useState('both');
  const [showPendingModal, setShowPendingModal] = useState(false);
  const [showModifyModal, setShowModifyModal] = useState(false);
  const [showCalendarModal, setShowCalendarModal] = useState(false);
  const [showReportsModal, setShowReportsModal] = useState(false);
  const [editingDelayId, setEditingDelayId] = useState(null);

  const handleAddDelayToLog = () => {
    const draftMinutes = delayDurationMinutes(formData.delayHours, formData.delayMinutes);
    const draftReason = String(formData.delayReason || '').trim();
    const draftDate = normalizePlanDate(formData.delayDate);
    const draftTime = normalizePlanTime(formData.delayTime);
    const draftEndDate = normalizePlanDate(formData.delayEndDate);
    const draftEndTime = normalizePlanTime(formData.delayEndTime);
    if (!draftMinutes && !draftReason && !draftDate && !draftTime && !draftEndDate && !draftEndTime) {
      alert('Please enter a Delay Date, Reason, or Duration before adding to log.');
      return;
    }
    const hours = Math.max(0, parseInt(formData.delayHours, 10) || 0);
    let minutes = parseInt(formData.delayMinutes, 10);
    if (!Number.isFinite(minutes) || minutes < 0) minutes = 0;
    if (minutes > 59) minutes = 59;
    const newRow = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      delayDate: draftDate,
      delayTime: draftTime,
      delayEndDate: draftEndDate,
      delayEndTime: draftEndTime,
      hours,
      minutes,
      durationMinutes: draftMinutes,
      reason: draftReason,
      addedBy: data.settings?.userName || userRole || 'Admin',
      createdAt: new Date().toISOString()
    };
    setFormData((prev) => ({
      ...prev,
      delayHistory: [...(prev.delayHistory || []), newRow],
      delayDate: '',
      delayTime: '',
      delayEndDate: '',
      delayEndTime: '',
      delayHours: '',
      delayMinutes: '',
      delayReason: ''
    }));
  };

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
    delayEndDate: '',
    delayEndTime: '',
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

  useEffect(() => {
    const dStart = normalizePlanDate(formData.delayDate);
    const dEnd = normalizePlanDate(formData.delayEndDate);
    const tStart = normalizePlanTime(formData.delayTime);
    const tEnd = normalizePlanTime(formData.delayEndTime);
    if (!dStart || !tStart || !dEnd || !tEnd) return;
    const dtStart = parsePlanDateTime(dStart, tStart);
    const dtEnd = parsePlanDateTime(dEnd, tEnd);
    if (!dtStart || !dtEnd) return;
    const totalMins = Math.max(0, Math.round((dtEnd - dtStart) / 60000));
    const h = String(Math.floor(totalMins / 60));
    const m = String(totalMins % 60);
    setFormData(prev => (
      prev.delayHours === h && prev.delayMinutes === m
        ? prev
        : { ...prev, delayHours: h, delayMinutes: m }
    ));
  }, [formData.delayDate, formData.delayTime, formData.delayEndDate, formData.delayEndTime]);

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
        psdNote: prodConfig.psdNote || prev.psdNote,
        specialInstructions: prodConfig.specialNote || prev.specialInstructions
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
            psdNote: prod.psdNote || next.psdNote,
            specialInstructions: prod.specialNote || next.specialInstructions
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
      const draftEndDate = normalizePlanDate(formData.delayEndDate);
      const draftEndTime = normalizePlanTime(formData.delayEndTime);
      let history = normalizeDelayHistory({ delayHistory: formData.delayHistory, delayReason: '' });
      const hasNewDelay = draftMinutes > 0 || Boolean(draftReason) || Boolean(draftDate) || Boolean(draftTime) || Boolean(draftEndDate) || Boolean(draftEndTime);
      if (hasNewDelay) {
        const hours = Math.max(0, parseInt(formData.delayHours, 10) || 0);
        let minutes = parseInt(formData.delayMinutes, 10);
        if (!Number.isFinite(minutes) || minutes < 0) minutes = 0;
        if (minutes > 59) minutes = 59;
        history = [...history, {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          delayDate: draftDate,
          delayTime: draftTime,
          delayEndDate: draftEndDate,
          delayEndTime: draftEndTime,
          hours,
          minutes,
          durationMinutes: draftMinutes,
          reason: draftReason,
          addedBy: data.settings?.userName || userRole || 'Admin',
          createdAt: new Date().toISOString()
        }];
      }
      const latestReason = [...history].reverse().find((row) => String(row.reason || '').trim())?.reason || '';
      const rest = { ...formData };
      ['delayHours', 'delayMinutes', 'delayDate', 'delayTime', 'delayEndDate', 'delayEndTime', 'delayReason', 'delayHistory'].forEach((key) => {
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
        const batchKey = String(savedPlan.batchNo || '').trim().toLowerCase();
        const cleanedPlans = allPlans.filter((p) => {
          if (p.isDeleted) return true;
          if (!String(p.id || '').includes('_batch_')) return true;
          const sameBatch = batchKey && String(p.batchNo || '').trim().toLowerCase() === batchKey;
          const sameReceipt = savedPlan.receiptId && String(p.receiptId || '') === String(savedPlan.receiptId);
          if (sameBatch && (sameReceipt || String(p.customer || '').trim().toLowerCase() === String(savedPlan.customer || '').trim().toLowerCase())) {
            if (isUnscheduledStub(p)) return false;
          }
          return true;
        });
        allPlans = [...cleanedPlans, savedPlan];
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

  const isUnscheduledStub = (p) => (
    String(p?.id || '').includes('_batch_')
    && !String(p?.status || '').trim()
    && !String(p?.priorityLevel || '').trim()
    && !String(p?.supervisor || '').trim()
    && !p?.manualSchedule
  );

  // Newest *created* first — edits must not reshuffle the list
  const plansList = useMemo(() => {
    const list = (data.productionPlans || []).filter((p) => !p.isDeleted && !isEmptyDrumsPlan(p) && !isUnscheduledStub(p));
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
  const isCompleted = (p) => {
    const st = getPlanningStage(p, deliveryChallans, data);
    return st === 'Completed' || st === 'Ready for Dispatch';
  };
  const isOnHold = (p) => getPlanningStage(p, deliveryChallans, data) === 'On Hold';
  const isLongPending = (p) => !isCompleted(p) && getPendingDays(p) > 90;

  const unplannedReceiptBatches = useMemo(() => {
    const receipts = (data.materialReceipts || []).filter((mr) => !mr.isDeleted);
    const plannedKeys = new Set();
    resolvedPlans.forEach((p) => {
      if (p.id) plannedKeys.add(String(p.id));
      if (p.receiptId && p.batchNo) plannedKeys.add(`${p.receiptId}::${String(p.batchNo).trim().toLowerCase()}`);
    });
    const list = [];
    receipts.forEach((mr) => {
      const built = buildPlansFromReceipt(mr, data.parties || []);
      built.forEach((item) => {
        const keyByBatch = item.receiptId && item.batchNo
          ? `${item.receiptId}::${String(item.batchNo).trim().toLowerCase()}`
          : '';
        if (!plannedKeys.has(String(item.id)) && (!keyByBatch || !plannedKeys.has(keyByBatch))) {
          list.push({
            ...item,
            receiptDate: mr.receiptDate || mr.date || mr.createdAt || '',
            receiptNo: mr.mrNo || mr.receiptNo || ''
          });
        }
      });
    });
    return list;
  }, [data.materialReceipts, data.parties, resolvedPlans]);

  const stageBuckets = useMemo(() => {
    const planning = [];
    const processing = [];
    const packing = [];
    const dispatch = [];
    const onHold = [];
    const longPending = [];
    resolvedPlans.forEach((p) => {
      const st = getPlanningStage(p, deliveryChallans, data);
      if (st === 'Planning') planning.push(p);
      else if (st === 'In Processing') processing.push(p);
      else if (st === 'Under Packing') packing.push(p);
      else if (st === 'Ready for Dispatch' || st === 'Completed') dispatch.push(p);
      else if (st === 'On Hold') onHold.push(p);
      if (!isCompleted(p) && getPendingDays(p) > 90) longPending.push(p);
    });
    return { planning, processing, packing, dispatch, onHold, longPending };
  }, [resolvedPlans, deliveryChallans, data]);

  const tabPlans = useMemo(() => {
    if (statusTab === 'planning') return stageBuckets.planning;
    if (statusTab === 'processing') return stageBuckets.processing;
    if (statusTab === 'packing') return stageBuckets.packing;
    if (statusTab === 'dispatch') return stageBuckets.dispatch;
    if (statusTab === 'onHold') return stageBuckets.onHold;
    if (statusTab === 'longPending') return stageBuckets.longPending;
    return resolvedPlans;
  }, [statusTab, stageBuckets, resolvedPlans]);

  const summary = useMemo(() => ({
    toBeAdded: unplannedReceiptBatches.length,
    planned: stageBuckets.planning.length,
    inProcessing: stageBuckets.processing.length,
    underPacking: stageBuckets.packing.length,
    readyForDispatch: stageBuckets.dispatch.length,
    onHold: stageBuckets.onHold.length,
    longPending: stageBuckets.longPending.length,
    total: resolvedPlans.length,
    delayed: resolvedPlans.filter(isPlanDelayed).length
  }), [unplannedReceiptBatches, stageBuckets, resolvedPlans]);

  const fyOptions = useMemo(() => {
    const currentFy = `FY ${getFinancialYear(new Date()).replace('-', ' - ')}`;
    const set = new Set([currentFy]);
    resolvedPlans.forEach((p) => set.add(getPlanFYLabel(p)));
    return Array.from(set).sort().reverse();
  }, [resolvedPlans]);

  const filteredPlans = useMemo(() => tabPlans.filter((p, idx) => {
    if (filters.fy && getPlanFYLabel(p) !== filters.fy) return false;
    if (filters.customer && (p.customer || '') !== filters.customer) return false;
    if (filters.product && (p.productName || '') !== filters.product) return false;
    if (filters.batchNo) {
      const q = filters.batchNo.trim().toLowerCase();
      if (!(p.batchNo || '').toLowerCase().includes(q)) return false;
    }
    if (filters.search) {
      const q = filters.search.trim().toLowerCase();
      const planNo = getPlanDisplayNo(p, idx).toLowerCase();
      const hay = `${planNo} ${p.batchNo || ''} ${p.productName || ''} ${p.productNickName || ''} ${p.customer || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (filters.status) {
      if (filters.status === 'Delayed') {
        if (!isPlanDelayed(p)) return false;
      } else {
        const st = getPlanningStage(p, deliveryChallans, data);
        if (st !== filters.status && normalizeStatus(p.status) !== filters.status && p.status !== filters.status) {
          return false;
        }
      }
    }
    if (filters.priority && (p.priorityLevel || '') !== filters.priority) return false;
    if (filters.dateFrom && p.startDate && normalizePlanDate(p.startDate) < filters.dateFrom) return false;
    if (filters.dateTo && p.startDate && normalizePlanDate(p.startDate) > filters.dateTo) return false;
    return true;
  }), [tabPlans, filters, deliveryChallans, data]);

  const holdAndLongPendingRows = useMemo(() => {
    const seen = new Set();
    const list = [];
    const pushUnique = (p) => {
      if (seen.has(p.id)) return;
      seen.add(p.id);
      list.push(p);
    };
    if (holdSectionTab === 'onHold') {
      stageBuckets.onHold.forEach(pushUnique);
    } else if (holdSectionTab === 'longPending') {
      stageBuckets.longPending.forEach(pushUnique);
    } else {
      stageBuckets.onHold.forEach(pushUnique);
      stageBuckets.longPending.forEach(pushUnique);
    }
    return list;
  }, [holdSectionTab, stageBuckets]);

  const handleDuplicatePlan = (plan) => {
    const resolved = resolvePlan(plan, data.materialReceipts, data.parties);
    setFormData({
      ...resolved,
      id: undefined,
      planNo: '',
      batchNo: '',
      startDate: '',
      startTime: '',
      endDate: '',
      endTime: '',
      hours: '',
      status: 'Planning',
      delayReason: '',
      delayDate: '',
      delayTime: '',
      delayHours: '',
      delayMinutes: '',
      delayHistory: [],
      appliedDelayMinutes: 0,
      partyCode: formatVendorCode(resolved.partyCode || '')
    });
    setDraftId(null);
    setIsEditing(null);
    setIsModalOpen(true);
  };

  const handleResumePlan = (plan) => {
    if (!guardEdit({ moduleKey: 'productionPlans', moduleLabel: 'Production Plan', record: plan, label: plan?.batchNo || plan?.productName, path: '/production-planning' })) return;
    if (!ensureEditGrant('productionPlans', plan.id, {
      moduleLabel: 'Production Plan',
      label: plan?.batchNo || plan?.productName || 'Production Plan',
      path: '/production-planning'
    })) return;
    setData((prev) => ({
      ...prev,
      productionPlans: (prev.productionPlans || []).map((p) => (
        p.id === plan.id ? { ...p, status: 'Planning' } : p
      ))
    }));
    consumeEditGrant('productionPlans', plan.id);
  };

  const handleCreatePlanFromPending = (item) => {
    setFormData({
      partyId: item.partyId || '',
      customer: item.customer || '',
      productName: item.productName || '',
      productNickName: item.productNickName || '',
      psdReq: item.psdReq || '',
      psdMethod: item.psdMethod || '',
      psdNote: item.psdNote || '',
      batchNo: item.batchNo || '',
      qty: item.qty ?? '',
      priorityLevel: 'Normal',
      specialInstructions: item.specialInstructions || item.specialNote || '',
      startDate: '',
      startTime: '',
      endDate: '',
      endTime: '',
      hours: '',
      status: 'Planning',
      notes: '',
      supervisor: '',
      delayReason: '',
      delayDate: '',
      delayTime: '',
      delayHours: '',
      delayMinutes: '',
      delayHistory: [],
      appliedDelayMinutes: 0,
      partyCode: formatVendorCode(item.partyCode || ''),
      receiptId: item.receiptId || ''
    });
    setIsEditing(null);
    setDraftId(null);
    setShowPendingModal(false);
    setIsModalOpen(true);
  };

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
      fy: '', customer: '', product: '', batchNo: '', status: '', priority: '', dateFrom: '', dateTo: '', search: ''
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
    { label: 'PSD Method', key: 'psdMethod' },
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
  const colCount = 6
    + (showCol('batchNo') ? 1 : 0)
    + (showCol('customer') ? 1 : 0)
    + (showCol('productName') ? 1 : 0)
    + (showCol('psdReq') ? 1 : 0)
    + (showCol('psdMethod') ? 1 : 0)
    + (showCol('qty') ? 1 : 0)
    + (showCol('priorityLevel') ? 1 : 0)
    + (showCol('status') ? 1 : 0)
    + (showCol('startDate') ? 1 : 0)
    + (showCol('endDate') ? 1 : 0);

  const trunc = (text, n = 42) => {
    const t = String(text || '').trim();
    if (!t) return '—';
    return t.length > n ? `${t.slice(0, n)}…` : t;
  };

  const kpiCards = [
    { id: 'pendingReq', title: 'Plan to be Added', sub: '(Pending Requirement)', value: summary.toBeAdded, icon: CalendarPlus, cls: 'is-purple', onClick: () => setShowPendingModal(true) },
    { id: 'planning', title: 'Planned', sub: '(Current)', value: summary.planned, icon: Calendar, cls: 'is-blue', onClick: () => setStatusTab('planning') },
    { id: 'processing', title: 'In Processing', sub: '', value: summary.inProcessing, icon: Cog, cls: 'is-green', onClick: () => setStatusTab('processing') },
    { id: 'packing', title: 'Under Packing', sub: '', value: summary.underPacking, icon: Package, cls: 'is-amber', onClick: () => setStatusTab('packing') },
    { id: 'dispatch', title: 'Ready for Dispatch', sub: '', value: summary.readyForDispatch, icon: Truck, cls: 'is-sky', onClick: () => setStatusTab('dispatch') },
    { id: 'onHold', title: 'On Hold', sub: '', value: summary.onHold, icon: PauseCircle, cls: 'is-slate', onClick: () => setStatusTab('onHold') },
    { id: 'longPending', title: 'Long Pending', sub: '(> 90 Days)', value: summary.longPending, icon: Clock, cls: 'is-red', onClick: () => setStatusTab('longPending') }
  ];

  const statusTabs = [
    { id: 'all', label: 'All Plans', count: summary.total, icon: ListFilter },
    { id: 'planning', label: 'Planning', count: summary.planned, icon: Calendar },
    { id: 'processing', label: 'Processing', count: summary.inProcessing, icon: Cog },
    { id: 'packing', label: 'Packing', count: summary.underPacking, icon: Package },
    { id: 'dispatch', label: 'Dispatch', count: summary.readyForDispatch, icon: Truck },
    { id: 'onHold', label: 'On Hold', count: summary.onHold, icon: PauseCircle },
    { id: 'longPending', label: 'Long Pending', count: summary.longPending, icon: Clock }
  ];

  return (
    <div className="eway-page pp-page">
      {/* Top Purple Header Banner */}
      <header className="pp-header-banner">
        <div className="pp-header-left">
          <div className="pp-header-icon">
            <Calendar size={20} color="#fff" />
          </div>
          <h1 className="pp-header-title">Production Planning</h1>
        </div>
        <div className="pp-header-actions">
          {userRole === 'Admin' && (
            <button type="button" className="pp-top-btn" onClick={handleOpenModal}>
              <Plus size={15} /> Add Plan
            </button>
          )}
          {userRole === 'Admin' && (
            <button type="button" className="pp-top-btn" onClick={() => setShowModifyModal(true)}>
              <Edit2 size={14} /> Modify Plan
            </button>
          )}
          <button type="button" className="pp-top-btn" onClick={() => setShowCalendarModal(true)}>
            <Calendar size={14} /> Plan Calendar
          </button>
          <button type="button" className="pp-top-btn" onClick={() => setShowReportsModal(true)}>
            <BarChart3 size={14} /> Reports
          </button>
          {userRole === 'Admin' && (
            <button type="button" className="pp-top-btn is-ghost" onClick={() => setIsColumnModalOpen(true)} title="Configure Staff Visible Columns">
              Staff View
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

      {/* 7 KPI Summary Cards */}
      <div className="pp-kpi-grid">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          const active = statusTab === card.id;
          return (
            <div
              key={card.id}
              role="button"
              tabIndex={0}
              className={`pp-kpi-card ${card.cls}${active ? ' is-active' : ''}`}
              onClick={card.onClick}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') card.onClick(); }}
            >
              <div className="pp-kpi-top">
                <Icon size={20} />
                <div>
                  <div className="pp-kpi-title">{card.title}</div>
                  {card.sub && <div className="pp-kpi-sub">{card.sub}</div>}
                </div>
              </div>
              <div className="pp-kpi-value">{card.value}</div>
            </div>
          );
        })}
      </div>

      {/* Pending – Plan to be Added Alert Banner */}
      <div className="pp-alert-banner">
        <div className="pp-alert-left">
          <AlertTriangle size={18} color="#dc2626" />
          <span>
            <strong>Pending – Plan to be Added</strong>{' '}
            <span style={{ color: '#475569' }}>
              (Material Received / Requirement Not Yet Planned{summary.toBeAdded > 0 ? ` · ${summary.toBeAdded} Pending` : ''})
            </span>
          </span>
        </div>
        <button type="button" className="pp-alert-link" onClick={() => setShowPendingModal(true)}>
          View Pending List <ArrowRight size={14} />
        </button>
      </div>

      {/* Status Filter Pill Tabs */}
      <div className="pp-tab-row">
        {statusTabs.map((tab) => {
          const Icon = tab.icon;
          const active = statusTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              className={`pp-tab-pill${active ? ' is-active' : ''}`}
              onClick={() => setStatusTab(tab.id)}
            >
              <Icon size={14} />
              <span>{tab.label} ({tab.count})</span>
            </button>
          );
        })}
      </div>

      {/* Filter Bar */}
      <div className="pp-filter-card">
        <div className="pp-filter-grid">
          <div className="pp-filter-field">
            <label>Financial Year</label>
            <select
              className="input-field"
              value={draftFilters.fy}
              onChange={(e) => setDraftFilters((f) => ({ ...f, fy: e.target.value }))}
            >
              <option value="">All FY</option>
              {fyOptions.map((fy) => <option key={fy} value={fy}>{fy}</option>)}
            </select>
          </div>
          <div className="pp-filter-field">
            <label>From Date</label>
            <DateField className="input-field" value={draftFilters.dateFrom} onChange={(e) => setDraftFilters((f) => ({ ...f, dateFrom: e.target.value }))} />
          </div>
          <div className="pp-filter-field">
            <label>To Date</label>
            <DateField className="input-field" value={draftFilters.dateTo} onChange={(e) => setDraftFilters((f) => ({ ...f, dateTo: e.target.value }))} />
          </div>
          <div className="pp-filter-field">
            <label>Customer</label>
            <SearchableSelect className="input-field" value={draftFilters.customer} onChange={(e) => setDraftFilters((f) => ({ ...f, customer: e.target.value }))}>
              <option value="">-- Select --</option>
              {partyOptions.map((name) => <option key={name} value={name}>{name}</option>)}
            </SearchableSelect>
          </div>
          <div className="pp-filter-field">
            <label>Product</label>
            <SearchableSelect className="input-field" value={draftFilters.product} onChange={(e) => setDraftFilters((f) => ({ ...f, product: e.target.value }))}>
              <option value="">-- Select --</option>
              {productOptions.map((name) => <option key={name} value={name}>{name}</option>)}
            </SearchableSelect>
          </div>
          <div className="pp-filter-field">
            <label>Status</label>
            <SearchableSelect className="input-field" value={draftFilters.status} onChange={(e) => setDraftFilters((f) => ({ ...f, status: e.target.value }))}>
              <option value="">-- Select --</option>
              <option value="Planning">Planning</option>
              <option value="In Processing">In Processing</option>
              <option value="Under Packing">Under Packing</option>
              <option value="Ready for Dispatch">Ready for Dispatch</option>
              <option value="On Hold">On Hold</option>
              <option value="Delayed">Delayed</option>
              <option value="Cancel">Cancel</option>
            </SearchableSelect>
          </div>
          <div className="pp-filter-field">
            <label>Search</label>
            <div className="pp-search-input-wrap">
              <Search size={14} />
              <input
                className="input-field"
                placeholder="Search Plan No / Batch No / Product..."
                value={draftFilters.search}
                onChange={(e) => setDraftFilters((f) => ({ ...f, search: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') applySearch(); }}
              />
            </div>
          </div>
          <div className="pp-filter-actions">
            <button type="button" className="pp-search-btn" onClick={applySearch}>
              <Search size={14} /> Search
            </button>
            <button type="button" className="pp-reset-btn" onClick={resetFilters} title="Reset Filters">
              <RotateCcw size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* Main Production Plans Table */}
      <div className="pp-table-card">
        <div className="pp-table-wrap">
          <table className="pp-table">
            <thead>
              <tr>
                <th style={{ width: 28 }} />
                <th>Sr. No.</th>
                {showCol('batchNo') && <th>Batch No.</th>}
                {showCol('customer') && <th>Customer</th>}
                {showCol('productName') && <th>Product Name</th>}
                {showCol('psdReq') && <th>PSD Req. / Micron</th>}
                {showCol('psdMethod') && <th>PSD Method</th>}
                {showCol('qty') && <th>Quantity (Kg)</th>}
                {showCol('priorityLevel') && <th>Priority</th>}
                {showCol('status') && <th>Planning Status</th>}
                {showCol('startDate') && <th>Processing Start</th>}
                {showCol('endDate') && <th>Complete</th>}
                <th>Total Hours</th>
                <th>Delay</th>
                <th style={{ textAlign: 'center' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {pagedPlans.length === 0 ? (
                <tr>
                  <td colSpan={colCount} style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    {statusTab === 'dispatch'
                      ? 'No plans ready for dispatch yet.'
                      : 'No production plans match these filters.'}
                  </td>
                </tr>
              ) : pagedPlans.map((plan, idx) => {
                const open = expandedId === plan.id;
                const stage = getPlanningStage(plan, deliveryChallans, data);
                const delayMins = totalDelayMinutes(plan.delayHistory || []);
                const delayed = isPlanDelayed(plan);
                return (
                  <React.Fragment key={plan.id}>
                    <tr className={open ? 'is-expanded' : ''}>
                      <td style={{ textAlign: 'center', padding: '0.45rem 0.25rem' }}>
                        <button
                          type="button"
                          onClick={() => setExpandedId(open ? null : plan.id)}
                          style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#5b1c85', padding: 2 }}
                          title={open ? 'Hide details' : 'Show details'}
                        >
                          {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                        </button>
                      </td>
                      <td style={{ fontWeight: 700 }}>{pageStart + idx + 1}</td>
                      {showCol('batchNo') && (
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <button
                            type="button"
                            onClick={() => setViewPlan(plan)}
                            style={{ background: 'none', border: 'none', padding: 0, color: '#4c1d95', fontWeight: 700, cursor: 'pointer' }}
                          >
                            {plan.batchNo || '—'}
                          </button>
                        </td>
                      )}
                      {showCol('customer') && <td style={{ fontWeight: 600 }}>{plan.customer || '—'}</td>}
                      {showCol('productName') && <td>{plan.productName || '—'}</td>}
                      {showCol('psdReq') && (
                        <td style={{ whiteSpace: 'nowrap', fontWeight: 600, color: '#5b1c85' }}>
                          {plan.psdReq || '—'}
                        </td>
                      )}
                      {showCol('psdMethod') && (
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {plan.psdMethod || '—'}
                        </td>
                      )}
                      {showCol('qty') && (
                        <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {plan.qty === '' || plan.qty == null ? '—' : formatQty(plan.qty)}
                        </td>
                      )}
                      {showCol('priorityLevel') && (
                        <td>
                          {plan.priorityLevel ? (
                            <span className={`pp-badge ${priorityBadgeClass(plan.priorityLevel)}`}>
                              {plan.priorityLevel}
                            </span>
                          ) : '—'}
                        </td>
                      )}
                      {showCol('status') && (
                        <td>
                          <span className={`pp-badge ${stageBadgeClass(stage)}`}>{stage}</span>
                        </td>
                      )}
                      {showCol('startDate') && (
                        <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>
                          {plan.startDate ? formatDateAndTime(plan.startDate, plan.startTime) : '—'}
                        </td>
                      )}
                      {showCol('endDate') && (
                        <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>
                          {plan.endDate ? formatDateAndTime(plan.endDate, plan.endTime) : '—'}
                        </td>
                      )}
                      <td style={{ fontWeight: 600 }}>{plan.hours || '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {delayed ? (
                          <span className="pp-badge days-crit" title={plan.delayReason || ''}>
                            {delayMins > 0 ? formatDelayDurationLabel(delayMins) : 'Delayed'}
                          </span>
                        ) : '—'}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <div className="pp-action-group">
                          <button type="button" className="pp-icon-btn is-view" title="View Plan" onClick={() => setViewPlan(plan)}>
                            <Eye size={13} />
                          </button>
                          {userRole === 'Admin' && (
                            <button type="button" className="pp-icon-btn is-edit" title="Edit Plan" onClick={() => handleEdit(plan)}>
                              <Edit2 size={13} />
                            </button>
                          )}
                          {userRole === 'Admin' && (
                            <button type="button" className="pp-icon-btn is-copy" title="Duplicate Plan" onClick={() => handleDuplicatePlan(plan)}>
                              <Copy size={13} />
                            </button>
                          )}
                          {userRole === 'Admin' && (
                            <button type="button" className="pp-icon-btn is-del" title="Delete Plan" onClick={() => deletePlan(plan.id)}>
                              <Trash2 size={13} />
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
                            <div><span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Product Nickname: </span>{plan.productNickName || '—'}</div>
                            <div><span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>PSD Requirement: </span>{plan.psdReq || '—'}</div>
                            <div><span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>PSD Note: </span>{plan.psdNote || '—'}</div>
                            <div><span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Special Notes: </span>{trunc(plan.specialInstructions, 80)}</div>
                            {plan.delayReason?.trim() && (
                              <div><span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Delay Reason: </span>{plan.delayReason}</div>
                            )}
                            {plan.supervisor && (
                              <div><span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Supervisor: </span>{plan.supervisor}</div>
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
        <div className="pp-pagination">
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

      {/* On Hold / Long Pending Plans Section */}
      <div className="pp-hold-card">
        <div className="pp-hold-header">
          <h3 className="pp-hold-title">
            <PauseCircle size={18} color="#5b1c85" />
            <span>On Hold / Long Pending Plans</span>
          </h3>
          <div className="pp-hold-toggles">
            <button
              type="button"
              className={`pp-hold-toggle${holdSectionTab === 'onHold' ? ' is-active' : ''}`}
              onClick={() => setHoldSectionTab((t) => (t === 'onHold' ? 'both' : 'onHold'))}
            >
              <PauseCircle size={13} /> On Hold ({summary.onHold})
            </button>
            <button
              type="button"
              className={`pp-hold-toggle${holdSectionTab === 'longPending' ? ' is-active' : ''}`}
              onClick={() => setHoldSectionTab((t) => (t === 'longPending' ? 'both' : 'longPending'))}
            >
              <Clock size={13} /> Long Pending &gt; 90 Days ({summary.longPending})
            </button>
          </div>
        </div>
        <div className="pp-table-wrap">
          <table className="pp-table">
            <thead>
              <tr>
                <th>Sr. No.</th>
                <th>Batch No.</th>
                <th>Customer</th>
                <th>Product Name</th>
                <th>Quantity (Kg)</th>
                <th>Hold Since</th>
                <th>Hold Reason / Remarks</th>
                <th>Pending Days</th>
                <th style={{ textAlign: 'center' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {holdAndLongPendingRows.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    No plans currently on hold or pending over 90 days.
                  </td>
                </tr>
              ) : holdAndLongPendingRows.map((plan, idx) => {
                const days = getPendingDays(plan);
                const holdDate = plan.holdSince || plan.startDate || plan.createdAt;
                const reason = plan.holdReason || plan.delayReason || plan.specialInstructions || plan.notes || '—';
                return (
                  <tr key={`hold-${plan.id}`}>
                    <td style={{ fontWeight: 700 }}>{idx + 1}</td>
                    <td style={{ whiteSpace: 'nowrap', fontWeight: 700, color: '#4c1d95' }}>{plan.batchNo || '—'}</td>
                    <td style={{ fontWeight: 600 }}>{plan.customer || '—'}</td>
                    <td>{plan.productName || '—'}</td>
                    <td style={{ fontWeight: 600 }}>{plan.qty === '' || plan.qty == null ? '—' : formatQty(plan.qty)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDisplayDate(holdDate)}</td>
                    <td>{trunc(reason, 60)}</td>
                    <td>
                      <span className={`pp-badge ${days > 180 ? 'days-crit' : 'days-warn'}`}>
                        {days} Days
                      </span>
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <div className="pp-action-group">
                        <button type="button" className="pp-icon-btn is-view" title="View Plan" onClick={() => setViewPlan(plan)}>
                          <Eye size={13} />
                        </button>
                        {userRole === 'Admin' && (
                          <button type="button" className="pp-icon-btn is-edit" title="Edit Plan" onClick={() => handleEdit(plan)}>
                            <Edit2 size={13} />
                          </button>
                        )}
                        {userRole === 'Admin' && (
                          <button type="button" className="pp-icon-btn is-resume" title="Resume Plan" onClick={() => handleResumePlan(plan)}>
                            <Play size={13} />
                          </button>
                        )}
                        {userRole === 'Admin' && (
                          <button type="button" className="pp-icon-btn is-del" title="Delete Plan" onClick={() => deletePlan(plan.id)}>
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pending Requirement List Modal */}
      {showPendingModal && (
        <div className="page-form-overlay" onClick={() => setShowPendingModal(false)}>
          <div className="premium-card" style={{ width: 820, maxWidth: '95%', maxHeight: '88vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
              <div>
                <h2 style={{ margin: 0, color: '#4c1d95' }}>Pending – Plan to be Added</h2>
                <p style={{ margin: '0.2rem 0 0', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  Material Receipt batches not yet scheduled in Production Planning.
                </p>
              </div>
              <button type="button" className="btn" onClick={() => setShowPendingModal(false)}><X size={15} /></button>
            </div>
            <div className="pp-table-wrap">
              <table className="pp-table">
                <thead>
                  <tr>
                    <th>Sr. No.</th>
                    <th>MR No.</th>
                    <th>Batch No.</th>
                    <th>Customer</th>
                    <th>Product Name</th>
                    <th>Qty (Kg)</th>
                    <th>Receipt Date</th>
                    <th style={{ textAlign: 'center' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {unplannedReceiptBatches.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                        All received material batches have already been planned.
                      </td>
                    </tr>
                  ) : unplannedReceiptBatches.map((item, i) => (
                    <tr key={item.id}>
                      <td>{i + 1}</td>
                      <td>{item.receiptNo || '—'}</td>
                      <td style={{ fontWeight: 700, color: '#4c1d95' }}>{item.batchNo || '—'}</td>
                      <td style={{ fontWeight: 600 }}>{item.customer || '—'}</td>
                      <td>{item.productName || '—'}</td>
                      <td>{item.qty === '' || item.qty == null ? '—' : formatQty(item.qty)}</td>
                      <td>{formatDisplayDate(item.receiptDate)}</td>
                      <td style={{ textAlign: 'center' }}>
                        {userRole === 'Admin' && (
                          <button type="button" className="pp-search-btn" style={{ height: 28, fontSize: '0.74rem', padding: '0 0.65rem' }} onClick={() => handleCreatePlanFromPending(item)}>
                            <Plus size={12} /> Add Plan
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modify Plan / Carry Forward Modal */}
      {showModifyModal && (
        <div className="page-form-overlay" onClick={() => setShowModifyModal(false)}>
          <div className="premium-card" style={{ width: 680, maxWidth: '95%', maxHeight: '85vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <h2 style={{ margin: 0, color: '#4c1d95' }}>Modify Plan</h2>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button type="button" className="btn" onClick={() => { setShowModifyModal(false); handleCarryForwardAll(); }}>
                  <Clock size={14} /> Carry Forward Queue
                </button>
                <button type="button" className="btn" onClick={() => setShowModifyModal(false)}><X size={15} /></button>
              </div>
            </div>
            <p style={{ marginTop: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Select a production plan below to edit its schedule, status, or delay details.
            </p>
            <div className="pp-table-wrap">
              <table className="pp-table">
                <thead>
                  <tr>
                    <th>Batch No.</th>
                    <th>Customer</th>
                    <th>Product</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'center' }}>Edit</th>
                  </tr>
                </thead>
                <tbody>
                  {resolvedPlans.slice(0, 20).map((p) => (
                    <tr key={`mod-${p.id}`}>
                      <td style={{ fontWeight: 700 }}>{p.batchNo || '—'}</td>
                      <td>{p.customer || '—'}</td>
                      <td>{p.productName || '—'}</td>
                      <td><span className={`pp-badge ${stageBadgeClass(getPlanningStage(p, deliveryChallans, data))}`}>{getPlanningStage(p, deliveryChallans, data)}</span></td>
                      <td style={{ textAlign: 'center' }}>
                        <button type="button" className="pp-icon-btn is-edit" onClick={() => { setShowModifyModal(false); handleEdit(p); }}>
                          <Edit2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Plan Calendar Modal */}
      {showCalendarModal && (
        <div className="page-form-overlay" onClick={() => setShowCalendarModal(false)}>
          <div className="premium-card" style={{ width: 780, maxWidth: '95%', maxHeight: '88vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
              <h2 style={{ margin: 0, color: '#4c1d95', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Calendar size={20} /> Plan Calendar Schedule
              </h2>
              <button type="button" className="btn" onClick={() => setShowCalendarModal(false)}><X size={15} /></button>
            </div>
            <div className="pp-table-wrap">
              <table className="pp-table">
                <thead>
                  <tr>
                    <th>Start Date &amp; Time</th>
                    <th>Complete Date &amp; Time</th>
                    <th>Batch No.</th>
                    <th>Customer</th>
                    <th>Product</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {resolvedPlans
                    .filter((p) => p.startDate)
                    .slice()
                    .sort((a, b) => (parsePlanDateTime(a.startDate, a.startTime) || 0) - (parsePlanDateTime(b.startDate, b.startTime) || 0))
                    .map((p) => {
                      const st = getPlanningStage(p, deliveryChallans, data);
                      return (
                        <tr key={`cal-${p.id}`}>
                          <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{formatDateAndTime(p.startDate, p.startTime)}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>{p.endDate ? formatDateAndTime(p.endDate, p.endTime) : '—'}</td>
                          <td style={{ fontWeight: 700, color: '#4c1d95' }}>{p.batchNo || '—'}</td>
                          <td>{p.customer || '—'}</td>
                          <td>{p.productName || '—'}</td>
                          <td><span className={`pp-badge ${stageBadgeClass(st)}`}>{st}</span></td>
                        </tr>
                      );
                    })}
                  {resolvedPlans.filter((p) => p.startDate).length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                        No scheduled start dates found yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Reports & Export Modal */}
      {showReportsModal && (
        <div className="page-form-overlay" onClick={() => setShowReportsModal(false)}>
          <div className="premium-card" style={{ width: 520, maxWidth: '95%' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
              <h2 style={{ margin: 0, color: '#4c1d95', display: 'flex', alignItems: 'center', gap: 8 }}>
                <BarChart3 size={20} /> Production Planning Reports
              </h2>
              <button type="button" className="btn" onClick={() => setShowReportsModal(false)}><X size={15} /></button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem', marginBottom: '1rem', fontSize: '0.85rem' }}>
              <div style={{ padding: '0.65rem', borderRadius: 8, background: '#f5f0ff' }}><strong>Total Plans:</strong> {summary.total}</div>
              <div style={{ padding: '0.65rem', borderRadius: 8, background: '#eff6ff' }}><strong>Planned:</strong> {summary.planned}</div>
              <div style={{ padding: '0.65rem', borderRadius: 8, background: '#f0fdf4' }}><strong>In Processing:</strong> {summary.inProcessing}</div>
              <div style={{ padding: '0.65rem', borderRadius: 8, background: '#fffbeb' }}><strong>Under Packing:</strong> {summary.underPacking}</div>
              <div style={{ padding: '0.65rem', borderRadius: 8, background: '#f0f9ff' }}><strong>Ready for Dispatch:</strong> {summary.readyForDispatch}</div>
              <div style={{ padding: '0.65rem', borderRadius: 8, background: '#fef2f2' }}><strong>Delayed / Long Pending:</strong> {summary.delayed} / {summary.longPending}</div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Export {filteredPlans.length} filtered plan(s):</span>
              <ExportButton
                data={filteredPlans.map((p, idx) => ({
                  ...p,
                  planNo: getPlanDisplayNo(p, idx),
                  startDate: formatDateAndTime(p.startDate, p.startTime) || p.startDate || '',
                  endDate: formatDateAndTime(p.endDate, p.endTime) || p.endDate || ''
                }))}
                columns={visibleExportColumns}
                filename="Production_Plan"
                title="Production Plan Report"
              />
            </div>
          </div>
        </div>
      )}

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

      {isModalOpen && (() => {
        const currentStage = getPlanningStage(formData, deliveryChallans, data);
        const modalPlanIndex = isEditing
          ? Math.max(0, resolvedPlans.findIndex((p) => p.id === isEditing))
          : resolvedPlans.length;
        const modalPlanNo = getPlanDisplayNo(formData, modalPlanIndex);
        const wfSteps = [
          { num: 1, label: 'Plan Entry', done: Boolean(isEditing || formData.customer) },
          { num: 2, label: 'Material Check', done: Boolean(formData.receiptId || formData.batchNo) },
          { num: 3, label: currentStage === 'Planning' ? 'Planning (Current)' : 'Planning', current: currentStage === 'Planning', done: ['In Processing', 'Under Packing', 'Ready for Dispatch'].includes(currentStage) },
          { num: 4, label: currentStage === 'In Processing' ? 'Processing (Current)' : 'Processing', current: currentStage === 'In Processing', done: ['Under Packing', 'Ready for Dispatch'].includes(currentStage) },
          { num: 5, label: currentStage === 'Under Packing' ? 'Packing (Current)' : 'Packing', current: currentStage === 'Under Packing', done: currentStage === 'Ready for Dispatch' },
          { num: 6, label: currentStage === 'Ready for Dispatch' ? 'Dispatch (Current)' : 'Dispatch', current: currentStage === 'Ready for Dispatch' },
          { num: 7, label: 'Invoice', done: isPlanDispatched(formData, deliveryChallans) }
        ];
        const partyObj = (data.parties || []).find((p) => p.id === formData.partyId);
        const partyProducts = (partyObj?.products || []).filter((p) => !isEmptyDrumsLabel(p?.name));

        return (
          <div className="page-form-overlay ppf-overlay">
            <div className="ppf-shell">
              {/* Top Purple Form Bar */}
              <div className="ppf-topbar">
                <div className="ppf-topbar-left">
                  <button
                    type="button"
                    className="pp-top-btn is-ghost"
                    style={{ padding: '0.32rem 0.65rem' }}
                    onClick={() => { setDraftId(null); setIsModalOpen(false); setIsEditing(null); setEditingDelayId(null); }}
                  >
                    <ArrowLeft size={14} /> Back
                  </button>
                  <h2 className="ppf-title">
                    <Calendar size={18} />
                    <span>{isEditing ? 'Production Planning – Modify Plan Entry' : 'Production Planning – New Plan Entry'}</span>
                  </h2>
                  <span className="ppf-meta-pill">Plan No. : {modalPlanNo}</span>
                  <span className="ppf-meta-pill">Version : {isEditing ? 'V2 (Modified)' : 'V1 (New)'}</span>
                </div>
                <div className="ppf-topbar-actions">
                  <button type="button" className="pp-top-btn" onClick={handleOpenModal}>
                    <Plus size={14} /> New Plan
                  </button>
                  {isEditing && (
                    <button
                      type="button"
                      className="pp-top-btn"
                      onClick={() => { setViewPlan({ ...formData, id: isEditing }); }}
                    >
                      <Eye size={14} /> View Plan
                    </button>
                  )}
                  <button
                    type="button"
                    className="pp-top-btn"
                    onClick={() => { setDraftId(null); setIsModalOpen(false); setIsEditing(null); setEditingDelayId(null); }}
                  >
                    <ListFilter size={14} /> Plan List
                  </button>
                  <button type="button" className="pp-top-btn" onClick={() => window.print()}>
                    <Printer size={14} /> Print
                  </button>
                </div>
              </div>

              {/* Workflow Status Stepper Bar */}
              <div className="ppf-workflow-bar">
                <span className="ppf-wf-label">Workflow Status :</span>
                <div className="ppf-wf-steps">
                  {wfSteps.map((step, idx) => (
                    <React.Fragment key={step.num}>
                      <span className={`ppf-wf-step${step.current ? ' is-current' : step.done ? ' is-done' : ''}`}>
                        <span className="ppf-wf-num">
                          {step.done && !step.current ? <Check size={11} /> : step.num}
                        </span>
                        <span>{step.label}</span>
                      </span>
                      {idx < wfSteps.length - 1 && <ArrowRight size={13} color="#cbd5e1" />}
                    </React.Fragment>
                  ))}
                </div>
                <select
                  className="ppf-wf-status-select"
                  value={formData.status || 'Planning'}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  title="Update Planning Status"
                >
                  <option value="Planning">Status : Planning</option>
                  <option value="In Processing">Status : In Processing</option>
                  <option value="Under Packing">Status : Under Packing</option>
                  <option value="Ready for Dispatch">Status : Ready for Dispatch</option>
                  <option value="On Hold">Status : On Hold</option>
                  <option value="Pending">Status : Pending</option>
                  <option value="In Progress">Status : In Progress</option>
                  <option value="Done">Status : Completed</option>
                  <option value="Cancel">Status : Cancel</option>
                </select>
              </div>

              <form onSubmit={handleSubmit}>
                <div className="ppf-body">
                  {/* 1. Basic Details */}
                  <section className="ppf-section">
                    <div className="ppf-section-head">
                      <h3 className="ppf-section-title">
                        <Package size={16} /> 1. Basic Details
                      </h3>
                    </div>
                    <div className="ppf-section-body">
                      <div className="ppf-grid-3">
                        <div className="ppf-field">
                          <label>Select Party <span style={{ color: '#dc2626' }}>*</span></label>
                          <SearchableSelect className="input-field" value={formData.partyId || ''} onChange={handlePartySelect}>
                            <option value="">-- Select Party --</option>
                            {(data.parties || []).filter(p => p.type === 'Customer').map(p => (
                              <option key={p.id} value={p.id}>{p.name}</option>
                            ))}
                          </SearchableSelect>
                        </div>
                        <div className="ppf-field">
                          <label>Customer <span style={{ color: '#dc2626' }}>*</span></label>
                          <input type="text" className="input-field" value={formData.customer} onChange={e => setFormData({ ...formData, customer: e.target.value })} />
                        </div>
                        <div className="ppf-field">
                          <label>Product Name <span style={{ color: '#dc2626' }}>*</span></label>
                          {partyProducts.length > 0 ? (
                            <SearchableSelect className="input-field" value={formData.productName} onChange={handleProductSelect}>
                              <option value="">-- Select Product --</option>
                              {partyProducts.map((p, idx) => (
                                <option key={idx} value={p.name}>{p.name}{p.nickname ? ` (${p.nickname})` : ''}</option>
                              ))}
                            </SearchableSelect>
                          ) : (
                            <input type="text" className="input-field" value={formData.productName} onChange={e => setFormData({ ...formData, productName: e.target.value })} />
                          )}
                        </div>
                        <div className="ppf-field">
                          <label>Product Nickname</label>
                          <input type="text" className="input-field" value={formData.productNickName} onChange={e => handleNicknameChange(e.target.value)} list="nicknames" />
                          <datalist id="nicknames">
                            {productNicknames.map((nick, idx) => <option key={idx} value={nick} />)}
                          </datalist>
                        </div>
                        <div className="ppf-field">
                          <label>Batch No</label>
                          <input type="text" className="input-field" value={formData.batchNo} onChange={e => setFormData({ ...formData, batchNo: e.target.value })} />
                        </div>
                        <div className="ppf-field">
                          <label>Quantity (Kg)</label>
                          <QtyDecimalInput allowEmpty value={formData.qty} onChange={(qty) => setFormData({ ...formData, qty })} />
                        </div>
                        <div className="ppf-field">
                          <label>Priority Level</label>
                          <SearchableSelect className="input-field" value={formData.priorityLevel} onChange={e => setFormData({ ...formData, priorityLevel: e.target.value })}>
                            <option value="">-- Select --</option>
                            <option value="Low">Low</option>
                            <option value="Normal">Normal</option>
                            <option value="High">High</option>
                            <option value="Urgent">Urgent</option>
                            <option value="Super Urgent">Super Urgent</option>
                          </SearchableSelect>
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* 2. Requirement & Instruction */}
                  <section className="ppf-section">
                    <div className="ppf-section-head">
                      <h3 className="ppf-section-title">
                        <FileText size={16} /> 2. Requirement &amp; Instruction
                      </h3>
                    </div>
                    <div className="ppf-section-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
                        <div className="ppf-field">
                          <label>PSD Note</label>
                          <textarea
                            className="input-field"
                            rows={5}
                            placeholder={'One detail per line\nLine 1...\nLine 2...'}
                            style={{ height: 'auto', minHeight: '112px', resize: 'vertical', lineHeight: 1.45 }}
                            value={formData.psdNote}
                            onChange={e => setFormData({ ...formData, psdNote: e.target.value })}
                          />
                        </div>
                        <div className="ppf-field">
                          <label>Special Instructions (Line-wise)</label>
                          <textarea
                            className="input-field"
                            rows={5}
                            placeholder={'One instruction per line\nLine 1...\nLine 2...'}
                            style={{ height: 'auto', minHeight: '112px', resize: 'vertical', lineHeight: 1.45 }}
                            value={formData.specialInstructions}
                            onChange={e => setFormData({ ...formData, specialInstructions: e.target.value })}
                          />
                        </div>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
                        <div className="ppf-field">
                          <label>PSD Requirement</label>
                          <input type="text" className="input-field" value={formData.psdReq || ''} onChange={e => setFormData({ ...formData, psdReq: e.target.value })} />
                        </div>
                        <div className="ppf-field">
                          <label>PSD Method</label>
                          <input type="text" className="input-field" value={formData.psdMethod || ''} onChange={e => setFormData({ ...formData, psdMethod: e.target.value })} />
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* 3. Execution Details */}
                  <section className="ppf-section">
                    <div className="ppf-section-head">
                      <h3 className="ppf-section-title">
                        <Cog size={16} /> 3. Execution Details
                      </h3>
                    </div>
                    <div className="ppf-section-body">
                      <div className="ppf-grid-3">
                        <div className="ppf-field">
                          <label>Supervisor</label>
                          <SearchableSelect className="input-field" value={formData.supervisor} onChange={e => setFormData({ ...formData, supervisor: e.target.value })}>
                            <option value="">-- Select --</option>
                            <option value="Supervisor 1">Supervisor 1</option>
                            <option value="Supervisor 2">Supervisor 2</option>
                          </SearchableSelect>
                        </div>
                        <div className="ppf-field">
                          <label>Processing Start Date <span style={{ color: '#dc2626' }}>*</span></label>
                          <DateField className="input-field" value={formData.startDate} onChange={e => setFormData({ ...formData, startDate: e.target.value })} />
                        </div>
                        <div className="ppf-field">
                          <label>Processing Start Time <span style={{ color: '#dc2626' }}>*</span></label>
                          <TimeField className="input-field" value={formData.startTime} onChange={e => setFormData({ ...formData, startTime: e.target.value })} />
                        </div>
                        <div className="ppf-field">
                          <label>Planning Status</label>
                          <SearchableSelect className="input-field" value={formData.status} onChange={e => setFormData({ ...formData, status: e.target.value })}>
                            <option value="">-- Select --</option>
                            <option value="Planning">Planning</option>
                            <option value="In Processing">In Processing</option>
                            <option value="Under Packing">Under Packing</option>
                            <option value="Ready for Dispatch">Ready for Dispatch</option>
                            <option value="On Hold">On Hold</option>
                            <option value="Pending">Pending</option>
                            <option value="In Progress">In Progress</option>
                            <option value="Done">Done / Completed</option>
                            <option value="Cancel">Cancel</option>
                          </SearchableSelect>
                        </div>
                        <div className="ppf-field">
                          <label>Complete Date <span style={{ color: '#dc2626' }}>*</span></label>
                          <DateField className="input-field" value={formData.endDate} onChange={e => setFormData({ ...formData, endDate: e.target.value })} />
                        </div>
                        <div className="ppf-field">
                          <label>Complete Time <span style={{ color: '#dc2626' }}>*</span></label>
                          <TimeField className="input-field" value={formData.endTime} onChange={e => setFormData({ ...formData, endTime: e.target.value })} />
                        </div>
                        <div className="ppf-field">
                          <label>Total Processing Hours</label>
                          <input
                            type="text"
                            className="input-field"
                            value={formData.hours || ''}
                            readOnly
                            placeholder="Auto-calculated"
                            style={{ fontWeight: 700, color: '#4c1d95', background: '#faf5ff' }}
                          />
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* 4. Delay & Reschedule Log (Current Execution) */}
                  <section className="ppf-section">
                    <div className="ppf-section-head">
                      <h3 className="ppf-section-title">
                        <Hourglass size={16} /> 4. Delay &amp; Reschedule Log (Current Execution)
                      </h3>
                      <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="ppf-mini-btn"
                          onClick={() => setFormData(prev => ({ ...prev, startDate: '', startTime: '', endDate: '', endTime: '', hours: '' }))}
                        >
                          <Calendar size={13} /> Reschedule Plan
                        </button>
                        <button
                          type="button"
                          className="ppf-mini-btn"
                          onClick={() => setFormData(prev => ({ ...prev, status: 'On Hold', holdSince: prev.holdSince || new Date().toISOString().split('T')[0] }))}
                        >
                          <PauseCircle size={13} /> Hold Plan
                        </button>
                        <button
                          type="button"
                          className="ppf-mini-btn"
                          onClick={() => setFormData(prev => ({ ...prev, status: 'Planning' }))}
                        >
                          <RotateCcw size={13} /> Re-Plan
                        </button>
                      </div>
                    </div>
                    <div className="ppf-section-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '0.75rem' }}>
                        <div className="ppf-field">
                          <label>Delay Start Date</label>
                          <DateField className="input-field" value={formData.delayDate || ''} onChange={e => setFormData({ ...formData, delayDate: e.target.value })} />
                        </div>
                        <div className="ppf-field">
                          <label>Delay Start Time</label>
                          <TimeField className="input-field" value={formData.delayTime || ''} onChange={e => setFormData({ ...formData, delayTime: e.target.value })} />
                        </div>
                        <div className="ppf-field">
                          <label>Delay End Date</label>
                          <DateField className="input-field" value={formData.delayEndDate || ''} onChange={e => setFormData({ ...formData, delayEndDate: e.target.value })} />
                        </div>
                        <div className="ppf-field">
                          <label>Delay End Time</label>
                          <TimeField className="input-field" value={formData.delayEndTime || ''} onChange={e => setFormData({ ...formData, delayEndTime: e.target.value })} />
                        </div>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 200px auto', gap: '0.75rem', alignItems: 'end' }}>
                        <div className="ppf-field">
                          <label>Delay Reason (If Any)</label>
                          <input
                            type="text"
                            className="input-field"
                            value={formData.delayReason}
                            onChange={e => setFormData({ ...formData, delayReason: e.target.value })}
                            placeholder="Machine breakdown, power failure, material shortage..."
                          />
                        </div>
                        <div className="ppf-field">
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
                            />
                          </div>
                        </div>
                        <button
                          type="button"
                          className="pp-search-btn"
                          style={{ height: 36, whiteSpace: 'nowrap' }}
                          onClick={handleAddDelayToLog}
                        >
                          <Plus size={14} /> Add to Log
                        </button>
                      </div>
                    </div>
                  </section>

                  {/* 5. Delay History */}
                  <section className="ppf-section">
                    <div className="ppf-section-head">
                      <h3 className="ppf-section-title">
                        <Clock size={16} /> 5. Delay History
                      </h3>
                      {(formData.delayHistory || []).length > 0 && (
                        <span style={{ fontSize: '0.76rem', fontWeight: 800, color: '#4c1d95' }}>
                          Total {formatDelayDurationLabel(totalDelayMinutes(formData.delayHistory))}
                        </span>
                      )}
                    </div>
                    <div className="pp-table-wrap">
                      <table className="pp-table">
                        <thead>
                          <tr>
                            <th style={{ width: 64 }}>Sr. No.</th>
                            <th>Delay Start Date</th>
                            <th>Delay Start Time</th>
                            <th>Delay End Date</th>
                            <th>Delay End Time</th>
                            <th>Reason</th>
                            <th>Delay Duration</th>
                            <th>Added By</th>
                            <th>Added On</th>
                            <th style={{ width: 88, textAlign: 'center' }}>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(formData.delayHistory || []).length === 0 ? (
                            <tr>
                              <td colSpan={10} style={{ padding: '1rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                                No delay entries logged yet.
                              </td>
                            </tr>
                          ) : (formData.delayHistory || []).map((row, rIdx) => {
                            const isRowEditing = editingDelayId === row.id;
                            return (
                              <tr key={row.id}>
                                <td style={{ fontWeight: 700 }}>{rIdx + 1}</td>
                                <td>
                                  {isRowEditing ? (
                                    <DateField className="input-field" style={{ height: 30, fontSize: '0.78rem' }} value={row.delayDate || ''} onChange={(e) => patchDelayRow(row.id, { delayDate: e.target.value })} />
                                  ) : formatDisplayDate(row.delayDate)}
                                </td>
                                <td>
                                  {isRowEditing ? (
                                    <TimeField className="input-field" style={{ height: 30, fontSize: '0.78rem' }} value={row.delayTime || ''} onChange={(e) => patchDelayRow(row.id, { delayTime: e.target.value })} />
                                  ) : (row.delayTime || '—')}
                                </td>
                                <td>
                                  {isRowEditing ? (
                                    <DateField className="input-field" style={{ height: 30, fontSize: '0.78rem' }} value={row.delayEndDate || ''} onChange={(e) => patchDelayRow(row.id, { delayEndDate: e.target.value })} />
                                  ) : formatDisplayDate(row.delayEndDate)}
                                </td>
                                <td>
                                  {isRowEditing ? (
                                    <TimeField className="input-field" style={{ height: 30, fontSize: '0.78rem' }} value={row.delayEndTime || ''} onChange={(e) => patchDelayRow(row.id, { delayEndTime: e.target.value })} />
                                  ) : (row.delayEndTime || '—')}
                                </td>
                                <td>
                                  {isRowEditing ? (
                                    <input type="text" className="input-field" style={{ height: 30, fontSize: '0.78rem' }} value={row.reason || ''} onChange={(e) => patchDelayRow(row.id, { reason: e.target.value })} />
                                  ) : (row.reason || '—')}
                                </td>
                                <td>
                                  {isRowEditing ? (
                                    <div style={{ display: 'flex', gap: 4 }}>
                                      <input type="number" min="0" className="input-field" style={{ height: 30, width: 54, fontSize: '0.78rem' }} value={row.hours} onChange={(e) => patchDelayRow(row.id, { hours: e.target.value })} />
                                      <input type="number" min="0" max="59" className="input-field" style={{ height: 30, width: 54, fontSize: '0.78rem' }} value={row.minutes} onChange={(e) => patchDelayRow(row.id, { minutes: e.target.value })} />
                                    </div>
                                  ) : (Number(row.durationMinutes) > 0 ? formatDelayDurationLabel(row.durationMinutes) : '—')}
                                </td>
                                <td>{row.addedBy || data.settings?.userName || userRole || 'Admin'}</td>
                                <td style={{ whiteSpace: 'nowrap', fontSize: '0.75rem', color: '#475569' }}>
                                  {row.createdAt ? formatDateAndTime(row.createdAt.split('T')[0], '') : '—'}
                                </td>
                                <td style={{ textAlign: 'center' }}>
                                  <div className="pp-action-group">
                                    <button
                                      type="button"
                                      className={isRowEditing ? 'pp-icon-btn is-resume' : 'pp-icon-btn is-edit'}
                                      title={isRowEditing ? 'Done editing' : 'Edit delay entry'}
                                      onClick={() => setEditingDelayId(isRowEditing ? null : row.id)}
                                    >
                                      {isRowEditing ? <Check size={13} /> : <Edit2 size={13} />}
                                    </button>
                                    <button
                                      type="button"
                                      className="pp-icon-btn is-del"
                                      title="Remove delay entry"
                                      onClick={() => removeDelayRow(row.id)}
                                    >
                                      <Trash2 size={13} />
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
                </div>

                {/* Form Footer */}
                <div className="ppf-footer">
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', margin: 0, fontWeight: 600, fontSize: '0.8rem', color: '#334155' }}>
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
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                    <button type="button" className="btn" onClick={() => { setDraftId(null); setIsModalOpen(false); setIsEditing(null); setEditingDelayId(null); }}>
                      Cancel
                    </button>
                    <SaveDraftButton
                      module="productionPlans"
                      title={formData.customer || formData.productName || 'Production Plan'}
                      payload={formData}
                      draftId={draftId}
                      sourceId={isEditing || ''}
                      onSaved={() => { setIsModalOpen(false); }}
                    />
                    <button type="submit" className="btn erp-primary-btn">
                      {isEditing ? 'Save Changes' : 'Confirm Plan'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

export default ProductionPlanning;

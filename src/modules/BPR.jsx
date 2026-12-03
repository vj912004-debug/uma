import { formatQty } from '../utils/numberFormat';
import QtyDecimalInput from '../components/QtyDecimalInput';
import React, { useState, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { generateDocNumber } from '../utils/numbering';
import { exportToPDF, viewPDF, padBPRBatchRows } from '../utils/pdfExport';
import DocDownloadButtons from '../components/DocDownloadButtons';
import { buildBlankBprPayload } from '../utils/bprHtml';
import { getStoredCompanyProfile } from '../utils/companyProfile';
import ExportButton from '../components/ExportButton';
import { currentLocalDateTime, formatDate, newestFirst } from '../utils/dateUtils';
import { keepStaffWindow } from '../utils/staffDataWindow';
import { useIsStaff } from '../hooks/useIsStaff';
import { Plus, Edit2, Trash2, Printer, FileText, List } from 'lucide-react';
import { numberInputValue, parseOptionalNumber } from '../utils/numberInput';
import SearchableSelect from '../components/SearchableSelect';
import DocCreationLogModal from '../components/DocCreationLogModal';
import ListFilterBar, { uniqueSortedOptions } from '../components/ListFilterBar';
import StatusTabBar from '../components/StatusTabBar';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import DateField from '../components/DateField';
import TimeField from '../components/TimeField';
import {
  getPartyProductForMR,
  getReceiptProductNames,
  getProductQty,
  getProductDrums,
  receiptProductOptions,
  enrichBPRForPrint,
  findBprForProductMicron,
  getProductMicronSlots,
  buildBprRowsForProduct,
  resolveReceiptProductName
} from '../utils/receiptProducts';

const emptyRow = (batchNo, drumNo, productName = '') => ({ batchNo, drumNo, productName, gross: '', tare: '', net: '' });
const emptyMetrics = () => ({ volBefore: '', volAfter: '', bd: '', td: '', micron: '' });
const emptyPreviousBulkDensity = () => ({
  asSuch: emptyMetrics(),
  finalPass: emptyMetrics(),
  ap: emptyMetrics(),
  fp: emptyMetrics(),
  fr: emptyMetrics(),
  clearance: emptyMetrics(),
  totalPassNeed: emptyMetrics()
});
const emptyBulkDensity = () => ({
  asSuch: emptyMetrics(),
  sp: emptyMetrics(),
  dp: emptyMetrics(),
  tp: emptyMetrics(),
  fp: emptyMetrics(),
  fip: emptyMetrics(),
  sip: emptyMetrics(),
  sep: emptyMetrics(),
  ep: emptyMetrics(),
  np: emptyMetrics()
});
const emptyMachineParams = () => ({
  micUsed: '', nm: '', tona: '', jetUsed: '', oil: '', venturyUsed: '',
  nv: '', dsv: '', mvd: '', mbd: '',
  compressor: '', compressorPressure: '', clearance: '', feedingPressure: '', millingPressure: ''
});

const calcNet = (gross, tare) => {
  if (gross === '' || gross === undefined || tare === '' || tare === undefined) return '';
  const g = parseFloat(gross);
  const t = parseFloat(tare);
  if (isNaN(g) || isNaN(t)) return '';
  return Math.max(0, g - t);
};

const sumNet = (rows) => (rows || []).reduce((s, r) => {
  const n = r.net !== '' && r.net !== undefined ? parseFloat(r.net) : calcNet(r.gross, r.tare);
  return s + (typeof n === 'number' && !isNaN(n) ? n : 0);
}, 0);

const sumGross = (rows) => (rows || []).reduce((s, r) => {
  const g = parseFloat(r.gross);
  return s + (!isNaN(g) && r.gross !== '' && r.gross != null ? g : 0);
}, 0);

const countFilledDrums = (rows) => (rows || []).filter((r) => r.batchNo || r.drumNo).length;

const normalizeRow = (r) => ({
  ...r,
  gross: numberInputValue(r.gross ?? ''),
  tare: numberInputValue(r.tare ?? ''),
  net: numberInputValue(r.net ?? '')
});

const displayNet = (net, gross, tare) => {
  const val = net !== '' && net !== undefined ? net : calcNet(gross, tare);
  return val === '' || val == null ? '' : (formatQty(val) || String(val));
};

const BPR = () => {
  const { data, updateData, updateItem, setData, incrementSerial, deleteItemSoftly, deleteDraft } = useAppContext();
  const staff = useIsStaff();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [statusTab, setStatusTab] = useState('pending');
  const [showCreationLog, setShowCreationLog] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBPR, setEditingBPR] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [selectedMR, setSelectedMR] = useState(null);
  const [activeTab, setActiveTab] = useState('page1');
  const [listView, setListView] = useState('page1');

  // BPR Form State
  const [form, setForm] = useState({
    bprNo: '',
    date: new Date().toISOString().split('T')[0],
    partyName: '',
    productName: '',
    totalInputQty: 0,
    psdRequirement: '90% < 10M',
    psdNote: '',
    specialNote: '',
    totalDrums: 0,
    doubleDispatch: false,
    receivedBatches: [],
    dispatchedBatches: [],
    cleaningChecklist: { equipmentCleaned: false, areaCleaned: false, lineClearance: false, bagClean: false },
    pressureMetrics: { grindingPressure: '', injectionPressure: '', feedingSP: '', feedingDP: '', feedingTP: '', millingFP: '', millingFiP: '' },
    packingConsumables: { fiberDrumsUsed: '', hdpeDrumsUsed: '', linersUsed: '', whiteLdBags: '', blackLdBags: '', brownTapes: '', drumUsed: '', otherDetails: '' },
    machineParams: emptyMachineParams(),
    previousBulkDensity: emptyPreviousBulkDensity(),
    bulkDensity: emptyBulkDensity(),
    processingSupervisor: '',
    materialReceivedDate: '',
    materialReceivedTime: '',
    committedDate: '',
    committedTime: '',
    processingStartDate: currentLocalDateTime().date,
    processingStartTime: currentLocalDateTime().time,
    sizingReportRequired: '',
    particleSizeResult: '',
    lumpsNetWeight: '',
    floorDustNetWeight: '',
    sampleNetWeight: '',
    irrecoverableLoss: '',
    processLoss: '',
    dispatchRemark: '',
    remark: '',
    filterBagPacked: false,
    processCompletionDate: '',
    processCompletionTime: ''
  });

  const totalReceivedNet = sumNet(form.receivedBatches);
  const totalDispatchedNet = sumNet(form.dispatchedBatches);
  const totalReceivedGross = sumGross(form.receivedBatches);
  const totalDispatchedGross = sumGross(form.dispatchedBatches);

  const buildEmptyBPRForm = (docNo) => ({
    bprNo: docNo,
    date: new Date().toISOString().split('T')[0],
    partyName: '',
    productName: '',
    totalInputQty: '',
    psdRequirement: '90% < 10M',
    psdNote: '',
    specialNote: '',
    totalDrums: 0,
    doubleDispatch: false,
    receivedBatches: padBPRBatchRows([emptyRow('', '1')]),
    dispatchedBatches: padBPRBatchRows([emptyRow('', '1')]),
    cleaningChecklist: { equipmentCleaned: false, areaCleaned: false, lineClearance: false, bagClean: false },
    pressureMetrics: { grindingPressure: '', injectionPressure: '', feedingSP: '', feedingDP: '', feedingTP: '', millingFP: '', millingFiP: '' },
    packingConsumables: { fiberDrumsUsed: '', hdpeDrumsUsed: '', linersUsed: '', whiteLdBags: '', blackLdBags: '', brownTapes: '', drumUsed: '', otherDetails: '' },
    machineParams: emptyMachineParams(),
    previousBulkDensity: emptyPreviousBulkDensity(),
    bulkDensity: emptyBulkDensity(),
    processingSupervisor: '',
    materialReceivedDate: '',
    materialReceivedTime: '',
    committedDate: '',
    committedTime: '',
    processingStartDate: currentLocalDateTime().date,
    processingStartTime: currentLocalDateTime().time,
    sizingReportRequired: '',
    particleSizeResult: '',
    lumpsNetWeight: '',
    floorDustNetWeight: '',
    sampleNetWeight: '',
    irrecoverableLoss: '',
    processLoss: '',
    dispatchRemark: '',
    remark: '',
    filterBagPacked: false,
    processCompletionDate: '',
    processCompletionTime: ''
  });

  const handleCreateNew = (openTab = 'page1') => {
    setDraftId(null);
    setSelectedMR(null);
    setEditingBPR(null);
    setActiveTab(openTab);
    const bprSerial = data.settings?.serials?.BPR || 1;
    const docNo = generateDocNumber('BPR', bprSerial, new Date());
    setForm(buildEmptyBPRForm(docNo));
    setIsModalOpen(true);
  };

  const handleCreate = (mr, productName = '', openTab = 'page1', psdReq = '') => {
    setDraftId(null);
    setSelectedMR(mr);
    setEditingBPR(null);
    setActiveTab(openTab);

    const bprSerial = data.settings?.serials?.BPR || 1;
    const docNo = generateDocNumber('BPR', bprSerial, new Date());
    const prodOpts = receiptProductOptions(mr, data);
    const productNames = getReceiptProductNames(mr, prodOpts);
    const liveBprs = (data.bprs || []).filter((b) => !b.isDeleted);
    const pendingName = productNames.find((n) => {
      const slots = getProductMicronSlots(mr, n, prodOpts);
      return slots.some((m) => !findBprForProductMicron(liveBprs, mr.id, n, m));
    });
    const prod = resolveReceiptProductName(
      mr,
      productName || pendingName || productNames[0] || mr.productName,
      prodOpts
    ) || productName || pendingName || productNames[0] || mr.productName || '';
    const micron = String(psdReq || '').trim()
      || getProductMicronSlots(mr, prod, prodOpts).find((m) => !findBprForProductMicron(liveBprs, mr.id, prod, m))
      || '';
    const built = buildBprRowsForProduct(mr, prod, { ...prodOpts, psdReq: micron });
    const prodConfig = getPartyProductForMR(mr, data, prod, micron);
    const firstBatch = built.batches[0];
    const psdRequirement = micron || firstBatch?.psdReq || built.psdReq || prodConfig?.psdReq || '90% < 10M';
    const psdNote = prodConfig?.psdNote || '';
    const specialNote = prodConfig?.specialNote || '';
    const drumTotal = built.drums || 0;
    const paddedReceived = padBPRBatchRows(built.receivedRows);
    const paddedDispatched = padBPRBatchRows(built.dispatchedRows);

    setForm({
      bprNo: docNo,
      date: new Date().toISOString().split('T')[0],
      partyName: mr.partyName,
      productName: built.productName || prod,
      totalInputQty: built.qty,
      psdRequirement,
      psdNote,
      specialNote,
      totalDrums: drumTotal,
      doubleDispatch: false,
      receivedBatches: paddedReceived,
      dispatchedBatches: paddedDispatched,
      cleaningChecklist: { equipmentCleaned: false, areaCleaned: false, lineClearance: false, bagClean: false },
      pressureMetrics: { grindingPressure: '', injectionPressure: '', feedingSP: '', feedingDP: '', feedingTP: '', millingFP: '', millingFiP: '' },
      packingConsumables: {
        fiberDrumsUsed: '',
        hdpeDrumsUsed: '',
        linersUsed: '',
        whiteLdBags: '',
        blackLdBags: '',
        brownTapes: '',
        drumUsed: drumTotal ? String(drumTotal) : '',
        otherDetails: ''
      },
      machineParams: emptyMachineParams(),
      previousBulkDensity: emptyPreviousBulkDensity(),
      bulkDensity: emptyBulkDensity(),
      processingSupervisor: '',
      materialReceivedDate: mr.date || '',
      materialReceivedTime: mr.time || '',
      committedDate: '',
      committedTime: '',
      processingStartDate: currentLocalDateTime().date,
      processingStartTime: currentLocalDateTime().time,
      sizingReportRequired: '',
      particleSizeResult: '',
      lumpsNetWeight: '',
      floorDustNetWeight: '',
      sampleNetWeight: '',
      irrecoverableLoss: '',
      processLoss: '',
      dispatchRemark: '',
      remark: '',
      filterBagPacked: false,
      processCompletionDate: '',
      processCompletionTime: ''
    });

    setIsModalOpen(true);
  };

  const applyFormProduct = (prodName) => {
    if (!selectedMR) {
      setForm((prev) => ({ ...prev, productName: prodName }));
      return;
    }
    const prodOpts = receiptProductOptions(selectedMR, data);
    const name = resolveReceiptProductName(selectedMR, prodName, prodOpts) || prodName;
    const prodConfig = getPartyProductForMR(selectedMR, data, name);
    const built = buildBprRowsForProduct(selectedMR, name, prodOpts);
    const drumTotal = built.drums || 0;
    setForm((prev) => ({
      ...prev,
      productName: built.productName || name,
      totalInputQty: built.qty,
      totalDrums: drumTotal,
      psdRequirement: prodConfig?.psdReq || prev.psdRequirement || '90% < 10M',
      psdNote: prodConfig?.psdNote || '',
      specialNote: prodConfig?.specialNote || prev.specialNote || '',
      receivedBatches: padBPRBatchRows(built.receivedRows),
      dispatchedBatches: padBPRBatchRows(built.dispatchedRows),
      packingConsumables: {
        ...(prev.packingConsumables || {}),
        drumUsed: drumTotal ? String(drumTotal) : (prev.packingConsumables?.drumUsed || '')
      }
    }));
  };

  const handleEdit = (bpr, openTab = 'page1') => {
    if (!guardEdit({ moduleKey: 'bprs', moduleLabel: 'BPR', record: bpr, label: bpr?.bprNo, path: '/bpr' })) return;
    setEditingBPR(bpr);
    setActiveTab(openTab);
    const mr = data.materialReceipts.find(m => m.id === bpr.receiptId);
    setSelectedMR(mr || null);
    const prodConfig = mr ? getPartyProductForMR(mr, data, bpr.productName) : null;
    let receivedBatches = (bpr.receivedBatches || []).map(normalizeRow);
    let dispatchedBatches = (bpr.dispatchedBatches || []).map(normalizeRow);
    const filledReceived = receivedBatches.filter((r) => r.batchNo || r.drumNo);
    const filledDispatched = dispatchedBatches.filter((r) => r.batchNo || r.drumNo);
    if (filledReceived.length && !filledDispatched.length) {
      receivedBatches = padBPRBatchRows(filledReceived);
      dispatchedBatches = padBPRBatchRows(filledReceived.map((r) => emptyRow(r.batchNo, r.drumNo)));
    } else {
      receivedBatches = padBPRBatchRows(receivedBatches);
      dispatchedBatches = padBPRBatchRows(dispatchedBatches);
    }
    const drumTotal =
      bpr.totalDrums ||
      filledDispatched.length ||
      filledReceived.length ||
      0;
    setForm({
      ...bpr,
      psdNote: bpr.psdNote || prodConfig?.psdNote || '',
      specialNote: bpr.specialNote || prodConfig?.specialNote || bpr.remarks || '',
      psdRequirement: bpr.psdRequirement || prodConfig?.psdReq || '90% < 10M',
      totalDrums: drumTotal,
      receivedBatches,
      dispatchedBatches,
      cleaningChecklist: { equipmentCleaned: false, areaCleaned: false, lineClearance: false, bagClean: false, ...(bpr.cleaningChecklist || {}) },
      packingConsumables: {
        fiberDrumsUsed: '', hdpeDrumsUsed: '', linersUsed: '', whiteLdBags: '', blackLdBags: '', brownTapes: '', drumUsed: '', otherDetails: '',
        ...(bpr.packingMaterials || {}),
        ...(bpr.packingConsumables || {}),
        drumUsed: bpr.packingConsumables?.drumUsed || bpr.packingMaterials?.drumUsed || (drumTotal ? String(drumTotal) : '')
      },
      machineParams: { ...emptyMachineParams(), ...(bpr.machineParams || {}) },
      pressureMetrics: {
        grindingPressure: '',
        injectionPressure: '',
        feedingSP: '',
        feedingDP: '',
        feedingTP: '',
        millingFP: '',
        millingFiP: '',
        ...(bpr.pressureMetrics || {})
      },
      previousBulkDensity: { ...emptyPreviousBulkDensity(), ...(bpr.previousBulkDensity || {}) },
      bulkDensity: { ...emptyBulkDensity(), ...(bpr.bulkDensity || {}) }
    });
    setIsModalOpen(true);
  };

  const toggleDoubleDispatch = () => {
    const nextVal = !form.doubleDispatch;
    setForm(prev => {
      const dataRows = prev.receivedBatches.filter(r => r.batchNo);
      let nextDispatch = [];
      if (nextVal) {
        dataRows.forEach(r => {
          nextDispatch.push({ ...r, drumNo: `${r.drumNo}A` });
          nextDispatch.push({ ...r, drumNo: `${r.drumNo}B` });
        });
      } else {
        nextDispatch = dataRows.map(r => ({ ...r }));
      }
      return {
        ...prev,
        doubleDispatch: nextVal,
        dispatchedBatches: padBPRBatchRows(nextDispatch)
      };
    });
  };

  const handleCellChange = (tableKey, idx, field, val) => {
    setForm(prev => {
      const list = [...prev[tableKey]];
      const item = { ...list[idx] };
      if (field === 'batchNo' || field === 'drumNo') {
        item[field] = val;
      } else {
        item[field] = parseOptionalNumber(val);
        if (field === 'gross' || field === 'tare') {
          item.net = calcNet(item.gross, item.tare);
        }
      }
      list[idx] = item;
      return { ...prev, [tableKey]: list };
    });
  };

  const addCustomRow = (tableKey) => {
    setForm(prev => ({
      ...prev,
      [tableKey]: [...prev[tableKey], emptyRow('Custom', (prev[tableKey].length + 1).toString())]
    }));
  };

  const buildBatchGroups = (rows) => {
    const batchGroups = [];
    const map = {};
    const parseWt = (v) => (v === '' || v === undefined || v === null ? 0 : parseFloat(v) || 0);
    rows.forEach((r, idx) => {
      const key = String(r.batchNo ?? '').trim() || '—';
      if (!map[key]) {
        map[key] = { batchNo: key, rows: [], gross: 0, tare: 0, net: 0 };
        batchGroups.push(map[key]);
      }
      const net = r.net !== '' && r.net !== undefined && r.net !== null
        ? parseWt(r.net)
        : Math.max(0, parseWt(r.gross) - parseWt(r.tare));
      map[key].rows.push({ r, idx, netVal: net });
      map[key].gross += parseWt(r.gross);
      map[key].tare += parseWt(r.tare);
      map[key].net += net;
    });
    return batchGroups;
  };

  const renderWeightTable = (tableKey, title) => {
    const batchGroups = buildBatchGroups(form[tableKey] || []);
    return (
      <div style={{ background: 'var(--input-bg)', padding: '0.75rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
          <h4 style={{ margin: 0, fontSize: '0.95rem' }}>{title}</h4>
          <button type="button" className="btn" style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem' }} onClick={() => addCustomRow(tableKey)}>+ Add Row</button>
        </div>
        <div style={{ maxHeight: '400px', overflowY: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-muted)' }}>
                <th style={{ padding: '0.35rem' }}>Batch No</th>
                <th style={{ padding: '0.35rem' }}>Drum No</th>
                <th style={{ padding: '0.35rem' }}>Gross</th>
                <th style={{ padding: '0.35rem' }}>Tare</th>
                <th style={{ padding: '0.35rem' }}>Net</th>
              </tr>
            </thead>
            <tbody>
              {batchGroups.map(group => (
                <React.Fragment key={`${tableKey}-batch-${group.batchNo}`}>
                  {group.rows.map(({ r, idx, netVal }) => (
                    <tr key={idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.25rem' }}>
                        <input type="text" className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem' }} value={r.batchNo || ''} onChange={e => handleCellChange(tableKey, idx, 'batchNo', e.target.value)} />
                      </td>
                      <td style={{ padding: '0.25rem' }}>
                        <input type="text" className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem', width: '60px' }} value={r.drumNo || ''} onChange={e => handleCellChange(tableKey, idx, 'drumNo', e.target.value)} />
                      </td>
                      <td style={{ padding: '0.25rem' }}>
                        <QtyDecimalInput allowEmpty className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem' }} placeholder="—" value={r.gross} onChange={(v) => handleCellChange(tableKey, idx, 'gross', v)} />
                      </td>
                      <td style={{ padding: '0.25rem' }}>
                        <QtyDecimalInput allowEmpty className="input-field" style={{ padding: '0.25rem', fontSize: '0.8rem' }} placeholder="—" value={r.tare} onChange={(v) => handleCellChange(tableKey, idx, 'tare', v)} />
                      </td>
                      <td style={{ padding: '0.25rem', fontWeight: 600, color: 'var(--accent-primary)' }}>
                        {netVal > 0 ? formatQty(netVal) : displayNet(r.net, r.gross, r.tare)}
                      </td>
                    </tr>
                  ))}
                  <tr style={{ background: 'rgba(155, 98, 196, 0.1)', borderBottom: '2px solid var(--accent-primary)' }}>
                    <td colSpan={2} style={{ padding: '0.45rem 0.35rem', textAlign: 'right', fontWeight: 800, color: 'var(--accent-primary)', fontSize: '0.8rem' }}>
                      TOTAL — Batch {group.batchNo}
                    </td>
                    <td style={{ padding: '0.45rem 0.35rem', fontWeight: 700, textAlign: 'center', fontSize: '0.8rem' }}>{formatQty(group.gross)}</td>
                    <td style={{ padding: '0.45rem 0.35rem', fontWeight: 700, textAlign: 'center', fontSize: '0.8rem' }}>{formatQty(group.tare)}</td>
                    <td style={{ padding: '0.45rem 0.35rem', fontWeight: 800, color: 'var(--accent-primary)' }}>{formatQty(group.net)}</td>
                  </tr>
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ marginTop: '0.75rem', display: 'flex', justifyContent: 'space-between', gap: '1rem', fontSize: '0.85rem', fontWeight: 'bold', borderTop: '1px solid var(--border-color)', paddingTop: '0.5rem' }}>
          <span>GRAND TOTAL:</span>
          <span style={{ display: 'flex', gap: '1rem', color: 'var(--accent-primary)' }}>
            <span>Gross: {formatQty(tableKey === 'receivedBatches' ? totalReceivedGross : totalDispatchedGross)} Kg</span>
            <span>Net: {formatQty(tableKey === 'receivedBatches' ? totalReceivedNet : totalDispatchedNet)} Kg</span>
          </span>
        </div>
      </div>
    );
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const filledDrums = Math.max(
      countFilledDrums(form.dispatchedBatches),
      countFilledDrums(form.receivedBatches),
      parseInt(form.totalDrums, 10) || 0
    );
    const pc = { ...(form.packingConsumables || {}) };
    if (!pc.drumUsed && filledDrums) pc.drumUsed = String(filledDrums);
    const linkedMr = selectedMR || data.materialReceipts.find((m) => m.id === (editingBPR?.receiptId || form.receiptId));
    const resolvedProduct = linkedMr && !String(form.productName || '').includes(',')
      ? (resolveReceiptProductName(linkedMr, form.productName, receiptProductOptions(linkedMr, data)) || form.productName)
      : form.productName;
    const finalDoc = {
      ...form,
      receiptId: editingBPR?.receiptId || selectedMR?.id || '',
      partyName: form.partyName,
      productName: resolvedProduct,
      selectedProducts: resolvedProduct && !String(resolvedProduct).includes(',')
        ? [resolvedProduct]
        : (form.selectedProducts || []),
      totalDrums: filledDrums || form.totalDrums || 0,
      packingConsumables: pc,
      totalReceivedNet,
      totalDispatchedNet,
      totalReceivedGross,
      totalDispatchedGross
    };

    if (editingBPR) {
      if (!saveLockedEdit('bprs', editingBPR.id, finalDoc, { moduleLabel: 'BPR', label: finalDoc.bprNo || editingBPR.bprNo, path: '/bpr' })) return;
    } else {
      updateData('bprs', { ...finalDoc, id: Date.now().toString() });
      incrementSerial('BPR');
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setIsModalOpen(false);
  };

  const deleteBPR = (id) => {
    if (window.confirm("Delete this BPR record?")) {
      deleteItemSoftly('bprs', id);
    }
  };

  const pendingBprJobs = useMemo(() => {
    const liveBprs = (data.bprs || []).filter((b) => !b.isDeleted);
    const jobs = [];
    (data.materialReceipts || []).forEach((mr) => {
      const prodOpts = receiptProductOptions(mr, data);
      const names = getReceiptProductNames(mr, prodOpts);
      const products = names.length ? names : [mr.productName].filter(Boolean);
      if (!products.length) products.push('');
      products.forEach((productName) => {
        const slots = productName ? getProductMicronSlots(mr, productName, prodOpts) : [''];
        slots.forEach((micron) => {
          if (findBprForProductMicron(liveBprs, mr.id, productName || '', micron)) return;
          const built = productName
            ? buildBprRowsForProduct(mr, productName, { ...prodOpts, psdReq: micron })
            : null;
          jobs.push({
            mr,
            productName,
            psdReq: micron,
            qty: built ? built.qty : (mr.totalQty || 0),
            drums: built ? built.drums : (mr.totalDrums || 0)
          });
        });
      });
    });
    return newestFirst(jobs, (job) => job.mr);
  }, [data]);

  const bprList = keepStaffWindow(newestFirst(data.bprs || []), staff);
  const partyOptions = useMemo(() => uniqueSortedOptions(bprList.map((b) => b.partyName)), [bprList]);
  const productOptions = useMemo(() => uniqueSortedOptions(bprList.map((b) => b.productName)), [bprList]);
  const filteredBPRs = bprList.filter((b) => {
    if (partyFilter && (b.partyName || '') !== partyFilter) return false;
    if (productFilter && (b.productName || '') !== productFilter) return false;
    if (!searchTerm) return true;
    const q = searchTerm.toLowerCase();
    return (
      (b.bprNo || '').toLowerCase().includes(q) ||
      (b.partyName || '').toLowerCase().includes(q) ||
      (b.productName || '').toLowerCase().includes(q)
    );
  });

  const tableCols = [
    { key: 'bprNo', label: 'BPR No' },
    { key: 'partyName', label: 'Party Name' },
    { key: 'productName', label: 'Product Name' },
    { key: 'totalDispatchedNet', label: 'Total Net Weight (Kg)' },
    { key: 'totalDispatchedGross', label: 'Total Gross Weight (Kg)' }
  ];

  const pageTabBtn = (id, label) => ({
    background: (listView === id ? 'rgba(155, 98, 196, 0.12)' : 'transparent'),
    color: (listView === id ? 'var(--accent-primary)' : 'var(--text-muted)'),
    border: (listView === id ? '1px solid var(--accent-primary)' : '1px solid var(--border-color)'),
    padding: '0.45rem 1rem',
    borderRadius: '8px',
    fontSize: '0.9rem',
    fontWeight: 600,
    cursor: 'pointer'
  });

  const handleDownloadBlankBpr = () => {
    const payload = buildBlankBprPayload({
      partyName: '',
      productName: '',
      companyProfile: data.companyProfile || getStoredCompanyProfile()
    });
    exportToPDF('BPR', payload);
  };

  return (
    <div>
      <header style={{ marginBottom: '2rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', flexWrap: 'wrap' }}>
          <div>
            <h1 style={{ fontSize: '2rem', fontWeight: 700, margin: 0 }}>Batch Processing Records (BPR)</h1>
            <p style={{ color: 'var(--text-muted)', margin: '0.35rem 0 0' }}>Monitor milled batches and double-check dispatched weights.</p>
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem', flexWrap: 'wrap' }}>
              <button type="button" className="btn" style={pageTabBtn('page1', 'Page 1')} onClick={() => setListView('page1')}>
                Page 1 — Batch Processing Record
              </button>
              <button type="button" className="btn" style={pageTabBtn('page2', 'Page 2')} onClick={() => setListView('page2')}>
                Page 2 — Batch Packing Record
              </button>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              style={{ border: '1px solid var(--accent-primary)', color: 'var(--accent-primary)', background: 'rgba(155, 98, 196, 0.08)' }}
              onClick={handleDownloadBlankBpr}
              title="Download blank Batch Processing + Packing Record (2 pages)"
            >
              <FileText size={18} /> Blank BPR Sheet
            </button>
            {!staff && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setShowCreationLog(true)}
            >
              <List size={18} /> BPR Log ({bprList.length})
            </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleCreateNew(listView === 'page2' ? 'page2' : 'page1')}
            >
              <Plus size={18} /> Create New BPR
            </button>
            <ExportButton data={filteredBPRs} columns={tableCols} filename="BPR_Records" title="Batch Processing Records" groupBy="partyName" docType="BPR" />
          </div>
        </div>
      </header>
      <DraftTray module="bprs" onOpen={(draft) => {
        const source = draft.sourceId
          ? (data.bprs || []).find((row) => String(row.id) === String(draft.sourceId) && !row.isDeleted) || null
          : null;
        const mr = (data.materialReceipts || []).find((row) => String(row.id) === String(draft.payload?.receiptId || source?.receiptId));
        setSelectedMR(mr || null);
        setEditingBPR(source);
        setForm((prev) => ({ ...prev, ...(draft.payload || {}) }));
        setDraftId(draft.id);
        setIsModalOpen(true);
      }} />

      <DocCreationLogModal
        open={showCreationLog}
        onClose={() => setShowCreationLog(false)}
        title="BPR Log"
        rows={bprList}
        auditLogs={data.auditLogs}
        module="bprs"
        searchPlaceholder="Search by BPR no, party, product, or done by..."
        getSearchText={(row) => `${row.bprNo || ''} ${row.partyName || ''} ${row.productName || ''}`}
        onEdit={(row) => {
          setShowCreationLog(false);
          handleEdit(row);
        }}
        onDelete={(row) => deleteBPR(row.id)}
        columns={[
          { key: 'bprNo', label: 'BPR No' },
          { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
          { key: 'partyName', label: 'Party' },
          { key: 'productName', label: 'Product' },
          {
            key: 'totalDispatchedNet',
            label: 'Dispatched (Kg)',
            render: (r) => formatQty(r.totalDispatchedNet)
          }
        ]}
      />

      {listView === 'page1' && (
      <>
      <ListFilterBar
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        placeholder="Search BPR No, customer or chemical..."
        partyFilter={partyFilter}
        onPartyChange={setPartyFilter}
        partyOptions={partyOptions}
        productFilter={productFilter}
        onProductChange={setProductFilter}
        productOptions={productOptions}
      />

      <StatusTabBar
        value={statusTab}
        onChange={setStatusTab}
        allCount={pendingBprJobs.length + bprList.length}
        pendingCount={pendingBprJobs.length}
        completedCount={bprList.length}
      />

      {statusTab === 'pending' ? (
        <div className="premium-card">
          <h3 style={{ marginBottom: '1.5rem' }}>Awaiting BPR</h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                  <th style={{ padding: '0.75rem' }}>Sr. No</th>
                  <th style={{ padding: '0.75rem' }}>M.R. Number</th>
                  <th style={{ padding: '0.75rem' }}>Party</th>
                  <th style={{ padding: '0.75rem' }}>Product</th>
                  <th style={{ padding: '0.75rem' }}>Qty / Drums</th>
                  <th style={{ padding: '0.75rem' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pendingBprJobs.length === 0 ? (
                  <tr><td colSpan="6" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>No receipts awaiting processing.</td></tr>
                ) : (
                  pendingBprJobs.map((job, idx) => (
                    <tr key={`${job.mr.id}_${job.productName || 'default'}_${job.psdReq || ''}`} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.75rem' }}>{idx + 1}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600, color: 'var(--accent-primary)' }}>{job.mr.receiptNo}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600 }}>{job.mr.partyName}</td>
                      <td style={{ padding: '0.75rem' }}>
                        {job.productName || job.mr.productName}
                        {job.psdReq ? (
                          <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)' }}>{job.psdReq}</span>
                        ) : null}
                      </td>
                      <td style={{ padding: '0.75rem' }}>{formatQty(job.qty)} Kg ({job.drums} Drums)</td>
                      <td style={{ padding: '0.75rem' }}>
                        <button type="button" className="btn btn-primary" style={{ padding: '0.3rem 0.75rem', fontSize: '0.8rem' }} onClick={() => handleCreate(job.mr, job.productName, 'page1', job.psdReq)}>
                          Generate BPR
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="premium-card">
          <h3 style={{ marginBottom: '1.5rem' }}>BPR Production Log</h3>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                  <th style={{ padding: '0.75rem' }}>Sr. No</th>
                  <th style={{ padding: '0.75rem' }}>BPR No</th>
                  <th style={{ padding: '0.75rem' }}>Party Name</th>
                  <th style={{ padding: '0.75rem' }}>Product</th>
                  <th style={{ padding: '0.75rem' }}>Drums (Net)</th>
                  <th style={{ padding: '0.75rem' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredBPRs.length === 0 ? (
                  <tr><td colSpan="6" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>No BPR records found.</td></tr>
                ) : (
                  filteredBPRs.map((bpr, idx) => (
                    <tr key={bpr.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.75rem' }}>{idx + 1}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600, color: 'var(--accent-primary)' }}>{bpr.bprNo}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600 }}>{bpr.partyName}</td>
                      <td style={{ padding: '0.75rem' }}>{bpr.productName}</td>
                      <td style={{ padding: '0.75rem' }}>
                        <span>{bpr.totalDrums || countFilledDrums(bpr.dispatchedBatches) || countFilledDrums(bpr.receivedBatches) || 0} Drums</span>
                        <span style={{ display: 'block', fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                          Gross: {formatQty(bpr.totalDispatchedGross ?? sumGross(bpr.dispatchedBatches || []))} Kg
                        </span>
                        <span style={{ display: 'block', fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                          Net: {formatQty(bpr.totalDispatchedNet ?? sumNet(bpr.dispatchedBatches || []))} Kg
                        </span>
                      </td>
                      <td style={{ padding: '0.75rem' }}>
                        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                          {!staff && <button type="button" onClick={() => viewPDF('BPR', enrichBPRForPrint(bpr, data))} title="Print" style={{ background: 'transparent', border: 'none', color: 'var(--accent-primary)', cursor: 'pointer' }}><Printer size={14} /></button>}
                          <DocDownloadButtons docType="BPR" title="Batch Processing Record" getData={() => enrichBPRForPrint(bpr, data)} />
                          {!staff && <button type="button" onClick={() => handleEdit(bpr)} title="Edit" style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}><Edit2 size={14} /></button>}
                          {!staff && <button type="button" onClick={() => deleteBPR(bpr.id)} title="Delete" style={{ background: 'transparent', border: 'none', color: 'rgba(239,68,68,0.6)', cursor: 'pointer' }}><Trash2 size={14} /></button>}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </>
      )}

      {listView === 'page2' && (
      <>
        <ListFilterBar
          searchTerm={searchTerm}
          onSearchChange={setSearchTerm}
          placeholder="Search BPR No, customer or product..."
          partyFilter={partyFilter}
          onPartyChange={setPartyFilter}
          partyOptions={partyOptions}
          productFilter={productFilter}
          onProductChange={setProductFilter}
          productOptions={productOptions}
        />

        <div className="premium-card">
          <h3 style={{ marginBottom: '0.5rem' }}>Batch Packing & Weight Records</h3>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1.25rem' }}>
            Received vs dispatched drum weights. Select a record to enter or edit packing weights.
          </p>

          {pendingBprJobs.length > 0 && (
            <div style={{ marginBottom: '1.5rem' }}>
              <h4 style={{ margin: '0 0 0.75rem', fontSize: '0.95rem', color: 'var(--accent-primary)' }}>Weight Entry</h4>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                      <th style={{ padding: '0.5rem 0.75rem' }}>Sr. No</th>
                      <th style={{ padding: '0.5rem 0.75rem' }}>M.R. Number</th>
                      <th style={{ padding: '0.5rem 0.75rem' }}>Product</th>
                      <th style={{ padding: '0.5rem 0.75rem' }}>Drums</th>
                      <th style={{ padding: '0.5rem 0.75rem' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pendingBprJobs.map((job, idx) => (
                      <tr key={`${job.mr.id}_${job.productName || 'default'}`} style={{ borderBottom: '1px solid var(--border-color)' }}>
                        <td style={{ padding: '0.5rem 0.75rem' }}>{idx + 1}</td>
                        <td style={{ padding: '0.5rem 0.75rem', fontWeight: 600, color: 'var(--accent-primary)' }}>{job.mr.receiptNo}</td>
                        <td style={{ padding: '0.5rem 0.75rem' }}>{job.productName || job.mr.productName}</td>
                        <td style={{ padding: '0.5rem 0.75rem' }}>{job.drums || 0}</td>
                        <td style={{ padding: '0.5rem 0.75rem' }}>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }}
                            onClick={() => handleCreate(job.mr, job.productName, 'page2')}
                          >
                            Enter Weights
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-color)', color: 'var(--text-muted)' }}>
                  <th style={{ padding: '0.75rem' }}>Sr. No</th>
                  <th style={{ padding: '0.75rem' }}>BPR No</th>
                  <th style={{ padding: '0.75rem' }}>Party</th>
                  <th style={{ padding: '0.75rem' }}>Product</th>
                  <th style={{ padding: '0.75rem' }}>Received Net (Kg)</th>
                  <th style={{ padding: '0.75rem' }}>Dispatched Net (Kg)</th>
                  <th style={{ padding: '0.75rem' }}>Drums</th>
                  <th style={{ padding: '0.75rem' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredBPRs.length === 0 ? (
                  <tr><td colSpan="8" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>No BPR weight records found.</td></tr>
                ) : (
                  filteredBPRs.map((bpr, idx) => (
                    <tr key={bpr.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.75rem' }}>{idx + 1}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600, color: 'var(--accent-primary)' }}>{bpr.bprNo}</td>
                      <td style={{ padding: '0.75rem', fontWeight: 600 }}>{bpr.partyName}</td>
                      <td style={{ padding: '0.75rem' }}>{bpr.productName}</td>
                      <td style={{ padding: '0.75rem' }}>{formatQty(bpr.totalReceivedNet ?? sumNet(bpr.receivedBatches || []))}</td>
                      <td style={{ padding: '0.75rem' }}>{formatQty(bpr.totalDispatchedNet ?? sumNet(bpr.dispatchedBatches || []))}</td>
                      <td style={{ padding: '0.75rem' }}>{bpr.totalDrums || countFilledDrums(bpr.dispatchedBatches) || countFilledDrums(bpr.receivedBatches) || 0}</td>
                      <td style={{ padding: '0.75rem' }}>
                        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                          {!staff && <button type="button" className="btn btn-primary" style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }} onClick={() => handleEdit(bpr, 'page2')}>Edit Weights</button>}
                          {!staff && <button type="button" onClick={() => viewPDF('BPR', enrichBPRForPrint(bpr, data))} title="Print" style={{ background: 'transparent', border: 'none', color: 'var(--accent-primary)', cursor: 'pointer' }}><Printer size={14} /></button>}
                          <DocDownloadButtons docType="BPR" title="Batch Processing Record" getData={() => enrichBPRForPrint(bpr, data)} />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </>
      )}

      {/* Embedded Generator Modal */}
      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="premium-card" style={{ width: '900px', maxWidth: '95%', maxHeight: '92vh', overflowY: 'auto' }}>
            <h2 style={{ marginBottom: '1rem' }}>{editingBPR ? 'Modify BPR' : 'Create Batch Processing Record (BPR)'}</h2>

            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem' }}>
              <button
                type="button"
                className="btn"
                onClick={() => setActiveTab('page1')}
                style={{
                  background: activeTab === 'page1' ? 'rgba(155, 98, 196, 0.12)' : 'transparent',
                  color: activeTab === 'page1' ? 'var(--accent-primary)' : 'var(--text-muted)',
                  border: activeTab === 'page1' ? '1px solid var(--accent-primary)' : '1px solid var(--border-color)'
                }}
              >
                Page 1 — Batch Processing Record
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setActiveTab('page2')}
                style={{
                  background: activeTab === 'page2' ? 'rgba(155, 98, 196, 0.12)' : 'transparent',
                  color: activeTab === 'page2' ? 'var(--accent-primary)' : 'var(--text-muted)',
                  border: activeTab === 'page2' ? '1px solid var(--accent-primary)' : '1px solid var(--border-color)'
                }}
              >
                Page 2 — Batch Packing Record
              </button>
            </div>
            
            <form onSubmit={handleSubmit}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
                <div>
                  <label>BPR Number</label>
                  <input type="text" className="input-field" value={form.bprNo} onChange={e => setForm({...form, bprNo: e.target.value})} style={{ color: 'var(--accent-primary)', fontWeight: 600 }} />
                </div>
                <div>
                  <label>BPR Date *</label>
                  <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
                </div>
                <div>
                  <label>Party Name</label>
                  <SearchableSelect
                    allowCustom
                    className="input-field"
                    placeholder="Select or type party name"
                    value={form.partyName}
                    onChange={e => setForm({...form, partyName: e.target.value})}
                  >
                    <option value="">Select or type party name</option>
                    {(data.parties || []).filter(p => !p.isDeleted).map(p => (
                      <option key={p.id} value={p.name}>{p.name}</option>
                    ))}
                  </SearchableSelect>
                </div>
                <div>
                  <label>Product Name</label>
                  {selectedMR ? (
                    <SearchableSelect
                      className="input-field"
                      value={form.productName}
                      disabled={!!editingBPR}
                      onChange={(e) => {
                        if (editingBPR) setForm({ ...form, productName: e.target.value });
                        else applyFormProduct(e.target.value);
                      }}
                    >
                      <option value="">Select product</option>
                      {form.productName && !getReceiptProductNames(selectedMR, receiptProductOptions(selectedMR, data)).includes(form.productName) && (
                        <option value={form.productName}>{form.productName}</option>
                      )}
                      {getReceiptProductNames(selectedMR, receiptProductOptions(selectedMR, data)).map((name) => (
                        <option key={name} value={name}>{name}</option>
                      ))}
                    </SearchableSelect>
                  ) : (
                    <input type="text" className="input-field" value={form.productName} onChange={e => setForm({...form, productName: e.target.value})} />
                  )}
                </div>
                <div>
                  <label>PSD Requirement *</label>
                  <input type="text" className="input-field" required value={form.psdRequirement} onChange={e => setForm({...form, psdRequirement: e.target.value})} />
                </div>
                <div>
                  <label>PSD Note</label>
                  <textarea className="input-field" rows={5} value={form.psdNote || ''} onChange={e => setForm({...form, psdNote: e.target.value})} placeholder={'One detail per line'} />
                </div>
                <div>
                  <label>Special Note</label>
                  <textarea className="input-field" rows={5} value={form.specialNote || ''} onChange={e => setForm({...form, specialNote: e.target.value})} placeholder={'One detail per line'} />
                </div>
              </div>

              {activeTab === 'page1' && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1.5rem', marginBottom: '1.5rem', background: 'var(--input-bg)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                    <div>
                      <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.95rem', color: 'var(--accent-primary)' }}>Operational Cleaning</h4>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
                        <input type="checkbox" checked={form.cleaningChecklist.equipmentCleaned} onChange={e => setForm({...form, cleaningChecklist: {...form.cleaningChecklist, equipmentCleaned: e.target.checked}})} />
                        Equipment Cleaned
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
                        <input type="checkbox" checked={form.cleaningChecklist.areaCleaned} onChange={e => setForm({...form, cleaningChecklist: {...form.cleaningChecklist, areaCleaned: e.target.checked}})} />
                        Area Cleaned
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem' }}>
                        <input type="checkbox" checked={form.cleaningChecklist.lineClearance} onChange={e => setForm({...form, cleaningChecklist: {...form.cleaningChecklist, lineClearance: e.target.checked}})} />
                        Line Clearance Received
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.5rem', fontSize: '0.85rem' }}>
                        <input type="checkbox" checked={form.cleaningChecklist.bagClean} onChange={e => setForm({...form, cleaningChecklist: {...form.cleaningChecklist, bagClean: e.target.checked}})} />
                        Bag clean & black spot free
                      </label>
                    </div>
                    <div>
                      <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.95rem', color: 'var(--accent-primary)' }}>Processing Timeline</h4>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', marginBottom: '0.75rem' }}>
                        <div>
                          <label style={{ fontSize: '0.75rem' }}>Material Received Date</label>
                          <DateField className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} value={form.materialReceivedDate || ''} onChange={e => setForm({...form, materialReceivedDate: e.target.value})} />
                        </div>
                        <div>
                          <label style={{ fontSize: '0.75rem' }}>Time</label>
                          <TimeField className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} value={form.materialReceivedTime || ''} onChange={e => setForm({...form, materialReceivedTime: e.target.value})} />
                        </div>
                        <div>
                          <label style={{ fontSize: '0.75rem' }}>Committed Date</label>
                          <DateField className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} value={form.committedDate || ''} onChange={e => setForm({...form, committedDate: e.target.value})} />
                        </div>
                        <div>
                          <label style={{ fontSize: '0.75rem' }}>Time</label>
                          <TimeField className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} value={form.committedTime || ''} onChange={e => setForm({...form, committedTime: e.target.value})} />
                        </div>
                        <div>
                          <label style={{ fontSize: '0.75rem' }}>Processing Start Date</label>
                          <DateField className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} value={form.processingStartDate || ''} onChange={e => setForm({...form, processingStartDate: e.target.value})} />
                        </div>
                        <div>
                          <label style={{ fontSize: '0.75rem' }}>Time</label>
                          <TimeField className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} value={form.processingStartTime || ''} onChange={e => setForm({...form, processingStartTime: e.target.value})} />
                        </div>
                      </div>
                    </div>
                    <div>
                      <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.95rem', color: 'var(--accent-primary)' }}>Pressure Metrics</h4>
                      <div style={{ marginBottom: '0.5rem' }}>
                        <label style={{ fontSize: '0.85rem' }}>Grinding Pressure (kg/cm²)</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.pressureMetrics?.grindingPressure || ''} onChange={e => setForm({...form, pressureMetrics: {...(form.pressureMetrics || {}), grindingPressure: e.target.value}})} />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.85rem' }}>Injection Pressure (kg/cm²)</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.pressureMetrics?.injectionPressure || ''} onChange={e => setForm({...form, pressureMetrics: {...(form.pressureMetrics || {}), injectionPressure: e.target.value}})} />
                      </div>
                      <div style={{ marginTop: '0.75rem' }}>
                        <label style={{ fontSize: '0.85rem' }}>Processing Supervisor</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.processingSupervisor || ''} onChange={e => setForm({...form, processingSupervisor: e.target.value})} />
                      </div>
                    </div>

                    <div style={{ gridColumn: '1 / -1' }}>
                      <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.95rem', color: 'var(--accent-primary)' }}>Machine Parameters (Page 1 Print)</h4>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '0.5rem' }}>
                        {[
                          ['micUsed', 'Mic Used'], ['nm', 'NM'], ['tona', 'Tona'], ['jetUsed', 'Jet Used'], ['oil', 'Oil'],
                          ['venturyUsed', 'Ventury Used'], ['nv', 'NV'], ['dsv', 'DSV'], ['mvd', 'MVD'], ['mbd', 'MBD'],
                          ['compressor', 'Compressor'], ['compressorPressure', 'Compressor Pressure'], ['clearance', 'Clearance'],
                          ['feedingPressure', 'Feeding Pressure'], ['millingPressure', 'Milling Pressure']
                        ].map(([key, label]) => (
                          <div key={key}>
                            <label style={{ fontSize: '0.72rem' }}>{label}</label>
                            <input
                              type="text"
                              className="input-field"
                              style={{ padding: '0.25rem', fontSize: '0.8rem' }}
                              value={form.machineParams?.[key] || ''}
                              onChange={e => setForm({ ...form, machineParams: { ...form.machineParams, [key]: e.target.value } })}
                            />
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.95rem', color: 'var(--accent-primary)' }}>Packing Consumables</h4>
                      <div style={{ marginBottom: '0.5rem' }}>
                        <label style={{ fontSize: '0.85rem' }}>Fiber Drums Used</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.packingConsumables.fiberDrumsUsed} onChange={e => setForm({...form, packingConsumables: {...form.packingConsumables, fiberDrumsUsed: e.target.value}})} />
                      </div>
                      <div style={{ marginBottom: '0.5rem' }}>
                        <label style={{ fontSize: '0.85rem' }}>HDPE Drums Used</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.packingConsumables.hdpeDrumsUsed} onChange={e => setForm({...form, packingConsumables: {...form.packingConsumables, hdpeDrumsUsed: e.target.value}})} />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.85rem' }}>Liners / White LD Bags</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.packingConsumables.whiteLdBags || form.packingConsumables.linersUsed} onChange={e => setForm({...form, packingConsumables: {...form.packingConsumables, whiteLdBags: e.target.value, linersUsed: e.target.value}})} />
                      </div>
                      <div style={{ marginTop: '0.5rem' }}>
                        <label style={{ fontSize: '0.85rem' }}>Black LD Bags</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.packingConsumables.blackLdBags} onChange={e => setForm({...form, packingConsumables: {...form.packingConsumables, blackLdBags: e.target.value}})} />
                      </div>
                      <div style={{ marginTop: '0.5rem' }}>
                        <label style={{ fontSize: '0.85rem' }}>Brown Tapes / Drum Used</label>
                        <input type="text" className="input-field" style={{ padding: '0.3rem', fontSize: '0.85rem' }} placeholder="—" value={form.packingConsumables.brownTapes || form.packingConsumables.drumUsed || form.packingConsumables.fiberDrumsUsed} onChange={e => setForm({...form, packingConsumables: {...form.packingConsumables, brownTapes: e.target.value, drumUsed: e.target.value, fiberDrumsUsed: e.target.value}})} />
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
                    <div>
                      <label>Sizing Report Required</label>
                      <input type="text" className="input-field" placeholder="—" value={form.sizingReportRequired || ''} onChange={e => setForm({...form, sizingReportRequired: e.target.value})} />
                    </div>
                    <div>
                      <label>Particle Size Result</label>
                      <input type="text" className="input-field" placeholder="—" value={form.particleSizeResult || ''} onChange={e => setForm({...form, particleSizeResult: e.target.value})} />
                    </div>
                    <div>
                      <label>Total Input Qty (Kg)</label>
                      <input type="text" className="input-field" placeholder="—" value={form.totalInputQty || ''} onChange={e => setForm({...form, totalInputQty: e.target.value})} />
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '1rem', marginBottom: '1.5rem', background: 'var(--input-bg)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                    <div>
                      <label>Micronized Material Net Weight</label>
                      <input type="text" className="input-field" placeholder="—" value={totalDispatchedNet > 0 ? formatQty(totalDispatchedNet) : ''} readOnly style={{ opacity: 0.7 }} />
                    </div>
                    <div>
                      <label>Lumps Net Weight</label>
                      <QtyDecimalInput allowEmpty placeholder="0.000" value={form.lumpsNetWeight} onChange={(v) => setForm({ ...form, lumpsNetWeight: v })} />
                    </div>
                    <div>
                      <label>Floor Dust Net Weight</label>
                      <input type="text" className="input-field" placeholder="—" value={form.floorDustNetWeight || ''} onChange={e => setForm({...form, floorDustNetWeight: e.target.value})} />
                    </div>
                    <div>
                      <label>Net Process Loss</label>
                      <input type="text" className="input-field" placeholder="—" value={form.processLoss || ''} onChange={e => setForm({...form, processLoss: e.target.value})} />
                    </div>
                    <div>
                      <label>Sample Net Weight</label>
                      <input type="text" className="input-field" placeholder="—" value={form.sampleNetWeight || ''} onChange={e => setForm({...form, sampleNetWeight: e.target.value})} />
                    </div>
                    <div>
                      <label>Irrecoverable Loss</label>
                      <input type="text" className="input-field" placeholder="—" value={form.irrecoverableLoss || form.processLoss || ''} onChange={e => setForm({...form, irrecoverableLoss: e.target.value, processLoss: e.target.value})} />
                    </div>
                    <div style={{ gridColumn: 'span 2' }}>
                      <label>Remark</label>
                      <textarea className="input-field" rows="2" placeholder="—" value={form.remark || form.dispatchRemark || ''} onChange={e => setForm({...form, remark: e.target.value, dispatchRemark: e.target.value})} />
                    </div>
                    <div>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', marginTop: '1.5rem' }}>
                        <input type="checkbox" checked={form.filterBagPacked} onChange={e => setForm({...form, filterBagPacked: e.target.checked})} />
                        Filter bag packed in HDPE after processing
                      </label>
                    </div>
                    <div>
                      <label>Process Completion Date</label>
                      <DateField className="input-field" value={form.processCompletionDate || ''} onChange={e => setForm({...form, processCompletionDate: e.target.value})} />
                    </div>
                    <div>
                      <label>Process Completion Time</label>
                      <TimeField className="input-field" value={form.processCompletionTime || ''} onChange={e => setForm({...form, processCompletionTime: e.target.value})} />
                    </div>
                  </div>
                </>
              )}

              {activeTab === 'page2' && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <h3 style={{ fontSize: '1.1rem', fontWeight: 600, margin: 0 }}>Received vs Dispatched Weight Tables</h3>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', cursor: 'pointer', color: 'var(--accent-primary)', fontWeight: 600 }}>
                      <input type="checkbox" checked={form.doubleDispatch} onChange={toggleDoubleDispatch} />
                      Double Dispatch Drums (A/B split)
                    </label>
                  </div>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>Weight fields are left blank for manual entry. Net weight auto-calculates when gross and tare are filled.</p>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem', marginBottom: '1.5rem' }}>
                    {renderWeightTable('receivedBatches', 'Received Raw Material Weight')}
                    {renderWeightTable('dispatchedBatches', 'Dispatched (Micronised) Weight')}
                  </div>
                </>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
                <button type="button" className="btn" style={{ background: 'transparent', border: '1px solid var(--border-color)' }} onClick={() => { setDraftId(null); setIsModalOpen(false); }}>Cancel</button>
                <SaveDraftButton
                  module="bprs"
                  title={form.partyName || form.bprNo || 'BPR'}
                  payload={{ ...form, receiptId: selectedMR?.id || form.receiptId || '' }}
                  draftId={draftId}
                  sourceId={editingBPR?.id || ''}
                  onSaved={() => setIsModalOpen(false)}
                />
                <button type="submit" className="btn btn-primary">Save BPR Entry</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default BPR;

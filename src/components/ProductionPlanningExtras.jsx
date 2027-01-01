import React, { useState } from 'react';
import { X, AlertTriangle, CheckCircle2, Wrench, History, Settings, FileBarChart, Plus, Trash2 } from 'lucide-react';
import ExportButton from './ExportButton';
import {
  DEFAULT_SCHEDULING_SETTINGS,
  formatDurationCompact,
  formatPartsInTz,
  formatSignedDuration,
  mergeSchedulingSettings,
  normalizePlanStatus
} from '../utils/schedulingEngine';

export const ImpactPreviewModal = ({ preview, reason, setReason, onCancel, onConfirm }) => {
  if (!preview) return null;
  const hasConflicts = !preview.valid || (preview.conflicts || []).length > 0;
  return (
    <div className="page-form-overlay" onClick={onCancel}>
      <div className="premium-card" style={{ width: 640, maxWidth: '95%', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Schedule Impact Preview</h2>
          <button type="button" className="btn" onClick={onCancel} style={{ padding: '0.25rem 0.5rem' }}><X size={16} /></button>
        </div>

        {hasConflicts ? (
          <div style={{ padding: '0.85rem', borderRadius: 8, background: 'rgba(220,38,38,0.1)', border: '1px solid #ef4444', color: '#991b1b', marginBottom: '1rem' }}>
            <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <AlertTriangle size={16} /> Scheduling Conflict Detected
            </div>
            {(preview.conflicts || []).map((c, i) => (
              <div key={i} style={{ fontSize: '0.85rem' }}>• {c.reason}</div>
            ))}
          </div>
        ) : (
          <>
            <div style={{ padding: '0.75rem', borderRadius: 8, background: 'rgba(16,185,129,0.08)', border: '1px solid #10b981', color: '#065f46', marginBottom: '1rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: 6 }}>
              <CheckCircle2 size={16} /> Validated with zero machine overlaps. {(preview.affectedPlans || []).length} plan(s) will be updated.
            </div>
            {(preview.affectedPlans || []).length > 0 && (
              <div className="data-table-container" style={{ marginBottom: '1rem', maxHeight: 240, overflowY: 'auto' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Batch</th>
                      <th>Previous Start</th>
                      <th>New Start</th>
                      <th>Shift</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.affectedPlans.map((a) => (
                      <tr key={a.planId}>
                        <td style={{ fontWeight: 600 }}>{a.batchNo || a.planId}</td>
                        <td style={{ fontSize: '0.78rem' }}>{a.previousStart ? a.previousStart.slice(0, 16).replace('T', ' ') : 'Unscheduled'}</td>
                        <td style={{ fontSize: '0.78rem' }}>{a.newStart ? a.newStart.slice(0, 16).replace('T', ' ') : '—'}</td>
                        <td style={{ fontWeight: 700 }}>{formatSignedDuration(a.deltaMinutes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div style={{ marginBottom: '1rem' }}>
              <label>Rescheduling Reason (Required)</label>
              <input
                type="text"
                className="input-field"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Urgent customer dispatch, machine changeover, priority shift..."
              />
            </div>
          </>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          {!hasConflicts && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!String(reason || '').trim()}
              onClick={onConfirm}
            >
              Confirm Rescheduling
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export const ReschedulingHistoryModal = ({ isOpen, onClose, history = [], filterPlan = null, machines = [], timeZone }) => {
  if (!isOpen) return null;
  const rows = filterPlan ? history.filter((h) => h.planId === filterPlan.id) : history;
  const machineName = (id) => machines.find((m) => m.id === id)?.name || id || '—';
  const fmt = (iso) => (iso ? formatPartsInTz(Date.parse(iso), timeZone).display : '—');

  return (
    <div className="page-form-overlay" onClick={onClose}>
      <div className="premium-card" style={{ width: 960, maxWidth: '96%', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <History size={20} color="#5b1c85" />
            {filterPlan ? `Rescheduling History — ${filterPlan.batchNo || filterPlan.planNo}` : 'Delay & Rescheduling Audit History (Append-Only)'}
          </h2>
          <button type="button" className="btn" onClick={onClose} style={{ padding: '0.25rem 0.5rem' }}><X size={16} /></button>
        </div>

        {rows.length === 0 ? (
          <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>No rescheduling events recorded yet.</div>
        ) : (
          <div className="data-table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date/Time</th>
                  <th>Event</th>
                  <th>Batch</th>
                  <th>Machine</th>
                  <th>Before</th>
                  <th>After</th>
                  <th>Delay/Shift</th>
                  <th>Reason</th>
                  <th>BPR</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((h) => (
                  <tr key={h.historyId || `${h.eventId}-${h.planId}-${h.createdAt}`}>
                    <td style={{ fontSize: '0.75rem', whiteSpace: 'nowrap' }}>{fmt(h.createdAt)}</td>
                    <td><span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#5b1c85' }}>{h.triggeringEvent}</span></td>
                    <td style={{ fontWeight: 600 }}>{h.batchNo || h.planId}</td>
                    <td style={{ fontSize: '0.78rem' }}>{machineName(h.machineId)}</td>
                    <td style={{ fontSize: '0.74rem' }}>{fmt(h.previousRevisedStartAt)}</td>
                    <td style={{ fontSize: '0.74rem' }}>{fmt(h.newRevisedStartAt)}</td>
                    <td style={{ fontWeight: 700, color: (h.delayMinutes || 0) > 0 ? '#dc2626' : '#059669' }}>
                      {formatSignedDuration(h.delayMinutes)}
                    </td>
                    <td style={{ fontSize: '0.78rem', maxWidth: 220 }}>{h.reason || '—'}</td>
                    <td style={{ fontSize: '0.75rem' }}>{h.bprNo || '—'}</td>
                    <td style={{ fontSize: '0.75rem' }}>{h.updatedByType} ({h.username || 'System'})</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export const MachineManagementModal = ({ isOpen, onClose, machines = [], downtimes = [], onSaveMachine, onAddDowntime, onRemoveDowntime }) => {
  const [mForm, setMForm] = useState({ code: '', name: '', status: 'Available', cleaningMinutes: 0, setupMinutes: 0, changeoverMinutes: 0, supportedProductsText: '' });
  const [dtForm, setDtForm] = useState({ machineId: machines[0]?.id || '', kind: 'maintenance', startDate: '', startTime: '09:00', endDate: '', endTime: '11:00', reason: '' });

  if (!isOpen) return null;

  const handleAddMachine = (e) => {
    e.preventDefault();
    if (!mForm.name.trim()) return;
    onSaveMachine({
      id: `mach-${Date.now()}`,
      code: mForm.code.trim() || `M-${String(machines.length + 1).padStart(2, '0')}`,
      name: mForm.name.trim(),
      status: mForm.status,
      cleaningMinutes: Number(mForm.cleaningMinutes) || 0,
      setupMinutes: Number(mForm.setupMinutes) || 0,
      changeoverMinutes: Number(mForm.changeoverMinutes) || 0,
      supportedProducts: mForm.supportedProductsText.split(',').map((s) => s.trim()).filter(Boolean),
      active: true
    });
    setMForm({ code: '', name: '', status: 'Available', cleaningMinutes: 0, setupMinutes: 0, changeoverMinutes: 0, supportedProductsText: '' });
  };

  const handleAddDt = (e) => {
    e.preventDefault();
    if (!dtForm.machineId || !dtForm.startDate || !dtForm.endDate) return;
    onAddDowntime({
      id: `dt-${Date.now()}`,
      machineId: dtForm.machineId,
      kind: dtForm.kind,
      startAt: `${dtForm.startDate}T${dtForm.startTime || '00:00'}:00+05:30`,
      endAt: `${dtForm.endDate}T${dtForm.endTime || '23:59'}:00+05:30`,
      reason: dtForm.reason || 'Scheduled maintenance',
      active: true
    });
    setDtForm((p) => ({ ...p, reason: '' }));
  };

  return (
    <div className="page-form-overlay" onClick={onClose}>
      <div className="premium-card" style={{ width: 860, maxWidth: '95%', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Wrench size={20} color="#5b1c85" /> Machines, Changeover & Downtime
          </h2>
          <button type="button" className="btn" onClick={onClose} style={{ padding: '0.25rem 0.5rem' }}><X size={16} /></button>
        </div>

        <form onSubmit={handleAddMachine} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '0.65rem', marginBottom: '1rem', padding: '0.85rem', borderRadius: 8, background: 'rgba(155,98,196,0.05)', border: '1px solid var(--border-color)' }}>
          <div><label>Code</label><input className="input-field" placeholder="M-04" value={mForm.code} onChange={(e) => setMForm({ ...mForm, code: e.target.value })} /></div>
          <div><label>Machine Name *</label><input className="input-field" placeholder="Jet Mill 3" value={mForm.name} onChange={(e) => setMForm({ ...mForm, name: e.target.value })} required /></div>
          <div><label>Cleaning (min)</label><input type="number" min="0" className="input-field" value={mForm.cleaningMinutes} onChange={(e) => setMForm({ ...mForm, cleaningMinutes: e.target.value })} /></div>
          <div><label>Setup (min)</label><input type="number" min="0" className="input-field" value={mForm.setupMinutes} onChange={(e) => setMForm({ ...mForm, setupMinutes: e.target.value })} /></div>
          <div><label>Changeover (min)</label><input type="number" min="0" className="input-field" value={mForm.changeoverMinutes} onChange={(e) => setMForm({ ...mForm, changeoverMinutes: e.target.value })} /></div>
          <div><label>Supported Products (CSV)</label><input className="input-field" placeholder="All if blank" value={mForm.supportedProductsText} onChange={(e) => setMForm({ ...mForm, supportedProductsText: e.target.value })} /></div>
          <div style={{ display: 'flex', alignItems: 'end' }}>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }}><Plus size={14} /> Add Machine</button>
          </div>
        </form>

        <div className="data-table-container" style={{ marginBottom: '1.25rem' }}>
          <table className="data-table">
            <thead>
              <tr><th>Code</th><th>Name</th><th>Status</th><th>Clean / Setup / Changeover</th><th>Supported Products</th></tr>
            </thead>
            <tbody>
              {machines.map((m) => (
                <tr key={m.id}>
                  <td style={{ fontWeight: 700 }}>{m.code}</td>
                  <td>{m.name}</td>
                  <td>
                    <select className="input-field" style={{ padding: '0.25rem' }} value={m.status || 'Available'} onChange={(e) => onSaveMachine({ ...m, status: e.target.value })}>
                      <option value="Available">Available</option>
                      <option value="Maintenance">Maintenance</option>
                      <option value="Breakdown">Breakdown</option>
                    </select>
                  </td>
                  <td>{m.cleaningMinutes || 0}m / {m.setupMinutes || 0}m / {m.changeoverMinutes || 0}m</td>
                  <td>{(m.supportedProducts || []).length ? m.supportedProducts.join(', ') : 'All Products'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3 style={{ fontSize: '0.95rem', marginBottom: '0.5rem' }}>Record Machine Breakdown / Maintenance Window</h3>
        <form onSubmit={handleAddDt} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '0.65rem', marginBottom: '1rem', padding: '0.85rem', borderRadius: 8, background: 'rgba(239,68,68,0.04)', border: '1px solid var(--border-color)' }}>
          <div>
            <label>Machine</label>
            <select className="input-field" value={dtForm.machineId} onChange={(e) => setDtForm({ ...dtForm, machineId: e.target.value })}>
              {machines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
          <div>
            <label>Type</label>
            <select className="input-field" value={dtForm.kind} onChange={(e) => setDtForm({ ...dtForm, kind: e.target.value })}>
              <option value="maintenance">Preventive Maintenance</option>
              <option value="breakdown">Breakdown</option>
              <option value="unavailability">Unavailability</option>
            </select>
          </div>
          <div><label>Start Date</label><input type="date" className="input-field" value={dtForm.startDate} onChange={(e) => setDtForm({ ...dtForm, startDate: e.target.value })} required /></div>
          <div><label>Start Time</label><input type="time" className="input-field" value={dtForm.startTime} onChange={(e) => setDtForm({ ...dtForm, startTime: e.target.value })} required /></div>
          <div><label>End Date</label><input type="date" className="input-field" value={dtForm.endDate} onChange={(e) => setDtForm({ ...dtForm, endDate: e.target.value })} required /></div>
          <div><label>End Time</label><input type="time" className="input-field" value={dtForm.endTime} onChange={(e) => setDtForm({ ...dtForm, endTime: e.target.value })} required /></div>
          <div style={{ gridColumn: 'span 2' }}><label>Reason</label><input className="input-field" placeholder="Bearing replacement, power outage..." value={dtForm.reason} onChange={(e) => setDtForm({ ...dtForm, reason: e.target.value })} /></div>
          <div style={{ display: 'flex', alignItems: 'end' }}>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>Record & Recalculate</button>
          </div>
        </form>

        {downtimes.length > 0 && (
          <div className="data-table-container">
            <table className="data-table">
              <thead><tr><th>Machine</th><th>Type</th><th>Start</th><th>End</th><th>Reason</th><th></th></tr></thead>
              <tbody>
                {downtimes.map((d) => (
                  <tr key={d.id}>
                    <td>{machines.find((m) => m.id === d.machineId)?.name || d.machineId}</td>
                    <td style={{ textTransform: 'capitalize' }}>{d.kind}</td>
                    <td style={{ fontSize: '0.78rem' }}>{String(d.startAt).slice(0, 16).replace('T', ' ')}</td>
                    <td style={{ fontSize: '0.78rem' }}>{String(d.endAt).slice(0, 16).replace('T', ' ')}</td>
                    <td>{d.reason}</td>
                    <td>
                      <button type="button" className="btn" style={{ padding: '0.2rem 0.4rem', color: '#dc2626' }} onClick={() => onRemoveDowntime(d.id)}>
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export const SchedulingSettingsModal = ({ isOpen, onClose, settings, onSave }) => {
  const [cfg, setCfg] = useState(() => mergeSchedulingSettings(settings));
  if (!isOpen) return null;

  const toggle = (key) => setCfg((p) => ({ ...p, [key]: !p[key] }));
  const setThresh = (key, val) => setCfg((p) => ({
    ...p,
    notificationThresholds: { ...p.notificationThresholds, [key]: Number(val) || 0 }
  }));

  return (
    <div className="page-form-overlay" onClick={onClose}>
      <div className="premium-card" style={{ width: 680, maxWidth: '95%', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Settings size={20} color="#5b1c85" /> Automatic Scheduling Settings
          </h2>
          <button type="button" className="btn" onClick={onClose} style={{ padding: '0.25rem 0.5rem' }}><X size={16} /></button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '1rem' }}>
          {[
            ['autoRescheduleEnabled', 'Enable Automatic Rescheduling'],
            ['continuous24h', 'Continuous 24-Hour Scheduling'],
            ['priorityScheduling', 'Priority-Based Sequencing'],
            ['earlyCompletionAdjustment', 'Advance Pending Plans on Early Completion'],
            ['lockedSlotProtection', 'Protect Locked Production Slots'],
            ['bprGenerationStartsProduction', 'Treat BPR Generation as Production Start'],
            ['respectMachineAvailability', 'Respect Machine Downtime & Availability']
          ].map(([key, label]) => (
            <label key={key} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.55rem', borderRadius: 8, border: '1px solid var(--border-color)', cursor: 'pointer', fontSize: '0.84rem', margin: 0 }}>
              <input type="checkbox" checked={Boolean(cfg[key])} onChange={() => toggle(key)} />
              <span>{label}</span>
            </label>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.75rem', marginBottom: '1rem' }}>
          <div><label>Default Cleaning (min)</label><input type="number" min="0" className="input-field" value={cfg.defaultCleaningMinutes} onChange={(e) => setCfg({ ...cfg, defaultCleaningMinutes: Number(e.target.value) || 0 })} /></div>
          <div><label>Default Setup (min)</label><input type="number" min="0" className="input-field" value={cfg.defaultSetupMinutes} onChange={(e) => setCfg({ ...cfg, defaultSetupMinutes: Number(e.target.value) || 0 })} /></div>
          <div><label>Default Changeover (min)</label><input type="number" min="0" className="input-field" value={cfg.defaultChangeoverMinutes} onChange={(e) => setCfg({ ...cfg, defaultChangeoverMinutes: Number(e.target.value) || 0 })} /></div>
          <div><label>Organization Timezone</label><input className="input-field" value={cfg.timezone || DEFAULT_SCHEDULING_SETTINGS.timezone} onChange={(e) => setCfg({ ...cfg, timezone: e.target.value })} /></div>
          <div><label>Start Delay Alert (min)</label><input type="number" min="0" className="input-field" value={cfg.notificationThresholds.startDelayMinutes} onChange={(e) => setThresh('startDelayMinutes', e.target.value)} /></div>
          <div><label>Completion Delay Alert (min)</label><input type="number" min="0" className="input-field" value={cfg.notificationThresholds.completionDelayMinutes} onChange={(e) => setThresh('completionDelayMinutes', e.target.value)} /></div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={() => { onSave(cfg); onClose(); }}>Save Settings</button>
        </div>
      </div>
    </div>
  );
};

export const ProductionReportsModal = ({ isOpen, onClose, plans = [], machines = [], history = [], timeZone }) => {
  const [reportType, setReportType] = useState('daily');
  if (!isOpen) return null;

  const fmt = (iso) => (iso ? formatPartsInTz(Date.parse(iso), timeZone).display : '—');
  const today = formatPartsInTz(Date.now(), timeZone).date;

  const reportData = (() => {
    if (reportType === 'history') {
      return {
        title: 'Rescheduling History Report',
        filename: 'Production_Rescheduling_History',
        columns: [
          { label: 'Timestamp', key: 'createdAt' },
          { label: 'Event', key: 'triggeringEvent' },
          { label: 'Batch', key: 'batchNo' },
          { label: 'Reason', key: 'reason' },
          { label: 'Shift/Delay', key: 'delayLabel' },
          { label: 'BPR No', key: 'bprNo' },
          { label: 'Updated By', key: 'username' }
        ],
        rows: history.map((h) => ({ ...h, createdAt: fmt(h.createdAt), delayLabel: formatSignedDuration(h.delayMinutes) }))
      };
    }
    if (reportType === 'utilization') {
      return {
        title: 'Machine Utilization Report',
        filename: 'Machine_Utilization_Report',
        columns: [
          { label: 'Code', key: 'code' },
          { label: 'Machine', key: 'name' },
          { label: 'Total Batches', key: 'batches' },
          { label: 'Scheduled Hours', key: 'hours' },
          { label: 'Status', key: 'status' }
        ],
        rows: machines.map((m) => {
          const mp = plans.filter((p) => !p.isDeleted && p.machineId === m.id);
          const mins = mp.reduce((s, p) => s + (Number(p.revisedDurationMinutes) || 0), 0);
          return { code: m.code, name: m.name, batches: mp.length, hours: (mins / 60).toFixed(2), status: m.status };
        })
      };
    }
    let filtered = plans.filter((p) => !p.isDeleted);
    if (reportType === 'daily') filtered = filtered.filter((p) => (p.startDate || '').startsWith(today));
    if (reportType === 'delay') filtered = filtered.filter((p) => (p.startDelayMinutes || 0) > 0 || (p.completionDelayMinutes || 0) > 0 || (p.pendingStartVarianceMinutes || 0) > 0);
    if (reportType === 'bpr') filtered = filtered.filter((p) => Boolean(p.bprNo) || normalizePlanStatus(p.status) === 'BPR Generated');

    return {
      title: `Production Report (${reportType.toUpperCase()})`,
      filename: `Production_Report_${reportType}`,
      columns: [
        { label: 'Plan No', key: 'planNo' },
        { label: 'Batch No', key: 'batchNo' },
        { label: 'Product', key: 'productName' },
        { label: 'Machine', key: 'machineName' },
        { label: 'Orig Start', key: 'origStart' },
        { label: 'Rev Start', key: 'revStart' },
        { label: 'Actual Start', key: 'actStart' },
        { label: 'Est. Dur', key: 'estDur' },
        { label: 'Start Delay', key: 'startDelay' },
        { label: 'Comp Delay', key: 'compDelay' },
        { label: 'Status', key: 'status' },
        { label: 'BPR No', key: 'bprNo' }
      ],
      rows: filtered.map((p) => ({
        ...p,
        origStart: fmt(p.originalStartAt),
        revStart: fmt(p.revisedStartAt),
        actStart: fmt(p.actualStartAt),
        estDur: formatDurationCompact(p.revisedDurationMinutes),
        startDelay: formatSignedDuration(p.startDelayMinutes),
        compDelay: formatSignedDuration(p.completionDelayMinutes),
        status: normalizePlanStatus(p.status)
      }))
    };
  })();

  return (
    <div className="page-form-overlay" onClick={onClose}>
      <div className="premium-card" style={{ width: 920, maxWidth: '95%', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileBarChart size={20} color="#5b1c85" /> Production Planning Reports
          </h2>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <ExportButton data={reportData.rows} columns={reportData.columns} filename={reportData.filename} title={reportData.title} />
            <button type="button" className="btn" onClick={onClose} style={{ padding: '0.25rem 0.5rem' }}><X size={16} /></button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
          {[
            ['daily', 'Daily Planning'],
            ['weekly', 'Weekly / All Plans'],
            ['orig_rev', 'Original vs Revised'],
            ['plan_actual', 'Planned vs Actual'],
            ['delay', 'Delay Analysis'],
            ['history', 'Rescheduling History'],
            ['utilization', 'Machine Utilization'],
            ['bpr', 'BPR Integration']
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`btn ${reportType === key ? 'btn-primary' : ''}`}
              style={{ fontSize: '0.76rem', padding: '0.3rem 0.65rem' }}
              onClick={() => setReportType(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="data-table-container">
          <table className="data-table">
            <thead>
              <tr>{reportData.columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {reportData.rows.length === 0 ? (
                <tr><td colSpan={reportData.columns.length} style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-muted)' }}>No records for this report.</td></tr>
              ) : reportData.rows.slice(0, 50).map((r, i) => (
                <tr key={r.id || i}>
                  {reportData.columns.map((c) => <td key={c.key} style={{ fontSize: '0.78rem' }}>{r[c.key] || '—'}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

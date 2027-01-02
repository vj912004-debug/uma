import React, { useMemo, useState } from 'react';
import {
  ChevronLeft, ChevronRight, Lock, AlertTriangle, PlayCircle,
  CheckCircle2, Wrench, ExternalLink, Calendar
} from 'lucide-react';
import {
  DEFAULT_TIMEZONE,
  computeDerivedIndicators,
  formatDurationCompact,
  formatPartsInTz,
  formatSignedDuration,
  isEligibleForQueue,
  normalizePlanStatus,
  parseDateTimeInTz
} from '../utils/schedulingEngine';

const VIEW_HOURS = {
  daily: 24,
  weekly: 24 * 7,
  monthly: 24 * 30
};

const statusBarColor = (status, indicators) => {
  if (indicators.schedulingConflict) return { bg: '#fee2e2', border: '#dc2626', text: '#991b1b' };
  const s = normalizePlanStatus(status);
  if (s === 'Completed') return { bg: 'rgba(16, 185, 129, 0.18)', border: '#059669', text: '#065f46' };
  if (s === 'In Process') return { bg: 'rgba(59, 130, 246, 0.2)', border: '#2563eb', text: '#1e3a8a' };
  if (s === 'BPR Generated') return { bg: 'rgba(139, 92, 246, 0.2)', border: '#7c3aed', text: '#5b21b6' };
  if (s === 'On Hold') return { bg: 'rgba(249, 115, 22, 0.2)', border: '#ea580c', text: '#9a3412' };
  if (indicators.delayed) return { bg: 'rgba(239, 68, 68, 0.16)', border: '#ef4444', text: '#991b1b' };
  return { bg: 'rgba(155, 98, 196, 0.18)', border: '#7c3aed', text: '#4c1d95' };
};

const ProductionGantt = ({
  plans = [],
  machines = [],
  downtimes = [],
  timeZone = DEFAULT_TIMEZONE,
  canDragReschedule = false,
  onSelectPlan,
  onNavigateBpr,
  onRequestDropReschedule
}) => {
  const [layoutMode, setLayoutMode] = useState('plan'); // 'plan' | 'machine'
  const [viewMode, setViewMode] = useState('daily');
  const [anchorDate, setAnchorDate] = useState(() => formatPartsInTz(Date.now(), timeZone).date);
  const [hoveredPlan, setHoveredPlan] = useState(null);
  const [draggedPlanId, setDraggedPlanId] = useState(null);

  // For Plan Auto Timeline (24h): anchor at the earliest active/visible plan's start hour (or current hour - 1h)
  const autoPlanTimeline = useMemo(() => {
    const scheduled = (plans || [])
      .filter((p) => !p.isDeleted && normalizePlanStatus(p.status) !== 'Cancelled')
      .map((p) => {
        const s = parseDateTimeInTz(p.actualStartAt || p.revisedStartAt || p.startDate, p.startTime, timeZone);
        const e = parseDateTimeInTz(p.actualEndAt || p.revisedEndAt || p.endDate, p.endTime, timeZone);
        return { plan: p, startMs: s, endMs: e };
      })
      .filter((x) => x.startMs != null && x.endMs != null && x.endMs > x.startMs)
      .sort((a, b) => a.startMs - b.startMs);

    const baseMs = scheduled.length
      ? scheduled[0].startMs
      : parseDateTimeInTz(anchorDate, '00:00', timeZone) ?? Date.now();
    // Floor to the hour and give 1 hour leading context, plus 1 hour trailing context
    const flooredHourMs = Math.floor(baseMs / 3600000) * 3600000 - 3600000;
    const maxEndMs = scheduled.reduce((m, x) => Math.max(m, x.endMs + 3600000), flooredHourMs + 24 * 3600000);
    const spanHours = Math.max(24, Math.min(24 * 14, Math.ceil((maxEndMs - flooredHourMs) / 3600000)));
    const endWindowMs = flooredHourMs + spanHours * 3600000;

    // Build date spans across midnight boundaries
    const dateSpans = [];
    let cur = flooredHourMs;
    while (cur < endWindowMs) {
      const parts = formatPartsInTz(cur, timeZone);
      const nextDayStart = parseDateTimeInTz(parts.date, '00:00', timeZone) + 24 * 3600000;
      const segEnd = Math.min(endWindowMs, nextDayStart);
      const [yy, mm, dd] = parts.date.split('-');
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const label = `${dd}-${monthNames[parseInt(mm, 10) - 1] || mm}-${yy}`;
      dateSpans.push({
        label,
        leftPct: ((cur - flooredHourMs) / (endWindowMs - flooredHourMs)) * 100,
        widthPct: ((segEnd - cur) / (endWindowMs - flooredHourMs)) * 100
      });
      cur = segEnd;
    }

    const hourTicks = [];
    for (let h = 0; h <= spanHours; h += 1) {
      const tMs = flooredHourMs + h * 3600000;
      const tParts = formatPartsInTz(tMs, timeZone);
      hourTicks.push({
        pct: (h / spanHours) * 100,
        label: tParts.time
      });
    }

    return {
      items: scheduled,
      startMs: flooredHourMs,
      endMs: endWindowMs,
      spanHours,
      dateSpans,
      hourTicks
    };
  }, [plans, anchorDate, timeZone]);

  const windowStartMs = useMemo(() => {
    const ms = parseDateTimeInTz(anchorDate, '00:00', timeZone);
    return ms ?? Date.now();
  }, [anchorDate, timeZone]);

  const totalHours = VIEW_HOURS[viewMode] || 24;
  const windowEndMs = windowStartMs + totalHours * 3600000;
  const nowMs = Date.now();

  const shiftAnchor = (dir) => {
    const stepDays = viewMode === 'monthly' ? 30 : viewMode === 'weekly' ? 7 : 1;
    const nextMs = windowStartMs + dir * stepDays * 24 * 3600000;
    setAnchorDate(formatPartsInTz(nextMs, timeZone).date);
  };

  const rows = useMemo(() => {
    const activeMachines = (machines || []).filter((m) => m.active !== false);
    const hasUnassigned = plans.some(
      (p) => !p.isDeleted && !p.machineId && parseDateTimeInTz(p.revisedStartAt || p.startDate, p.startTime, timeZone) != null
    );
    const list = activeMachines.map((m) => ({ id: m.id, name: m.name, code: m.code, status: m.status }));
    if (hasUnassigned) list.push({ id: '', name: 'Unassigned', code: '—', status: 'Available' });
    return list;
  }, [machines, plans, timeZone]);

  const ticks = useMemo(() => {
    const list = [];
    if (viewMode === 'daily') {
      for (let h = 0; h < 24; h += 2) {
        const ms = windowStartMs + h * 3600000;
        list.push({ pct: (h / 24) * 100, label: `${String(h).padStart(2, '0')}:00` });
      }
    } else if (viewMode === 'weekly') {
      for (let d = 0; d < 7; d += 1) {
        const ms = windowStartMs + d * 24 * 3600000;
        const parts = formatPartsInTz(ms, timeZone);
        list.push({ pct: (d / 7) * 100, label: parts.date.slice(5) });
      }
    } else {
      for (let d = 0; d < 30; d += 3) {
        const ms = windowStartMs + d * 24 * 3600000;
        const parts = formatPartsInTz(ms, timeZone);
        list.push({ pct: (d / 30) * 100, label: parts.date.slice(5) });
      }
    }
    return list;
  }, [viewMode, windowStartMs, timeZone]);

  const toPct = (ms) => Math.max(0, Math.min(100, ((ms - windowStartMs) / (windowEndMs - windowStartMs)) * 100));

  const currentTimePct = nowMs >= windowStartMs && nowMs <= windowEndMs ? toPct(nowMs) : null;

  const handleRowDrop = (e, machineId) => {
    e.preventDefault();
    if (!canDragReschedule || !draggedPlanId) return;
    const plan = plans.find((p) => p.id === draggedPlanId);
    setDraggedPlanId(null);
    if (!plan || !isEligibleForQueue(plan) || plan.isLocked) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const rawDropMs = windowStartMs + ratio * (windowEndMs - windowStartMs);
    // Snap to nearest 15 minutes
    const snappedMs = Math.round(rawDropMs / (15 * 60000)) * (15 * 60000);
    const parts = formatPartsInTz(snappedMs, timeZone);
    onRequestDropReschedule?.(plan, machineId, parts.date, parts.time);
  };

  return (
    <div className="premium-card" style={{ marginBottom: '1rem', padding: 0, overflow: 'hidden' }}>
      {/* Purple Gradient Header matching reference */}
      <div style={{
        background: 'linear-gradient(90deg, #5b1c85 0%, #8b5cf6 70%, #ddd6fe 100%)',
        color: '#fff',
        padding: '0.65rem 1rem',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '0.75rem'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: '0.98rem' }}>
          <Calendar size={18} />
          <span>Production Timeline (Gantt View) – {layoutMode === 'plan' ? 'Auto Timeline (24 Hours)' : 'Machine-Wise Schedule'}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'inline-flex', background: 'rgba(255,255,255,0.2)', borderRadius: 8, padding: 2 }}>
            <button
              type="button"
              onClick={() => setLayoutMode('plan')}
              style={{
                padding: '0.25rem 0.65rem', fontSize: '0.74rem', fontWeight: 700, border: 'none', borderRadius: 6, cursor: 'pointer',
                background: layoutMode === 'plan' ? '#fff' : 'transparent',
                color: layoutMode === 'plan' ? '#5b1c85' : '#fff'
              }}
            >
              Plan Auto Timeline (24h)
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('machine')}
              style={{
                padding: '0.25rem 0.65rem', fontSize: '0.74rem', fontWeight: 700, border: 'none', borderRadius: 6, cursor: 'pointer',
                background: layoutMode === 'machine' ? '#fff' : 'transparent',
                color: layoutMode === 'machine' ? '#5b1c85' : '#fff'
              }}
            >
              Machine-Wise View
            </button>
          </div>
        </div>
      </div>

      <div style={{ padding: '0.85rem 1rem' }}>
        {layoutMode === 'plan' ? (() => {
          const PLAN_COL_W = 220;
          const HOUR_PX = 48;
          const timelinePx = autoPlanTimeline.spanHours * HOUR_PX;
          const totalGridPx = PLAN_COL_W + timelinePx;

          return (
          <div style={{ overflowX: 'auto', border: '1px solid var(--border-color)', borderRadius: 10 }}>
            <div style={{ width: totalGridPx, minWidth: '100%' }}>
              {/* Date-spanning header + hourly ticks */}
              <div style={{ display: 'grid', gridTemplateColumns: `${PLAN_COL_W}px 1fr`, borderBottom: '1px solid var(--border-color)', background: '#faf8ff' }}>
                <div style={{
                  position: 'sticky', left: 0, zIndex: 3, background: '#faf8ff',
                  padding: '0.6rem 0.75rem', fontWeight: 700, fontSize: '0.85rem',
                  borderRight: '1px solid var(--border-color)', display: 'flex', alignItems: 'end',
                  boxShadow: '2px 0 6px rgba(15, 23, 42, 0.04)'
                }}>
                  Plan
                </div>
                <div>
                  <div style={{ position: 'relative', height: 28, borderBottom: '1px solid rgba(148,163,184,0.2)' }}>
                    {autoPlanTimeline.dateSpans.map((ds, i) => (
                      <div key={i} style={{
                        position: 'absolute',
                        left: `calc(${ds.leftPct}% + 2px)`,
                        width: `calc(${ds.widthPct}% - 4px)`,
                        top: 3, bottom: 3,
                        background: 'rgba(139, 92, 246, 0.16)', borderRadius: 999, border: '1px solid rgba(139, 92, 246, 0.28)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: '0.76rem', fontWeight: 700, color: '#3b0764',
                        overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', padding: '0 8px'
                      }}>
                        {ds.label}
                      </div>
                    ))}
                  </div>
                  <div style={{ position: 'relative', height: 26 }}>
                    {autoPlanTimeline.hourTicks.map((t, i) => {
                      const isFirst = i === 0;
                      const isLast = i === autoPlanTimeline.hourTicks.length - 1;
                      return (
                        <div key={i} style={{
                          position: 'absolute',
                          left: isFirst ? '4px' : `${t.pct}%`,
                          top: 0, bottom: 0,
                          transform: isFirst ? 'none' : isLast ? 'translateX(calc(-100% - 4px))' : 'translateX(-50%)',
                          fontSize: '0.7rem', color: 'var(--text-muted)',
                          fontWeight: 600, display: 'flex', alignItems: 'center',
                          whiteSpace: 'nowrap'
                        }}>
                          {t.label}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {autoPlanTimeline.items.length === 0 ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                  No scheduled plans with start &amp; completion times yet. Add a plan with Start Date/Time and Duration to view the 24-hour auto timeline.
                </div>
              ) : autoPlanTimeline.items.map(({ plan, startMs, endMs }, idx) => {
                const totalSpan = autoPlanTimeline.endMs - autoPlanTimeline.startMs;
                const leftPct = Math.max(0, Math.min(100, ((startMs - autoPlanTimeline.startMs) / totalSpan) * 100));
                const rightPct = Math.max(0, Math.min(100, ((endMs - autoPlanTimeline.startMs) / totalSpan) * 100));
                const widthPct = Math.max(0.8, rightPct - leftPct);
                const approxWidthPx = (widthPct / 100) * timelinePx;
                const isNarrowBar = approxWidthPx < 92;
                const startT = formatPartsInTz(startMs, timeZone).time;
                const endT = formatPartsInTz(endMs, timeZone).time;
                const timeRangeText = `${startT} – ${endT}${plan.bprNo ? ` (${plan.bprNo})` : ''}`;
                const durLabel = formatDurationCompact(plan.revisedDurationMinutes || Math.round((endMs - startMs) / 60000));
                const hasBpr = Boolean(plan.bprNo) || normalizePlanStatus(plan.status) === 'BPR Generated' || normalizePlanStatus(plan.status) === 'In Process' || normalizePlanStatus(plan.status) === 'Completed';
                const isFirstOrUrgent = idx === 0 || plan.priorityLevel === 'Urgent';

                const barBg = hasBpr
                  ? 'linear-gradient(90deg, #4ade80, #86efac)'
                  : isFirstOrUrgent
                    ? 'linear-gradient(90deg, #6d28d9, #9333ea)'
                    : 'linear-gradient(90deg, #e9d5ff, #d8b4fe)';
                const barBorder = hasBpr ? '#16a34a' : isFirstOrUrgent ? '#5b21b6' : '#c084fc';
                const barText = hasBpr ? '#14532d' : isFirstOrUrgent ? '#ffffff' : '#3b0764';

                return (
                  <div key={plan.id} style={{ display: 'grid', gridTemplateColumns: `${PLAN_COL_W}px 1fr`, borderBottom: '1px solid var(--border-color)', minHeight: 44 }}>
                    <div
                      onClick={() => onSelectPlan?.(plan)}
                      style={{
                        position: 'sticky', left: 0, zIndex: 2, background: '#fff',
                        padding: '0.5rem 0.75rem', borderRight: '1px solid var(--border-color)',
                        fontWeight: 700, fontSize: '0.82rem', display: 'flex', alignItems: 'center', cursor: 'pointer',
                        boxShadow: '2px 0 6px rgba(15, 23, 42, 0.04)'
                      }}
                      title={`${plan.batchNo || ''} · ${plan.machineName || 'Unassigned'}`}
                    >
                      {idx + 1}. {plan.productName || plan.batchNo || plan.planNo} ({durLabel})
                    </div>
                    <div style={{ position: 'relative', minHeight: 44 }}>
                      {autoPlanTimeline.hourTicks.map((t, ti) => (
                        <div key={ti} style={{ position: 'absolute', left: `${t.pct}%`, top: 0, bottom: 0, borderLeft: '1px solid rgba(148,163,184,0.18)', pointerEvents: 'none' }} />
                      ))}
                      <div
                        onClick={() => onSelectPlan?.(plan)}
                        onMouseEnter={() => setHoveredPlan(plan)}
                        onMouseLeave={() => setHoveredPlan(null)}
                        style={{
                          position: 'absolute',
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          top: 8,
                          height: 28,
                          borderRadius: 6,
                          background: barBg,
                          border: `1.5px solid ${barBorder}`,
                          color: barText,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '0.76rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          overflow: 'hidden',
                          whiteSpace: 'nowrap',
                          padding: isNarrowBar ? '0 4px' : '0 8px',
                          boxShadow: '0 1px 3px rgba(0,0,0,0.08)'
                        }}
                      >
                        {!isNarrowBar ? `${timeRangeText}${!plan.bprNo && hasBpr ? ' (BPR)' : ''}` : ''}
                      </div>
                      {isNarrowBar && (
                        <div
                          onClick={() => onSelectPlan?.(plan)}
                          onMouseEnter={() => setHoveredPlan(plan)}
                          onMouseLeave={() => setHoveredPlan(null)}
                          style={{
                            position: 'absolute',
                            left: `calc(${rightPct}% + 8px)`,
                            top: 8,
                            height: 28,
                            display: 'flex',
                            alignItems: 'center',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            color: '#4c1d95',
                            whiteSpace: 'nowrap',
                            cursor: 'pointer'
                          }}
                        >
                          {timeRangeText}{!plan.bprNo && hasBpr ? ' (BPR)' : ''}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          );
        })() : (
        <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.85rem' }}>
        <div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            {canDragReschedule
              ? 'Drag unlocked pending batches to reschedule with live impact preview. Dashed outlines show original baseline.'
              : 'View-only machine timeline. Dashed outlines show original baseline.'}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'inline-flex', border: '1px solid var(--border-color)', borderRadius: 8, overflow: 'hidden' }}>
            {['daily', 'weekly', 'monthly'].map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                style={{
                  padding: '0.3rem 0.65rem',
                  fontSize: '0.76rem',
                  fontWeight: 600,
                  border: 'none',
                  cursor: 'pointer',
                  background: viewMode === mode ? '#5b1c85' : 'transparent',
                  color: viewMode === mode ? '#fff' : 'var(--text-main)',
                  textTransform: 'capitalize'
                }}
              >
                {mode}
              </button>
            ))}
          </div>
          <button type="button" className="btn" style={{ padding: '0.3rem 0.5rem' }} onClick={() => shiftAnchor(-1)} title="Previous">
            <ChevronLeft size={15} />
          </button>
          <input
            type="date"
            className="input-field"
            style={{ width: 140, padding: '0.28rem 0.5rem', fontSize: '0.8rem' }}
            value={anchorDate}
            onChange={(e) => e.target.value && setAnchorDate(e.target.value)}
          />
          <button type="button" className="btn" style={{ padding: '0.3rem 0.55rem', fontSize: '0.76rem' }} onClick={() => setAnchorDate(formatPartsInTz(Date.now(), timeZone).date)}>
            <Calendar size={13} /> Today
          </button>
          <button type="button" className="btn" style={{ padding: '0.3rem 0.5rem' }} onClick={() => shiftAnchor(1)} title="Next">
            <ChevronRight size={15} />
          </button>
        </div>
      </div>

      {/* Legend */}
      <div style={{ display: 'flex', gap: '0.85rem', flexWrap: 'wrap', fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: '0.65rem' }}>
        <span><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: '#7c3aed', marginRight: 4 }} />Scheduled</span>
        <span><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: '#2563eb', marginRight: 4 }} />In Process</span>
        <span><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: '#059669', marginRight: 4 }} />Completed</span>
        <span><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: '#ef4444', marginRight: 4 }} />Delayed / Conflict</span>
        <span><span style={{ display: 'inline-block', width: 10, height: 10, border: '1px dashed #64748b', marginRight: 4 }} />Original Baseline</span>
        <span><span style={{ display: 'inline-block', width: 10, height: 10, background: 'repeating-linear-gradient(45deg, #fca5a5, #fca5a5 3px, #fee2e2 3px, #fee2e2 6px)', marginRight: 4 }} />Downtime</span>
      </div>

      <div style={{ overflowX: 'auto', border: '1px solid var(--border-color)', borderRadius: 10 }}>
        <div style={{ minWidth: 820 }}>
          {/* Time axis header */}
          <div style={{ display: 'grid', gridTemplateColumns: '170px 1fr', borderBottom: '1px solid var(--border-color)', background: 'rgba(155, 98, 196, 0.05)' }}>
            <div style={{ padding: '0.45rem 0.65rem', fontWeight: 700, fontSize: '0.78rem', borderRight: '1px solid var(--border-color)' }}>
              Machine
            </div>
            <div style={{ position: 'relative', height: 28 }}>
              {ticks.map((t, i) => (
                <div key={i} style={{ position: 'absolute', left: `${t.pct}%`, top: 0, bottom: 0, borderLeft: '1px solid rgba(148,163,184,0.25)', paddingLeft: 4, fontSize: '0.68rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center' }}>
                  {t.label}
                </div>
              ))}
              {currentTimePct != null && (
                <div style={{ position: 'absolute', left: `${currentTimePct}%`, top: 0, bottom: 0, width: 2, background: '#dc2626', zIndex: 5 }} title="Current Time" />
              )}
            </div>
          </div>

          {/* Machine rows */}
          {rows.map((machine) => {
            const mPlans = plans.filter((p) => !p.isDeleted && (p.machineId || '') === machine.id);
            const mDowntimes = (downtimes || []).filter((d) => d.active !== false && d.machineId === machine.id);

            return (
              <div key={machine.id || 'unassigned'} style={{ display: 'grid', gridTemplateColumns: '170px 1fr', borderBottom: '1px solid var(--border-color)', minHeight: 58 }}>
                <div style={{ padding: '0.5rem 0.65rem', borderRight: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.82rem' }}>{machine.name}</div>
                  <div style={{ fontSize: '0.7rem', color: machine.status === 'Maintenance' || machine.status === 'Breakdown' ? '#dc2626' : 'var(--text-muted)' }}>
                    {machine.code} · {machine.status}
                  </div>
                </div>
                <div
                  style={{ position: 'relative', minHeight: 58, background: 'transparent' }}
                  onDragOver={(e) => canDragReschedule && e.preventDefault()}
                  onDrop={(e) => handleRowDrop(e, machine.id)}
                >
                  {/* Grid lines */}
                  {ticks.map((t, i) => (
                    <div key={i} style={{ position: 'absolute', left: `${t.pct}%`, top: 0, bottom: 0, borderLeft: '1px dashed rgba(148,163,184,0.18)', pointerEvents: 'none' }} />
                  ))}

                  {/* Current time line */}
                  {currentTimePct != null && (
                    <div style={{ position: 'absolute', left: `${currentTimePct}%`, top: 0, bottom: 0, width: 2, background: 'rgba(220,38,38,0.65)', zIndex: 4, pointerEvents: 'none' }} />
                  )}

                  {/* Downtime slots */}
                  {mDowntimes.map((dt) => {
                    const ds = parseDateTimeInTz(dt.startAt, '', timeZone);
                    const de = parseDateTimeInTz(dt.endAt, '', timeZone);
                    if (ds == null || de == null || de <= windowStartMs || ds >= windowEndMs) return null;
                    const left = toPct(Math.max(ds, windowStartMs));
                    const right = toPct(Math.min(de, windowEndMs));
                    return (
                      <div
                        key={dt.id}
                        title={`${dt.kind?.toUpperCase()}: ${dt.reason || 'Downtime'}`}
                        style={{
                          position: 'absolute',
                          left: `${left}%`,
                          width: `${Math.max(1, right - left)}%`,
                          top: 4,
                          bottom: 4,
                          background: 'repeating-linear-gradient(45deg, rgba(252,165,165,0.45), rgba(252,165,165,0.45) 5px, rgba(254,226,226,0.45) 5px, rgba(254,226,226,0.45) 10px)',
                          border: '1px solid #ef4444',
                          borderRadius: 6,
                          zIndex: 1,
                          display: 'flex',
                          alignItems: 'center',
                          paddingLeft: 4,
                          fontSize: '0.68rem',
                          color: '#991b1b',
                          fontWeight: 700,
                          overflow: 'hidden'
                        }}
                      >
                        <Wrench size={11} style={{ marginRight: 3, flexShrink: 0 }} /> {dt.reason || dt.kind}
                      </div>
                    );
                  })}

                  {/* Plan bars */}
                  {mPlans.map((plan) => {
                    const origS = parseDateTimeInTz(plan.originalStartAt, '', timeZone);
                    const origE = parseDateTimeInTz(plan.originalEndAt, '', timeZone);
                    const revS = parseDateTimeInTz(plan.actualStartAt || plan.revisedStartAt || plan.startDate, plan.startTime, timeZone);
                    const revE = parseDateTimeInTz(plan.actualEndAt || plan.revisedEndAt || plan.endDate, plan.endTime, timeZone);
                    if (revS == null || revE == null) return null;

                    const indicators = computeDerivedIndicators(plan, { nowMs, timeZone });
                    const colors = statusBarColor(plan.status, indicators);
                    const draggable = canDragReschedule && isEligibleForQueue(plan) && !plan.isLocked;

                    const showOrig = origS != null && origE != null && origE > windowStartMs && origS < windowEndMs && (origS !== revS || origE !== revE);
                    const origLeft = showOrig ? toPct(Math.max(origS, windowStartMs)) : 0;
                    const origWidth = showOrig ? Math.max(1, toPct(Math.min(origE, windowEndMs)) - origLeft) : 0;

                    const showRev = revE > windowStartMs && revS < windowEndMs;
                    const revLeft = showRev ? toPct(Math.max(revS, windowStartMs)) : 0;
                    const revWidth = showRev ? Math.max(1.5, toPct(Math.min(revE, windowEndMs)) - revLeft) : 0;

                    const progressPct = normalizePlanStatus(plan.status) === 'In Process' && revE > revS
                      ? Math.max(0, Math.min(100, ((nowMs - revS) / (revE - revS)) * 100))
                      : 0;

                    return (
                      <React.Fragment key={plan.id}>
                        {showOrig && (
                          <div
                            style={{
                              position: 'absolute',
                              left: `${origLeft}%`,
                              width: `${origWidth}%`,
                              top: 6,
                              height: 14,
                              border: '1px dashed #64748b',
                              borderRadius: 4,
                              background: 'rgba(100,116,139,0.08)',
                              pointerEvents: 'none',
                              zIndex: 1
                            }}
                          />
                        )}
                        {showRev && (
                          <div
                            draggable={draggable}
                            onDragStart={() => draggable && setDraggedPlanId(plan.id)}
                            onDragEnd={() => setDraggedPlanId(null)}
                            onMouseEnter={() => setHoveredPlan(plan)}
                            onMouseLeave={() => setHoveredPlan(null)}
                            onClick={() => onSelectPlan?.(plan)}
                            style={{
                              position: 'absolute',
                              left: `${revLeft}%`,
                              width: `${revWidth}%`,
                              top: 12,
                              height: 36,
                              background: colors.bg,
                              border: `1.5px solid ${colors.border}`,
                              borderRadius: 6,
                              zIndex: 3,
                              cursor: draggable ? 'grab' : 'pointer',
                              overflow: 'hidden',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              padding: '0 6px',
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              color: colors.text
                            }}
                          >
                            {progressPct > 0 && (
                              <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${progressPct}%`, background: 'rgba(37, 99, 235, 0.18)', pointerEvents: 'none' }} />
                            )}
                            <span style={{ position: 'relative', zIndex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: 4 }}>
                              {plan.isLocked && <Lock size={11} />}
                              {indicators.delayed && <AlertTriangle size={11} color="#dc2626" />}
                              {normalizePlanStatus(plan.status) === 'In Process' && <PlayCircle size={11} />}
                              {normalizePlanStatus(plan.status) === 'Completed' && <CheckCircle2 size={11} />}
                              {plan.batchNo || plan.productName || plan.planNo}
                            </span>
                            {plan.bprNo && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); onNavigateBpr?.(plan.bprId || plan.bprNo); }}
                                style={{ position: 'relative', zIndex: 2, background: 'rgba(255,255,255,0.8)', border: 'none', borderRadius: 4, padding: '1px 4px', fontSize: '0.64rem', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 2 }}
                                title={`Open BPR ${plan.bprNo}`}
                              >
                                {plan.bprNo} <ExternalLink size={9} />
                              </button>
                            )}
                          </div>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
        </>
        )}

      {hoveredPlan && (
        <div style={{ marginTop: '0.65rem', padding: '0.6rem 0.85rem', borderRadius: 8, background: 'rgba(155, 98, 196, 0.06)', border: '1px solid var(--border-color)', fontSize: '0.78rem', display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>
          <span><strong>Batch:</strong> {hoveredPlan.batchNo || '—'} ({hoveredPlan.productName || '—'})</span>
          <span><strong>Customer:</strong> {hoveredPlan.customer || '—'}</span>
          <span><strong>Status:</strong> {normalizePlanStatus(hoveredPlan.status)}</span>
          <span><strong>Priority:</strong> {hoveredPlan.priorityLevel || 'Normal'}</span>
          <span><strong>Duration:</strong> {formatDurationCompact(hoveredPlan.revisedDurationMinutes)}</span>
          <span><strong>Variance:</strong> {formatSignedDuration(hoveredPlan.pendingStartVarianceMinutes)}</span>
          {hoveredPlan.bprNo && <span><strong>BPR:</strong> {hoveredPlan.bprNo}</span>}
        </div>
      )}
      </div>
    </div>
  );
};

export default ProductionGantt;

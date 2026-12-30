import React, { useEffect, useMemo, useState } from 'react';
import { PauseCircle, Clock, Eye, Edit2, Play, Trash2, X } from 'lucide-react';
import { formatDate } from '../utils/dateUtils';

export const HoldReasonModal = ({
  open,
  docLabel = 'Record',
  initialReason = '',
  onClose,
  onConfirm
}) => {
  const [reason, setReason] = useState(initialReason);
  const [holdSince, setHoldSince] = useState(() => new Date().toISOString().split('T')[0]);

  useEffect(() => {
    if (open) {
      setReason(initialReason || '');
      setHoldSince(new Date().toISOString().split('T')[0]);
    }
  }, [open, initialReason]);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.45)',
        backdropFilter: 'blur(2px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
        zIndex: 9999
      }}
    >
      <div
        className="premium-card"
        style={{ width: 460, maxWidth: '94%', padding: '1.15rem 1.25rem', boxShadow: '0 20px 50px rgba(15, 23, 42, 0.25)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
          <h3 style={{ margin: 0, color: 'var(--brand-purple)', fontSize: '1rem', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <PauseCircle size={18} /> Put On Hold — {docLabel}
          </h3>
          <button type="button" className="btn" onClick={onClose} style={{ padding: '0.25rem 0.5rem' }}>
            <X size={15} />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onConfirm?.(reason.trim(), holdSince);
          }}
          style={{ display: 'grid', gap: '0.8rem' }}
        >
          <div className="erp-field">
            <label>Hold Since</label>
            <input
              type="date"
              className="input-field"
              value={holdSince}
              onChange={(e) => setHoldSince(e.target.value)}
            />
          </div>
          <div className="erp-field">
            <label>Hold Reason / Remarks</label>
            <textarea
              className="input-field"
              rows={3}
              autoFocus
              placeholder="Enter reason for putting on hold..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.25rem' }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onConfirm?.(reason.trim(), holdSince)}
            >
              <PauseCircle size={14} /> Put On Hold
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

const parseDayMs = (val) => {
  if (!val) return NaN;
  const s = String(val).trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])).getTime();
  const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (dmy) return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])).getTime();
  const t = Date.parse(s);
  return Number.isNaN(t) ? NaN : t;
};

const calcPendingDays = (dateStr) => {
  const ms = parseDayMs(dateStr);
  if (Number.isNaN(ms)) return 0;
  const now = new Date();
  const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.max(0, Math.floor((todayMs - ms) / 86400000));
};

const OnHoldLongPendingSection = ({
  items = [],
  title = 'On Hold / Long Pending Plans',
  docNoLabel = 'Doc No.',
  onView,
  onEdit,
  onResume,
  onDelete
}) => {
  const [modeFilter, setModeFilter] = useState('all'); // 'all' | 'on_hold' | 'long_pending'

  const enriched = useMemo(() => {
    return (items || [])
      .map((item) => {
        const statusLower = String(item.status || '').trim().toLowerCase();
        const isCompleted = statusLower === 'completed' || statusLower === 'cancelled' || statusLower === 'cancel';
        const isOnHold = statusLower === 'on hold';
        const holdSince = item.holdSince || item.date || '';
        const pendingDays = calcPendingDays(holdSince || item.date);
        const isLongPending = !isCompleted && pendingDays > 90;
        return {
          ...item,
          isOnHold,
          isLongPending,
          holdSince,
          pendingDays
        };
      })
      .filter((item) => item.isOnHold || item.isLongPending)
      .sort((a, b) => b.pendingDays - a.pendingDays);
  }, [items]);

  const onHoldCount = useMemo(() => enriched.filter((r) => r.isOnHold).length, [enriched]);
  const longPendingCount = useMemo(() => enriched.filter((r) => r.isLongPending).length, [enriched]);

  const visibleRows = useMemo(() => {
    if (modeFilter === 'on_hold') return enriched.filter((r) => r.isOnHold);
    if (modeFilter === 'long_pending') return enriched.filter((r) => r.isLongPending);
    return enriched;
  }, [enriched, modeFilter]);

  return (
    <section
      className="premium-card no-print"
      style={{
        marginTop: '1rem',
        marginBottom: '1rem',
        padding: '0.85rem 1rem',
        border: '1px solid var(--border-color-subtle)'
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          flexWrap: 'wrap',
          marginBottom: '0.75rem'
        }}
      >
        <div
          style={{
            flex: '1 1 280px',
            display: 'flex',
            alignItems: 'center',
            gap: '0.55rem',
            padding: '0.48rem 0.85rem',
            borderRadius: '10px',
            background: 'linear-gradient(90deg, rgba(91, 33, 182, 0.1), rgba(91, 33, 182, 0.03))',
            color: 'var(--brand-purple)',
            fontWeight: 700,
            fontSize: '0.95rem'
          }}
        >
          <PauseCircle size={18} />
          <span>{title}</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setModeFilter((prev) => (prev === 'on_hold' ? 'all' : 'on_hold'))}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.4rem 0.85rem',
              borderRadius: '8px',
              border: modeFilter === 'on_hold' ? '1.5px solid var(--brand-purple)' : '1px solid #cbd5e1',
              background: modeFilter === 'on_hold' ? 'var(--brand-purple-light)' : '#fff',
              color: modeFilter === 'on_hold' ? 'var(--brand-purple)' : '#1e293b',
              fontWeight: 600,
              fontSize: '0.82rem',
              cursor: 'pointer'
            }}
          >
            <PauseCircle size={15} color="var(--brand-purple)" />
            <span>On Hold ({onHoldCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setModeFilter((prev) => (prev === 'long_pending' ? 'all' : 'long_pending'))}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.4rem 0.85rem',
              borderRadius: '8px',
              border: modeFilter === 'long_pending' ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
              background: modeFilter === 'long_pending' ? '#fef2f2' : '#fff',
              color: modeFilter === 'long_pending' ? '#b91c1c' : '#1e293b',
              fontWeight: 600,
              fontSize: '0.82rem',
              cursor: 'pointer'
            }}
          >
            <Clock size={15} color="#dc2626" />
            <span>Long Pending &gt; 90 Days ({longPendingCount})</span>
          </button>
        </div>
      </div>

      <div className="table-responsive" style={{ overflowX: 'auto' }}>
        <table className="eway-table" style={{ width: '100%', fontSize: '0.82rem' }}>
          <thead>
            <tr>
              <th style={{ width: 56, textAlign: 'center' }}>Sr. No.</th>
              <th>{docNoLabel}</th>
              <th>Batch No.</th>
              <th>Customer</th>
              <th>Product Name</th>
              <th style={{ textAlign: 'right' }}>Quantity (Kg)</th>
              <th>Hold Since</th>
              <th>Hold Reason / Remarks</th>
              <th style={{ textAlign: 'center' }}>Pending Days</th>
              <th style={{ textAlign: 'center', width: 150 }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={10} style={{ textAlign: 'center', padding: '0.9rem', color: 'var(--text-muted)' }}>
                  No On Hold or Long Pending (&gt; 90 days) entries found.
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => {
                const isSevere = row.pendingDays >= 180;
                return (
                  <tr key={row.id || `${row.docNo}-${idx}`}>
                    <td style={{ textAlign: 'center', fontWeight: 600 }}>{idx + 1}</td>
                    <td style={{ fontWeight: 600, color: '#1e293b' }}>{row.docNo || '—'}</td>
                    <td>{row.batchNo || '—'}</td>
                    <td>{row.customer || '—'}</td>
                    <td>{row.productName || '—'}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>
                      {row.quantity !== '' && row.quantity != null && !Number.isNaN(Number(row.quantity))
                        ? Number(row.quantity).toLocaleString('en-IN', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
                        : '—'}
                    </td>
                    <td>{row.holdSince ? formatDate(row.holdSince) : '—'}</td>
                    <td>{row.holdReason || '—'}</td>
                    <td style={{ textAlign: 'center' }}>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '0.2rem 0.55rem',
                          borderRadius: '6px',
                          fontSize: '0.76rem',
                          fontWeight: 700,
                          background: isSevere ? '#fee2e2' : '#fef3c7',
                          color: isSevere ? '#dc2626' : '#b45309'
                        }}
                      >
                        {row.pendingDays} Days
                      </span>
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                        {onView && (
                          <button
                            type="button"
                            title="View"
                            onClick={() => onView(row)}
                            style={{
                              border: '1px solid #ddd6fe',
                              background: '#f5f3ff',
                              color: '#6d28d9',
                              borderRadius: '6px',
                              padding: '0.28rem 0.42rem',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center'
                            }}
                          >
                            <Eye size={14} />
                          </button>
                        )}
                        {onEdit && (
                          <button
                            type="button"
                            title="Edit"
                            onClick={() => onEdit(row)}
                            style={{
                              border: '1px solid #ddd6fe',
                              background: '#f5f3ff',
                              color: '#6d28d9',
                              borderRadius: '6px',
                              padding: '0.28rem 0.42rem',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center'
                            }}
                          >
                            <Edit2 size={14} />
                          </button>
                        )}
                        {onResume && (
                          <button
                            type="button"
                            title={row.isOnHold ? 'Resume / Release Hold' : 'Resume'}
                            onClick={() => onResume(row)}
                            style={{
                              border: '1px solid #bbf7d0',
                              background: '#f0fdf4',
                              color: '#15803d',
                              borderRadius: '6px',
                              padding: '0.28rem 0.42rem',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center'
                            }}
                          >
                            <Play size={14} />
                          </button>
                        )}
                        {onDelete && (
                          <button
                            type="button"
                            title="Delete"
                            onClick={() => onDelete(row)}
                            style={{
                              border: '1px solid #fecaca',
                              background: '#fef2f2',
                              color: '#dc2626',
                              borderRadius: '6px',
                              padding: '0.28rem 0.42rem',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center'
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};

export default OnHoldLongPendingSection;

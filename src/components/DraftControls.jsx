import React, { useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
const badgeStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  padding: '0.15rem 0.55rem',
  borderRadius: '999px',
  background: 'rgba(155, 98, 196, 0.12)',
  color: 'var(--accent-primary, #9b62c4)',
  fontSize: '0.72rem',
  fontWeight: 800,
  letterSpacing: '0.02em'
};

export const visibleModuleDrafts = (drafts, module, user) => {
  const list = (drafts || []).filter((d) => d && d.module === module && d.status === 'Draft' && !d.isDeleted);
  if (String(user?.role || '').toLowerCase() === 'admin') return list;
  const names = new Set(
    [user?.name, user?.username]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean)
  );
  if (!names.size) return list;
  return list.filter((d) => names.has(String(d.createdBy || '').trim().toLowerCase()));
};

export const SaveDraftButton = ({
  module,
  title,
  payload,
  draftId,
  sourceId = '',
  meta,
  onSaved,
  onSaveStart,
  disabled = false
}) => {
  const { saveDraft } = useAppContext();

  const save = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!module) return;
    onSaveStart?.();
    const saved = saveDraft({
      id: draftId || undefined,
      module,
      title: title || 'Draft',
      payload: payload ?? {},
      sourceId: sourceId || '',
      meta: meta || {}
    });
    onSaved?.(saved);
  };

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
      {draftId ? <span style={badgeStyle}>Draft</span> : null}
      <button
        type="button"
        className="btn"
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={save}
        style={{
          background: '#fff',
          border: '1px solid var(--accent-primary, #9b62c4)',
          color: 'var(--accent-primary, #9b62c4)',
          fontWeight: 700
        }}
      >
        Save as Draft
      </button>
    </span>
  );
};

export const DraftTray = ({ module, onOpen }) => {
  const { data, deleteDraft } = useAppContext();
  const { currentUser } = useAuth();
  const drafts = useMemo(
    () => visibleModuleDrafts(data.drafts, module, currentUser)
      .slice()
      .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0)),
    [data.drafts, module, currentUser]
  );

  if (!drafts.length) return null;

  const remove = (draft) => {
    if (window.confirm('Delete this draft?')) deleteDraft(draft.id);
  };

  return (
    <div style={{
      margin: '0 0 1.25rem',
      padding: '0.85rem 1rem',
      borderRadius: '10px',
      border: '1px solid rgba(155, 98, 196, 0.28)',
      background: 'rgba(155, 98, 196, 0.06)'
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.55rem' }}>
        <strong style={{ color: 'var(--accent-primary, #9b62c4)' }}>Drafts</strong>
        <span style={badgeStyle}>{drafts.length}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
        {drafts.map((draft) => (
          <div key={draft.id} style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
            flexWrap: 'wrap',
            background: '#fff',
            borderRadius: '8px',
            padding: '0.45rem 0.7rem'
          }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700 }}>{draft.title || 'Draft'}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                Draft
                {draft.updatedAt
                  ? ` · ${new Date(draft.updatedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true })}`
                  : ''}
                {draft.createdBy ? ` · ${draft.createdBy}` : ''}
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.4rem' }}>
              <button type="button" className="btn btn-primary" style={{ padding: '0.35rem 0.7rem' }} onClick={() => onOpen(draft)}>
                Continue
              </button>
              <button
                type="button"
                className="btn"
                style={{ padding: '0.35rem 0.7rem', background: 'transparent', border: '1px solid var(--border-color)' }}
                onClick={() => remove(draft)}
              >
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useBlocker } from 'react-router-dom';
import { LogOut } from 'lucide-react';

/** Paths that are aliases of another module — changing between them is not "leaving". */
const CANONICAL_PATHS = {
  '/eway-dc': '/eway',
  '/eway-ti': '/eway',
  '/utility-record-list': '/utility-record',
  '/utility-temp-record-list': '/utility-temp-record'
};

const canonicalPath = (pathname = '') => CANONICAL_PATHS[pathname] || pathname;

const overlayStyle = {
  position: 'fixed',
  inset: 0,
  background: 'rgba(15, 23, 42, 0.55)',
  zIndex: 12000,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '1.25rem'
};

const cardStyle = {
  width: 'min(420px, 100%)',
  background: 'var(--bg-card, #fff)',
  color: 'var(--text-main, #111)',
  borderRadius: '14px',
  padding: '1.35rem 1.45rem',
  boxShadow: '0 24px 60px rgba(0,0,0,0.28)',
  border: '1px solid var(--border-color, #e5e7eb)'
};

/**
 * Asks before leaving the current module (sidebar click, back/forward, in-app navigate).
 * Skips replace redirects (login bounce, path aliases) so those stay silent.
 */
const LeaveModuleGuard = () => {
  const blocker = useBlocker(({ currentLocation, nextLocation, historyAction }) => {
    if (historyAction === 'REPLACE') return false;
    if (nextLocation.pathname === '/login') return false;
    return canonicalPath(currentLocation.pathname) !== canonicalPath(nextLocation.pathname);
  });

  useEffect(() => {
    if (blocker.state !== 'blocked') return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') blocker.reset();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [blocker]);

  if (blocker.state !== 'blocked') return null;

  return createPortal(
    <div
      style={overlayStyle}
      role="presentation"
      onClick={() => blocker.reset()}
    >
      <div
        style={cardStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-module-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.85rem' }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              background: 'rgba(91, 28, 133, 0.1)',
              color: 'var(--brand-purple, #5b1c85)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }}
          >
            <LogOut size={18} />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h2 id="leave-module-title" style={{ margin: '0 0 0.35rem', fontSize: '1.15rem' }}>
              Leave this module?
            </h2>
            <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.9rem', lineHeight: 1.45 }}>
              Do you really want to exit? Any unsaved changes on this screen may be lost.
            </p>
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1.25rem' }}>
          <button type="button" className="btn" onClick={() => blocker.reset()}>
            Stay
          </button>
          <button type="button" className="btn btn-primary" onClick={() => blocker.proceed()}>
            Yes, exit
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default LeaveModuleGuard;

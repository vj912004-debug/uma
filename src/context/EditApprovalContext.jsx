import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppContext } from './AppContext';
import { useAuth } from './AuthContext';
import { playNotificationTone } from '../utils/notificationTone';

const EditApprovalContext = createContext(null);

export const entryLabel = (record, fallback = 'Entry') => {
  if (!record) return fallback;
  const keys = [
    'invoiceNo', 'dcNo', 'plNo', 'bprNo', 'psdNo', 'receiptNo', 'mrNo', 'poNo',
    'noteNo', 'quotationNo', 'quoteNo', 'inquiryNo', 'name', 'title', 'partyName',
    'employeeId', 'referenceNo', 'supplierName', 'itemName'
  ];
  for (const key of keys) {
    const value = record[key];
    if (value != null && String(value).trim()) return String(value).trim();
  }
  return fallback;
};

const sameRecord = (request, moduleKey, recordId, userId) =>
  request.moduleKey === moduleKey
  && String(request.recordId) === String(recordId)
  && String(request.requestedById) === String(userId);

const overlayStyle = {
  position: 'fixed',
  inset: 0,
  background: 'rgba(15, 23, 42, 0.55)',
  zIndex: 10000,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '1.25rem'
};

const cardStyle = {
  width: 'min(560px, 100%)',
  maxHeight: 'min(80vh, 720px)',
  overflow: 'auto',
  background: 'var(--bg-card, #fff)',
  color: 'var(--text-main, #111)',
  borderRadius: '14px',
  padding: '1.25rem 1.35rem',
  boxShadow: '0 24px 60px rgba(0,0,0,0.28)'
};

export const EditApprovalProvider = ({ children }) => {
  const { data, setData, updateItem } = useAppContext();
  const { currentUser, isAdmin } = useAuth();
  const [prompt, setPrompt] = useState(null);
  const [reason, setReason] = useState('');
  const [sentNotice, setSentNotice] = useState(false);
  const [approvalNotice, setApprovalNotice] = useState(null);
  const [dismissedKey, setDismissedKey] = useState('');
  const [seenApproved, setSeenApproved] = useState(() => new Set());
  const heardPendingKey = useRef('');
  const heardApprovalId = useRef('');

  const requests = data.editRequests || [];
  const userId = currentUser?.id;

  const pending = useMemo(
    () => requests.filter((r) => r.status === 'Pending'),
    [requests]
  );

  const myRequests = useMemo(
    () => requests.filter((r) => String(r.requestedById) === String(userId)),
    [requests, userId]
  );

  const findGrant = useCallback((moduleKey, recordId) => (
    requests.find((r) => r.status === 'Approved' && sameRecord(r, moduleKey, recordId, userId)) || null
  ), [requests, userId]);

  const openPrompt = useCallback((meta) => {
    const recordId = meta.recordId ?? meta.record?.id;
    const waiting = requests.find((r) => r.status === 'Pending' && sameRecord(r, meta.moduleKey, recordId, userId));
    setReason(waiting?.reason || '');
    setPrompt({
      moduleKey: meta.moduleKey,
      moduleLabel: meta.moduleLabel || meta.moduleKey,
      recordId,
      label: meta.label || entryLabel(meta.record),
      path: meta.path || '/',
      pending: Boolean(waiting)
    });
  }, [requests, userId]);

  const guardEdit = useCallback((meta) => {
    const record = meta?.record;
    if (!record || record.id == null || record.id === '') return true;
    if (isAdmin) return true;
    if (findGrant(meta.moduleKey, record.id)) return true;
    openPrompt({ ...meta, recordId: record.id, label: meta.label || entryLabel(record) });
    return false;
  }, [findGrant, isAdmin, openPrompt]);

  const ensureEditGrant = useCallback((moduleKey, recordId, meta = {}) => {
    if (recordId == null || recordId === '') return true;
    if (isAdmin) return true;
    if (findGrant(moduleKey, recordId)) return true;
    openPrompt({
      moduleKey,
      recordId,
      moduleLabel: meta.moduleLabel || moduleKey,
      label: meta.label || String(recordId),
      path: meta.path || '/'
    });
    return false;
  }, [findGrant, isAdmin, openPrompt]);

  const consumeEditGrant = useCallback((moduleKey, recordId) => {
    if (isAdmin || recordId == null || recordId === '' || userId == null) return;
    const now = new Date().toISOString();
    setData((prev) => {
      let used = false;
      const next = (prev.editRequests || []).map((r) => {
        if (!used && r.status === 'Approved' && sameRecord(r, moduleKey, recordId, prev.currentUser?.id)) {
          used = true;
          return { ...r, status: 'Used', usedAt: now };
        }
        return r;
      });
      if (!used) return prev;
      return { ...prev, editRequests: next };
    });
  }, [isAdmin, setData, userId]);

  const saveLockedEdit = useCallback((moduleKey, recordId, item, meta = {}) => {
    if (!ensureEditGrant(moduleKey, recordId, meta)) return false;
    updateItem(moduleKey, recordId, item);
    consumeEditGrant(moduleKey, recordId);
    return true;
  }, [consumeEditGrant, ensureEditGrant, updateItem]);

  const submitRequest = useCallback(() => {
    if (!prompt || prompt.pending || !currentUser) return;
    const entry = {
      id: `er-${Date.now()}`,
      moduleKey: prompt.moduleKey,
      recordId: String(prompt.recordId),
      moduleLabel: prompt.moduleLabel,
      label: prompt.label,
      path: prompt.path || '/',
      reason: String(reason || '').trim(),
      requestedById: currentUser.id,
      requestedByName: currentUser.name || currentUser.username || 'Employee',
      status: 'Pending',
      createdAt: new Date().toISOString()
    };
    setData((prev) => {
      const list = Array.isArray(prev.editRequests) ? prev.editRequests : [];
      const dup = list.some((r) => r.status === 'Pending' && sameRecord(r, entry.moduleKey, entry.recordId, entry.requestedById));
      if (dup) return prev;
      return { ...prev, editRequests: [...list, entry] };
    });
    setPrompt(null);
    setReason('');
    setSentNotice(true);
  }, [currentUser, prompt, reason, setData]);

  const decide = useCallback((id, status) => {
    if (!isAdmin) return;
    const now = new Date().toISOString();
    const who = currentUser?.name || currentUser?.username || 'Admin';
    setData((prev) => ({
      ...prev,
      editRequests: (prev.editRequests || []).map((r) => (
        r.id === id && r.status === 'Pending'
          ? { ...r, status, decidedAt: now, decidedBy: who }
          : r
      ))
    }));
  }, [currentUser, isAdmin, setData]);

  const pendingKey = pending.map((r) => r.id).join('|');
  const showAdminInbox = isAdmin && pending.length > 0 && dismissedKey !== pendingKey;

  useEffect(() => {
    if (!showAdminInbox || !pendingKey) return;
    if (heardPendingKey.current === pendingKey) return;
    heardPendingKey.current = pendingKey;
    playNotificationTone('notify');
  }, [showAdminInbox, pendingKey]);

  useEffect(() => {
    if (isAdmin) return;
    const fresh = myRequests.find((r) => r.status === 'Approved' && !seenApproved.has(r.id));
    if (!fresh) return;
    setSeenApproved((prev) => {
      const next = new Set(prev);
      next.add(fresh.id);
      return next;
    });
    setApprovalNotice(fresh);
  }, [isAdmin, myRequests, seenApproved]);

  useEffect(() => {
    if (!approvalNotice?.id) return;
    if (heardApprovalId.current === approvalNotice.id) return;
    heardApprovalId.current = approvalNotice.id;
    playNotificationTone('success');
  }, [approvalNotice]);

  const value = useMemo(() => ({
    guardEdit,
    ensureEditGrant,
    consumeEditGrant,
    saveLockedEdit,
    approveEditRequest: (id) => decide(id, 'Approved'),
    rejectEditRequest: (id) => decide(id, 'Rejected'),
    pendingEditRequests: pending,
    myEditRequests: myRequests
  }), [consumeEditGrant, decide, ensureEditGrant, guardEdit, myRequests, pending, saveLockedEdit]);

  const modal = (showAdminInbox || prompt || sentNotice || approvalNotice) ? createPortal(
    <div style={overlayStyle}>
      <div style={cardStyle} role="dialog" aria-modal="true">
        {showAdminInbox && (
          <>
            <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.25rem' }}>Edit requests</h2>
            <p style={{ margin: '0 0 1rem', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
              Employees asked to change a saved entry. Approve a request to let that employee edit it once.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {pending.map((request) => (
                <div key={request.id} style={{ border: '1px solid var(--border-color, #e5e7eb)', borderRadius: '10px', padding: '0.75rem 0.85rem' }}>
                  <strong>{request.moduleLabel}: {request.label}</strong>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                    {request.requestedByName} · {new Date(request.createdAt).toLocaleString('en-IN')}
                  </div>
                  {request.reason ? <div style={{ marginTop: '0.35rem', fontSize: '0.88rem' }}>{request.reason}</div> : null}
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.7rem' }}>
                    <button type="button" className="btn btn-primary" onClick={() => decide(request.id, 'Approved')}>Approve</button>
                    <button type="button" className="btn" onClick={() => decide(request.id, 'Rejected')}>Reject</button>
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
              <button type="button" className="btn" onClick={() => setDismissedKey(pendingKey)}>Close</button>
            </div>
          </>
        )}

        {!showAdminInbox && prompt && (
          <>
            <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.25rem' }}>This entry is locked</h2>
            <p style={{ margin: '0 0 0.9rem', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
              {prompt.moduleLabel} <strong>{prompt.label}</strong> is already saved.
              An employee cannot change it until an admin approves an edit request.
            </p>
            {prompt.pending ? (
              <p style={{ margin: '0 0 1rem' }}>A request is already waiting in the admin login.</p>
            ) : (
              <label style={{ display: 'block', marginBottom: '1rem' }}>
                <span style={{ display: 'block', marginBottom: '0.35rem', fontSize: '0.85rem' }}>Note for admin (optional)</span>
                <textarea
                  className="input-field"
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Why does this entry need a change?"
                />
              </label>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button type="button" className="btn" onClick={() => { setPrompt(null); setReason(''); }}>Cancel</button>
              {!prompt.pending && (
                <button type="button" className="btn btn-primary" onClick={submitRequest}>Send request to admin</button>
              )}
            </div>
          </>
        )}

        {!showAdminInbox && !prompt && sentNotice && (
          <>
            <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.25rem' }}>Request sent</h2>
            <p style={{ margin: '0 0 1rem' }}>
              The admin will see this alert on their login. After they approve it, open the same entry and click Edit.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-primary" onClick={() => setSentNotice(false)}>OK</button>
            </div>
          </>
        )}

        {!showAdminInbox && !prompt && !sentNotice && approvalNotice && (
          <>
            <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.25rem' }}>Edit approved</h2>
            <p style={{ margin: '0 0 1rem' }}>
              Admin approved your edit for {approvalNotice.moduleLabel} <strong>{approvalNotice.label}</strong>.
              Open that entry and click Edit. It will lock again after you save.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-primary" onClick={() => setApprovalNotice(null)}>OK</button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  ) : null;

  return (
    <EditApprovalContext.Provider value={value}>
      {children}
      {modal}
    </EditApprovalContext.Provider>
  );
};

export const useEditApproval = () => {
  const ctx = useContext(EditApprovalContext);
  if (!ctx) {
    throw new Error('useEditApproval must be used within EditApprovalProvider');
  }
  return ctx;
};

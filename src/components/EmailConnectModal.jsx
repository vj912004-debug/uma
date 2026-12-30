import React, { useEffect, useState } from 'react';
import { Mail, CheckCircle2, X, Unplug, Loader2 } from 'lucide-react';
import {
  checkApiHealth,
  getAuthToken,
  emailStatus,
  emailConnect,
  emailDisconnect
} from '../api/client';

const PRESETS = {
  gmail: { host: 'smtp.gmail.com', port: 587, secure: false, label: 'Gmail (App Password)' },
  zoho: { host: 'smtp.zoho.in', port: 465, secure: true, label: 'Zoho Mail' },
  outlook: { host: 'smtp.office365.com', port: 587, secure: false, label: 'Outlook / Microsoft 365' },
  custom: { host: '', port: 587, secure: false, label: 'Custom SMTP' }
};

const EmailConnectModal = ({ open, onClose, onConnected }) => {
  const [provider, setProvider] = useState('gmail');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fromName, setFromName] = useState('UMA MICRON');
  const [host, setHost] = useState(PRESETS.gmail.host);
  const [port, setPort] = useState(PRESETS.gmail.port);
  const [secure, setSecure] = useState(PRESETS.gmail.secure);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadStatus = async () => {
    try {
      const ok = await checkApiHealth();
      if (!ok || !getAuthToken()) {
        setError('Log in while the backend API is online so Email SMTP can connect.');
        return;
      }
      const s = await emailStatus();
      setStatus(s);
      if (s?.configured) {
        setProvider(s.provider || 'gmail');
        setEmail(s.email || '');
        setHost(s.host || PRESETS.gmail.host);
        setPort(s.port || 587);
        setSecure(Boolean(s.secure));
        setFromName(s.fromName || 'UMA MICRON');
      }
      setError('');
    } catch (err) {
      setError(err?.message || 'Could not load Email status.');
    }
  };

  useEffect(() => {
    if (!open) return;
    setPassword('');
    loadStatus();
  }, [open]);

  const handleProviderChange = (next) => {
    setProvider(next);
    const p = PRESETS[next];
    if (p && next !== 'custom') {
      setHost(p.host);
      setPort(p.port);
      setSecure(p.secure);
    }
  };

  const handleConnect = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const s = await emailConnect({ provider, host, port: Number(port) || 587, secure, email, password, fromName });
      setStatus(s);
      setPassword('');
      onConnected?.(s);
    } catch (err) {
      setError(err?.message || 'SMTP connection failed. Verify email & App Password.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setError('');
    try {
      const s = await emailDisconnect();
      setStatus(s);
      onConnected?.(s);
    } catch (err) {
      setError(err?.message || 'Failed to disconnect email.');
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  return (
    <div className="page-form-overlay" onClick={onClose}>
      <div className="premium-card" style={{ width: 520, maxWidth: '95%' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
          <h2 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--brand-purple)', fontSize: '1.05rem' }}>
            <Mail size={18} color="var(--brand-purple)" /> Connect Email (For Sending Documents)
          </h2>
          <button type="button" className="btn" onClick={onClose} style={{ padding: '0.25rem 0.5rem' }}><X size={15} /></button>
        </div>

        {status?.configured && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#065f46', padding: '0.6rem 0.85rem', borderRadius: 8, marginBottom: '0.85rem', fontSize: '0.82rem' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <CheckCircle2 size={16} /> Connected: <strong>{status.email}</strong> ({status.host})
            </span>
            <button type="button" className="btn" onClick={handleDisconnect} disabled={busy} style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }}>
              <Unplug size={13} /> Disconnect
            </button>
          </div>
        )}

        {error && (
          <div style={{ background: '#fee2e2', color: '#b91c1c', padding: '0.55rem 0.75rem', borderRadius: 8, fontSize: '0.82rem', marginBottom: '0.75rem' }}>
            {error}
          </div>
        )}

        <form onSubmit={handleConnect} style={{ display: 'grid', gap: '0.75rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
            <div className="erp-field">
              <label>Email Provider</label>
              <select className="input-field" value={provider} onChange={(e) => handleProviderChange(e.target.value)}>
                {Object.entries(PRESETS).map(([k, v]) => (
                  <option key={k} value={k}>{v.label}</option>
                ))}
              </select>
            </div>
            <div className="erp-field">
              <label>Sender Name</label>
              <input type="text" className="input-field" value={fromName} onChange={(e) => setFromName(e.target.value)} placeholder="UMA MICRON" />
            </div>
          </div>

          <div className="erp-field">
            <label>Email Address *</label>
            <input type="email" className="input-field" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="e.g. billing@umamicron.com" />
          </div>

          <div className="erp-field">
            <label>App Password / SMTP Password *</label>
            <input type="password" className="input-field" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="16-character App Password" />
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              For Gmail, generate an App Password from Google Account → Security → App Passwords.
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.7fr', gap: '0.65rem' }}>
            <div className="erp-field">
              <label>SMTP Host *</label>
              <input type="text" className="input-field" required value={host} onChange={(e) => setHost(e.target.value)} placeholder="smtp.gmail.com" />
            </div>
            <div className="erp-field">
              <label>Port *</label>
              <input type="number" className="input-field" required value={port} onChange={(e) => setPort(e.target.value)} placeholder="587" />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: '0.25rem' }}>
            <button type="button" className="btn" onClick={onClose}>Close</button>
            <button type="submit" className="btn btn-primary" disabled={busy} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {busy ? <Loader2 size={14} className="spin" /> : <Mail size={14} />}
              {busy ? 'Testing & Connecting…' : 'Connect Email'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default EmailConnectModal;

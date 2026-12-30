import React, { useEffect, useMemo, useState } from 'react';
import { MessageCircle, Search, Send, RefreshCw, X } from 'lucide-react';
import { whatsappContacts, whatsappSend } from '../api/client';

const normalizeDigits = (val) => {
  const digits = String(val || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.length === 10 ? `91${digits}` : digits;
};

const WhatsAppSendModal = ({
  open,
  onClose,
  defaultPhone = '',
  defaultName = '',
  defaultText = '',
  onSendSuccess
}) => {
  const [contacts, setContacts] = useState([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [search, setSearch] = useState('');
  const [phone, setPhone] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const loadContacts = async () => {
    setLoadingContacts(true);
    try {
      const res = await whatsappContacts();
      setContacts(Array.isArray(res?.contacts) ? res.contacts : []);
    } catch (err) {
      setError(err?.message || 'Could not load WhatsApp contacts.');
    } finally {
      setLoadingContacts(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setPhone(normalizeDigits(defaultPhone));
    setText(defaultText || '');
    setSearch('');
    setError('');
    loadContacts();
  }, [open, defaultPhone, defaultText]);

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((c) =>
      String(c.name || '').toLowerCase().includes(q)
      || String(c.phone || '').includes(q)
    );
  }, [contacts, search]);

  const handleSend = async () => {
    const digits = normalizeDigits(phone);
    if (!digits) {
      setError('Select a WhatsApp contact or enter a valid phone number.');
      return;
    }
    if (!String(text || '').trim()) {
      setError('Message text is required.');
      return;
    }
    setSending(true);
    setError('');
    try {
      await whatsappSend({ phone: digits, text: text.trim() });
      onSendSuccess?.({ phone: digits, text: text.trim() });
      onClose?.();
    } catch (err) {
      setError(err?.message || 'Failed to send WhatsApp message.');
    } finally {
      setSending(false);
    }
  };

  if (!open) return null;

  return (
    <div className="page-form-overlay" onClick={onClose}>
      <div className="premium-card" style={{ width: 640, maxWidth: '95%', maxHeight: '88vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
          <h2 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--brand-purple)', fontSize: '1.05rem' }}>
            <MessageCircle size={18} color="#25D366" /> Send via WhatsApp
          </h2>
          <button type="button" className="btn" onClick={onClose} style={{ padding: '0.25rem 0.5rem' }}><X size={15} /></button>
        </div>
        <div style={{ display: 'grid', gap: '0.85rem' }}>
        {error && (
          <div style={{ background: '#fee2e2', color: '#b91c1c', padding: '0.55rem 0.75rem', borderRadius: 8, fontSize: '0.82rem' }}>
            {error}
          </div>
        )}

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <label style={{ fontWeight: 700, fontSize: '0.82rem', color: 'var(--brand-purple)' }}>
              WhatsApp Contacts ({contacts.length})
            </label>
            <button type="button" className="btn" onClick={loadContacts} disabled={loadingContacts} style={{ padding: '0.2rem 0.55rem', fontSize: '0.75rem' }}>
              <RefreshCw size={12} /> {loadingContacts ? 'Loading…' : 'Refresh'}
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, border: '1px solid var(--border-color)', borderRadius: 8, padding: '0.25rem 0.55rem', background: '#fff' }}>
            <Search size={14} color="#64748b" />
            <input
              type="text"
              className="input-field"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search WhatsApp contact name or number..."
              style={{ border: 'none', boxShadow: 'none', padding: '0.2rem 0', flex: 1 }}
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2 }}>
                <X size={13} />
              </button>
            )}
          </div>
          <div style={{ maxHeight: 170, overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: 8, background: '#faf7ff' }}>
            {filteredContacts.length === 0 ? (
              <div style={{ padding: '0.75rem', fontSize: '0.8rem', color: 'var(--text-muted)', textAlign: 'center' }}>
                {loadingContacts
                  ? 'Loading WhatsApp contacts…'
                  : 'No synced WhatsApp contacts yet. You can enter the phone number below or wait a few seconds after linking WhatsApp.'}
              </div>
            ) : (
              filteredContacts.slice(0, 80).map((c) => {
                const selected = normalizeDigits(phone) === normalizeDigits(c.phone);
                return (
                  <button
                    key={c.jid || c.phone}
                    type="button"
                    onClick={() => setPhone(normalizeDigits(c.phone))}
                    style={{
                      width: '100%',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '0.45rem 0.7rem',
                      border: 'none',
                      borderBottom: '1px solid #ede9fe',
                      background: selected ? '#ede9fe' : 'transparent',
                      cursor: 'pointer',
                      textAlign: 'left',
                      fontSize: '0.82rem'
                    }}
                  >
                    <strong style={{ color: selected ? 'var(--brand-purple)' : '#1e293b' }}>{c.name}</strong>
                    <span style={{ color: '#475569', fontFamily: 'monospace' }}>+{c.phone}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="erp-field">
          <label>Recipient Phone Number {defaultName ? `(${defaultName})` : ''}</label>
          <input
            type="text"
            className="input-field"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="e.g. 919876543210"
          />
        </div>

        <div className="erp-field">
          <label>Message</label>
          <textarea
            className="input-field"
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn"
            disabled={sending}
            onClick={handleSend}
            style={{ background: '#25D366', borderColor: '#25D366', color: '#fff', display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Send size={14} /> {sending ? 'Sending…' : 'Send on WhatsApp'}
          </button>
        </div>
      </div>
      </div>
    </div>
  );
};

export default WhatsAppSendModal;

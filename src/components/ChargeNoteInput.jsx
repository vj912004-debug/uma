import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Trash2 } from 'lucide-react';
import { AppContext } from '../context/AppContext';

export const DEFAULT_CHARGE_NOTES = [
  'Nil',
  'Nil if Qty is more than 500kg',
  'if applicable',
  'If Required',
  'Dry Method',
  'Wet Method',
  'Each',
  'Lump Sum'
];

const KEEP_CHARGE_NOTES = ['Nil', 'Nil if Qty is more than 500kg'];

const isKeptNote = (text) => KEEP_CHARGE_NOTES.some((item) => sameNote(item, text));

const sameNote = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

const uniqueNotes = (values) => {
  const list = [];
  (values || []).forEach((value) => {
    const text = String(value || '').trim();
    if (!text || list.some((item) => sameNote(item, text))) return;
    list.push(text);
  });
  return list;
};

export const collectChargeNoteTexts = (form = {}) => uniqueNotes([
  ...Object.values(form.chargeNotes || {}),
  ...(form.mainCharges || []).map((row) => row?.note),
  ...(form.optionalCharges || []).map((row) => row?.note)
]);

/** Add notes typed on a saved quotation. Does not change notes already stored on quotations. */
export const rememberQuotePrintNotes = (setData, rawNotes) => {
  const incoming = uniqueNotes(rawNotes);
  if (!incoming.length || typeof setData !== 'function') return;
  setData((prev) => {
    const settings = prev.settings || {};
    const saved = Array.isArray(settings.quotePrintNotes) ? settings.quotePrintNotes : [];
    const hidden = Array.isArray(settings.quotePrintNotesHidden) ? settings.quotePrintNotesHidden : [];
    const nextSaved = [...saved];
    incoming.forEach((note) => {
      if (DEFAULT_CHARGE_NOTES.some((item) => sameNote(item, note))) return;
      if (nextSaved.some((item) => sameNote(item, note))) return;
      nextSaved.push(note);
    });
    const nextHidden = hidden.filter((item) => !incoming.some((note) => sameNote(item, note)));
    if (nextSaved.length === saved.length && nextHidden.length === hidden.length) return prev;
    return {
      ...prev,
      settings: {
        ...settings,
        quotePrintNotes: nextSaved.slice(-300),
        quotePrintNotesHidden: nextHidden
      }
    };
  });
};

const suggestionList = (settings) => {
  const hidden = Array.isArray(settings?.quotePrintNotesHidden) ? settings.quotePrintNotesHidden : [];
  const saved = Array.isArray(settings?.quotePrintNotes) ? settings.quotePrintNotes : [];
  const notes = [];
  const push = (text, kind) => {
    const value = String(text || '').trim();
    if (!value) return;
    if (!isKeptNote(value) && hidden.some((item) => sameNote(item, value))) return;
    if (notes.some((item) => sameNote(item.text, value))) return;
    notes.push({ text: value, kind });
  };
  DEFAULT_CHARGE_NOTES.forEach((text) => push(text, 'default'));
  saved.forEach((text) => push(text, 'saved'));
  return notes;
};

const ChargeNoteInput = ({
  value,
  onChange,
  placeholder = 'Note e.g. Nil if Qty is more than 500kg'
}) => {
  const app = useContext(AppContext);
  const setData = app?.setData;
  const wrapRef = useRef(null);
  const listRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [menuPos, setMenuPos] = useState(null);
  const text = value == null ? '' : String(value);
  const notes = useMemo(() => suggestionList(app?.data?.settings), [app?.data?.settings]);
  const filtered = useMemo(() => {
    const query = text.trim().toLowerCase();
    if (!query) return notes;
    return notes.filter((item) => item.text.toLowerCase().includes(query));
  }, [notes, text]);

  const forgetNote = (noteText) => {
    if (typeof setData !== 'function') return;
    setData((prev) => {
      const settings = prev.settings || {};
      const saved = (Array.isArray(settings.quotePrintNotes) ? settings.quotePrintNotes : [])
        .filter((item) => !sameNote(item, noteText));
      const hidden = Array.isArray(settings.quotePrintNotesHidden) ? settings.quotePrintNotesHidden : [];
    if (isKeptNote(noteText)) return;
    const isDefault = DEFAULT_CHARGE_NOTES.some((item) => sameNote(item, noteText));
    const nextHidden = isDefault && !hidden.some((item) => sameNote(item, noteText))
      ? [...hidden, String(noteText).trim()]
      : hidden;
      return {
        ...prev,
        settings: {
          ...settings,
          quotePrintNotes: saved,
          quotePrintNotesHidden: nextHidden
        }
      };
    });
  };

  const choose = (noteText) => {
    onChange(noteText);
    setOpen(false);
  };

  useLayoutEffect(() => {
    if (!open || !wrapRef.current) return undefined;
    const place = () => {
      const rect = wrapRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom - 8;
      const spaceAbove = rect.top - 8;
      const flip = spaceBelow < 140 && spaceAbove > spaceBelow;
      setMenuPos({
        left: Math.max(8, rect.left),
        width: Math.max(rect.width, 220),
        maxHeight: Math.max(120, Math.min(220, flip ? spaceAbove : spaceBelow)),
        top: flip ? undefined : rect.bottom + 4,
        bottom: flip ? window.innerHeight - rect.top + 4 : undefined
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, filtered.length]);

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (event) => {
      if (wrapRef.current?.contains(event.target)) return;
      if (listRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => {
    setActiveIdx(0);
  }, [text, open]);

  const menu = open && menuPos && typeof document !== 'undefined'
    ? createPortal(
      <div
        ref={listRef}
        className="searchable-select-menu"
        style={{
          position: 'fixed',
          left: menuPos.left,
          width: menuPos.width,
          top: menuPos.top,
          bottom: menuPos.bottom,
          maxHeight: menuPos.maxHeight,
          zIndex: 12050
        }}
      >
        <div className="searchable-select-list" style={{ maxHeight: menuPos.maxHeight }}>
          {filtered.length === 0 && (
            <div className="searchable-select-empty">No saved notes match. The note you type is kept on this charge.</div>
          )}
          {filtered.map((item, index) => (
            <div
              key={`${item.kind}-${item.text}`}
              className={`charge-note-option${index === activeIdx ? ' is-active' : ''}${sameNote(item.text, text) ? ' is-selected' : ''}`}
              onMouseEnter={() => setActiveIdx(index)}
            >
              <button
                type="button"
                className="searchable-select-option"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(item.text)}
              >
                {item.text}
              </button>
              {!isKeptNote(item.text) && (
              <button
                type="button"
                className="charge-note-delete"
                title="Remove this suggestion"
                aria-label={`Remove suggestion ${item.text}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  forgetNote(item.text);
                }}
              >
                <Trash2 size={13} />
              </button>
              )}
            </div>
          ))}
        </div>
      </div>,
      document.body
    )
    : null;

  return (
    <div ref={wrapRef} className="charge-note-field">
      <input
        type="text"
        className="input-field"
        placeholder={placeholder}
        value={text}
        title="Print note — type a note or choose a saved one"
        style={{ padding: '0.25rem 0.4rem', fontSize: '0.75rem', width: '100%' }}
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (!open) return;
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveIdx((index) => Math.min(filtered.length - 1, index + 1));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIdx((index) => Math.max(0, index - 1));
          } else if (event.key === 'Enter' && filtered[activeIdx]) {
            event.preventDefault();
            choose(filtered[activeIdx].text);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            setOpen(false);
          }
        }}
      />
      {menu}
    </div>
  );
};

export default ChargeNoteInput;

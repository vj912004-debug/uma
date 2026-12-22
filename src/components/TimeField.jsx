import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Clock } from 'lucide-react';
import { formatTime, parseTimeParts, toTimeValue24 } from '../utils/dateUtils';

const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTE_MARKS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

const pad2 = (n) => String(n).padStart(2, '0');

const partsFromValue = (value) => {
  const parts = parseTimeParts(value);
  if (!parts) {
    const now = new Date();
    const hours24 = now.getHours();
    return {
      hour12: (hours24 % 12) || 12,
      minutes: now.getMinutes(),
      ampm: hours24 >= 12 ? 'PM' : 'AM',
      empty: true
    };
  }
  return {
    hour12: (parts.hours24 % 12) || 12,
    minutes: parts.minutes,
    ampm: parts.hours24 >= 12 ? 'PM' : 'AM',
    empty: false
  };
};

const toStoredValue = (hour12, minutes, ampm) => {
  let hours24 = Number(hour12) % 12;
  if (ampm === 'PM') hours24 += 12;
  return toTimeValue24(hours24, minutes);
};

const clockPoint = (index, total, radius) => {
  const angle = (index / total) * Math.PI * 2 - Math.PI / 2;
  return {
    left: `${50 + radius * Math.cos(angle)}%`,
    top: `${50 + radius * Math.sin(angle)}%`
  };
};

/**
 * Clock time picker. Stores value as 24h "HH:MM" and shows 12-hour AM/PM.
 */
const TimeField = ({
  className = 'input-field',
  style,
  value = '',
  onChange,
  disabled,
  readOnly,
  required,
  ...rest
}) => {
  const wrapRef = useRef(null);
  const popRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('hour');
  const [draft, setDraft] = useState(() => partsFromValue(value));
  const [popStyle, setPopStyle] = useState({ top: 0, left: 0 });

  const display = formatTime(value);

  const {
    width,
    minWidth,
    maxWidth,
    flex,
    flexGrow,
    flexShrink,
    flexBasis,
    alignSelf,
    margin,
    marginTop,
    marginRight,
    marginBottom,
    marginLeft,
    ...inputStyle
  } = style || {};

  const wrapStyle = {
    width: width ?? '100%',
    minWidth,
    maxWidth,
    flex,
    flexGrow,
    flexShrink,
    flexBasis,
    alignSelf,
    margin,
    marginTop,
    marginRight,
    marginBottom,
    marginLeft
  };

  const placePopover = () => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const widthPx = 248;
    const heightPx = 332;
    let left = rect.left;
    let top = rect.bottom + 6;
    if (left + widthPx > window.innerWidth - 8) left = Math.max(8, window.innerWidth - widthPx - 8);
    if (top + heightPx > window.innerHeight - 8) top = Math.max(8, rect.top - heightPx - 6);
    setPopStyle({ top, left });
  };

  const openClock = () => {
    if (disabled || readOnly) return;
    setDraft(partsFromValue(value));
    setMode('hour');
    placePopover();
    setOpen(true);
  };

  const closeClock = () => setOpen(false);

  const commit = (next = draft) => {
    if (!onChange) return;
    onChange({ target: { value: toStoredValue(next.hour12, next.minutes, next.ampm) } });
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') closeClock();
    };
    const onPointer = (e) => {
      if (wrapRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
      closeClock();
    };
    const onReposition = () => placePopover();
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open]);

  const marks = mode === 'hour' ? HOURS_12 : MINUTE_MARKS;
  const selectedMark = mode === 'hour' ? draft.hour12 : (Math.round(draft.minutes / 5) * 5) % 60;
  const handIndex = mode === 'hour'
    ? HOURS_12.indexOf(draft.hour12)
    : MINUTE_MARKS.indexOf(selectedMark);
  const handAngle = ((handIndex < 0 ? 0 : handIndex) / 12) * 360;

  const headerTime = useMemo(
    () => `${pad2(draft.hour12)}:${pad2(draft.minutes)}`,
    [draft.hour12, draft.minutes]
  );

  return (
    <div
      ref={wrapRef}
      className={`dt-field-wrap time-field-clock${disabled || readOnly ? ' is-disabled' : ''}`}
      style={wrapStyle}
    >
      <input
        type="text"
        className={`${className} dt-field-input`.trim()}
        style={inputStyle}
        value={display}
        placeholder="--:-- --"
        readOnly
        disabled={disabled}
        required={required && !value}
        onClick={openClock}
        aria-label="Time"
        {...rest}
      />
      <button
        type="button"
        className="dt-field-btn"
        tabIndex={-1}
        disabled={disabled || readOnly}
        aria-label="Open clock"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (open) closeClock();
          else openClock();
        }}
      >
        <Clock size={16} strokeWidth={2} />
      </button>

      {open && createPortal(
        <div
          ref={popRef}
          className="time-clock-pop"
          style={popStyle}
          role="dialog"
          aria-label="Select time"
        >
          <div className="time-clock-head">
            <button
              type="button"
              className={`time-clock-unit${mode === 'hour' ? ' is-active' : ''}`}
              onClick={() => setMode('hour')}
            >
              {pad2(draft.hour12)}
            </button>
            <span>:</span>
            <button
              type="button"
              className={`time-clock-unit${mode === 'minute' ? ' is-active' : ''}`}
              onClick={() => setMode('minute')}
            >
              {pad2(draft.minutes)}
            </button>
            <div className="time-clock-ampm">
              <button
                type="button"
                className={draft.ampm === 'AM' ? 'is-active' : ''}
                onClick={() => setDraft((prev) => ({ ...prev, ampm: 'AM', empty: false }))}
              >
                AM
              </button>
              <button
                type="button"
                className={draft.ampm === 'PM' ? 'is-active' : ''}
                onClick={() => setDraft((prev) => ({ ...prev, ampm: 'PM', empty: false }))}
              >
                PM
              </button>
            </div>
          </div>

          <div className="time-clock-face">
            <i className="time-clock-hand" style={{ transform: `rotate(${handAngle}deg)` }} />
            <span className="time-clock-center" />
            {marks.map((mark, index) => {
              const pos = clockPoint(index, 12, 38);
              const active = mode === 'hour' ? draft.hour12 === mark : draft.minutes === mark;
              return (
                <button
                  key={`${mode}-${mark}`}
                  type="button"
                  className={`time-clock-mark${active ? ' is-active' : ''}`}
                  style={pos}
                  onClick={() => {
                    if (mode === 'hour') {
                      setDraft((prev) => ({ ...prev, hour12: mark, empty: false }));
                      setMode('minute');
                    } else {
                      setDraft((prev) => ({ ...prev, minutes: mark, empty: false }));
                    }
                  }}
                >
                  {mode === 'hour' ? mark : pad2(mark)}
                </button>
              );
            })}
          </div>

          {mode === 'minute' && (
            <div className="time-clock-minutes">
              {Array.from({ length: 60 }, (_, minute) => (
                <button
                  key={minute}
                  type="button"
                  className={draft.minutes === minute ? 'is-active' : ''}
                  onClick={() => setDraft((prev) => ({ ...prev, minutes: minute, empty: false }))}
                >
                  {pad2(minute)}
                </button>
              ))}
            </div>
          )}

          <div className="time-clock-actions">
            <span>{headerTime} {draft.ampm}</span>
            <button type="button" className="btn" onClick={closeClock}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={() => commit()}>Set Time</button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default TimeField;

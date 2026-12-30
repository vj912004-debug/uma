import React, { useState } from 'react';
import { formatMoney, formatQty } from '../utils/numberFormat';

const isEmptyNumber = (value) => value === '' || value == null || value === 0 || value === '0';

/** Shows 3 decimals for quantity and 2 for money. Typed text stays as entered until the field is left. */
const DecimalInput = ({
  value,
  onChange,
  kind = 'qty',
  allowEmpty = false,
  className = 'input-field',
  required = false,
  readOnly = false,
  placeholder = '',
  style
}) => {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');
  const format = kind === 'money' ? formatMoney : formatQty;
  const formatted = allowEmpty && isEmptyNumber(value) ? '' : (format(value) || '');
  const shown = focused ? draft : formatted;
  return (
    <input
      type="text"
      inputMode="decimal"
      className={className}
      required={required}
      readOnly={readOnly}
      placeholder={placeholder}
      style={style}
      value={shown}
      onChange={(e) => {
        if (!focused) setFocused(true);
        const nextDraft = e.target.value;
        setDraft(nextDraft);
        const raw = String(nextDraft).replace(/,/g, '').replace(/₹/g, '').trim();
        if (raw === '') {
          onChange(allowEmpty ? '' : 0);
          return;
        }
        if (!/[.\-]$/.test(raw) && !/\.\d*0$/.test(raw)) {
          const n = parseFloat(raw);
          if (Number.isFinite(n)) onChange(n);
        }
      }}
      onFocus={() => {
        setFocused(true);
        setDraft(formatted);
      }}
      onBlur={() => {
        setFocused(false);
        const raw = String(draft).replace(/,/g, '').replace(/₹/g, '').trim();
        if (raw === '') {
          onChange(allowEmpty ? '' : 0);
          return;
        }
        const n = parseFloat(raw);
        onChange(Number.isFinite(n) ? n : (allowEmpty ? '' : 0));
      }}
    />
  );
};

export const QtyDecimalInput = (props) => <DecimalInput kind="qty" {...props} />;
export const MoneyDecimalInput = (props) => <DecimalInput kind="money" {...props} />;

export default QtyDecimalInput;

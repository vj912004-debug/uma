import React from 'react';
import { GripVertical } from 'lucide-react';
import { MoneyDecimalInput, QtyDecimalInput } from './QtyDecimalInput';
import { getChargeLineQty, parseChargeNumber } from '../utils/documentCharges';
import { formatMoney } from '../utils/numberFormat';

const DocChargeRow = ({
  item, label, charges, rates, qtys, materialQty, onToggle, onQtyChange, onRateChange,
  note = '', onNoteChange,
  draggable: canDrag, dragging, dropActive, onDragStart, onDragEnd, onDragOver, onDrop
}) => (
  <div
    className={`charge-row${dragging ? ' charge-row-dragging' : ''}${dropActive ? ' charge-row-drop' : ''}`}
    style={{ flexWrap: 'wrap' }}
    onDragOver={canDrag ? onDragOver : undefined}
    onDrop={canDrag ? onDrop : undefined}
  >
    {canDrag && (
      <span
        className="charge-row-grip"
        draggable
        role="button"
        aria-label={`Reorder ${label || item.label}`}
        title="Drag to reorder"
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        <GripVertical size={14} />
      </span>
    )}
    <label>
      <input type="checkbox" checked={!!charges?.[item.key]} onChange={() => onToggle(item.key)} />
      <span className="charge-row-name">{label || item.label}</span>
    </label>
    {charges?.[item.key] && (
      <div className="charge-row-fields">
        <span>Qty:</span>
        <QtyDecimalInput
          allowEmpty
          className="input-field input-compact"
          value={qtys?.[item.key]}
          placeholder="NIL"
          onChange={(v) => onQtyChange(item.key, v)}
        />
        <span>Rate: ₹</span>
        <MoneyDecimalInput
          allowEmpty
          className="input-field input-compact"
          style={{ width: '110px' }}
          value={rates?.[item.key]}
          placeholder="0"
          onChange={(v) => onRateChange(item.key, v)}
        />
        <span>Total: ₹</span>
        <input
          type="text"
          className="input-field input-compact"
          readOnly
          value={formatMoney(getChargeLineQty(qtys, item.key) * parseChargeNumber(rates?.[item.key], 0))}
          style={{ width: '115px', textAlign: 'right', fontWeight: 700, color: 'var(--accent-primary)', background: 'var(--glass-bg)' }}
        />
      </div>
    )}
    {(charges?.[item.key] || String(note || '').trim()) && onNoteChange && (
      <div className="charge-row-fields" style={{ flex: '1 0 100%', justifyContent: 'flex-start' }}>
        <span>Note:</span>
        <input
          type="text"
          className="input-field input-compact"
          value={note || ''}
          placeholder="From party, e.g. Nil"
          onChange={(e) => onNoteChange(item.key, e.target.value)}
          style={{ flex: 1, minWidth: '8rem' }}
        />
      </div>
    )}
  </div>
);

export default DocChargeRow;

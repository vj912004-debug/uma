/** Display formatting only. Calculations should keep raw numbers. */

const isBlank = (value) => value === '' || value === null || value === undefined;

export const toNumber = (value) => {
  if (isBlank(value)) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = String(value).replace(/,/g, '').replace(/₹/g, '').trim();
  if (!text || text === '-' || text === '—' || text === '–') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
};

/** Half-up rounding that stays stable for values such as 10.2567 and 100.256. */
export const roundHalfUp = (value, digits) => {
  const n = toNumber(value);
  if (n == null) return null;
  const factor = 10 ** digits;
  const shifted = n * factor;
  const rounded = Math.sign(shifted) * Math.round(Math.abs(shifted) + 1e-8);
  return rounded / factor;
};

export const formatFixed = (value, digits, { blankZero = false } = {}) => {
  const n = toNumber(value);
  if (n == null) return '';
  if (blankZero && n === 0) return '';
  const rounded = roundHalfUp(n, digits);
  return rounded.toFixed(digits);
};

/** Quantity, weight and material amounts. Blank stays blank. 10 → 10.000 */
export const formatQty = (value, options) => formatFixed(value, 3, options);
export const formatQuantity = formatQty;

/** Rates, tax and invoice amounts. Blank stays blank. 100.5 → 100.50 */
export const formatMoney = (value, { blankZero = false, grouped = false, symbol = false } = {}) => {
  const text = formatFixed(value, 2, { blankZero });
  if (!text) return '';
  const body = grouped || symbol
    ? Number(text).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : text;
  return symbol ? `₹${body}` : body;
};
export const formatCurrency = formatMoney;

export const QTY_EXCEL_FMT = '#,##0.000';
export const MONEY_EXCEL_FMT = '#,##0.00';

const SKIP_EXCEL_KEY = /(tax\s*rate|percent|%|gstin|hsn|phone|date|time|batch|drum(?!\s*weight)|hour|minute|serial|code|number|year|sr\.?\s*no)/i;
const QTY_EXCEL_KEY = /(qty|quantity|weight|gross|tare|lumps|stock)/i;
const MONEY_EXCEL_KEY = /(amount|total|paid|outstanding|due|tds|discount|freight|subtotal|taxable|rate|salary|price|charge|value)/i;

/** Excel number format for a column heading. Null means leave the cell as-is. */
export const excelNumFmtForKey = (key) => {
  const label = String(key || '');
  if (!label || SKIP_EXCEL_KEY.test(label)) return null;
  if (QTY_EXCEL_KEY.test(label)) return QTY_EXCEL_FMT;
  if (MONEY_EXCEL_KEY.test(label)) return MONEY_EXCEL_FMT;
  if (/\bnet\b/i.test(label)) return QTY_EXCEL_FMT;
  return null;
};

export const formatQtyGrouped = (value, options) => {
  const text = formatQty(value, options);
  if (!text) return '';
  return Number(text).toLocaleString('en-IN', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
};

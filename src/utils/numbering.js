import { format, isBefore, setYear, setMonth, setDate } from 'date-fns';

export const getFinancialYear = (date = new Date()) => {
  const year = date.getFullYear();
  const aprilFirst = setDate(setMonth(setYear(new Date(), year), 3), 1); // 0-indexed months, so 3 is April
  
  if (isBefore(date, aprilFirst)) {
    return `${(year - 1).toString().slice(-2)}-${year.toString().slice(-2)}`;
  }
  return `${year.toString().slice(-2)}-${(year + 1).toString().slice(-2)}`;
};

/** Vendor codes and monthly summaries use 3 digits. Every other document keeps 4. Longer numbers are kept in full. */
const SERIAL_WIDTH_BY_TYPE = { VC: 3, MS: 3 };
const DEFAULT_SERIAL_WIDTH = 4;

export const formatDocSerial = (serial, width = DEFAULT_SERIAL_WIDTH) => {
  const digits = String(serial ?? '').trim();
  const parsed = parseInt(digits, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return digits ? digits.padStart(width, '0') : ''.padStart(width, '0');
  }
  const value = String(Math.trunc(parsed));
  return value.length >= width ? value : value.padStart(width, '0');
};

export const generateDocNumber = (docType, serial, date = new Date()) => {
  const fy = getFinancialYear(new Date(date));
  const width = SERIAL_WIDTH_BY_TYPE[docType] || DEFAULT_SERIAL_WIDTH;
  const paddedSerial = formatDocSerial(serial, width);
  return `UMA/${docType}/${fy}/${paddedSerial}`;
};

const VENDOR_CODE_PATTERN = /^(UMA\/VC\/\d{2}-\d{2}\/)(\d+)$/i;

/** UMA/VC/26-27/0002 → UMA/VC/26-27/002. Numbers above 999 stay intact. */
export const formatVendorCode = (code) => {
  const raw = String(code ?? '').trim();
  const match = raw.match(VENDOR_CODE_PATTERN);
  if (!match) return raw;
  return `${match[1]}${formatDocSerial(match[2], SERIAL_WIDTH_BY_TYPE.VC)}`;
};

export const normalizeVendorCodeRecord = (record) => {
  if (!record || typeof record !== 'object') return record;
  const next = { ...record };
  let changed = false;
  ['vendorCode', 'partyCode'].forEach((key) => {
    if (next[key] == null || next[key] === '') return;
    const formatted = formatVendorCode(next[key]);
    if (formatted !== next[key]) {
      next[key] = formatted;
      changed = true;
    }
  });
  return changed ? next : record;
};

/** Match a vendor code whether it was stored with 3-digit or older 4-digit padding. */
export const vendorCodeMatchesQuery = (code, query) => {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return false;
  const formatted = formatVendorCode(code);
  const haystack = [String(code || '').trim().toLowerCase(), formatted.toLowerCase()];
  if (haystack.some((value) => value.includes(q))) return true;
  const formattedQuery = formatVendorCode(query).toLowerCase();
  if (formattedQuery !== q && haystack.some((value) => value.includes(formattedQuery))) return true;
  const querySerial = String(query).trim().match(/^(?:uma\/vc\/\d{2}-\d{2}\/)?0*(\d+)$/i);
  const codeSerial = formatted.match(/(\d+)$/);
  if (!querySerial || !codeSerial) return false;
  if (String(parseInt(querySerial[1], 10)) !== String(parseInt(codeSerial[1], 10))) return false;
  if (!String(query).includes('/')) return true;
  const queryPrefix = formatVendorCode(query).toLowerCase().replace(/\d+$/, '');
  return formatted.toLowerCase().startsWith(queryPrefix);
};

/** Pick the next unused document number (skips duplicates already in saved docs). */
export const nextAvailableDocNumber = (docType, startSerial, date, existingDocs, options = {}) => {
  const { numberKey = 'invoiceNo', excludeId = null } = options;
  const used = new Set(
    (existingDocs || [])
      .filter(d => d.id !== excludeId)
      .map(d => d[numberKey])
      .filter(Boolean)
  );
  let serial = Math.max(1, parseInt(startSerial, 10) || 1);
  let docNo = generateDocNumber(docType, serial, date);
  while (used.has(docNo)) {
    serial += 1;
    docNo = generateDocNumber(docType, serial, date);
  }
  return { docNo, nextSerial: serial + 1 };
};

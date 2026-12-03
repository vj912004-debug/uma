/** Staff login only sees records from the last 7 days. Admin still sees the full store. */

export const STAFF_WINDOW_DAYS = 7;

const RECORD_DATE_FIELDS = [
  'date',
  'invoiceDate',
  'dcDate',
  'receiptDate',
  'poDate',
  'quotationDate',
  'noteDate',
  'challanDate',
  'billDate',
  'entryDate',
  'planDate',
  'followUpDate',
  'punchDate',
  'timestamp',
  'createdAt'
];

const parseRecordTime = (value) => {
  if (value == null || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.getTime();
  const text = String(value).trim();
  const isoDay = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoDay) return new Date(Number(isoDay[1]), Number(isoDay[2]) - 1, Number(isoDay[3])).getTime();
  const dmy = text.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (dmy) return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])).getTime();
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
};

export const recordTime = (item) => {
  if (!item || typeof item !== 'object') return null;
  for (let i = 0; i < RECORD_DATE_FIELDS.length; i += 1) {
    const time = parseRecordTime(item[RECORD_DATE_FIELDS[i]]);
    if (time != null) return time;
  }
  return null;
};

export const staffWindowStart = (now = new Date()) => {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - STAFF_WINDOW_DAYS);
  return start.getTime();
};

/** Undated rows stay visible. Future rows stay visible. Only rows older than 7 days are hidden. */
export const isWithinStaffWindow = (item, now = new Date()) => {
  const time = recordTime(item);
  if (time == null) return true;
  return time >= staffWindowStart(now);
};

export const staffWindowStartYmd = (now = new Date()) => {
  const start = new Date(staffWindowStart(now));
  const month = String(start.getMonth() + 1).padStart(2, '0');
  const day = String(start.getDate()).padStart(2, '0');
  return `${start.getFullYear()}-${month}-${day}`;
};

/** Hide rows older than 7 days on employee screens. Admin lists are unchanged. */
export const keepStaffWindow = (list, staff, pick = (row) => row) => {
  const rows = Array.isArray(list) ? list : [];
  if (!staff) return rows;
  return rows.filter((row) => isWithinStaffWindow(pick(row)));
};

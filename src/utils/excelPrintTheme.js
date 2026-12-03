import { DEFAULT_PRINT_LOGO_SRC } from './defaultPrintLogo';

export const EXCEL_PURPLE = 'FF3D2B7D';
export const EXCEL_LAV = 'FFEFEAF7';
export const EXCEL_WHITE = 'FFFFFFFF';
export const EXCEL_FONT = 'Cambria';

const purpleLine = { style: 'thin', color: { argb: EXCEL_PURPLE } };
const box = { top: purpleLine, left: purpleLine, bottom: purpleLine, right: purpleLine };

const applyRange = (ws, r1, c1, r2, c2) => {
  for (let r = r1; r <= r2; r += 1) {
    for (let c = c1; c <= c2; c += 1) {
      ws.getCell(r, c).border = box;
    }
  }
};

const merge = (ws, r1, c1, r2, c2, value, style = {}) => {
  if (r2 > r1 || c2 > c1) ws.mergeCells(r1, c1, r2, c2);
  applyRange(ws, r1, c1, r2, c2);
  const cell = ws.getCell(r1, c1);
  if (value !== undefined) cell.value = value;
  if (style.font) cell.font = style.font;
  if (style.align) cell.alignment = style.align;
  return cell;
};

/** Header row matching the print brand: wide lockup on the left, address beside it. */
export const writeExcelCompanyHeader = (ws, wb, profile, colCount) => {
  const custom = profile?.logo && String(profile.logo).startsWith('data:image') ? profile.logo : '';
  const src = custom || DEFAULT_PRINT_LOGO_SRC;
  const cityLine = [profile.city, profile.pincode].filter(Boolean).join(' - ');
  const placeLine = [cityLine, profile.state, profile.country].filter(Boolean).join(', ');
  const contactBits = [
    profile.phone ? `Tel: ${profile.phone}` : '',
    profile.email ? `Email : ${profile.email}` : ''
  ].filter(Boolean).join(', ');
  const details = [
    profile.addressLine1 || '',
    placeLine,
    contactBits,
    profile.gstNumber ? `GSTIN: ${profile.gstNumber}` : ''
  ].filter(Boolean);
  const textStart = Math.min(custom ? 3 : 4, Math.max(2, colCount - 1));
  const align = { vertical: 'middle', horizontal: 'center', wrapText: true };
  ws.getRow(1).height = 78;
  merge(ws, 1, 1, 1, textStart - 1, '');
  const rich = [];
  if (custom) {
    rich.push({
      text: `${profile.companyName || 'UMA MICRON'}\n`,
      font: { name: EXCEL_FONT, size: 16, bold: true, color: { argb: EXCEL_PURPLE } }
    });
  }
  rich.push({
    text: details.join('\n') || (profile.companyName || 'UMA MICRON'),
    font: { name: EXCEL_FONT, size: 10, color: { argb: 'FF231F20' } }
  });
  const header = merge(ws, 1, textStart, 1, colCount, { richText: rich }, {
    align
  });
  header.alignment = align;
  try {
    const imageId = wb.addImage({
      base64: src.split(',')[1],
      extension: /png/i.test(src.slice(0, 40)) ? 'png' : 'jpeg'
    });
    ws.addImage(imageId, custom
      ? { tl: { col: 0.18, row: 0.12 }, ext: { width: 68, height: 68 } }
      : { tl: { col: 0.2, row: 0.2 }, ext: { width: 236, height: 60 } });
  } catch {
    // Address text still shows when the logo cannot be embedded.
  }
};

const charsPerLine = (widthUnits, fontSize, bold) => {
  const scaled = widthUnits * (11 / Math.max(8, fontSize)) * (bold ? 0.86 : 1) * 0.75;
  return Math.max(6, Math.floor(scaled));
};

const countWrappedLines = (text, limit) => String(text || '').split('\n').reduce((sum, raw) => {
  const part = String(raw || '').trim();
  if (!part) return sum + 1;
  const state = { lines: 1, used: 0 };
  part.split(/\s+/).forEach((word) => {
    let chunk = word;
    while (chunk) {
      const room = state.used === 0 ? limit : limit - state.used - 1;
      if (room <= 0) {
        state.lines += 1;
        state.used = 0;
        continue;
      }
      if (chunk.length <= room) {
        state.used = state.used === 0 ? chunk.length : state.used + 1 + chunk.length;
        chunk = '';
      } else if (state.used === 0) {
        chunk = chunk.slice(room);
        state.lines += 1;
        state.used = 0;
      } else {
        state.lines += 1;
        state.used = 0;
      }
    }
  });
  return sum + state.lines;
}, 0);

const describeCell = (value, cell) => {
  const baseSize = cell.font?.size || 10;
  const baseBold = Boolean(cell.font?.bold);
  if (value && typeof value === 'object') {
    if (Array.isArray(value.richText)) {
      return {
        text: value.richText.map((part) => part.text || '').join(''),
        size: value.richText.reduce((max, part) => Math.max(max, part.font?.size || baseSize), baseSize),
        bold: value.richText.some((part) => part.font?.bold) || baseBold
      };
    }
    if (value.text != null) return { text: String(value.text), size: baseSize, bold: baseBold };
    if (value.result != null && typeof value.result !== 'object') {
      return { text: String(value.result), size: baseSize, bold: baseBold };
    }
    return { text: '', size: baseSize, bold: baseBold };
  }
  return { text: String(value), size: baseSize, bold: baseBold };
};

/** Grow every wrapped row so print and the sheet both show the full text. */
export const expandWrappedRows = (ws) => {
  if (!ws) return ws;
  const jobs = [];
  ws.eachRow({ includeEmpty: false }, (row, r) => {
    row.eachCell({ includeEmpty: false }, (cell, c) => {
      if (cell.master && cell.master !== cell) return;
      const value = cell.value;
      if (value == null || typeof value === 'number' || value instanceof Date) return;
      const info = describeCell(value, cell);
      if (!info.text.trim()) return;
      const merge = ws._merges?.[cell.address];
      const top = merge?.top || r;
      const bottom = merge?.bottom || r;
      const left = merge?.left || c;
      const right = merge?.right || c;
      let width = 0;
      for (let col = left; col <= right; col += 1) width += ws.getColumn(col).width || 8;
      const lines = countWrappedLines(info.text, charsPerLine(width, info.size, info.bold));
      if (lines <= 1) return;
      jobs.push({
        top,
        bottom,
        cell,
        needed: Math.ceil(lines * (info.size + 8) + 4)
      });
    });
  });

  jobs.forEach((job) => {
    job.cell.alignment = {
      ...(job.cell.alignment || {}),
      wrapText: true,
      vertical: job.cell.alignment?.vertical || (job.bottom > job.top ? 'top' : 'middle')
    };
  });

  const single = new Map();
  jobs.filter((job) => job.top === job.bottom).forEach((job) => {
    single.set(job.top, Math.max(single.get(job.top) || 0, job.needed));
  });
  single.forEach((needed, rowNo) => {
    const row = ws.getRow(rowNo);
    row.height = Math.max(row.height || 15, needed);
  });

  jobs.filter((job) => job.bottom > job.top).forEach((job) => {
    let have = 0;
    for (let rowNo = job.top; rowNo <= job.bottom; rowNo += 1) have += ws.getRow(rowNo).height || 15;
    if (job.needed > have) {
      const last = ws.getRow(job.bottom);
      last.height = (last.height || 15) + (job.needed - have);
    }
  });
  return ws;
};

import ExcelJS from 'exceljs';

const PURPLE = 'FF3D2B7D';
const LAV = 'FFEFEAF7';
const WHITE = 'FFFFFFFF';
const INK = 'FF231F20';
const FONT = 'Cambria';
const thin = { style: 'thin', color: { argb: 'FFCFC4EA' } };
const border = { top: thin, left: thin, bottom: thin, right: thin };
const solid = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

export const uniqueSheetName = (name, used) => {
  const base = String(name || 'Print').replace(/[\\/?*[\]:]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Print';
  let candidate = base;
  for (let i = 2; used.has(candidate.toLowerCase()); i += 1) {
    const suffix = ` (${i})`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
};

const spansFor = (srcCount, destCount) => {
  const count = Math.max(1, srcCount);
  const base = Math.floor(destCount / count);
  let extra = destCount - base * count;
  const spans = [];
  let col = 1;
  for (let i = 0; i < count; i += 1) {
    const width = base + (extra > 0 ? 1 : 0);
    if (extra > 0) extra -= 1;
    spans.push({ c1: col, c2: col + width - 1 });
    col += width;
  }
  return spans;
};

const linesOf = (text) => String(text || '')
  .split(/\n/)
  .map((line) => line.replace(/\s+/g, ' ').trim())
  .filter(Boolean);

const splitField = (line) => {
  const money = String(line).match(/^(.*?)\s*(?:₹|Rs\.?)\s*(-?[\d,]+(?:\.\d+)?)\s*$/i);
  if (money && money[1].trim()) {
    return { label: money[1].replace(/[:：]\s*$/, '').trim(), value: money[2], numeric: true };
  }
  const pair = String(line).match(/^(.{1,42}?)\s*[:：]\s+(.+)$/);
  if (pair) return { label: pair[1].trim(), value: pair[2].trim(), numeric: false };
  return null;
};

const isHeadingLine = (line) => /^[A-Z0-9][A-Z0-9 &/'.-]{1,48}$/.test(line);
const isGrandLine = (label) => /^grand\s*total$/i.test(String(label || '').trim());

const cellValue = (text, align) => {
  const raw = String(text ?? '').trim();
  if (!raw) return '';
  if (align !== 'right' && align !== 'center') return raw;
  const cleaned = raw.replace(/₹/g, '').replace(/,/g, '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return raw;
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return raw;
  if (!cleaned.includes('.')) return { value, numFmt: '0' };
  const places = cleaned.split('.')[1].length;
  return { value, numFmt: places >= 3 ? '#,##0.000' : '#,##0.00' };
};

const paint = (ws, row, c1, c2, value, { fill, font, align, numFmt, skipMerge }) => {
  if (!skipMerge && c1 !== c2) ws.mergeCells(row, c1, row, c2);
  for (let c = c1; c <= c2; c += 1) {
    const cell = ws.getCell(row, c);
    cell.border = border;
    if (fill) cell.fill = solid(fill);
    cell.font = font;
    cell.alignment = { wrapText: true, vertical: 'middle', horizontal: align || 'left' };
  }
  const master = ws.getCell(row, c1);
  if (value && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, 'value')) {
    master.value = value.value;
    master.numFmt = value.numFmt;
  } else {
    master.value = value ?? '';
  }
  if (numFmt) master.numFmt = numFmt;
};

const fontOf = ({ size = 10, bold = false, color = INK } = {}) => ({
  name: FONT, size, bold, color: { argb: color }
});

const writeFieldLine = (ws, row, c1, c2, line, { grand = false } = {}) => {
  const field = splitField(line);
  const heading = !field && isHeadingLine(line);
  const purple = grand || (field && isGrandLine(field.label));
  if (!field || c2 <= c1) {
    paint(ws, row, c1, c2, field ? `${field.label}  ${field.value}` : line, {
      fill: purple || heading ? (purple ? PURPLE : LAV) : WHITE,
      font: fontOf({ size: heading ? 11 : 10, bold: purple || heading, color: purple ? WHITE : (heading ? PURPLE : INK) }),
      align: purple ? 'center' : 'left'
    });
  } else {
    const mid = c1 + Math.max(1, Math.floor((c2 - c1 + 1) / 2)) - 1;
    const value = field.numeric ? cellValue(field.value, 'right') : field.value;
    paint(ws, row, c1, Math.max(c1, mid), field.label, {
      fill: purple ? PURPLE : WHITE,
      font: fontOf({ bold: true, color: purple ? WHITE : INK }),
      align: 'left'
    });
    paint(ws, row, mid + 1, c2, value, {
      fill: purple ? PURPLE : WHITE,
      font: fontOf({ bold: purple, color: purple ? WHITE : INK }),
      align: field.numeric ? 'right' : 'left'
    });
  }
  ws.getRow(row).height = purple ? 22 : 18;
};

const writeColumns = (ws, row, columns, colCount) => {
  const spans = spansFor(columns.length, colCount);
  const prepared = columns.map((col) => ({
    ...col,
    lines: linesOf(col.text),
    banner: col.role === 'title' || col.role === 'footer' || col.role === 'grand'
  }));
  const fieldList = prepared.some((col) => !col.banner && col.lines.length >= 2 && col.lines.some(splitField));
  if (!fieldList) {
    const height = Math.max(1, ...prepared.map((col) => col.lines.length));
    prepared.forEach((col, index) => {
      const purple = col.banner;
      const { c1, c2 } = spans[index];
      if (c2 > c1 || height > 1) ws.mergeCells(row, c1, row + height - 1, c2);
      paint(ws, row, c1, c2, col.lines.join('\n'), {
        skipMerge: true,
        fill: purple ? PURPLE : WHITE,
        font: fontOf({ size: col.role === 'title' ? 14 : 12, bold: true, color: purple ? WHITE : INK }),
        align: purple ? 'center' : 'left'
      });
    });
    for (let i = 0; i < height; i += 1) ws.getRow(row + i).height = colRoleHeight(prepared, 22);
    return row + height;
  }

  const height = Math.max(1, ...prepared.map((col) => (col.banner ? 1 : col.lines.length)));
  prepared.forEach((col, index) => {
    const { c1, c2 } = spans[index];
    if (col.banner) {
      if (c2 > c1 || height > 1) ws.mergeCells(row, c1, row + height - 1, c2);
      paint(ws, row, c1, c2, col.lines.join('\n'), {
        skipMerge: true,
        fill: PURPLE,
        font: fontOf({ size: 14, bold: true, color: WHITE }),
        align: 'center'
      });
      return;
    }
    col.lines.forEach((line, lineIndex) => writeFieldLine(ws, row + lineIndex, c1, c2, line));
    for (let lineIndex = col.lines.length; lineIndex < height; lineIndex += 1) {
      paint(ws, row + lineIndex, c1, c2, '', { fill: WHITE, font: fontOf(), align: 'left' });
    }
  });
  return row + height;
};

const colRoleHeight = (prepared, fallback) => (
  prepared.some((col) => col.role === 'title') ? 26 : fallback
);

const writeText = (ws, row, block, colCount) => {
  const lines = linesOf(block.text);
  const purple = block.role === 'title' || block.role === 'footer' || block.role === 'grand';
  if (purple || lines.length <= 1) {
    paint(ws, row, 1, colCount, lines.join('\n') || block.text, {
      fill: purple ? PURPLE : WHITE,
      font: fontOf({ size: purple ? 10 : 10, bold: purple, color: purple ? WHITE : INK }),
      align: purple ? 'center' : 'left'
    });
    ws.getRow(row).height = purple ? 20 : 18;
    return row + 1;
  }
  lines.forEach((line) => {
    writeFieldLine(ws, row, 1, colCount, line, { grand: block.role === 'grand' });
    row += 1;
  });
  return row;
};

const expandRows = (rows) => {
  const out = [];
  (rows || []).forEach((row) => {
    const canSplit = row.section !== 'head'
      && row.cells.every((cell) => (cell.rowspan || 1) === 1)
      && row.cells.some((cell) => String(cell.text || '').includes('\n'));
    if (!canSplit) {
      out.push(row);
      return;
    }
    const count = Math.max(...row.cells.map((cell) => String(cell.text || '').split('\n').length));
    for (let i = 0; i < count; i += 1) {
      const cells = row.cells.map((cell) => {
        const text = String(cell.text || '').split('\n').map((line) => line.trim())[i] || '';
        return { ...cell, text, rowspan: 1, heading: isHeadingLine(text) };
      });
      if (cells.every((cell) => !cell.text)) continue;
      out.push({ section: 'note', cells });
    }
  });
  return out;
};

const writeTable = (ws, startRow, block, colCount) => {
  const layout = spansFor(block.cols || 1, colCount);
  const occupied = [];
  let rel = 0;
  let bodyIndex = 0;
  expandRows(block.rows).forEach((row) => {
    if (!occupied[rel]) occupied[rel] = [];
    let src = 0;
    const stripe = row.section === 'body' && bodyIndex % 2 === 1;
    if (row.section === 'body') bodyIndex += 1;
    row.cells.forEach((cell) => {
      while (occupied[rel]?.[src]) src += 1;
      const last = Math.min(src + (cell.colspan || 1) - 1, layout.length - 1);
      const c1 = layout[src]?.c1 || 1;
      const c2 = layout[last]?.c2 || c1;
      const rowspan = Math.max(1, cell.rowspan || 1);
      for (let rr = 0; rr < rowspan; rr += 1) {
        if (!occupied[rel + rr]) occupied[rel + rr] = [];
        for (let sc = src; sc <= last; sc += 1) occupied[rel + rr][sc] = true;
      }
      const head = row.section === 'head' || cell.header || cell.title;
      const foot = row.section === 'foot';
      const heading = !head && cell.heading;
      const purple = head || cell.title;
      const parsed = cell.title ? cell.text : cellValue(cell.text, head ? 'center' : cell.align);
      if (c1 !== c2 || rowspan > 1) {
        ws.mergeCells(startRow + rel, c1, startRow + rel + rowspan - 1, c2);
      }
      paint(ws, startRow + rel, c1, c2, parsed, {
        skipMerge: true,
        fill: purple ? PURPLE : heading || foot || stripe ? LAV : WHITE,
        font: {
          name: FONT,
          size: 10,
          bold: head || foot || cell.title || heading,
          color: { argb: purple ? WHITE : (foot || heading) ? PURPLE : INK }
        },
        align: head || cell.title ? 'center' : (cell.align || 'left')
      });
      src = last + 1;
    });
    const lines = Math.max(1, ...row.cells.map((cell) => String(cell.text || '').split('\n').length));
    ws.getRow(startRow + rel).height = row.section === 'head' ? Math.max(20, lines * 15) : 18;
    rel += 1;
  });
  return startRow + rel;
};

const widthForLabel = (label) => {
  const t = String(label || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!t) return 12;
  if (/^s\.?\s*no|^sr\.?\s*no|^#$/.test(t)) return 6;
  if (/description|particular|narration|item/.test(t)) return 34;
  if (/product|party|customer|address/.test(t)) return 26;
  if (/qty|quantity/.test(t)) return 11;
  if (/^rate$/.test(t)) return 10;
  if (/amount|total|value/.test(t)) return 13;
  if (/sgst|cgst|igst|gst|hsn|drum|batch/.test(t)) return 11;
  return Math.min(22, Math.max(10, Math.ceil(t.length * 1.1)));
};

const headerLabels = (block) => {
  const labels = Array.from({ length: block.cols || 0 }, () => '');
  const occupied = [];
  (block.rows || []).filter((row) => row.section === 'head').forEach((row, rel) => {
    let src = 0;
    row.cells.forEach((cell) => {
      while (occupied[rel]?.[src]) src += 1;
      const span = cell.colspan || 1;
      const text = String(cell.text || '').replace(/\s+/g, ' ').trim();
      if (span === 1 || !labels[src]) labels[src] = text || labels[src];
      for (let i = 0; i < span; i += 1) {
        for (let rr = 0; rr < (cell.rowspan || 1); rr += 1) {
          if (!occupied[rel + rr]) occupied[rel + rr] = [];
          occupied[rel + rr][src + i] = true;
        }
      }
      src += span;
    });
  });
  return labels;
};

const columnWidths = (colCount, blocks) => {
  const tables = blocks.filter((block) => block.kind === 'table' && block.cols);
  const table = tables.find((block) => block.cols === colCount) || tables[0];
  if (!table) return Array.from({ length: colCount }, () => 16);
  const labels = headerLabels(table);
  if (table.cols === colCount) return labels.map((label) => widthForLabel(label));
  const layout = spansFor(table.cols, colCount);
  const widths = Array.from({ length: colCount }, () => 12);
  labels.forEach((label, index) => {
    const span = layout[index];
    if (!span) return;
    const each = Math.max(8, Math.round(widthForLabel(label) / (span.c2 - span.c1 + 1)));
    for (let c = span.c1; c <= span.c2; c += 1) widths[c - 1] = each;
  });
  return widths;
};

/** One worksheet of real cells laid out like the print. */
export const addEditableSheet = (wb, blocks, { orientation = 'portrait', baseName = 'Print', used = new Set() } = {}) => {
  const list = Array.isArray(blocks) ? blocks.filter(Boolean) : [];
  const colCount = Math.max(6, ...list.map((block) => (block.kind === 'table' ? block.cols : 0)));
  const landscape = String(orientation).toLowerCase() === 'landscape' || colCount >= 8;
  const ws = wb.addWorksheet(uniqueSheetName(baseName, used), {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9,
      orientation: landscape ? 'landscape' : 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: { left: 0.4, right: 0.4, top: 0.4, bottom: 0.4, header: 0, footer: 0 }
    }
  });
  const widths = columnWidths(colCount, list);
  ws.columns = widths.map((width) => ({ width }));
  let row = 1;
  list.forEach((block, index) => {
    const before = row;
    if (block.kind === 'columns') row = writeColumns(ws, row, block.columns, colCount);
    else if (block.kind === 'table') row = writeTable(ws, row, block, colCount);
    else if (block.kind === 'text' && block.text) row = writeText(ws, row, block, colCount);
    if (row > before && index < list.length - 1) {
      ws.getRow(row).height = 8;
      row += 1;
    }
  });
  ws.pageSetup.printArea = `A1:${ws.getColumn(colCount).letter}${Math.max(1, row - 1)}`;
  return ws;
};

const saveBuffer = async (buffer, filename) => {
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

export const downloadPrintPagesExcel = async (filename, blocks, options = {}) => {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'UMA MICRON';
  addEditableSheet(wb, blocks, { ...options, baseName: options.sheetName || filename || 'Print' });
  const buffer = await wb.xlsx.writeBuffer();
  await saveBuffer(buffer, filename || 'Document');
};

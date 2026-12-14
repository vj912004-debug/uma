import ExcelJS from 'exceljs';
import { mergeCompanyProfile, formatCompanyAddressLines, getContactLine, getBankDetailRows, getStoredCompanyProfile } from './companyProfile';
import { EXCEL_FONT, EXCEL_PURPLE, EXCEL_WHITE, expandWrappedRows, writeExcelCompanyHeader } from './excelPrintTheme';
import {
  buildTiPrintChargeRows,
  getSplitGstRates,
  formatPdfDateDmy,
  splitPartyAddressLines,
  formatChargeNoteLabel
} from './taxInvoiceLayout';
import { calcNoteLines } from './debitCreditNoteHtml';
import { roundHalfUp } from './numberFormat';
import { appendClassicDocSheet } from './classicDocsExcel';
import {
  DEFAULT_PI_NOTE,
  DEFAULT_PI_TERMS,
  DEFAULT_INVOICE_TERMS,
  DEFAULT_PO_TERMS,
  DEFAULT_INVOICE_DECLARATION,
  isPlaceholderInvoiceTerms,
  fillPrintPartyFields,
  loadUmaAppData
} from './printTheme';

const fileName = (docType, data) => {
  const raw = data?.invoiceNo || data?.poNo || data?.noteNo || data?.dcNo || data?.quotationNo || data?.plNo || data?.bprNo || data?.psdNo || docType || 'Document';
  return String(raw).replace(/[\\/:*?"<>|]+/g, '-');
};

const FILL = 'FF5B1C85';
const WHITE = 'FFFFFFFF';
const TEXT = 'FF000000';
const LINE = 'FF000000';
const COLS = 12;
const FONT = 'Times New Roman';

const thin = { style: 'thin', color: { argb: LINE } };
const border = { top: thin, left: thin, bottom: thin, right: thin };
const paint = (cell, { value, font, fill, align, numFmt, border: cellBorder } = {}) => {
  if (value !== undefined) cell.value = value;
  if (font) cell.font = font;
  if (fill) cell.fill = fill;
  if (align) cell.alignment = align;
  if (numFmt) cell.numFmt = numFmt;
  if (cellBorder) cell.border = cellBorder;
};

const solid = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

const applyRange = (ws, r1, c1, r2, c2, style) => {
  for (let r = r1; r <= r2; r += 1) {
    for (let c = c1; c <= c2; c += 1) {
      const cell = ws.getCell(r, c);
      if (style.font) cell.font = style.font;
      if (style.fill) cell.fill = style.fill;
      if (style.align) cell.alignment = style.align;
      if (style.border) cell.border = style.border;
    }
  }
};

const merge = (ws, r1, c1, r2, c2, value, style = {}) => {
  if (r2 > r1 || c2 > c1) ws.mergeCells(r1, c1, r2, c2);
  applyRange(ws, r1, c1, r2, c2, style);
  const cell = ws.getCell(r1, c1);
  paint(cell, { value, ...style });
  return cell;
};

const money = (n) => {
  const v = parseFloat(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
};

const termLines = (terms, fallback) => {
  const raw = isPlaceholderInvoiceTerms(terms) ? '' : String(terms || '').trim();
  const source = raw ? raw.split(/\r?\n/) : fallback;
  const lines = source
    .map((line) => String(line || '').replace(/^\s*\d{1,2}[.)]\s*/, '').trim())
    .filter(Boolean);
  return (lines.length ? lines : fallback).map((line, i) => `${i + 1}. ${line}`);
};

const invoiceLines = (data, docType) => {
  const type = String(docType || '').toUpperCase();
  if (type === 'DN' || type === 'CN') {
    const note = calcNoteLines(data);
    const ratio = note.discount > 0 && note.grossAmt > 0 ? note.totalAmt / note.grossAmt : 1;
    const lines = note.rows.map((row) => {
      const amt = row.amt * ratio;
      const sgstAmt = row.sgstAmt * ratio;
      const cgstAmt = row.cgstAmt * ratio;
      const igstAmt = row.igstAmt * ratio;
      return {
        desc: row.label,
        qty: row.qty,
        rate: row.rate,
        amt,
        sgstAmt,
        cgstAmt,
        igstAmt,
        total: amt + sgstAmt + cgstAmt + igstAmt,
        sgstRate: amt > 0 ? (Number(row.sgstRate) || 0) : '',
        cgstRate: amt > 0 ? (Number(row.cgstRate) || 0) : '',
        igstRate: amt > 0 ? (Number(row.igstRate) || 0) : ''
      };
    });
    return {
      lines,
      taxRate: note.taxRate,
      displayRate: note.displayRate,
      totalAmt: note.totalAmt,
      totalSgst: note.totalSgst,
      totalCgst: note.totalCgst,
      totalIgst: note.totalIgst,
      totalQty: note.totalQty,
      discount: note.discount,
      grand: note.totalAll,
      rounded: note.roundedTotal,
      roundOff: note.roundOff
    };
  }
  const { taxRate, displayRate, sgst, cgst, igst } = getSplitGstRates(data);
  const lines = [];
  const push = (desc, qty, rate, amt) => {
    const label = String(desc || '').trim();
    const lineAmt = parseFloat(amt) || 0;
    const lineQty = Number.isFinite(parseFloat(qty)) ? parseFloat(qty) : 0;
    const lineRate = parseFloat(rate) || 0;
    if (!label && lineAmt <= 0 && lineQty === 0 && lineRate === 0) return;
    if (/^\s*total\s*$/i.test(label)) return;
    lines.push({
      desc: label.replace(/\(\d+\)$/, '').trim(),
      qty: lineQty,
      rate: lineRate,
      amt: lineAmt
    });
  };

  if (type === 'PO' && String(data.productName || '').trim()) {
    const qty = parseFloat(data.qty) || 0;
    const rate = parseFloat(data.rate) || 0;
    const amt = qty * rate > 0 ? qty * rate : (parseFloat(data.amount || data.total) || 0);
    const specs = String(data.productDescription || '').trim();
    push(specs ? `${data.productName} - ${specs}` : data.productName, qty, rate, amt);
  }

  const printChargeNotes = type === 'PI';
  buildTiPrintChargeRows(data).forEach((row) => {
    const label = printChargeNotes ? formatChargeNoteLabel(row.label, row.note) : row.label;
    push(label, row.qty, row.rate, row.amt);
  });
  (data.customCharges || []).forEach((cc) => {
    if (cc.checked === false) return;
    const rawQty = cc.qty;
    const ccQty = parseFloat(rawQty);
    const qty = (rawQty === '' || rawQty == null || !Number.isFinite(ccQty) || ccQty === 0) ? 0 : ccQty;
    const rate = parseFloat(cc.rate) || 0;
    const name = String(cc.name || cc.description || '').trim();
    if (!name) return;
    const label = printChargeNotes ? formatChargeNoteLabel(name, cc.note) : name;
    push(label, qty, rate, qty * rate);
  });

  if (!lines.length && Array.isArray(data.productSummaries) && data.productSummaries.length) {
    data.productSummaries.forEach((p) => {
      const q = parseFloat(p.qty) || 0;
      const r = parseFloat(p.rate) || 0;
      const a = q * r > 0 ? q * r : (parseFloat(p.amount || p.total) || 0);
      push(p.prodName || p.productName || 'Product', q, r, a);
    });
  }

  if (!lines.length && Array.isArray(data.items) && data.items.length) {
    data.items.forEach((item) => {
      const q = parseFloat(item.qty) || 0;
      const r = parseFloat(item.rate) || 0;
      const a = parseFloat(item.amt || item.amount || item.total) || (q * r);
      push(item.desc || item.description || item.name || item.productName || 'Item', q, r, a);
    });
  }

  if (!lines.length && String(data.productName || '').trim()) {
    const q = parseFloat(data.qty) || 0;
    const r = parseFloat(data.rate) || 0;
    const a = parseFloat(data.total || data.amount) || (q * r);
    push(data.productName, q, r, a);
  }

  let totalAmt = lines.reduce((sum, row) => sum + row.amt, 0);
  const discount = parseFloat(data.discount) || 0;
  if (discount > 0 && totalAmt > 0) {
    const ratio = Math.max(0, totalAmt - discount) / totalAmt;
    totalAmt = Math.max(0, totalAmt - discount);
    lines.forEach((row) => { row.amt *= ratio; });
  }

  let totalSgst = 0;
  let totalCgst = 0;
  let totalIgst = 0;
  let totalQty = 0;
  lines.forEach((row) => {
    row.sgstAmt = row.amt * (sgst / 100);
    row.cgstAmt = row.amt * (cgst / 100);
    row.igstAmt = row.amt * (igst / 100);
    row.total = row.amt + row.sgstAmt + row.cgstAmt + row.igstAmt;
    row.sgstRate = row.amt > 0 ? sgst : '';
    row.cgstRate = row.amt > 0 ? cgst : '';
    row.igstRate = row.amt > 0 ? igst : '';
    totalSgst += row.sgstAmt;
    totalCgst += row.cgstAmt;
    totalIgst += row.igstAmt;
    totalQty += row.qty || 0;
  });
  const grand = totalAmt + totalSgst + totalCgst + totalIgst;
  const rounded = Math.round(grand);
  return {
    lines,
    taxRate,
    displayRate,
    totalAmt,
    totalSgst,
    totalCgst,
    totalIgst,
    totalQty,
    discount,
    grand,
    rounded,
    roundOff: rounded - grand
  };
};

const partyBlock = (data, side) => {
  const bill = side === 'bill';
  const name = bill ? (data.partyName || '') : (data.shipName || data.partyName || '');
  const address = bill
    ? (data.billAddress || data.address || '')
    : (data.shipAddress || data.address || '');
  return {
    name,
    lines: splitPartyAddressLines(address, 42).slice(0, 4),
    gstin: bill ? (data.gstinBill || data.gstin || '') : (data.gstinShip || data.gstin || ''),
    state: bill ? (data.billState || data.state || '') : (data.shipState || data.state || ''),
    code: bill ? (data.billStateCode || data.stateCode || '') : (data.shipStateCode || data.stateCode || '')
  };
};

const stripTermNo = (row) => String(row || '').replace(/^\s*\d{1,2}[.)]\s*/, '').trim();

const numberedTerms = (terms, fallback, { dropPacking = false } = {}) => termLines(terms, fallback)
  .map(stripTermNo)
  .filter((row) => row && !(dropPacking && /packing materials and transportation/i.test(row)))
  .map((row, i) => `${i + 1}) ${row}`);

const classicBillSpec = (type, data) => {
  const docDate = formatPdfDateDmy(data.date) || '';
  const poDate = formatPdfDateDmy(data.partyDocDate) || '';
  const dcDate = formatPdfDateDmy(data.dcDate) || '';
  const refDate = formatPdfDateDmy(data.refInvoiceDate || data.invoiceDate) || '';
  if (type === 'TI') {
    return {
      title: 'Tax Invoice',
      name: data.invoiceNo || 'Tax Invoice',
      meta: [
        ['Invoice No:', data.invoiceNo || '', 'Purchase Order No.', data.partyDocNo || ''],
        ['Invoice Date:', docDate, 'Purchase Order Date', poDate],
        ['Delivery Challan No.', data.dcNo || '', 'Delivery Challan Date', dcDate]
      ],
      note: '',
      terms: numberedTerms(data.terms, DEFAULT_INVOICE_TERMS),
      systemLine: 'this is system generated tax invoice so no need to sign',
      declaration: DEFAULT_INVOICE_DECLARATION,
      sideTitle: 'OUR BANK DETAILS',
      lastLabel: 'Total Amount after Tax'
    };
  }
  if (type === 'PO') {
    return {
      title: 'Purchase Order',
      name: data.poNo || 'Purchase Order',
      meta: [
        ['PO No:', data.poNo || '', 'Ref No.', data.partyDocNo || ''],
        ['PO Date:', docDate, 'Ref Date', poDate],
        ['Delivery Challan No.', data.dcNo || '', 'Delivery Challan Date', dcDate]
      ],
      note: '',
      terms: numberedTerms(data.terms, DEFAULT_PO_TERMS),
      systemLine: 'this is system generated purchase order so no need to sign',
      declaration: DEFAULT_INVOICE_DECLARATION,
      sideTitle: 'OUR BANK DETAILS',
      lastLabel: 'Total Amount after Tax'
    };
  }
  if (type === 'DN' || type === 'CN') {
    const noteName = type === 'DN' ? 'Debit Note' : 'Credit Note';
    const notes = [
      type === 'CN' ? 'Please quote the credit note number for future reference.' : '',
      String(data.notes || '').trim()
    ].filter(Boolean);
    return {
      title: noteName,
      name: data.noteNo || noteName,
      meta: [
        [`${noteName} No:`, data.noteNo || '', 'Invoice No.', data.refInvoice || ''],
        ['Date:', docDate, 'Invoice Date', refDate],
        ['PO No.', data.poNo || '', 'PO Date', poDate]
      ],
      reason: data.reason || '',
      note: '',
      terms: numberedTerms(data.terms, DEFAULT_INVOICE_TERMS),
      systemLine: `this is system generated ${noteName.toLowerCase()} so no need to sign`,
      declaration: `This ${noteName} is issued against the above tax invoice and forms an integral part of the original transaction.`,
      sideTitle: type === 'CN' ? 'NOTES' : 'OUR BANK DETAILS',
      sideLines: type === 'CN' ? notes : null,
      lastLabel: `${noteName} Amount`
    };
  }
  return {
    title: 'Performa Invoice',
    name: data.invoiceNo || 'Performa Invoice',
    meta: [
      ['PI No:', data.invoiceNo || '', 'Delivery Challan No.', data.dcNo || ''],
      ['PI Date:', docDate, 'Date :', dcDate]
    ],
    note: DEFAULT_PI_NOTE,
    terms: numberedTerms(data.terms, DEFAULT_PI_TERMS, { dropPacking: true }),
    systemLine: 'this is system generated PI so no need to sign',
    declaration: 'Certified that the particulars given above are true and correct',
    sideTitle: 'OUR BANK DETAILS',
    lastLabel: 'Total Amount after Tax'
  };
};

const appendPerformaSheet = (wb, raw, customSheetName, usedNames, docType = 'PI') => {
  const data = raw || {};
  const type = String(docType || 'PI').toUpperCase();
  const spec = classicBillSpec(type, data);
  const profile = mergeCompanyProfile(data.companyProfile || getStoredCompanyProfile());
  const totals = invoiceLines(data, type);
  const bill = partyBlock(data, 'bill');
  const ship = partyBlock(data, 'ship');
  const BLUE = EXCEL_PURPLE;
  const INK = 'FF000000';
  const line = { style: 'thin', color: { argb: INK } };
  const box = { top: line, left: line, bottom: line, right: line };
  const fontName = EXCEL_FONT;
  const labelFont = { name: fontName, size: 10, bold: true, color: { argb: INK } };
  const bodyFont = { name: fontName, size: 10, color: { argb: INK } };
  const smallFont = { name: fontName, size: 9, color: { argb: INK } };
  const headFont = { name: fontName, size: 10, bold: true, color: { argb: EXCEL_WHITE } };
  const center = { vertical: 'middle', horizontal: 'center', wrapText: true };
  const left = { vertical: 'middle', horizontal: 'left', wrapText: true };
  const topLeft = { vertical: 'top', horizontal: 'left', wrapText: true };
  const right = { vertical: 'middle', horizontal: 'right' };
  const blueHead = { font: headFont, fill: solid(BLUE), align: center, border: box };
  const stateName = String(bill.state || profile.state || '').toUpperCase();
  const stateCode = bill.code || String(profile.gstNumber || '').slice(0, 2);
  const addressRows = (party) => {
    const lines = [...party.lines];
    while (lines.length < 3) lines.push('');
    return lines.slice(0, 3);
  };
  const billAddr = addressRows(bill);
  const shipAddr = addressRows(ship);
  const packingNote = spec.note || '';
  const terms = spec.terms;

  const rawName = customSheetName || spec.name;
  const baseName = String(rawName).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Performa Invoice';
  let sheetTitle = baseName;
  for (let i = 2; usedNames.has(sheetTitle.toLowerCase()); i += 1) {
    const suffix = ` (${i})`;
    sheetTitle = `${baseName.slice(0, 31 - suffix.length)}${suffix}`;
  }
  usedNames.add(sheetTitle.toLowerCase());

  const ws = wb.addWorksheet(sheetTitle, {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9,
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
      horizontalCentered: true,
      margins: { left: 0.25, right: 0.25, top: 0.3, bottom: 0.3, header: 0, footer: 0 }
    }
  });
  ws.columns = [
    { width: 7 }, { width: 28 }, { width: 8 }, { width: 11 },
    { width: 12 }, { width: 8 }, { width: 12 }, { width: 8 },
    { width: 12 }, { width: 8 }, { width: 12 }, { width: 13 }
  ];

  let r = 1;
  writeExcelCompanyHeader(ws, wb, profile, COLS);
  r += 1;

  merge(ws, r, 1, r, COLS, spec.title, {
    font: { name: fontName, size: 16, bold: true, color: { argb: EXCEL_WHITE } },
    fill: solid(BLUE),
    align: center,
    border: box
  });
  ws.getRow(r).height = 24;
  r += 1;

  const metaRow = (leftLabel, leftValue, rightLabel, rightValue) => {
    merge(ws, r, 1, r, 2, leftLabel, { font: labelFont, align: left, border: box });
    merge(ws, r, 3, r, 6, leftValue || '', { font: bodyFont, align: left, border: box });
    merge(ws, r, 7, r, 9, rightLabel, { font: labelFont, align: center, border: box });
    merge(ws, r, 10, r, COLS, rightValue || '', { font: bodyFont, align: center, border: box });
    ws.getRow(r).height = 18;
    r += 1;
  };
  spec.meta.forEach((pair) => metaRow(pair[0], pair[1], pair[2], pair[3]));
  merge(ws, r, 1, r, 6, `State : ${stateName}`, { font: labelFont, align: left, border: box });
  merge(ws, r, 7, r, 9, 'Code', { font: labelFont, align: center, border: box });
  merge(ws, r, 10, r, COLS, stateCode, { font: bodyFont, align: center, border: box });
  ws.getRow(r).height = 18;
  r += 1;

  merge(ws, r, 1, r, 6, 'Bill to Party', blueHead);
  merge(ws, r, 7, r, COLS, 'Ship to Party', blueHead);
  ws.getRow(r).height = 18;
  r += 1;

  const partyLine = (leftLabel, leftValue, rightLabel, rightValue) => {
    merge(ws, r, 1, r, 2, leftLabel, { font: leftLabel ? labelFont : bodyFont, align: left, border: box });
    merge(ws, r, 3, r, 6, leftValue || '', { font: bodyFont, align: left, border: box });
    merge(ws, r, 7, r, 8, rightLabel, { font: rightLabel ? labelFont : bodyFont, align: left, border: box });
    merge(ws, r, 9, r, COLS, rightValue || '', { font: bodyFont, align: left, border: box });
    ws.getRow(r).height = 18;
    r += 1;
  };
  partyLine('Name :', bill.name, 'Name :', ship.name);
  partyLine('Address :', billAddr[0], 'Address :', shipAddr[0]);
  partyLine('', billAddr[1], '', shipAddr[1]);
  partyLine('', billAddr[2], '', shipAddr[2]);
  merge(ws, r, 1, r, 2, 'State :', { font: labelFont, align: left, border: box });
  merge(ws, r, 3, r, 4, stateName, { font: bodyFont, align: left, border: box });
  paint(ws.getCell(r, 5), { value: 'Code', font: labelFont, align: center, border: box });
  paint(ws.getCell(r, 6), { value: stateCode, font: bodyFont, align: center, border: box });
  merge(ws, r, 7, r, 8, 'State :', { font: labelFont, align: left, border: box });
  merge(ws, r, 9, r, 10, String(ship.state || '').toUpperCase(), { font: bodyFont, align: left, border: box });
  paint(ws.getCell(r, 11), { value: 'Code', font: labelFont, align: center, border: box });
  paint(ws.getCell(r, 12), { value: ship.code || stateCode, font: bodyFont, align: center, border: box });
  ws.getRow(r).height = 18;
  r += 1;
  partyLine('GSTIN :', bill.gstin, 'GSTIN :', ship.gstin);
  if (spec.reason) {
    merge(ws, r, 1, r, COLS, `Reason : ${spec.reason}`, { font: labelFont, align: left, border: box });
    ws.getRow(r).height = 18;
    r += 1;
  }

  const head1 = r;
  const head2 = r + 1;
  const spanHead = (c1, c2, value) => merge(ws, head1, c1, head2, c2, value, blueHead);
  spanHead(1, 1, 'S.\nNo.');
  spanHead(2, 2, 'Description');
  spanHead(3, 3, 'Qty');
  spanHead(4, 4, 'Rate');
  spanHead(5, 5, 'Amount');
  merge(ws, head1, 6, head1, 7, 'SGST', blueHead);
  merge(ws, head1, 8, head1, 9, 'CGST', blueHead);
  merge(ws, head1, 10, head1, 11, 'IGST', blueHead);
  spanHead(12, 12, 'Total');
  ['Rate', 'Amount', 'Rate', 'Amount', 'Rate', 'Amount'].forEach((label, i) => {
    paint(ws.getCell(head2, 6 + i), { value: label, ...blueHead });
  });
  ws.getRow(head1).height = 18;
  ws.getRow(head2).height = 16;
  r = head2 + 1;

  const qtyNum = (qty) => {
    const n = roundHalfUp(qty, 3);
    return n == null || n === 0 ? '' : n;
  };
  const writeItem = (row, sr) => {
    const filled = Boolean(row);
    const values = filled
      ? [
        sr,
        row.desc || '',
        qtyNum(row.qty),
        row.rate ? money(row.rate) : '',
        money(row.amt),
        row.sgstRate || '',
        money(row.sgstAmt),
        row.cgstRate || '',
        money(row.cgstAmt),
        row.igstRate || '',
        money(row.igstAmt),
        money(row.total)
      ]
      : ['', '', '', '', 0, '', 0, '', 0, '', 0, 0];
    values.forEach((value, i) => {
      const numeric = typeof value === 'number';
      paint(ws.getCell(r, i + 1), {
        value,
        font: bodyFont,
        align: i === 1 ? left : center,
        border: box,
        numFmt: !numeric ? undefined : (i === 2 ? '#,##0.###' : '#,##0.00')
      });
    });
    ws.getRow(r).height = 18;
    r += 1;
  };
  const body = totals.lines.length ? totals.lines : [];
  body.forEach((row, i) => writeItem(row, i + 1));
  for (let i = 0; i < Math.max(0, 8 - body.length); i += 1) writeItem(null, '');

  merge(ws, r, 1, r, 2, 'Total', blueHead);
  [
    roundHalfUp(totals.totalQty, 3) || 0,
    '',
    money(totals.totalAmt),
    '',
    money(totals.totalSgst),
    '',
    money(totals.totalCgst),
    '',
    money(totals.totalIgst),
    money(totals.grand)
  ].forEach((value, i) => {
    paint(ws.getCell(r, i + 3), {
      value,
      font: headFont,
      fill: solid(BLUE),
      align: center,
      border: box,
      numFmt: typeof value === 'number' ? (i === 0 ? '#,##0.###' : '#,##0.00') : undefined
    });
  });
  ws.getRow(r).height = 20;
  r += 1;

  const bankRows = getBankDetailRows(profile);
  const summary = [
    ['Total Amount before Tax', money(totals.totalAmt + (totals.discount || 0))],
    ...(totals.discount > 0 ? [['Discount', money(totals.discount)], ['Taxable Amount', money(totals.totalAmt)]] : []),
    ['CGST', money(totals.totalCgst)],
    ['SGST', money(totals.totalSgst)],
    ['IGST', money(totals.totalIgst)],
    ['Total Tax Amount', money(totals.totalSgst + totals.totalCgst + totals.totalIgst)],
    ...(Math.abs(totals.roundOff) > 0.001 ? [['Round Off', money(totals.roundOff)]] : []),
    [spec.lastLabel || 'Total Amount after Tax', money(totals.rounded)]
  ];
  const bankText = spec.sideLines
    ? [spec.sideTitle || 'NOTES', ...spec.sideLines].join('\n')
    : [spec.sideTitle || 'OUR BANK DETAILS', ...bankRows.map((pair) => `${pair[0]} : ${pair[1] || ''}`)].join('\n');
  merge(ws, r, 1, r + summary.length - 1, 6, bankText, { font: bodyFont, align: topLeft, border: box });
  summary.forEach((pair, i) => {
    const last = i === summary.length - 1;
    merge(ws, r + i, 7, r + i, 10, pair[0], {
      font: last ? { name: fontName, size: 11, bold: true, color: { argb: EXCEL_WHITE } } : labelFont,
      fill: solid(last ? BLUE : 'FFFFFFFF'),
      align: left,
      border: box
    });
    merge(ws, r + i, 11, r + i, COLS, pair[1], {
      font: last ? { name: fontName, size: 11, bold: true, color: { argb: EXCEL_WHITE } } : bodyFont,
      fill: solid(last ? BLUE : 'FFFFFFFF'),
      align: right,
      border: box,
      numFmt: '#,##0.00'
    });
    ws.getRow(r + i).height = 18;
  });
  r += summary.length;

  const fitNote = (text) => String(text || '').replace(
    /\s+(?=CHARGES\b)/,
    '\n'
  );
  const noteLines = [
    ...(packingNote ? [{ text: 'NOTE:', bold: true }, { text: fitNote(packingNote), bold: true }, { text: '', bold: false }] : []),
    { text: 'Terms & conditions', bold: true },
    ...terms.map((text) => ({ text, bold: false })),
    { text: spec.systemLine, bold: false }
  ];
  while (noteLines.length < 3) noteLines.push({ text: '', bold: false });
  const signRows = noteLines.length;
  const noteWidth = [1, 2, 3, 4, 5].reduce((sum, col) => sum + (ws.getColumn(col).width || 10), 0);
  const charsPerLine = Math.max(18, Math.floor(noteWidth * 0.85));
  noteLines.forEach((line, i) => {
    const text = line.text || '';
    const visualLines = text.split('\n').reduce(
      (count, part) => count + Math.max(1, Math.ceil((part.length || 1) / charsPerLine)),
      0
    );
    merge(ws, r + i, 1, r + i, 5, text, {
      font: line.bold ? labelFont : smallFont,
      align: { vertical: 'middle', horizontal: 'left', wrapText: true },
      border: box
    });
    ws.getRow(r + i).height = Math.max(18, visualLines * 16);
  });
  merge(ws, r, 6, r + signRows - 2, 8, spec.declaration, {
    font: smallFont,
    align: { vertical: 'middle', horizontal: 'center', wrapText: true },
    border: box
  });
  merge(ws, r + signRows - 1, 6, r + signRows - 1, 8, 'Seal', { font: labelFont, align: center, border: box });
  merge(ws, r, 9, r + signRows - 2, COLS, `For ${profile.companyName || 'UMA MICRON'}`, {
    font: { name: fontName, size: 12, bold: true, color: { argb: EXCEL_PURPLE } },
    align: center,
    border: box
  });
  merge(ws, r + signRows - 1, 9, r + signRows - 1, COLS, 'Authorised signatory', {
    font: labelFont,
    align: center,
    border: box
  });
  return ws;
};

export const appendInvoiceWorksheet = (wb, docType, raw, customSheetName, usedNames = new Set()) => {
  const data = raw || {};
  let type = String(docType || data.docType || '').toUpperCase();
  if (!type) {
    if (data.quotationNo) type = 'QUOTATION';
    else if (data.psdNo) type = 'PSD';
    else if (data.bprNo) type = 'BPR';
    else if (data.plNo) type = 'PL';
    else if (data.dcNo && !data.invoiceNo) type = 'DC';
    else if (data.noteNo) type = String(data.noteType || '').toLowerCase().includes('credit') ? 'CN' : 'DN';
    else if (data.poNo && !data.invoiceNo) type = 'PO';
    else type = 'PI';
  }
  const appData = data.appData || loadUmaAppData();
  const enriched = {
    ...fillPrintPartyFields({ ...data, appData }, appData),
    companyProfile: data.companyProfile || getStoredCompanyProfile(),
    appData
  };
  const ws = ['DC', 'PL', 'BPR', 'PSD', 'QUOTATION'].includes(type)
    ? appendClassicDocSheet(wb, type, enriched, customSheetName, usedNames)
    : appendPerformaSheet(
      wb,
      enriched,
      customSheetName,
      usedNames,
      ['PI', 'TI', 'PO', 'DN', 'CN'].includes(type) ? type : 'PI'
    );
  expandWrappedRows(ws);
  return ws;
};

export const buildInvoiceWorkbook = async (docType, raw) => {
  const profile = mergeCompanyProfile(raw?.companyProfile || getStoredCompanyProfile());
  const wb = new ExcelJS.Workbook();
  wb.creator = profile.companyName || 'UMA MICRON';
  appendInvoiceWorksheet(wb, docType, raw);
  const buffer = await wb.xlsx.writeBuffer();
  return buffer;
};

const saveWorkbook = async (buffer, filename) => {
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

export const downloadInvoiceExcel = async (docType, data) => {
  const buffer = await buildInvoiceWorkbook(docType, data);
  await saveWorkbook(buffer, fileName(docType, data));
};

export const downloadStyledTablesExcel = async (filename, title, sheets) => {
  const profile = getStoredCompanyProfile();
  const addressLines = formatCompanyAddressLines(profile);
  const contact = getContactLine(profile);
  const companyLines = [
    profile.companyName || 'UMA MICRON',
    ...addressLines,
    contact,
    profile.gstNumber ? `GSTIN: ${profile.gstNumber}` : ''
  ].filter(Boolean);
  const wb = new ExcelJS.Workbook();
  wb.creator = profile.companyName || 'UMA MICRON';
  const ws = wb.addWorksheet(String(title || 'Document').slice(0, 31), {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true
    }
  });
  const labelFont = { name: FONT, size: 10, bold: true, color: { argb: TEXT } };
  const bodyFont = { name: FONT, size: 10, color: { argb: TEXT } };
  const center = { vertical: 'middle', horizontal: 'center', wrapText: true };
  const left = { vertical: 'middle', horizontal: 'left', wrapText: true };
  const list = sheets?.length ? sheets : [{ name: title || 'Details', rows: [] }];
  const width = Math.max(2, ...list.map((sheet) => {
    const rows = sheet.rows || [];
    return rows.reduce((max, row) => Math.max(max, Object.keys(row).length), 0);
  }));
  ws.columns = Array.from({ length: width }, () => ({ width: 22 }));
  let r = 1;
  const header = merge(ws, r, 1, r, width, {
    richText: [
      { text: `${companyLines[0]}\n`, font: { name: FONT, size: 18, bold: true, color: { argb: TEXT } } },
      { text: companyLines.slice(1).join('\n'), font: bodyFont }
    ]
  }, { align: center, border });
  header.alignment = center;
  ws.getRow(r).height = 72;
  r += 1;
  merge(ws, r, 1, r, width, title || 'Document', {
    font: { name: FONT, size: 14, bold: true, color: { argb: TEXT } },
    fill: solid(FILL),
    align: center,
    border
  });
  r += 2;
  list.forEach((sheet) => {
    const rows = sheet.rows || [];
    const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    if (!headers.length) return;
    if (list.length > 1) {
      merge(ws, r, 1, r, headers.length, sheet.name || '', { font: labelFont, align: left });
      r += 1;
    }
    headers.forEach((label, i) => {
      paint(ws.getCell(r, i + 1), {
        value: label,
        font: labelFont,
        fill: solid(FILL),
        align: center,
        border
      });
    });
    r += 1;
    rows.forEach((row) => {
      headers.forEach((label, i) => {
        paint(ws.getCell(r, i + 1), {
          value: row[label] ?? '',
          font: bodyFont,
          align: left,
          border
        });
      });
      r += 1;
    });
    r += 1;
  });
  const buffer = await wb.xlsx.writeBuffer();
  await saveWorkbook(buffer, filename || 'Document');
};

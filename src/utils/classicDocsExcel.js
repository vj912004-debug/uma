import { mergeCompanyProfile, getStoredCompanyProfile } from './companyProfile';
import { EXCEL_FONT, EXCEL_PURPLE, EXCEL_WHITE, writeExcelCompanyHeader } from './excelPrintTheme';
import { formatPdfDateDmy, splitPartyAddressLines } from './taxInvoiceLayout';
import { buildDcPrintLines } from './deliveryChallanLayout';
import { normalizePsdReport, TD_COLUMNS, TD_PARAMETERS } from './psdReports';
import { enrichQuotationForPrint, resolveChargesForPrint } from './quotationPdf';
import { formatPrintRateText, mergeRateUnits } from './quotationRates';
import { readPackingBatchLumps } from './packingListHtml';
import { countPackingDrums, isLinerPackingRow, packingRowStaysWithAnchor } from './receiptProducts';
import { roundHalfUp, formatQty } from './numberFormat';

const BLUE = EXCEL_PURPLE;
const INK = 'FF000000';
const FONT = EXCEL_FONT;
const line = { style: 'thin', color: { argb: INK } };
const box = { top: line, left: line, bottom: line, right: line };
const solid = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const labelFont = { name: FONT, size: 10, bold: true, color: { argb: INK } };
const bodyFont = { name: FONT, size: 10, color: { argb: INK } };
const smallFont = { name: FONT, size: 9, color: { argb: INK } };
const headFont = { name: FONT, size: 10, bold: true, color: { argb: EXCEL_WHITE } };
const center = { vertical: 'middle', horizontal: 'center', wrapText: true };
const left = { vertical: 'middle', horizontal: 'left', wrapText: true };
const topLeft = { vertical: 'top', horizontal: 'left', wrapText: true };
const blueHead = { font: headFont, fill: solid(BLUE), align: center, border: box };

const paint = (cell, { value, font, fill, align, numFmt, border: cellBorder } = {}) => {
  if (value !== undefined) cell.value = value;
  if (font) cell.font = font;
  if (fill) cell.fill = fill;
  if (align) cell.alignment = align;
  if (numFmt) cell.numFmt = numFmt;
  if (cellBorder) cell.border = cellBorder;
};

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
  paint(ws.getCell(r1, c1), { value, ...style });
  return ws.getCell(r1, c1);
};

const sheetName = (raw, fallback, usedNames) => {
  const base = String(raw || fallback).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 31) || fallback;
  let title = base;
  for (let i = 2; usedNames.has(title.toLowerCase()); i += 1) {
    const suffix = ` (${i})`;
    title = `${base.slice(0, 31 - suffix.length)}${suffix}`;
  }
  usedNames.add(title.toLowerCase());
  return title;
};

const openSheet = (wb, name, widths, orientation = 'portrait') => {
  const ws = wb.addWorksheet(name, {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9,
      orientation,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
      horizontalCentered: true,
      margins: { left: 0.25, right: 0.25, top: 0.3, bottom: 0.3, header: 0, footer: 0 }
    }
  });
  ws.columns = widths.map((width) => ({ width }));
  return ws;
};

const writeBanner = (ws, wb, profile, cols) => {
  writeExcelCompanyHeader(ws, wb, profile, cols);
};

const writeTitle = (ws, cols, title) => {
  merge(ws, 2, 1, 2, cols, title, {
    font: { name: FONT, size: 16, bold: true, color: { argb: EXCEL_WHITE } },
    fill: solid(BLUE),
    align: center,
    border: box
  });
  ws.getRow(2).height = 24;
};

const writeMeta = (ws, r, cols, pairs) => {
  const mid = Math.ceil(cols / 2);
  pairs.forEach((pair) => {
    merge(ws, r, 1, r, 2, pair[0], { font: labelFont, align: left, border: box });
    merge(ws, r, 3, r, mid, pair[1] || '', { font: bodyFont, align: left, border: box });
    merge(ws, r, mid + 1, r, mid + 2, pair[2] || '', { font: labelFont, align: center, border: box });
    merge(ws, r, mid + 3, r, cols, pair[3] || '', { font: bodyFont, align: center, border: box });
    ws.getRow(r).height = 18;
    r += 1;
  });
  return r;
};

const writeParties = (ws, r, cols, data, profile, leftHead = 'Bill to Party', rightHead = 'Ship to Party') => {
  const billLines = splitPartyAddressLines(data.billAddress || data.address || '', 42).slice(0, 3);
  const shipLines = splitPartyAddressLines(data.shipAddress || data.billAddress || data.address || '', 42).slice(0, 3);
  while (billLines.length < 3) billLines.push('');
  while (shipLines.length < 3) shipLines.push('');
  const mid = Math.ceil(cols / 2);
  const stateName = String(data.billState || data.state || profile.state || '').toUpperCase();
  const stateCode = data.billStateCode || data.stateCode || String(profile.gstNumber || '').slice(0, 2);
  const shipState = String(data.shipState || data.state || '').toUpperCase();
  const shipCode = data.shipStateCode || data.stateCode || stateCode;
  merge(ws, r, 1, r, mid, leftHead, blueHead);
  merge(ws, r, mid + 1, r, cols, rightHead, blueHead);
  ws.getRow(r).height = 18;
  r += 1;
  const row = (l1, l2, r1, r2) => {
    merge(ws, r, 1, r, 2, l1, { font: l1 ? labelFont : bodyFont, align: left, border: box });
    merge(ws, r, 3, r, mid, l2 || '', { font: bodyFont, align: left, border: box });
    merge(ws, r, mid + 1, r, mid + 2, r1, { font: r1 ? labelFont : bodyFont, align: left, border: box });
    merge(ws, r, mid + 3, r, cols, r2 || '', { font: bodyFont, align: left, border: box });
    ws.getRow(r).height = 18;
    r += 1;
  };
  row('Name :', data.partyName || '', 'Name :', data.shipName || data.partyName || '');
  row('Address :', billLines[0], 'Address :', shipLines[0]);
  row('', billLines[1], '', shipLines[1]);
  row('', billLines[2], '', shipLines[2]);
  const withCode = (state, code) => [state, code ? `Code ${code}` : ''].filter(Boolean).join('    ');
  row('State :', withCode(stateName, stateCode), 'State :', withCode(shipState, shipState ? shipCode : ''));
  row('GSTIN :', data.gstinBill || data.gstin || '', 'GSTIN :', data.gstinShip || data.gstin || '');
  return r;
};

const writeSign = (ws, r, cols, profile, leftLines, rightTitle = 'Authorised signatory') => {
  const mid = Math.max(2, Math.floor(cols * 0.45));
  const height = Math.max(leftLines.length, 4);
  leftLines.forEach((text, i) => {
    merge(ws, r + i, 1, r + i, mid, text, {
      font: i === 0 ? labelFont : smallFont,
      align: left,
      border: box
    });
    ws.getRow(r + i).height = 18;
  });
  for (let i = leftLines.length; i < height; i += 1) {
    merge(ws, r + i, 1, r + i, mid, '', { font: smallFont, align: left, border: box });
    ws.getRow(r + i).height = 18;
  }
  merge(ws, r, mid + 1, r + height - 2, cols, `For ${profile.companyName || 'UMA MICRON'}`, {
    font: { name: FONT, size: 12, bold: true, color: { argb: EXCEL_PURPLE } },
    align: center,
    border: box
  });
  merge(ws, r + height - 1, mid + 1, r + height - 1, cols, rightTitle, {
    font: labelFont,
    align: center,
    border: box
  });
};

const section = (ws, r, cols, text) => {
  merge(ws, r, 1, r, cols, text, blueHead);
  ws.getRow(r).height = 18;
  return r + 1;
};

const num = (value) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : '';
};

const appendDeliverySheet = (wb, data, customSheetName, usedNames) => {
  const profile = mergeCompanyProfile(data.companyProfile || getStoredCompanyProfile());
  const cols = 12;
  const widths = [7, 14, 14, 12, 12, 12, 12, 12, 11, 11, 12, 12];
  const ws = openSheet(wb, sheetName(customSheetName || data.dcNo, 'Delivery Challan', usedNames), widths);
  writeBanner(ws, wb, profile, cols);
  writeTitle(ws, cols, 'Delivery Challan');
  let r = writeMeta(ws, 3, cols, [
    ['Challan No:', data.dcNo || '', 'Challan Date', formatPdfDateDmy(data.date) || ''],
    ['PO No.', data.partyDocNo || data.poNo || '', 'PO Date', formatPdfDateDmy(data.partyDocDate) || ''],
    ['State :', String(data.billState || data.state || profile.state || '').toUpperCase(), 'Code', data.billStateCode || data.stateCode || String(profile.gstNumber || '').slice(0, 2)]
  ]);
  r = writeParties(ws, r, cols, data, profile);
  r = section(ws, r, cols, 'GOODS DETAILS');
  ['Sr. No.', 'Description', 'Batch No.', 'Drums', 'Qty'].forEach((label, i) => {
    const spans = [[1, 1], [2, 5], [6, 8], [9, 10], [11, 12]];
    merge(ws, r, spans[i][0], r, spans[i][1], label, blueHead);
  });
  ws.getRow(r).height = 18;
  r += 1;
  const printed = buildDcPrintLines(data, data.appData || {});
  let sr = 0;
  const writeDc = (srText, desc, batch, drums, qty, bold = false) => {
    merge(ws, r, 1, r, 1, srText, { font: bodyFont, align: center, border: box });
    merge(ws, r, 2, r, 5, desc || '', { font: bold ? labelFont : bodyFont, align: left, border: box });
    merge(ws, r, 6, r, 8, batch || '', { font: bodyFont, align: center, border: box });
    merge(ws, r, 9, r, 10, drums === '' || drums == null ? '' : drums, { font: bodyFont, align: center, border: box });
    merge(ws, r, 11, r, 12, qty === '' || qty == null ? '' : qty, { font: bodyFont, align: center, border: box, numFmt: typeof qty === 'number' ? '#,##0.###' : undefined });
    ws.getRow(r).height = 18;
    r += 1;
  };
  let pending = null;
  const flushProduct = () => {
    if (!pending) return;
    sr += 1;
    const batches = pending.batches;
    if (!batches.length) {
      writeDc(sr, pending.name, '', pending.drums || '', pending.qty || '', true);
    } else {
      batches.forEach((batch, i) => {
        writeDc(i === 0 ? sr : '', i === 0 ? pending.name : '', batch.text, batch.drums, batch.qty, i === 0);
      });
    }
    pending = null;
  };
  (printed.lines || []).forEach((lineItem) => {
    if (lineItem.kind === 'product') {
      flushProduct();
      pending = { name: lineItem.text, batches: [], drums: lineItem.drums, qty: lineItem.qty };
      return;
    }
    const batch = {
      text: String(lineItem.text || '').replace(/^BATCH NO:\s*/i, ''),
      drums: lineItem.drums === '' || lineItem.drums == null ? '' : lineItem.drums,
      qty: lineItem.qty === '' || lineItem.qty == null ? '' : (parseFloat(lineItem.qty) || lineItem.qty)
    };
    if (pending) pending.batches.push(batch);
    else writeDc('', lineItem.text, '', batch.drums, batch.qty);
  });
  flushProduct();
  if (!printed.lines?.length) writeDc('', data.productName || '', '', data.totalDrums || '', num(data.qty), true);
  for (let i = 0; i < 3; i += 1) writeDc('', '', '', '', '');
  if (data.deliveryNote || data.remarks) writeDc('', data.deliveryNote || data.remarks, '', '', '');
  if (printed.goodsValueText) writeDc('', printed.goodsValueText, '', '', '');
  merge(ws, r, 1, r, 8, 'TOTAL', blueHead);
  merge(ws, r, 9, r, 10, printed.totalDrums || data.totalDrums || '', { ...blueHead });
  merge(ws, r, 11, r, 12, roundHalfUp(printed.totalQty || data.qty, 3) || '', { ...blueHead, numFmt: '#,##0.###' });
  ws.getRow(r).height = 20;
  r += 1;
  r = section(ws, r, cols, 'TRANSPORT DETAILS');
  [
    ['Vehicle No.', data.vehicleNo || ''],
    ["Driver's Name", data.driverName || ''],
    ["Driver's Contact", data.driverContact || data.driverPhone || ''],
    ["Transporter's Name", data.transporterName || data.transporter || '']
  ].forEach((pair) => {
    merge(ws, r, 1, r, 3, pair[0], { font: labelFont, align: left, border: box });
    merge(ws, r, 4, r, cols, pair[1], { font: bodyFont, align: left, border: box });
    ws.getRow(r).height = 18;
    r += 1;
  });
  writeSign(ws, r, cols, profile, [
    'Received By',
    '',
    '',
    'Authorised signatory'
  ], 'Authorised signatory');
  return ws;
};

const weightOf = (value) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
};

const appendPackingSheet = (wb, data, customSheetName, usedNames) => {
  const profile = mergeCompanyProfile(data.companyProfile || getStoredCompanyProfile());
  const cols = 12;
  const widths = [7, 12, 12, 12, 10, 10, 12, 12, 12, 12, 12, 13];
  const ws = openSheet(wb, sheetName(customSheetName || data.plNo, 'Packing List', usedNames), widths);
  writeBanner(ws, wb, profile, cols);
  writeTitle(ws, cols, 'Packing List');
  let r = writeMeta(ws, 3, cols, [
    ['PL No:', data.plNo || '', 'Date', formatPdfDateDmy(data.date) || ''],
    ['Party Name', data.partyName || '', 'Product', data.productName || '']
  ]);
  const spans = [[1, 1], [2, 4], [5, 6], [7, 8], [9, 10], [11, 12]];
  const heads = ['Sr. No.', 'Batch No.', 'Drum No.', 'Gross Wt. (kg)', 'Tare Wt. (kg)', 'Net Wt. (kg)'];
  const writeHeads = () => {
    heads.forEach((label, i) => merge(ws, r, spans[i][0], r, spans[i][1], label, blueHead));
    ws.getRow(r).height = 18;
    r += 1;
  };
  const writePl = (values, header = false) => {
    values.forEach((value, i) => {
      merge(ws, r, spans[i][0], r, spans[i][1], value ?? '', {
        font: header ? headFont : bodyFont,
        fill: header ? solid(BLUE) : undefined,
        align: i === 1 ? left : center,
        border: box,
        numFmt: typeof value === 'number' ? '#,##0.###' : undefined
      });
    });
    ws.getRow(r).height = 18;
    r += 1;
  };
  const batches = (data.batches || []).filter((batch) => (
    !/(?:sieving\s*)?lumps?/i.test(`${batch.batchNo || ''} ${batch.drumNo || ''}`)
    && !isLinerPackingRow(batch)
  ));
  const names = [];
  const addName = (name) => {
    String(name || '').split(',').forEach((part) => {
      const text = part.trim();
      if (!text || /^empty\s*drums?$/i.test(text)) return;
      if (!names.some((n) => n.toLowerCase() === text.toLowerCase())) names.push(text);
    });
  };
  (data.productSummaries || []).forEach((p) => addName(p.prodName));
  batches.forEach((b) => addName(b.productName));
  addName(data.productName);
  if (!names.length) names.push(data.productName || 'Product');
  const usedBatch = new Set();
  names.forEach((name, nameIndex) => {
    const rows = batches.filter((batch, index) => {
      if (usedBatch.has(index)) return false;
      const prod = String(batch.productName || '').trim().toLowerCase();
      const match = prod === name.toLowerCase() || (!prod && (names.length === 1 || nameIndex === names.length - 1));
      if (match) usedBatch.add(index);
      return match;
    });
    const byBatch = [];
    const map = {};
    rows.forEach((batch) => {
      const anchor = String(batch.anchorBatch || '').trim();
      const key = (packingRowStaysWithAnchor(batch) && anchor && anchor !== '—')
        ? anchor
        : (String(batch.batchNo || '').trim() || '—');
      if (!map[key]) {
        map[key] = [];
        byBatch.push(key);
      }
      map[key].push(batch);
    });
    let net = 0;
    rows.forEach((batch) => { net += weightOf(batch.net ?? (weightOf(batch.gross) - weightOf(batch.tare))); });
    const productLumpMap = data.productSievingLumps && typeof data.productSievingLumps === 'object'
      ? data.productSievingLumps
      : null;
    const sharedLumps = weightOf(
      data.sievingLumps ?? data.sievingLumpsNet ?? data.lumpsNet ?? data.lumpsNetWeight ?? ''
    );
    const productLegacyLumps = (() => {
      if (productLumpMap && Object.keys(productLumpMap).length) {
        const hit = Object.entries(productLumpMap).find(([k]) => String(k).trim().toLowerCase() === String(name).trim().toLowerCase());
        return hit ? weightOf(hit[1]) : 0;
      }
      if (names.length <= 1) return sharedLumps;
      if (nameIndex === names.length - 1) return sharedLumps;
      return 0;
    })();
    let mappedLumpsTotal = 0;
    byBatch.forEach((key) => {
      const sample = map[key][0] || {};
      mappedLumpsTotal += weightOf(readPackingBatchLumps(data.batchSievingLumps, name, sample.micron || sample.psdReq || '', key));
    });
    const lumpsForQty = mappedLumpsTotal > 0 ? mappedLumpsTotal : productLegacyLumps;
    let printedLegacyLumps = mappedLumpsTotal > 0;
    r = section(ws, r, cols, `Name of Product : ${name}      Total Drums : ${countPackingDrums(rows)}      Total Quantity : ${formatQty(net + lumpsForQty)} KGS`);
    writeHeads();
    let sr = 1;
    if (!byBatch.length) writePl(['', '', '', '', '', '']);
    byBatch.forEach((key, index) => {
      let batchGross = 0;
      let batchTare = 0;
      let batchNet = 0;
      map[key].forEach((batch) => {
        const gross = weightOf(batch.gross);
        const tare = weightOf(batch.tare);
        const rowNet = weightOf(batch.net ?? (gross - tare));
        batchGross += gross;
        batchTare += tare;
        batchNet += rowNet;
        writePl([sr, batch.batchNo || '', batch.drumNo ?? '', gross || '', tare || '', rowNet || '']);
        sr += 1;
      });
      const sample = map[key][0] || {};
      const hasBatchLumpsMap = data.batchSievingLumps && typeof data.batchSievingLumps === 'object'
        && Object.keys(data.batchSievingLumps).length > 0;
      let lumps = weightOf(readPackingBatchLumps(data.batchSievingLumps, name, sample.micron || sample.psdReq || '', key));
      if (!hasBatchLumpsMap && lumps <= 0 && !printedLegacyLumps && productLegacyLumps > 0) {
        lumps = productLegacyLumps;
        printedLegacyLumps = true;
      }
      if (lumps > 0) {
        net += lumps;
        writePl(['', `Lumps — Batch ${key}`, '', '', '', lumps]);
      }
      const emptyRaw = readPackingBatchLumps(data.batchPartyEmptyDrums, name, sample.micron || sample.psdReq || '', key);
      if (emptyRaw !== undefined && emptyRaw !== null && emptyRaw !== '') {
        writePl(['', `Party Empty Drums — Batch ${key}`, '', '', '', weightOf(emptyRaw) || emptyRaw]);
      }
      writePl(['', `TOTAL — Batch ${key}`, countPackingDrums(map[key]), batchGross || '', batchTare || '', batchNet + lumps], true);
      if (index < byBatch.length - 1) {
        writePl(['', '', '', '', '', '']);
        writePl(['', '', '', '', '', '']);
      }
    });
    writePl(['', '', '', '', 'TOTAL', net], true);
  });
  writeSign(ws, r, cols, profile, ['Packing checked by', '', '', '']);
  return ws;
};

const mark = (value) => (value === true || value === 'Yes' || value === 'yes' || value === '✓' ? 'Yes' : 'No');

const appendBprSheet = (wb, data, customSheetName, usedNames) => {
  const profile = mergeCompanyProfile(data.companyProfile || getStoredCompanyProfile());
  const cols = 11;
  const widths = [22, 12, 12, 12, 12, 12, 12, 12, 12, 12, 14];
  const ws = openSheet(
    wb,
    sheetName(customSheetName || data.bprNo, 'Batch Processing Record', usedNames),
    widths,
    'landscape'
  );
  writeBanner(ws, wb, profile, cols);
  writeTitle(ws, cols, 'Batch Processing Record');
  const received = (data.receivedBatches || []).filter((row) => row.batchNo || row.drumNo || row.gross || row.net);
  const batchNos = [...new Set(received.map((row) => String(row.batchNo || '').trim()).filter(Boolean))];
  let r = writeMeta(ws, 3, cols, [
    ['BPR No:', data.bprNo || '', 'Date', formatPdfDateDmy(data.date) || ''],
    ['Customer Name', data.partyName || data.customerName || '', 'Product Name', data.productName || ''],
    ['Total Quantity (kg)', data.totalInputQty || '', 'Batch No.', batchNos.join(', ') || data.batchNo || ''],
    ['Total No. Batch', batchNos.length || data.totalNoBatch || '', '', '']
  ]);
  const dateHeads = ['', 'Material Received', 'Committed', 'Processing Start', 'Processing Supervisor'];
  dateHeads.forEach((label, i) => {
    const span = i === 4 ? [9, 11] : [i * 2 + 1, i * 2 + 2];
    merge(ws, r, span[0], r, span[1], label, blueHead);
  });
  ws.getRow(r).height = 18;
  r += 1;
  const dateValues = [
    ['Date', formatPdfDateDmy(data.materialReceivedDate) || '', formatPdfDateDmy(data.committedDate) || '', formatPdfDateDmy(data.processingStartDate) || '', data.processingSupervisor || ''],
    ['Time', data.materialReceivedTime || '', data.committedTime || '', data.processingStartTime || '', '']
  ];
  dateValues.forEach((row) => {
    row.forEach((value, i) => {
      const span = i === 4 ? [9, 11] : [i * 2 + 1, i * 2 + 2];
      merge(ws, r, span[0], r, span[1], value, { font: i === 0 ? labelFont : bodyFont, align: center, border: box });
    });
    ws.getRow(r).height = 18;
    r += 1;
  });
  r = section(ws, r, cols, 'PARTICLE SIZE');
  ['Particle Size Required', 'Sizing report require', 'Particle size result'].forEach((label, i) => {
    merge(ws, r, i * 3 + 1, r, i === 2 ? 11 : i * 3 + 3, label, blueHead);
  });
  ws.getRow(r).height = 18;
  r += 1;
  [data.psdRequirement || '', data.sizingReportRequired || '', data.particleSizeResult || ''].forEach((value, i) => {
    merge(ws, r, i * 3 + 1, r, i === 2 ? 11 : i * 3 + 3, value, { font: bodyFont, align: center, border: box });
  });
  ws.getRow(r).height = 22;
  r += 1;
  merge(ws, r, 1, r, 5, `PSD Note : ${data.psdNote || ''}`, { font: bodyFont, align: topLeft, border: box });
  merge(ws, r, 6, r, 11, `Special Note : ${data.specialNote || data.specialNotes || data.remarks || ''}`, { font: bodyFont, align: topLeft, border: box });
  ws.getRow(r).height = 32;
  r += 1;
  const checks = data.cleaningChecklist || {};
  [
    ['Is the processing Area Cleaned?', mark(checks.areaCleaned)],
    ['Is the filter Bag before process packed and labeled in LDPE Bag ?', mark(checks.lineClearance)],
    ['Is the bag clean and black spot free?', mark(checks.bagClean)]
  ].forEach((pair) => {
    merge(ws, r, 1, r, 8, pair[0], { font: bodyFont, align: left, border: box });
    merge(ws, r, 9, r, 11, pair[1], { font: labelFont, align: center, border: box });
    ws.getRow(r).height = 18;
    r += 1;
  });
  const bdCols = [
    ['asSuch', 'As Such'], ['sp', 'S.P.'], ['dp', 'D.P.'], ['tp', 'T.P.'], ['fp', 'F.P.'],
    ['fip', 'Fi.P.'], ['sip', 'Si.P.'], ['sep', 'Se.P.'], ['ep', 'E.P.'], ['np', 'N.P.']
  ];
  const metrics = [
    ['volBefore', 'Vol before tap'],
    ['volAfter', 'Vol after Tap'],
    ['bd', 'B.D.'],
    ['td', 'T.D.'],
    ['micron', 'Micron']
  ];
  r = section(ws, r, cols, 'BULK DENSITY');
  merge(ws, r, 1, r, 1, 'Bulk Density', blueHead);
  bdCols.forEach((col, i) => paint(ws.getCell(r, i + 2), { value: col[1], ...blueHead }));
  ws.getRow(r).height = 18;
  r += 1;
  const bd = data.bulkDensity || {};
  metrics.forEach((metric) => {
    paint(ws.getCell(r, 1), { value: metric[1], font: labelFont, align: left, border: box });
    bdCols.forEach((col, i) => {
      paint(ws.getCell(r, i + 2), {
        value: (bd[col[0]] || {})[metric[0]] || '',
        font: bodyFont,
        align: center,
        border: box
      });
    });
    ws.getRow(r).height = 18;
    r += 1;
  });
  const pc = { ...(data.packingMaterials || {}), ...(data.packingConsumables || {}) };
  r = section(ws, r, cols, 'PACKING MATERIALS USED');
  ['White LD Bags', 'Black LD Bags', 'Brown Tapes', 'Drum Used', 'Other Details'].forEach((label, i) => {
    const start = i * 2 + 1;
    merge(ws, r, start, r, i === 4 ? 11 : start + 1, label, blueHead);
  });
  ws.getRow(r).height = 18;
  r += 1;
  [pc.whiteLdBags || pc.linersUsed || '', pc.blackLdBags || '', pc.brownTapes || '', pc.drumUsed || pc.fiberDrumsUsed || pc.hdpeDrumsUsed || '', pc.otherDetails || ''].forEach((value, i) => {
    const start = i * 2 + 1;
    merge(ws, r, start, r, i === 4 ? 11 : start + 1, value, { font: bodyFont, align: center, border: box });
  });
  ws.getRow(r).height = 18;
  r += 1;
  const dq = data.dispatchQty || {};
  r = section(ws, r, cols, 'DISPATCH MATERIAL QUANTITY DETAILS');
  const qtySpans = [[1, 3], [4, 6], [7, 8], [9, 11]];
  ['Micronized Material Net Weight', 'Lumps Net Weight', 'Sample Net Weight', 'Irrecoverable loss'].forEach((label, i) => {
    merge(ws, r, qtySpans[i][0], r, qtySpans[i][1], label, blueHead);
  });
  ws.getRow(r).height = 28;
  r += 1;
  [
    data.totalDispatchedNet || dq.micronizedNet || data.micronizedNetWeight || '',
    data.lumpsNetWeight || dq.lumpsNet || '',
    data.sampleNetWeight || dq.sampleNet || '',
    data.irrecoverableLoss || dq.irrecoverable || ''
  ].forEach((value, i) => {
    merge(ws, r, qtySpans[i][0], r, qtySpans[i][1], value, { font: bodyFont, align: center, border: box });
  });
  ws.getRow(r).height = 18;
  r += 1;
  r = section(ws, r, cols, 'BATCH PACKING RECORD');
  merge(ws, r, 1, r, 5, 'RECEIVED MATERIALS WEIGHT', blueHead);
  merge(ws, r, 6, r, 11, 'DISPATCHED (MICRONIZED) MATERIALS WEIGHT', blueHead);
  ws.getRow(r).height = 18;
  r += 1;
  ['BATCH NO.', 'DRUM NO', 'GROSS', 'TARE', 'NET', 'BATCH NO.', 'DRUM NO', 'GROSS', 'TARE', 'NET', ''].forEach((label, i) => {
    paint(ws.getCell(r, i + 1), { value: label, ...blueHead });
  });
  ws.getRow(r).height = 18;
  r += 1;
  const dispatched = data.dispatchedBatches || [];
  const count = Math.max(received.length, dispatched.length, 1);
  for (let i = 0; i < count; i += 1) {
    const leftRow = received[i] || {};
    const rightRow = dispatched[i] || {};
    [leftRow.batchNo, leftRow.drumNo, num(leftRow.gross), num(leftRow.tare), num(leftRow.net), rightRow.batchNo, rightRow.drumNo, num(rightRow.gross), num(rightRow.tare), num(rightRow.net), ''].forEach((value, col) => {
      paint(ws.getCell(r, col + 1), {
        value: value ?? '',
        font: bodyFont,
        align: center,
        border: box,
        numFmt: typeof value === 'number' ? '#,##0.###' : undefined
      });
    });
    ws.getRow(r).height = 18;
    r += 1;
  }
  writeSign(ws, r, cols, profile, ['Plant Supervisor Sign', '', '', '']);
  return ws;
};

const appendPsdSheet = (wb, data, customSheetName, usedNames) => {
  const profile = mergeCompanyProfile(data.companyProfile || getStoredCompanyProfile());
  const cols = 8;
  const widths = [22, 14, 14, 14, 16, 16, 18, 18];
  const ws = openSheet(wb, sheetName(customSheetName || data.psdNo, 'PSD & TD Report', usedNames), widths, 'landscape');
  writeBanner(ws, wb, profile, cols);
  writeTitle(ws, cols, 'PSD & TD Report');
  const reports = (data.reports?.length ? data.reports : [{
    batchNo: data.batchNo || '',
    method: data.method || '',
    requirement: data.requirement || '',
    result: data.result || '',
    fileName: data.fileName || '',
    tdAnalysis: data.tdAnalysis
  }]).map(normalizePsdReport);
  let r = writeMeta(ws, 3, cols, [
    ['PSD No:', data.psdNo || '', 'Date', formatPdfDateDmy(data.date) || data.date || ''],
    ['Party Name', data.partyName || '', 'Product', data.productName || ''],
    ['GSTIN', data.gstinBill || data.gstin || '', 'Reports', String(reports.length)]
  ]);
  const address = splitPartyAddressLines(data.billAddress || data.address || '', 60).filter(Boolean).join(', ');
  if (address) {
    merge(ws, r, 1, r, 2, 'Address :', { font: labelFont, align: left, border: box });
    merge(ws, r, 3, r, cols, address, { font: bodyFont, align: left, border: box });
    ws.getRow(r).height = 18;
    r += 1;
  }
  reports.forEach((report, index) => {
    r = section(ws, r, cols, `Report ${index + 1} — Batch ${report.batchNo || '—'}`);
    ['Batch No', 'Method', 'PSD Requirement', 'PSD Result', 'File'].forEach((label, i) => {
      const start = i === 0 ? 1 : (i === 1 ? 2 : (i === 2 ? 3 : (i === 3 ? 5 : 7)));
      const end = i === 0 ? 1 : (i === 1 ? 2 : (i === 2 ? 4 : (i === 3 ? 6 : 8)));
      merge(ws, r, start, r, end, label, blueHead);
    });
    ws.getRow(r).height = 18;
    r += 1;
    [report.batchNo || '', report.method || '', report.requirement || '', report.result || '', report.fileName || ''].forEach((value, i) => {
      const start = i === 0 ? 1 : (i === 1 ? 2 : (i === 2 ? 3 : (i === 3 ? 5 : 7)));
      const end = i === 0 ? 1 : (i === 1 ? 2 : (i === 2 ? 4 : (i === 3 ? 6 : 8)));
      merge(ws, r, start, r, end, value, { font: bodyFont, align: i >= 2 ? left : center, border: box });
    });
    ws.getRow(r).height = 22;
    r += 1;
    r = section(ws, r, cols, 'TD Analysis Details');
    paint(ws.getCell(r, 1), { value: 'Parameter', ...blueHead });
    TD_COLUMNS.forEach((col, i) => paint(ws.getCell(r, i + 2), { value: col.label, ...blueHead }));
    ws.getRow(r).height = 18;
    r += 1;
    TD_PARAMETERS.forEach((row) => {
      paint(ws.getCell(r, 1), { value: row.label, font: labelFont, align: left, border: box });
      TD_COLUMNS.forEach((col, i) => {
        paint(ws.getCell(r, i + 2), {
          value: report.tdAnalysis?.[row.key]?.[col.key] || '',
          font: bodyFont,
          align: center,
          border: box
        });
      });
      ws.getRow(r).height = 18;
      r += 1;
    });
  });
  if (data.notes) {
    merge(ws, r, 1, r, cols, `Notes : ${data.notes}`, { font: bodyFont, align: left, border: box });
    ws.getRow(r).height = 24;
    r += 1;
  }
  writeSign(ws, r, cols, profile, ['Checked by', '', '', '']);
  return ws;
};

const appendQuotationSheet = (wb, raw, customSheetName, usedNames) => {
  const data = enrichQuotationForPrint(raw || {});
  const profile = mergeCompanyProfile(data.companyProfile || getStoredCompanyProfile());
  const cols = 8;
  const widths = [8, 28, 18, 16, 14, 16, 18, 18];
  const ws = openSheet(wb, sheetName(customSheetName || data.quotationNo, 'Quotation', usedNames), widths);
  writeBanner(ws, wb, profile, cols);
  writeTitle(ws, cols, 'Quotation');
  let r = writeMeta(ws, 3, cols, [
    ['Quotation No:', data.quotationNo || '', 'Quotation Date', formatPdfDateDmy(data.date) || ''],
    ['Valid Till', formatPdfDateDmy(data.validityDate) || '', 'Product', (() => {
      const lines = (Array.isArray(data.quoteLines) ? data.quoteLines : []).filter((line) => String(line?.name || '').trim() && !line.isServiceRow);
      if (lines.length) {
        return lines.map((line) => {
          const name = String(line.name || '').trim();
          const micron = String(line.psdReq || line.psdRequirement || '').trim();
          return micron ? `${name} (${micron})` : name;
        }).join(', ');
      }
      const name = String(data.productName || '').trim();
      const micron = String(data.psdRequirement || '').trim();
      return micron && name && !name.includes(',') ? `${name} (${micron})` : (name || '');
    })()]
  ]);
  r = writeParties(ws, r, cols, data, profile, 'Customer', 'Kind Attention');
  const attention = [
    ['Contact Person', data.contactPerson || ''],
    ['Contact Number', data.contactNumber || data.partyMobile || ''],
    ['Email Id', data.emailId || data.partyEmail || '']
  ];
  attention.forEach((pair, i) => {
    const row = r - 6 + i;
    paint(ws.getCell(row, 5), { value: pair[0], font: labelFont, align: left, border: box });
    paint(ws.getCell(row, 7), { value: pair[1], font: bodyFont, align: left, border: box });
  });
  const { mainCharges, optionalCharges } = resolveChargesForPrint(data);
  const rateUnits = mergeRateUnits(data.rateUnits);
  const writeChargeTable = (title, rows, withPsd) => {
    r = section(ws, r, cols, title);
    if (withPsd) {
      merge(ws, r, 1, r, 1, 'Sr. No.', blueHead);
      merge(ws, r, 2, r, 4, 'Description', blueHead);
      merge(ws, r, 5, r, 6, 'PSD Requirement', blueHead);
      merge(ws, r, 7, r, 8, 'Rate', blueHead);
    } else {
      merge(ws, r, 1, r, 1, 'Sr. No.', blueHead);
      merge(ws, r, 2, r, 6, 'Description', blueHead);
      merge(ws, r, 7, r, 8, 'Rate', blueHead);
    }
    ws.getRow(r).height = 18;
    r += 1;
    const body = rows.length ? rows : [{ description: 'No charges selected', dryRate: '' }];
    body.forEach((row, index) => {
      const note = String(row.note || row.chargeNote || '').trim();
      const desc = [row.description || '', note && !(row.description || '').toLowerCase().includes(note.toLowerCase()) ? `(${note})` : ''].filter(Boolean).join(' ');
      const rate = formatPrintRateText(row.dryRate || row.rate || row.wetRate || '', row.sourceKey || '', rateUnits) || 'NIL';
      if (withPsd) {
        merge(ws, r, 1, r, 1, rows.length ? index + 1 : '', { font: bodyFont, align: center, border: box });
        merge(ws, r, 2, r, 4, desc, { font: bodyFont, align: left, border: box });
        merge(ws, r, 5, r, 6, row.psdRequirement || '', { font: bodyFont, align: center, border: box });
        merge(ws, r, 7, r, 8, rate, { font: bodyFont, align: center, border: box });
      } else {
        merge(ws, r, 1, r, 1, rows.length ? index + 1 : '', { font: bodyFont, align: center, border: box });
        merge(ws, r, 2, r, 6, desc, { font: bodyFont, align: left, border: box });
        merge(ws, r, 7, r, 8, rate, { font: bodyFont, align: center, border: box });
      }
      ws.getRow(r).height = 18;
      r += 1;
    });
  };
  writeChargeTable('CHARGES', mainCharges, true);
  if (optionalCharges.length) writeChargeTable('OPTIONAL CHARGES', optionalCharges, false);
  const notes = [
    'All above rates are in Indian Rupees (₹).',
    'GST will be charged extra as applicable.',
    'This is a quotation and not an invoice.',
    'Please send your Purchase Order along with material & specification.',
    ...String(data.notes || '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean)
  ];
  writeSign(ws, r, cols, profile, ['Notes', ...notes], data.signatoryName ? `${data.signatoryName}` : 'Authorised signatory');
  return ws;
};

export const appendClassicDocSheet = (wb, docType, raw, customSheetName, usedNames = new Set()) => {
  const type = String(docType || '').toUpperCase();
  const data = raw || {};
  if (type === 'DC') return appendDeliverySheet(wb, data, customSheetName, usedNames);
  if (type === 'PL') return appendPackingSheet(wb, data, customSheetName, usedNames);
  if (type === 'BPR') return appendBprSheet(wb, data, customSheetName, usedNames);
  if (type === 'PSD') return appendPsdSheet(wb, data, customSheetName, usedNames);
  if (type === 'QUOTATION') return appendQuotationSheet(wb, data, customSheetName, usedNames);
  return null;
};

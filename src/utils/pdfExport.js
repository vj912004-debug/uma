import { jsPDF } from 'jspdf';
import { formatMoney, formatQty } from './numberFormat';
import { CANONICAL_CHARGES, canonicalPrintLabel } from './chargeCatalog';
import autoTable from 'jspdf-autotable';
import {
  getStoredCompanyProfile,
  mergeCompanyProfile,
  drawCompanyLogo,
  drawPdfCompanyHeader,
  drawPdfCompanyHeaderBoxed,
  formatCompanyAddressLines,
  getContactLine,
  formatBankDetailsText
} from './companyProfile';

import { renderTaxInvoicePdf } from './taxInvoiceHtml';
import { renderPerformaInvoicePdf } from './performaInvoiceHtml';
import { renderPurchaseOrderPdf } from './purchaseOrderHtml';
import { renderDebitNotePdf, renderCreditNotePdf } from './debitCreditNoteHtml';
import { renderDeliveryChallanPdf } from './deliveryChallanHtml';
import { renderBprPdf, BPR_PAGE2_ROW_COUNT, BPR_PAGE2_BLANK_ROWS } from './bprHtml';
import { buildPdfDownloadFileName } from './pdfFileName';
export { BPR_PAGE2_ROW_COUNT, BPR_PAGE2_BLANK_ROWS };
import { renderPackingListPdf } from './packingListHtml';
import { isLinerPackingRow } from './receiptProducts';
import { renderPsdPdf } from './psdHtml';
import { renderQuotationPdf } from './quotationPdf';
import { getStoredPrintPrefs } from './printPrefs';
import { promptPrintPrefs } from './promptPrintPrefs';
import { fillPrintPartyFields, loadUmaAppData } from './printTheme';
import { formatTime } from './dateUtils';
import { TD_COLUMNS, TD_PARAMETERS, normalizePsdReport } from './psdReports';

const getProfile = (data) => mergeCompanyProfile(data?.companyProfile || getStoredCompanyProfile());

const resolvePrintPrefs = async (docType, mode, options = {}) => {
  if (options.printPrefs) return options.printPrefs;
  if (options.skipPrintPrefs) return getStoredPrintPrefs();
  return promptPrintPrefs({ mode, docType });
};

const runHtmlPdf = async (docType, data, mode, options = {}) => {
  const appData = data?.appData || loadUmaAppData();
  const withParty = docType === 'BPR'
    ? data
    : fillPrintPartyFields(data, appData);
  const enriched = { ...withParty, companyProfile: data?.companyProfile || getStoredCompanyProfile(), appData };
  const printPrefs = await resolvePrintPrefs(docType, mode, options);
  if (!printPrefs) return;
  const opts = { mode, printPrefs };

  if (docType === 'TI') return renderTaxInvoicePdf(enriched, opts);
  if (docType === 'PI') return renderPerformaInvoicePdf(enriched, opts);
  if (docType === 'PO') return renderPurchaseOrderPdf(enriched, opts);
  if (docType === 'DN') return renderDebitNotePdf(enriched, opts);
  if (docType === 'CN') return renderCreditNotePdf(enriched, opts);
  if (docType === 'DC') return renderDeliveryChallanPdf(enriched, opts);
  if (docType === 'BPR') return renderBprPdf(enriched, opts);
  if (docType === 'PL') return renderPackingListPdf(enriched, opts);
  if (docType === 'PSD') return renderPsdPdf(enriched, opts);
  if (docType === 'QUOTATION') return renderQuotationPdf(enriched, opts);
  return null;
};

/** Same pages the PDF print uses, as images, so Excel can match that print. */
export const capturePrintPages = async (docType, data, printPrefs) => {
  const appData = data?.appData || loadUmaAppData();
  const withParty = docType === 'BPR'
    ? data
    : fillPrintPartyFields(data, appData);
  const enriched = { ...withParty, companyProfile: data?.companyProfile || getStoredCompanyProfile(), appData };
  const opts = { mode: 'save', printPrefs, output: 'sheet' };

  if (docType === 'TI') return renderTaxInvoicePdf(enriched, opts);
  if (docType === 'PI') return renderPerformaInvoicePdf(enriched, opts);
  if (docType === 'PO') return renderPurchaseOrderPdf(enriched, opts);
  if (docType === 'DN') return renderDebitNotePdf(enriched, opts);
  if (docType === 'CN') return renderCreditNotePdf(enriched, opts);
  if (docType === 'DC') return renderDeliveryChallanPdf(enriched, opts);
  if (docType === 'BPR') return renderBprPdf(enriched, opts);
  if (docType === 'PL') return renderPackingListPdf(enriched, opts);
  if (docType === 'PSD') return renderPsdPdf(enriched, opts);
  if (docType === 'QUOTATION') return renderQuotationPdf(enriched, opts);
  return { pages: [], orientation: 'portrait' };
};

const buildPO_PI_TI = (doc, docType, data) => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const profile = getProfile(data);
  drawPdfCompanyHeader(doc, { profile, startY: 10 });

  if (docType === 'TI') {
     doc.setFontSize(8);
     doc.setFont("helvetica", "normal");
     doc.text("Original\nDuplicate", pageWidth - 10, 15, { align: "right" });
  }

  const titleMap = {
    'TI': 'Tax Invoice',
    'PI': 'Performa Invoice',
    'PO': 'Purchase Order'
  };
  const title = titleMap[docType] || docType.toUpperCase();

  autoTable(doc, {
    startY: 40,
    body: [[{ content: title, styles: { halign: 'center', fontStyle: 'bold', fontSize: 16, fillColor: [180, 200, 240] } }]],
    theme: 'plain',
    styles: { lineColor: 0, lineWidth: 0.2, textColor: 0 }
  });

  let yPos = doc.lastAutoTable.finalY;
  
  const docNo = data.invoiceNo || data.poNo || data.bprNo || 'N/A';
  const docDate = data.date || 'N/A';
  const refNo = data.partyDocNo || data.challanNo || '';
  const refDate = data.partyDocDate || '';

  let headerBody = [];
  if (docType === 'PO') {
    headerBody = [
      ['Purchase Order Number:', docNo, 'Ref No.', refNo],
      ['Purchase Order Date:', docDate, 'Ref Date :', refDate],
      [{ content: 'State : GUJARAT', colSpan: 2, styles: { fillColor: [180,200,240] } }, { content: 'Code             24', colSpan: 2, styles: { fillColor: [180,200,240] } }]
    ];
  } else if (docType === 'PI') {
    headerBody = [
      ['Proforma Invoice Number:', docNo, 'Delivery Challan No.', refNo],
      ['Proforma Invoice Date:', docDate, 'Date :', refDate],
      [{ content: 'State : GUJARAT', colSpan: 2 }, { content: 'Code             24', colSpan: 2 }]
    ];
  } else if (docType === 'TI') {
    headerBody = [
      ['Invoice No:', docNo, 'Invoice Date:', docDate],
      ['Delivery Challan No.', data.dcNo || '', 'Date :', data.dcDate || ''],
      ['State : GUJARAT', 'Code             24', 'Purchase Order Number/Challan No.', `${refNo}`],
      [{ content: 'State : GUJARAT', colSpan: 2 }, { content: `Code             24  Date: ${refDate}`, colSpan: 2 }]
    ];
  }

  autoTable(doc, {
    startY: yPos,
    body: headerBody,
    theme: 'grid',
    styles: { lineColor: 0, lineWidth: 0.2, textColor: 0, fontSize: 9, fontStyle: 'bold', cellPadding: 1.5 },
    columnStyles: { 0: { cellWidth: 35 }, 1: { cellWidth: 55 }, 2: { cellWidth: 35 } }
  });

  if (docType === 'PO') {
    autoTable(doc, {
      startY: doc.lastAutoTable.finalY,
      body: [
        ['Name :', data.partyName || ''],
        ['Address :', data.address || ''],
        ['State :', data.state || 'GUJARAT'],
        ['GSTIN:', data.gstin || '']
      ],
      theme: 'grid',
      styles: { lineColor: 0, lineWidth: 0.2, textColor: 0, fontSize: 9, cellPadding: 1.5 },
      columnStyles: { 0: { cellWidth: 35, fontStyle: 'bold', halign: 'center' } }
    });
  } else {
    // PI or TI
    autoTable(doc, {
      startY: doc.lastAutoTable.finalY,
      head: [[{ content: 'Bill to Party', styles: { halign: 'center', fontStyle: 'bold' } }, { content: 'Ship to Party', styles: { halign: 'center', fontStyle: 'bold' } }]],
      body: [
        [`Name: ${data.partyName || ''}\nAddress:\n${data.billAddress || data.address || ''}\n\nState: GUJARAT                              Code: 24\nGSTIN: ${data.gstinBill || data.gstin || ''}`, 
         `Name: ${data.shipName || data.partyName || ''}\nAddress:\n${data.shipAddress || data.address || ''}\n\nState: GUJARAT                              Code: 24\nGSTIN: ${data.gstinShip || data.gstin || ''}`]
      ],
      theme: 'grid',
      styles: { lineColor: 0, lineWidth: 0.2, textColor: 0, fontSize: 9, cellPadding: 1.5 }
    });
  }

  // Items Table
  const head = [
    [
      { content: 'S.\nNo.', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [180, 200, 240] } },
      { content: 'Description', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [180, 200, 240] } },
      { content: 'Qty\nKg', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [180, 200, 240] } },
      { content: 'Rate', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [180, 200, 240] } },
      { content: 'Amount', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [180, 200, 240] } },
      { content: 'SGST', colSpan: 2, styles: { halign: 'center', fillColor: [180, 200, 240] } },
      { content: 'CGST', colSpan: 2, styles: { halign: 'center', fillColor: [180, 200, 240] } },
      { content: 'IGST', colSpan: 2, styles: { halign: 'center', fillColor: [180, 200, 240] } },
      { content: 'Total', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [180, 200, 240] } }
    ],
    [
      { content: 'Rate', styles: { halign: 'center', fillColor: [180, 200, 240] } },
      { content: 'Amount', styles: { halign: 'center', fillColor: [180, 200, 240] } },
      { content: 'Rate', styles: { halign: 'center', fillColor: [180, 200, 240] } },
      { content: 'Amount', styles: { halign: 'center', fillColor: [180, 200, 240] } },
      { content: 'Rate', styles: { halign: 'center', fillColor: [180, 200, 240] } },
      { content: 'Amount', styles: { halign: 'center', fillColor: [180, 200, 240] } }
    ]
  ];

  const chargesList = CANONICAL_CHARGES.map((charge) => ({
    key: charge.key,
    label: charge.name,
    isQty: charge.isQtyRate
  }));

  let itemsBody = [];
  let sno = 1;
  let totalAmt = 0, totalSgst = 0, totalCgst = 0, totalIgst = 0, totalAll = 0;
  
  const taxRate = parseFloat(data.taxRate) || 18;
  const cgstRate = taxRate / 2;
  const sgstRate = taxRate / 2;
  const igstRate = 0;

  // For PO, sometimes product is listed directly
  if (docType === 'PO' && data.productName) {
      itemsBody.push([
        sno++,
        data.productName,
        data.qty || 0,
        '-',
        '-',
        '-', '-', '-', '-', '-', '-', '-'
      ]);
  }

  chargesList.forEach(c => {
     if (data.charges && data.charges[c.key]) {
        const qty = c.isQty ? (parseFloat(data.qty) || 0) : (parseFloat(data.qtys?.[c.key]) || 0);
        const rate = parseFloat(data.rates?.[c.key] || 0);
        const amt = qty * rate;
        const sgstAmt = amt * (sgstRate / 100);
        const cgstAmt = amt * (cgstRate / 100);
        const igstAmt = amt * (igstRate / 100);
        const rowTotal = amt + sgstAmt + cgstAmt + igstAmt;
        
        itemsBody.push([
          sno++,
          c.label,
          c.isQty ? formatQty(qty) : String(qty),
          formatMoney(rate),
          formatMoney(amt),
          sgstRate,
          formatMoney(sgstAmt),
          cgstRate,
          formatMoney(cgstAmt),
          igstRate,
          formatMoney(igstAmt),
          formatMoney(rowTotal)
        ]);

        totalAmt += amt;
        totalSgst += sgstAmt;
        totalCgst += cgstAmt;
        totalIgst += igstAmt;
        totalAll += rowTotal;
     }
  });

  // Pad table with empty rows
  for(let i = itemsBody.length; i < 9; i++) {
      itemsBody.push(['', '', '', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00']);
  }

  // Discount Row
  const discount = parseFloat(data.discount) || 0;
  if (discount > 0) {
      itemsBody.push([
          '',
          'Discount',
          '',
          '',
          `-${formatMoney(discount)}`,
          '', '', '', '', '', '', `-${formatMoney(discount)}`
      ]);
      totalAmt -= discount;
      totalAll -= discount;
      // Recalculate tax on discounted amount
      totalSgst = totalAmt * (sgstRate / 100);
      totalCgst = totalAmt * (cgstRate / 100);
      totalIgst = totalAmt * (igstRate / 100);
      totalAll = totalAmt + totalSgst + totalCgst + totalIgst;
  }

  itemsBody.push([
    { content: 'Total', colSpan: 2, styles: { halign: 'center', fontStyle: 'bold', fillColor: [180,200,240] } },
    data.qty || 0,
    '',
    formatMoney(totalAmt),
    { content: formatMoney(totalSgst), colSpan: 2, styles: { halign: 'right', fontStyle: 'bold' } },
    { content: formatMoney(totalCgst), colSpan: 2, styles: { halign: 'right', fontStyle: 'bold' } },
    { content: formatMoney(totalIgst), colSpan: 2, styles: { halign: 'right', fontStyle: 'bold' } },
    { content: formatMoney(totalAll), styles: { fontStyle: 'bold', halign: 'right' } }
  ]);

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    head: head,
    body: itemsBody,
    theme: 'grid',
    styles: { lineColor: 0, lineWidth: 0.2, textColor: 0, fontSize: 8, cellPadding: 1.5, minCellHeight: 6 },
    columnStyles: { 
      0: { cellWidth: 8, halign: 'center' },
      2: { cellWidth: 15, halign: 'right' },
      3: { cellWidth: 15, halign: 'right' },
      4: { cellWidth: 20, halign: 'right' },
      5: { cellWidth: 10, halign: 'right' },
      6: { cellWidth: 15, halign: 'right' },
      7: { cellWidth: 10, halign: 'right' },
      8: { cellWidth: 15, halign: 'right' },
      9: { cellWidth: 10, halign: 'right' },
      10: { cellWidth: 15, halign: 'right' },
      11: { cellWidth: 20, halign: 'right', fontStyle: 'bold' }
    }
  });

  const tableY = doc.lastAutoTable.finalY;

  // Left Section (Bank/Terms)
  let leftBody = [];
  if (docType === 'PI' || docType === 'TI') {
    leftBody = [
      [{ content: 'OUR BANK DETAILS', styles: { fontStyle: 'bold' } }],
      [`${formatBankDetailsText(profile)}`],
      [{ content: 'NOTE:\nPACKING MATERIALS AND TRANSPORTATION\nCHARGES WILL BE CHAGRE EXTRA AS ACTUAL', styles: { fontStyle: 'bold' } }],
      [{ content: 'Terms & conditions\n1) Subject to vadodara Juridiction.\n2) Payment 100% ADVANCE AGAINST Proforma Invoice\nthis is system generated Proforma Invoice so no need to sign', styles: { fontStyle: 'bold' } }]
    ];
  } else {
    leftBody = [
      [{ content: 'Terms & Conditions:', styles: { fontStyle: 'bold' } }],
      [`${data.terms || '1. Delivery 10 days from the date of Purchase Order.\n2. Transportation Extra As Actual.\n3. 10 Years Warranty'}`],
      [{ content: '\n\nthis is system generated Purchase Order so no need to sign', styles: { fontStyle: 'bold' } }]
    ];
  }

  autoTable(doc, {
    startY: tableY,
    tableWidth: (pageWidth - 28) * 0.55,
    margin: { left: 14, right: 0 },
    body: leftBody,
    theme: 'grid',
    styles: { lineColor: 0, lineWidth: 0.2, textColor: 0, fontSize: 8, cellPadding: 2 }
  });

  // Right Section (Summary & Signatures)
  const summaryBody = [
    [{ content: 'Total Amount before Tax', styles: { fontStyle: 'bold' } }, { content: formatMoney(totalAmt), styles: { halign: 'right', fontStyle: 'bold' } }],
    ['CGST', { content: formatMoney(totalCgst), styles: { halign: 'right' } }],
    ['SGST', { content: formatMoney(totalSgst), styles: { halign: 'right' } }],
    ['IGST', { content: formatMoney(totalIgst), styles: { halign: 'right' } }],
    [{ content: 'Total Tax Amount', styles: { fontStyle: 'bold' } }, { content: formatMoney((totalCgst + totalSgst + totalIgst)), styles: { halign: 'right', fontStyle: 'bold' } }],
    [{ content: 'Total Amount after Tax', styles: { fontStyle: 'bold', fontSize: 10 } }, { content: formatMoney(totalAll), styles: { halign: 'right', fontStyle: 'bold', fontSize: 10 } }],
    [{ content: `Certified that the particulars given above are true and correct\n\nFor ${getProfile(data).companyName}\n\n\n\n\nAuthorised signatory`, colSpan: 2, styles: { halign: 'center', minCellHeight: 40 } }]
  ];

  autoTable(doc, {
    startY: tableY,
    tableWidth: (pageWidth - 28) * 0.45,
    margin: { left: 14 + (pageWidth - 28) * 0.55, right: 14 },
    body: summaryBody,
    theme: 'grid',
    styles: { lineColor: 0, lineWidth: 0.2, textColor: 0, fontSize: 9, cellPadding: 2 },
    columnStyles: { 0: { cellWidth: 'auto' }, 1: { cellWidth: 35 } }
  });
};

/** Pad received/dispatched weight tables so page 2 fills the printed form. */
export const padBPRBatchRows = (rows, minRows = BPR_PAGE2_ROW_COUNT) => {
  const padded = [...(rows || [])];
  while (padded.length < minRows) {
    padded.push({ batchNo: '', drumNo: '', gross: '', tare: '', net: '' });
  }
  return padded;
};
const BPR_PAGE2_ROWS = BPR_PAGE2_ROW_COUNT;
const BPR_GRID = { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 9, cellPadding: 2 };

const bprCheck = (val) => (val === true ? 'Yes' : val === false ? '' : (val || ''));

const buildBPR = (doc, data) => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const profile = getProfile(data);
  const companyTitle = profile.companyName || 'Uma Micron';
  const margin = { left: 14, right: 14 };

  const isEmptyDrumsLabel = (s) => /^empty\s*drums?$/i.test(String(s || '').trim());
  const batchNos = [...new Set(
    (data.receivedBatches || []).flatMap((b) => {
      if (b?.isEmptyDrums) return [];
      return String(b?.batchNo || '')
        .split(',')
        .map((p) => p.trim())
        .filter((p) => p && !isEmptyDrumsLabel(p));
    })
  )];
  const fallbackBatchNo = String(data.batchNo || '')
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p && !isEmptyDrumsLabel(p))
    .join(', ');
  const primaryBatchNo = (batchNos.length ? batchNos : fallbackBatchNo.split(',').map((p) => p.trim()).filter(Boolean)).join('\n') || '';
  const totalNoBatch = batchNos.length || data.totalNoBatch || '';
  const totalDrums = data.totalDrums || (data.receivedBatches || []).length || '';
  const pc = data.packingConsumables || {};
  const fmtDate = (d) => {
    if (!d) return '';
    try {
      const str = String(d);
      const date = str.length === 10 && str[4] === '-' ? new Date(`${str}T00:00:00`) : new Date(d);
      if (Number.isNaN(date.getTime())) return str;
      return `${String(date.getDate()).padStart(2, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${date.getFullYear()}`;
    } catch {
      return String(d);
    }
  };
  const dispatchedNet = typeof data.totalDispatchedNet === 'number'
    ? formatQty(data.totalDispatchedNet)
    : formatQty(data.totalDispatchedNet);

  doc.setTextColor(0, 0, 0);
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text(companyTitle, pageWidth / 2, 18, { align: 'center' });

  const pressureRows = (data.pressureReadings && data.pressureReadings.length >= 4)
    ? data.pressureReadings.slice(0, 4).map((r) => [r.sp || '', r.dp || '', r.tp || '', r.fp || '', r.fip || '', ''])
    : [
      [data.pressureMetrics?.feedingSP || '', data.pressureMetrics?.feedingDP || '', data.pressureMetrics?.feedingTP || '', data.pressureMetrics?.millingFP || data.pressureMetrics?.grindingPressure || '', data.pressureMetrics?.millingFiP || data.pressureMetrics?.injectionPressure || '', ''],
      ['', '', '', '', '', ''],
      ['', '', '', '', '', ''],
      ['', '', '', '', '', '']
    ];

  autoTable(doc, {
    startY: 22,
    margin,
    body: [
      [{ content: 'Batch Processing Record', colSpan: 6, styles: { halign: 'center', fontStyle: 'bold', fontSize: 11 } }],
      ['Customer Name :', { content: data.partyName || data.customerName || '', colSpan: 5 }],
      ['Product Name :', { content: data.productName || '', colSpan: 5 }],
      ['Total Quantity (kg) :', data.totalInputQty || 0, 'Batch No. :', { content: primaryBatchNo, styles: { overflow: 'visible', cellWidth: 42 } }, `Total No. Batch : ${totalNoBatch}`, `Total Drum : ${totalDrums}`],
      [{ content: 'Material Received', colSpan: 2, styles: { halign: 'center' } }, { content: 'Committed', styles: { halign: 'center' } }, { content: 'Processing Start', colSpan: 2, styles: { halign: 'center' } }, { content: 'Processing supervisor', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } }],
      ['Date', data.materialReceivedDate ? fmtDate(data.materialReceivedDate) : '', data.committedDate ? fmtDate(data.committedDate) : '', data.processingStartDate ? fmtDate(data.processingStartDate) : '', ''],
      ['Time', formatTime(data.materialReceivedTime) || '', formatTime(data.committedTime) || '', formatTime(data.processingStartTime) || '', data.processingSupervisor || ''],
      [{ content: 'Particle size require', colSpan: 2, styles: { halign: 'center' } }, { content: 'Sizing report require', colSpan: 2, styles: { halign: 'center' } }, { content: 'Particle size result', colSpan: 2, styles: { halign: 'center' } }],
      [{ content: data.psdRequirement || '', colSpan: 2 }, { content: data.sizingReportRequired || '', colSpan: 2 }, { content: data.particleSizeResult || '', colSpan: 2 }],
      [{ content: 'PSD Note', colSpan: 2, styles: { halign: 'center', fontStyle: 'bold' } }, { content: data.psdNote || '', colSpan: 4 }],
      [{ content: 'Is the Micronizar cleaned?', colSpan: 5 }, bprCheck(data.cleaningChecklist?.equipmentCleaned)],
      [{ content: 'Is the processesing Area Cleaned?', colSpan: 5 }, bprCheck(data.cleaningChecklist?.areaCleaned)],
      [{ content: 'Is the filter Bag before process packed and labeled in LDPE Bag ?', colSpan: 5 }, bprCheck(data.cleaningChecklist?.lineClearance)],
      [{ content: 'Is the bag is clean and black spot free?', colSpan: 5 }, bprCheck(data.cleaningChecklist?.bagClean)],
      [{ content: 'Feeding pressure', colSpan: 3, styles: { halign: 'center', fontStyle: 'bold' } }, { content: 'Milling Pressure', colSpan: 3, styles: { halign: 'center', fontStyle: 'bold' } }],
      ['S.P.', 'D.P.', 'T.P.', 'F.P.', { content: 'Fi.P.', colSpan: 2 }],
      ...pressureRows.map((row) => [row[0], row[1], row[2], row[3], { content: row[4], colSpan: 2 }]),
      [{ content: 'Packing Materails Used', colSpan: 6, styles: { fontStyle: 'bold' } }],
      ['White LD Bags', 'Black LD Bags', 'Brow Tapes', 'Drum Used', { content: 'Other Details', colSpan: 2 }],
      [pc.whiteLdBags || pc.linersUsed || '', pc.blackLdBags || '', pc.brownTapes || '', pc.drumUsed || pc.fiberDrumsUsed || '', { content: pc.otherDetails || pc.hdpeDrumsUsed || '', colSpan: 2 }],
      [{ content: 'Dispatch Material Quantity Details', colSpan: 6, styles: { fontStyle: 'bold' } }],
      ['Micronized Material net weight', 'Lumps Net weight', 'Floor Dust Net weight', { content: 'Net Process Loss', colSpan: 2 }, 'Remark'],
      [dispatchedNet !== '0.00' ? dispatchedNet : '', data.lumpsNetWeight || '', data.floorDustNetWeight || '', { content: data.processLoss || '', colSpan: 2 }, data.dispatchRemark || ''],
      ['Process completion', 'Date', data.processCompletionDate ? fmtDate(data.processCompletionDate) : '', 'Time', formatTime(data.processCompletionTime) || '', ''],
      [{ content: 'Is Filter Bag Packed in HDPE bag and lable & stored properly after processing ?', colSpan: 5 }, bprCheck(data.filterBagPacked)],
      [{ content: 'Remark', colSpan: 6, styles: { fontStyle: 'bold' } }],
      [{ content: data.remark || '\n\n\n\n', colSpan: 6, styles: { minCellHeight: 28, valign: 'top' } }],
      [{ content: 'Operatores Singnature', colSpan: 3, styles: { halign: 'center', minCellHeight: 18, valign: 'bottom' } }, { content: "Plant Supervisor's Signature", colSpan: 3, styles: { halign: 'center', minCellHeight: 18, valign: 'bottom' } }]
    ],
    theme: 'grid',
    styles: BPR_GRID
  });

  // ----- Page 2: Batch Packing Record -----
  doc.addPage();
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text(companyTitle, pageWidth / 2, 18, { align: 'center' });

  const received = data.receivedBatches || [];
  const dispatched = data.dispatchedBatches || [];
  const rowCount = Math.max(received.length, dispatched.length, BPR_PAGE2_ROWS);

  const packingBody = [];
  for (let i = 0; i < rowCount; i++) {
    const r = received[i] || {};
    const d = dispatched[i] || {};
    packingBody.push([
      r.batchNo || '', r.drumNo || '', '', '', '',
      d.batchNo || '', d.drumNo || '', '', '', ''
    ]);
  }

  packingBody.push(
    [{ content: 'Micronized Material Net Weight', colSpan: 4, styles: { halign: 'left' } }, dispatchedNet !== '0.00' ? dispatchedNet : '', '', '', '', '', '', '', ''],
    [{ content: 'Lumps Net Weight', colSpan: 4, styles: { halign: 'left' } }, data.lumpsNetWeight || '', '', '', '', '', '', '', ''],
    [{ content: 'Sample Net Weight', colSpan: 4, styles: { halign: 'left' } }, data.sampleNetWeight || '', '', '', '', '', '', '', ''],
    [{ content: 'Irrecoverable Loss', colSpan: 4, styles: { halign: 'left' } }, data.irrecoverableLoss || data.processLoss || '', '', '', '', '', '', '', ''],
    [{ content: '', colSpan: 5, styles: { minCellHeight: 10 } }, { content: "Plant Supervisor's Sign", colSpan: 5, styles: { halign: 'center', valign: 'bottom', minCellHeight: 18 } }]
  );

  autoTable(doc, {
    startY: 22,
    margin,
    head: [
      [{ content: 'Batch Packing Record', colSpan: 5, styles: { halign: 'center', fontStyle: 'bold' } }, { content: `Date : ${fmtDate(data.date)}`, colSpan: 5, styles: { halign: 'center', fontStyle: 'bold' } }],
      [{ content: 'Received Materials Weight', colSpan: 5, styles: { halign: 'center', fontStyle: 'bold' } }, { content: 'Dispatched (micronized) Materials Weight', colSpan: 5, styles: { halign: 'center', fontStyle: 'bold' } }],
      ['Batch No.', 'Drum No', 'Gross Weight (kg)', 'Tare Weight (kg)', 'Net Weight (kg)', 'Batch No.', 'Drum No', 'Gross Weight (kg)', 'Tare Weight (kg)', 'Net Weight (kg)']
    ],
    body: packingBody,
    theme: 'grid',
    styles: { ...BPR_GRID, fontSize: 8, cellPadding: 1.5, halign: 'center', valign: 'middle' },
    columnStyles: {
      0: { cellWidth: 14 }, 1: { cellWidth: 10 }, 2: { cellWidth: 20 }, 3: { cellWidth: 20 }, 4: { cellWidth: 20 },
      5: { cellWidth: 14 }, 6: { cellWidth: 10 }, 7: { cellWidth: 20 }, 8: { cellWidth: 20 }, 9: { cellWidth: 20 }
    }
  });
};

const buildGeneric = (doc, docType, data) => {
   // Fallback for other document types if needed, though most are covered
   doc.text(docType, 15, 20);
   doc.text(JSON.stringify(data, null, 2), 15, 30);
};

const PDF_MARGIN = 14;
const TI_EMPTY_ROWS = 2;

const formatPdfDateSlash = (d) => {
  if (!d || d === 'N/A') return d === 'N/A' ? 'N/A' : '';
  try {
    const str = String(d);
    const date = str.length === 10 && str[4] === '-'
      ? new Date(`${str}T00:00:00`)
      : new Date(d);
    if (Number.isNaN(date.getTime())) return str;
    return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`;
  } catch {
    return String(d);
  }
};

const formatPdfDateDmy = (d) => {
  if (!d || d === 'N/A') return d === 'N/A' ? 'N/A' : '';
  try {
    const str = String(d);
    const date = str.length === 10 && str[4] === '-'
      ? new Date(`${str}T00:00:00`)
      : new Date(d);
    if (Number.isNaN(date.getTime())) return str;
    return `${String(date.getDate()).padStart(2, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${date.getFullYear()}`;
  } catch {
    return String(d);
  }
};

const TI_CHARGES_LIST = CANONICAL_CHARGES.map((charge) => ({
  key: charge.key,
  label: canonicalPrintLabel(charge),
  sgst: 9,
  cgst: 9
}));

const MATERIAL_QTY_CHARGE_KEYS = ['cleaning', 'processing', 'sieving', 'other'];

const getPdfChargeLineQty = (data, key, materialQty) => {
  const saved = data.qtys?.[key];
  if (saved != null && saved !== '') return parseFloat(saved) || 0;
  if (MATERIAL_QTY_CHARGE_KEYS.includes(key)) return materialQty || 0;
  return 0;
};

const buildTiChargeAmounts = (data) => {
  const amounts = {};
  const materialQty = parseFloat(data.qty) || 0;
  const productLines = getPdfProductLines(data);
  const normName = (s) => (s || '').trim().toLowerCase();

  const addLine = (key, qty, rate, amt) => {
    if (!amounts[key]) amounts[key] = { qty: 0, rate: 0, amt: 0 };
    const lineQty = parseFloat(qty) || 0;
    const lineRate = parseFloat(rate) || 0;
    const lineAmt = parseFloat(amt) || 0;
    amounts[key].qty += lineQty;
    amounts[key].amt += lineAmt;
    if (lineRate) amounts[key].rate = lineRate;
  };

  if (data.productCharges && Object.keys(data.productCharges).length > 0) {
    const pcMap = data.productCharges;
    const chargeKeys = Object.keys(pcMap);
    const orderedNames = [];
    const seen = new Set();
    const addName = (name) => {
      if (!name) return;
      const nk = normName(name);
      if (seen.has(nk)) return;
      seen.add(nk);
      orderedNames.push(name);
    };
    productLines.forEach(p => addName(p.name));
    chargeKeys.forEach(k => addName(k));

    orderedNames.forEach((name) => {
      const chargeKey = chargeKeys.find(k => normName(k) === normName(name)) || name;
      const pc = pcMap[chargeKey];
      if (!pc) return;
      const summary = productLines.find(p => normName(p.name) === normName(name));
      const prodQty = summary?.qty || 0;
      if (pc.charges?.processing) {
        const rate = parseFloat(pc.rates?.processing || 0);
        const lineQty = prodQty || parseFloat(pc.qtys?.processing) || 0;
        addLine('processing', lineQty, rate, lineQty * rate);
      }
      TI_CHARGES_LIST.forEach((c) => {
        if (c.key === 'processing') return;
        if (pc.charges?.[c.key]) {
          const rowQty = pc.qtys?.[c.key] != null && pc.qtys?.[c.key] !== ''
            ? (parseFloat(pc.qtys[c.key]) || 0)
            : 0;
          const rate = parseFloat(pc.rates?.[c.key] || 0);
          addLine(c.key, rowQty, rate, rowQty * rate);
        }
      });
    });
  } else {
    if (data.charges?.processing) {
      if (productLines.length) {
        productLines.forEach(({ qty: lineQtyVal }) => {
          const procRate = parseFloat(data.rates?.processing || 0);
          const lineQty = lineQtyVal || materialQty;
          addLine('processing', lineQty, procRate, lineQty * procRate);
        });
      } else {
        const procQty = getPdfChargeLineQty(data, 'processing', materialQty);
        const procRate = parseFloat(data.rates?.processing || 0);
        addLine('processing', procQty, procRate, procQty * procRate);
      }
    }
    TI_CHARGES_LIST.forEach((c) => {
      if (c.key === 'processing') return;
      if (data.charges?.[c.key]) {
        const rowQty = getPdfChargeLineQty(data, c.key, materialQty);
        const rate = parseFloat(data.rates?.[c.key] || 0);
        addLine(c.key, rowQty, rate, rowQty * rate);
      }
    });
  }

  return amounts;
};

const drawOuterPageBorder = (doc) => {
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  doc.setLineWidth(0.8);
  doc.setDrawColor(0, 0, 0);
  doc.rect(10, 10, w - 20, h - 20);
};

const buildTaxInvoicePDF = (doc, data) => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const profile = getProfile(data);
  const gridMargin = { left: PDF_MARGIN, right: PDF_MARGIN };
  const gridStyles = {
    lineColor: [0, 0, 0],
    lineWidth: 0.5,
    textColor: 0,
    fontSize: 9,
    fontStyle: 'bold',
    cellPadding: 1.5
  };

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text('Original\nDuplicate', pageWidth - PDF_MARGIN, 12, { align: 'right' });

  const headerEndY = drawPdfCompanyHeaderBoxed(doc, { profile, variant: 'ti' });

  autoTable(doc, {
    startY: headerEndY,
    body: [[{ content: 'Tax Invoice', styles: { halign: 'center', fontStyle: 'bold', fontSize: 20 } }]],
    theme: 'grid',
    styles: { ...gridStyles, fontStyle: 'bold', cellPadding: 3 },
    margin: gridMargin
  });

  const docNo = data.invoiceNo || 'N/A';
  const docDate = formatPdfDateSlash(data.date) || 'N/A';
  const refNo = data.partyDocNo || data.challanNo || '';
  const refDate = formatPdfDateSlash(data.partyDocDate) || '';
  const dcNo = data.dcNo || '';
  const dcDate = formatPdfDateSlash(data.dcDate) || data.dcDate || '';

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    body: [
      ['Invoice No:', { content: docNo, styles: { fontStyle: 'bold' } }, 'Invoice Date:', { content: docDate, styles: { fontStyle: 'bold' } }],
      ['Delivery Challan No.', dcNo, 'Date :', dcDate],
      [{ content: '', styles: { lineWidth: { top: 0, bottom: 0, left: 0.5, right: 0.5 } } }, { content: '', styles: { lineWidth: { top: 0, bottom: 0, left: 0, right: 0.5 } } }, 'Purchase Order Number/Challan No.', refNo]
    ],
    theme: 'grid',
    styles: gridStyles,
    columnStyles: { 0: { cellWidth: 35 }, 1: { cellWidth: 56 }, 2: { cellWidth: 35 }, 3: { cellWidth: 56 } },
    margin: gridMargin
  });

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    body: [
      ['State : GUJARAT', 'Code', '24', 'Date :', { content: refDate, colSpan: 2 }]
    ],
    theme: 'grid',
    styles: gridStyles,
    columnStyles: {
      0: { cellWidth: 60 }, 1: { cellWidth: 15 }, 2: { cellWidth: 16 },
      3: { cellWidth: 35 }, 4: { cellWidth: 28 }, 5: { cellWidth: 28 }
    },
    margin: gridMargin
  });

  const billState = data.billState || data.state || 'GUJARAT';
  const shipState = data.shipState || data.state || 'GUJARAT';
  const billCode = data.billStateCode || data.stateCode || '24';
  const shipCode = data.shipStateCode || data.stateCode || '24';

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    body: [
      [
        { content: 'Bill to Party', colSpan: 2, styles: { halign: 'center' } },
        { content: 'Ship to Party', colSpan: 2, styles: { halign: 'center' } }
      ],
      ['Name :', data.partyName || '', 'Name :', data.shipName || data.partyName || ''],
      ['Address :', data.billAddress || data.address || '', 'Address :', data.shipAddress || data.address || ''],
      ['', '', '', ''],
      ['', '', '', ''],
      [`State : ${billState}`, billCode, `State : ${shipState}`, shipCode],
      [`GSTIN : ${data.gstinBill || data.gstin || ''}`, '', `GSTIN : ${data.gstinShip || data.gstin || ''}`, '']
    ],
    theme: 'grid',
    styles: { ...gridStyles, fontStyle: 'normal', minCellHeight: 8 },
    columnStyles: {
      0: { cellWidth: 22, fontStyle: 'bold' },
      1: { cellWidth: 69 },
      2: { cellWidth: 22, fontStyle: 'bold' },
      3: { cellWidth: 69 }
    },
    margin: gridMargin
  });

  const head = [
    [
      { content: 'S.\nNo.', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
      { content: 'Description', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
      { content: 'Qty', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
      { content: 'Rate', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
      { content: 'Amount', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
      { content: 'SGST', colSpan: 2, styles: { halign: 'center' } },
      { content: 'CGST', colSpan: 2, styles: { halign: 'center' } },
      { content: 'IGST', colSpan: 2, styles: { halign: 'center' } },
      { content: 'Total', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } }
    ],
    [
      { content: 'Rate', styles: { halign: 'center' } },
      { content: 'Amount', styles: { halign: 'center' } },
      { content: 'Rate', styles: { halign: 'center' } },
      { content: 'Amount', styles: { halign: 'center' } },
      { content: 'Rate', styles: { halign: 'center' } },
      { content: 'Amount', styles: { halign: 'center' } }
    ]
  ];

  const chargeAmounts = buildTiChargeAmounts(data);
  let itemsBody = [];
  let totalAmt = 0;
  let totalSgst = 0;
  let totalCgst = 0;
  let totalIgst = 0;
  let totalAll = 0;
  let totalQty = 0;

  TI_CHARGES_LIST.forEach((charge) => {
    const line = chargeAmounts[charge.key] || { qty: 0, rate: 0, amt: 0 };
    const amt = line.amt || 0;
    const sgstRate = charge.sgst;
    const cgstRate = charge.cgst;
    const igstRate = 0;
    const sgstAmt = amt * (sgstRate / 100);
    const cgstAmt = amt * (cgstRate / 100);
    const igstAmt = 0;
    const rowTotal = amt + sgstAmt + cgstAmt + igstAmt;
    const qtyDisplay = line.qty
      ? formatQty(line.qty)
      : 0;
    const rateDisplay = line.rate ? formatMoney(line.rate) : '';

    itemsBody.push([
      '',
      charge.label,
      qtyDisplay,
      rateDisplay,
      formatMoney(amt),
      sgstRate,
      formatMoney(sgstAmt),
      cgstRate,
      formatMoney(cgstAmt),
      igstRate,
      formatMoney(igstAmt),
      formatMoney(rowTotal)
    ]);
    totalAmt += amt;
    totalSgst += sgstAmt;
    totalCgst += cgstAmt;
    totalIgst += igstAmt;
    totalAll += rowTotal;
    if (line.qty) totalQty += line.qty;
  });

  const extraRows = [];
  const hsnCode = data.hsnCode || data.hsn || '';
  if (hsnCode) {
    extraRows.push(['', `HSN CODE : ${hsnCode}`, '', '', '0.00', '', '0.00', '', '0.00', '', '0.00', '0.00']);
  }
  if (data.customCharges?.length) {
    data.customCharges.forEach((cc) => {
      if (!cc.checked) return;
      const ccQty = parseFloat(cc.qty);
      const qtyVal = Number.isFinite(ccQty) ? ccQty : 0;
      const rate = parseFloat(cc.rate) || 0;
      const amt = qtyVal * rate;
      if (!String(cc.name || '').trim()) return;
      const gstPct = (parseFloat(data.taxRate) || 18) / 2;
      const sgstRate = gstPct;
      const cgstRate = gstPct;
      const sgstAmt = amt * (gstPct / 100);
      const cgstAmt = amt * (gstPct / 100);
      const rowTotal = amt + sgstAmt + cgstAmt;
      extraRows.push([
        '',
        cc.name || '',
        qtyVal,
        formatMoney(rate),
        formatMoney(amt),
        sgstRate,
        formatMoney(sgstAmt),
        cgstRate,
        formatMoney(cgstAmt),
        0,
        '0.00',
        formatMoney(rowTotal)
      ]);
      totalAmt += amt;
      totalSgst += sgstAmt;
      totalCgst += cgstAmt;
      totalAll += rowTotal;
    });
  }

  for (let i = 0; i < TI_EMPTY_ROWS; i++) {
    if (extraRows[i]) {
      itemsBody.push(extraRows[i]);
    } else {
      itemsBody.push(['', '', '', '', '0.00', '', '0.00', '', '0.00', '', '0.00', '0.00']);
    }
  }
  extraRows.slice(TI_EMPTY_ROWS).forEach((row) => itemsBody.push(row));

  const discount = parseFloat(data.discount) || 0;
  if (discount > 0) {
    const grossAmt = totalAmt;
    totalAmt = Math.max(0, grossAmt - discount);
    const ratio = grossAmt > 0 ? totalAmt / grossAmt : 0;
    totalSgst *= ratio;
    totalCgst *= ratio;
    totalIgst *= ratio;
    totalAll = totalAmt + totalSgst + totalCgst + totalIgst;
  }

  itemsBody.push([
    { content: 'Total', colSpan: 2, styles: { halign: 'center', fontStyle: 'bold' } },
    totalQty || 0,
    '',
    formatMoney(totalAmt),
    '', formatMoney(totalSgst),
    '', formatMoney(totalCgst),
    '', formatMoney(totalIgst),
    formatMoney(totalAll)
  ]);

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    head,
    body: itemsBody,
    theme: 'grid',
    styles: {
      lineColor: [0, 0, 0],
      lineWidth: 0.5,
      textColor: 0,
      fontSize: 8,
      cellPadding: 1.5,
      minCellHeight: 6,
      valign: 'top'
    },
    columnStyles: {
      0: { cellWidth: 8, halign: 'center' },
      1: { cellWidth: 'auto', halign: 'left' },
      2: { cellWidth: 10, halign: 'center' },
      3: { cellWidth: 15, halign: 'right' },
      4: { cellWidth: 17, halign: 'right' },
      5: { cellWidth: 8, halign: 'right' },
      6: { cellWidth: 14, halign: 'right' },
      7: { cellWidth: 8, halign: 'right' },
      8: { cellWidth: 14, halign: 'right' },
      9: { cellWidth: 8, halign: 'right' },
      10: { cellWidth: 14, halign: 'right' },
      11: { cellWidth: 20, halign: 'right', fontStyle: 'bold' }
    },
    margin: gridMargin
  });

  const tableY = doc.lastAutoTable.finalY;
  const contentWidth = pageWidth - PDF_MARGIN * 2;
  const leftWidth = contentWidth * 0.55;
  const rightWidth = contentWidth * 0.45;
  const bankGrid = { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 8, cellPadding: 2 };

  autoTable(doc, {
    startY: tableY,
    tableWidth: leftWidth,
    margin: { left: PDF_MARGIN, right: 0 },
    body: [
      [{ content: 'OUR BANK DETAILS', styles: { fontStyle: 'bold', textDecoration: 'underline', lineWidth: { top: 0.5, bottom: 0, left: 0.5, right: 0.5 } } }],
      [{
        content: formatBankDetailsText(profile),
        styles: { lineWidth: { top: 0, bottom: 0.5, left: 0.5, right: 0.5 }, minCellHeight: 28, fontStyle: 'normal' }
      }]
    ],
    theme: 'grid',
    styles: bankGrid
  });
  const bankY = doc.lastAutoTable.finalY;

  autoTable(doc, {
    startY: tableY,
    tableWidth: rightWidth,
    margin: { left: PDF_MARGIN + leftWidth, right: PDF_MARGIN },
    body: [
      ['Total Amount before Tax', { content: formatMoney(totalAmt), styles: { halign: 'right', fontStyle: 'bold' } }],
      ['SGST', { content: formatMoney(totalSgst), styles: { halign: 'right' } }],
      ['CGST', { content: formatMoney(totalCgst), styles: { halign: 'right' } }],
      ['IGST', { content: formatMoney(totalIgst), styles: { halign: 'right' } }],
      ['Total Tax Amount', { content: formatMoney((totalCgst + totalSgst + totalIgst)), styles: { halign: 'right', fontStyle: 'bold' } }],
      [{ content: 'Total Amount after Tax', styles: { fontStyle: 'bold', fontSize: 10 } }, { content: formatMoney(totalAll), styles: { halign: 'right', fontStyle: 'bold', fontSize: 10 } }]
    ],
    theme: 'grid',
    styles: { ...bankGrid, lineWidth: { top: 0.5, bottom: 0.5, left: 0, right: 0.5 }, fontSize: 9 },
    columnStyles: { 0: { cellWidth: rightWidth * 0.68 }, 1: { cellWidth: rightWidth * 0.32 } }
  });
  const totalsY = doc.lastAutoTable.finalY;
  const footerRow2Y = Math.max(bankY, totalsY);

  autoTable(doc, {
    startY: footerRow2Y,
    tableWidth: leftWidth,
    margin: { left: PDF_MARGIN, right: 0 },
    body: [[{
      content: 'Terms & conditions\n1) Subject to vadodara Jurisdiction.\n2) Payment Term as per our agree terms.\n3) Interest will charged @ 24% per annum if amount remaining unpaid from due date.',
      styles: { minCellHeight: 38, fontStyle: 'normal', lineWidth: { top: 0, bottom: 0.5, left: 0.5, right: 0.5 }, valign: 'top' }
    }]],
    theme: 'grid',
    styles: bankGrid
  });

  autoTable(doc, {
    startY: footerRow2Y,
    tableWidth: rightWidth,
    margin: { left: PDF_MARGIN + leftWidth, right: PDF_MARGIN },
    body: [
      [{
        content: 'Ceritified that the particulars given above are true and correct',
        colSpan: 2,
        styles: { halign: 'center', fontSize: 8, minCellHeight: 10, lineWidth: { top: 0, bottom: 0.5, left: 0, right: 0.5 } }
      }],
      [{
        content: `For ${profile.companyName}`,
        colSpan: 2,
        styles: { halign: 'center', fontStyle: 'bold', minCellHeight: 18, lineWidth: { top: 0, bottom: 0.5, left: 0, right: 0.5 } }
      }],
      [
        { content: 'Seal', styles: { halign: 'center', minCellHeight: 16, lineWidth: { top: 0, bottom: 0.5, left: 0, right: 0.5 } } },
        { content: 'Authorised signatory', styles: { halign: 'center', minCellHeight: 16, lineWidth: { top: 0, bottom: 0.5, left: 0, right: 0.5 } } }
      ]
    ],
    theme: 'grid',
    styles: bankGrid,
    columnStyles: { 0: { cellWidth: rightWidth * 0.4 }, 1: { cellWidth: rightWidth * 0.6 } }
  });

  drawOuterPageBorder(doc);
};

const PO_HEADER_FILL = [180, 200, 240];
const PO_ITEM_ROWS = 10;
const DEFAULT_PO_TERMS = '1. Delivery 10 days from the date of Purchase Order.\n2. Transportation Extra As Actual.\n3. 10 Years Warranty';

const calcPoSubtotal = (data) => {
  const saved = parseFloat(data.subtotal);
  if (!Number.isNaN(saved) && saved >= 0 && data.subtotal != null) return saved;
  const materialQty = parseFloat(data.qty) || 0;
  return Object.keys(data.charges || {}).reduce((sum, key) => {
    if (data.charges[key]) {
      const rowQty = getPdfChargeLineQty(data, key, materialQty);
      const rate = parseFloat(data.rates?.[key] || 0);
      return sum + rowQty * rate;
    }
    return sum;
  }, 0);
};

const buildPoItemDescription = (data) => {
  const name = (data.productName || '').toUpperCase();
  const specs = (data.productDescription || '').trim();
  return specs ? `${name}\n${specs}` : name;
};

const buildPurchaseOrderPDF = (doc, data) => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const profile = getProfile(data);
  const gridMargin = { left: PDF_MARGIN, right: PDF_MARGIN };
  const gridStyles = {
    lineColor: [0, 0, 0],
    lineWidth: 0.5,
    textColor: 0,
    fontSize: 9,
    fontStyle: 'bold',
    cellPadding: 1.5
  };

  const headerEndY = drawPdfCompanyHeaderBoxed(doc, { profile, variant: 'po' });

  autoTable(doc, {
    startY: headerEndY,
    body: [[{ content: 'Purchase Order', styles: { halign: 'center', fontStyle: 'bold', fontSize: 16, fillColor: PO_HEADER_FILL } }]],
    theme: 'grid',
    styles: { ...gridStyles, cellPadding: 2 },
    margin: gridMargin
  });

  const docNo = data.poNo || 'N/A';
  const docDate = formatPdfDateDmy(data.date) || 'N/A';
  const refNo = data.partyDocNo || '';
  const refDate = formatPdfDateDmy(data.partyDocDate) || '';

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    body: [
      ['Purchase Order Number:', { content: docNo, styles: { fontStyle: 'bold' } }, 'Ref No.', { content: refNo, styles: { fontStyle: 'normal' } }],
      ['Purchase Order Date:', { content: docDate, styles: { fontStyle: 'bold' } }, 'Ref Date :', { content: refDate, styles: { fontStyle: 'normal' } }]
    ],
    theme: 'grid',
    styles: gridStyles,
    columnStyles: { 0: { cellWidth: 35 }, 1: { cellWidth: 56 }, 2: { cellWidth: 35 }, 3: { cellWidth: 56 } },
    margin: gridMargin
  });

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    body: [
      ['State : GUJARAT', 'Code', '24', { content: '', styles: { lineWidth: { top: 0, bottom: 0.5, left: 0.5, right: 0.5 } } }, { content: '', colSpan: 2, styles: { lineWidth: { top: 0, bottom: 0.5, left: 0, right: 0.5 } } }]
    ],
    theme: 'grid',
    styles: gridStyles,
    columnStyles: {
      0: { cellWidth: 60 }, 1: { cellWidth: 15 }, 2: { cellWidth: 16 },
      3: { cellWidth: 35 }, 4: { cellWidth: 28 }, 5: { cellWidth: 28 }
    },
    margin: gridMargin
  });

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    body: [[{ content: '', styles: { fillColor: PO_HEADER_FILL, minCellHeight: 6 } }]],
    theme: 'grid',
    styles: { lineColor: [0, 0, 0], lineWidth: 0.5 },
    margin: gridMargin
  });

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    body: [
      ['Name :', data.partyName || ''],
      ['Address :', data.address || data.billAddress || ''],
      ['State:', data.state || 'GUJARAT'],
      ['GSTIN:', data.gstin || data.gstinBill || ''],
      ['', `Mo: ${data.mobile || ''} E: ${data.email || ''}`]
    ],
    theme: 'grid',
    styles: { ...gridStyles, fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 45, halign: 'center' }, 1: { cellWidth: 'auto', fontStyle: 'normal' } },
    margin: gridMargin
  });

  const head = [
    [
      { content: 'S.\nNo.', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: PO_HEADER_FILL } },
      { content: 'Description', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: PO_HEADER_FILL } },
      { content: 'Qty\nKg', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: PO_HEADER_FILL } },
      { content: 'Rate', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: PO_HEADER_FILL } },
      { content: 'Amount', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: PO_HEADER_FILL } },
      { content: 'SGST', colSpan: 2, styles: { halign: 'center', fillColor: PO_HEADER_FILL } },
      { content: 'CGST', colSpan: 2, styles: { halign: 'center', fillColor: PO_HEADER_FILL } },
      { content: 'IGST', colSpan: 2, styles: { halign: 'center', fillColor: PO_HEADER_FILL } },
      { content: 'Total', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: PO_HEADER_FILL } }
    ],
    [
      { content: 'Rate', styles: { halign: 'center', fillColor: PO_HEADER_FILL } },
      { content: 'Amount', styles: { halign: 'center', fillColor: PO_HEADER_FILL } },
      { content: 'Rate', styles: { halign: 'center', fillColor: PO_HEADER_FILL } },
      { content: 'Amount', styles: { halign: 'center', fillColor: PO_HEADER_FILL } },
      { content: 'Rate', styles: { halign: 'center', fillColor: PO_HEADER_FILL } },
      { content: 'Amount', styles: { halign: 'center', fillColor: PO_HEADER_FILL } }
    ]
  ];

  const taxRate = parseFloat(data.taxRate) || 18;
  const cgstRate = taxRate / 2;
  const sgstRate = taxRate / 2;
  const igstRate = 0;
  const qty = parseFloat(data.qty) || 0;
  let subtotal = calcPoSubtotal(data);
  const discount = parseFloat(data.discount) || 0;
  subtotal = Math.max(0, subtotal - discount);
  const rate = qty > 0 ? subtotal / qty : (parseFloat(data.rate) || 0);

  const sgstAmt = subtotal * (sgstRate / 100);
  const cgstAmt = subtotal * (cgstRate / 100);
  const igstAmt = subtotal * (igstRate / 100);
  const rowTotal = subtotal + sgstAmt + cgstAmt + igstAmt;

  let itemsBody = [];
  if (data.productName) {
    itemsBody.push([
      1,
      buildPoItemDescription(data),
      qty || 0,
      formatMoney(rate),
      formatMoney(subtotal),
      sgstRate, formatMoney(sgstAmt),
      cgstRate, formatMoney(cgstAmt),
      igstRate, formatMoney(igstAmt),
      formatMoney(rowTotal)
    ]);
  }

  for (let i = itemsBody.length; i < PO_ITEM_ROWS; i++) {
    itemsBody.push(['', '', '', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00']);
  }

  itemsBody.push([
    { content: 'Total', colSpan: 2, styles: { halign: 'center', fontStyle: 'bold', fillColor: PO_HEADER_FILL } },
    qty || '',
    '',
    formatMoney(subtotal),
    '', formatMoney(sgstAmt),
    '', formatMoney(cgstAmt),
    '', formatMoney(igstAmt),
    formatMoney(rowTotal)
  ]);

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    head,
    body: itemsBody,
    theme: 'grid',
    styles: {
      lineColor: [0, 0, 0],
      lineWidth: 0.5,
      textColor: 0,
      fontSize: 8,
      cellPadding: 1.5,
      minCellHeight: 6,
      valign: 'top'
    },
    columnStyles: {
      0: { cellWidth: 8, halign: 'center' },
      1: { cellWidth: 'auto' },
      2: { cellWidth: 10, halign: 'center' },
      3: { cellWidth: 15, halign: 'right' },
      4: { cellWidth: 17, halign: 'right' },
      5: { cellWidth: 8, halign: 'right' },
      6: { cellWidth: 14, halign: 'right' },
      7: { cellWidth: 8, halign: 'right' },
      8: { cellWidth: 14, halign: 'right' },
      9: { cellWidth: 8, halign: 'right' },
      10: { cellWidth: 14, halign: 'right' },
      11: { cellWidth: 20, halign: 'right', fontStyle: 'bold' }
    },
    margin: gridMargin
  });

  const tableY = doc.lastAutoTable.finalY;
  const contentWidth = pageWidth - PDF_MARGIN * 2;
  const leftWidth = contentWidth * 0.58;
  const rightWidth = contentWidth * 0.42;

  const termsText = data.terms?.trim() && !['Standard PO Terms.', 'Standard PO Terms'].includes(data.terms.trim())
    ? data.terms
    : DEFAULT_PO_TERMS;

  autoTable(doc, {
    startY: tableY,
    tableWidth: leftWidth,
    margin: { left: PDF_MARGIN, right: 0 },
    body: [
      [{ content: 'Terms & Conditions:', styles: { fontStyle: 'bold', lineWidth: { top: 0.5, bottom: 0, left: 0.5, right: 0.5 } } }],
      [{ content: termsText, styles: { lineWidth: { top: 0, bottom: 0, left: 0.5, right: 0.5 }, minCellHeight: 52, valign: 'top', fontStyle: 'normal' } }],
      [{ content: 'this is system generated Purchase Order so no need to sign', styles: { fontStyle: 'bold', lineWidth: { top: 0, bottom: 0.5, left: 0.5, right: 0.5 } } }]
    ],
    theme: 'grid',
    styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 8, cellPadding: 2 }
  });
  const leftFooterY = doc.lastAutoTable.finalY;

  autoTable(doc, {
    startY: tableY,
    tableWidth: rightWidth,
    margin: { left: PDF_MARGIN + leftWidth, right: PDF_MARGIN },
    body: [
      ['Total Amount before Tax', { content: formatMoney(subtotal), styles: { halign: 'right', fontStyle: 'bold' } }],
      ['CGST', { content: formatMoney(cgstAmt), styles: { halign: 'right' } }],
      ['SGST', { content: formatMoney(sgstAmt), styles: { halign: 'right' } }],
      ['IGST', { content: formatMoney(igstAmt), styles: { halign: 'right' } }],
      ['Total Tax Amount', { content: formatMoney((cgstAmt + sgstAmt + igstAmt)), styles: { halign: 'right', fontStyle: 'bold' } }],
      [{ content: 'Total Amount after Tax', styles: { fontStyle: 'bold', fontSize: 10 } }, { content: formatMoney(rowTotal), styles: { halign: 'right', fontStyle: 'bold', fontSize: 10 } }],
      [{
        content: `Certified that the particulars given above are true and correct\n\nFor ${profile.companyName}\n\n\nAuthorised signatory`,
        colSpan: 2,
        styles: { halign: 'left', minCellHeight: 38, valign: 'top', fontStyle: 'normal' }
      }]
    ],
    theme: 'grid',
    styles: { lineColor: [0, 0, 0], lineWidth: { top: 0.5, bottom: 0.5, left: 0, right: 0.5 }, textColor: 0, fontSize: 9, cellPadding: 2 },
    columnStyles: { 0: { cellWidth: rightWidth * 0.65 }, 1: { cellWidth: rightWidth * 0.35 } }
  });
  const rightFooterY = doc.lastAutoTable.finalY;

  const sealY = Math.max(leftFooterY, rightFooterY) - 14;
  doc.setLineWidth(0.5);
  doc.rect(PDF_MARGIN + leftWidth * 0.3, sealY, 28, 14);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text('Seal', PDF_MARGIN + leftWidth * 0.3 + 14, sealY + 9, { align: 'center' });

  drawOuterPageBorder(doc);
};

const getPdfProductLines = (data) => {
  const materialQty = parseFloat(data.qty) || 0;
  if (data.productSummaries?.length) {
    const lines = data.productSummaries.map(p => ({
      name: p.prodName || '',
      qty: parseFloat(p.qty) || 0
    })).filter(p => p.name);
    const sum = lines.reduce((s, p) => s + (parseFloat(p.qty) || 0), 0);
    if (sum <= 0 && materialQty > 0 && lines.length === 1) {
      lines[0].qty = materialQty;
    }
    return lines;
  }
  if (data.productName?.includes(',')) {
    const names = data.productName.split(',').map((name) => name.trim()).filter(Boolean);
    return names.map((name) => ({
      name,
      qty: names.length === 1 ? materialQty : 0
    }));
  }
  if (data.productName) {
    return [{ name: data.productName, qty: materialQty }];
  }
  return [];
};

const PI_HEADER_FILL = [189, 215, 238];
const PI_EMPTY_ROWS = 3;
const PI_CHARGES_LIST = TI_CHARGES_LIST;

const buildPerformaInvoicePDF = (doc, data) => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const profile = getProfile(data);
  const gridMargin = { left: PDF_MARGIN, right: PDF_MARGIN };
  const gridStyles = {
    lineColor: [0, 0, 0],
    lineWidth: 0.5,
    textColor: 0,
    fontSize: 9,
    fontStyle: 'bold',
    cellPadding: 1.5
  };
  const fillStyle = { fillColor: PI_HEADER_FILL };

  const headerEndY = drawPdfCompanyHeaderBoxed(doc, { profile, variant: 'po' });

  autoTable(doc, {
    startY: headerEndY,
    body: [[{ content: 'Performa Invoice', styles: { halign: 'center', fontStyle: 'bold', fontSize: 20, ...fillStyle } }]],
    theme: 'grid',
    styles: { ...gridStyles, cellPadding: 3 },
    margin: gridMargin
  });

  const docNo = data.invoiceNo || 'N/A';
  const docDate = formatPdfDateSlash(data.date) || 'N/A';
  const dcNo = data.dcNo || '';
  const dcDate = formatPdfDateSlash(data.dcDate || data.date) || docDate;

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    body: [
      ['Proforma Invoice Number:', { content: docNo, styles: { fontStyle: 'bold' } }, 'Delivery Challan No.', { content: dcNo, styles: { fontStyle: 'normal' } }],
      ['Proforma Invoice Date:', { content: docDate, styles: { fontStyle: 'bold' } }, 'Date :', { content: dcDate, styles: { fontStyle: 'normal' } }],
      ['State : GUJARAT', 'Code', '24', '']
    ],
    theme: 'grid',
    styles: gridStyles,
    columnStyles: {
      0: { cellWidth: 35 }, 1: { cellWidth: 56 }, 2: { cellWidth: 35 }, 3: { cellWidth: 56 }
    },
    margin: gridMargin
  });

  const billState = data.billState || data.state || 'GUJARAT';
  const shipState = data.shipState || data.state || 'GUJARAT';
  const billCode = data.billStateCode || data.stateCode || '24';
  const shipCode = data.shipStateCode || data.stateCode || '24';

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    body: [
      [
        { content: 'Bill to Party', colSpan: 2, styles: { halign: 'center', ...fillStyle } },
        { content: 'Ship to Party', colSpan: 2, styles: { halign: 'center', ...fillStyle } }
      ],
      ['Name :', data.partyName || '', 'Name :', data.shipName || data.partyName || ''],
      ['Address :', data.billAddress || data.address || '', 'Address :', data.shipAddress || data.address || ''],
      ['', '', '', ''],
      ['', '', '', ''],
      [`State : ${billState}`, billCode, `State : ${shipState}`, shipCode],
      [`GSTIN : ${data.gstinBill || data.gstin || ''}`, '', `GSTIN : ${data.gstinShip || data.gstin || ''}`, '']
    ],
    theme: 'grid',
    styles: { ...gridStyles, fontStyle: 'normal', minCellHeight: 8 },
    columnStyles: {
      0: { cellWidth: 22, fontStyle: 'bold' },
      1: { cellWidth: 69 },
      2: { cellWidth: 22, fontStyle: 'bold' },
      3: { cellWidth: 69 }
    },
    margin: gridMargin
  });

  const head = [
    [
      { content: 'S.\nNo.', rowSpan: 2, styles: { halign: 'center', valign: 'middle', ...fillStyle } },
      { content: 'Description', rowSpan: 2, styles: { halign: 'center', valign: 'middle', ...fillStyle } },
      { content: 'Qty', rowSpan: 2, styles: { halign: 'center', valign: 'middle', ...fillStyle } },
      { content: 'Rate', rowSpan: 2, styles: { halign: 'center', valign: 'middle', ...fillStyle } },
      { content: 'Amount', rowSpan: 2, styles: { halign: 'center', valign: 'middle', ...fillStyle } },
      { content: 'SGST', colSpan: 2, styles: { halign: 'center', ...fillStyle } },
      { content: 'CGST', colSpan: 2, styles: { halign: 'center', ...fillStyle } },
      { content: 'IGST', colSpan: 2, styles: { halign: 'center', ...fillStyle } },
      { content: 'Total', rowSpan: 2, styles: { halign: 'center', valign: 'middle', ...fillStyle } }
    ],
    [
      { content: 'Rate', styles: { halign: 'center', ...fillStyle } },
      { content: 'Amount', styles: { halign: 'center', ...fillStyle } },
      { content: 'Rate', styles: { halign: 'center', ...fillStyle } },
      { content: 'Amount', styles: { halign: 'center', ...fillStyle } },
      { content: 'Rate', styles: { halign: 'center', ...fillStyle } },
      { content: 'Amount', styles: { halign: 'center', ...fillStyle } }
    ]
  ];

  const chargeAmounts = buildTiChargeAmounts(data);
  let itemsBody = [];
  let totalAmt = 0;
  let totalSgst = 0;
  let totalCgst = 0;
  let totalIgst = 0;
  let totalAll = 0;
  let totalQty = 0;

  PI_CHARGES_LIST.forEach((charge, idx) => {
    const line = chargeAmounts[charge.key] || { qty: 0, rate: 0, amt: 0 };
    const amt = line.amt || 0;
    const sgstRate = charge.sgst;
    const cgstRate = charge.cgst;
    const igstRate = 0;
    const sgstAmt = amt * (sgstRate / 100);
    const cgstAmt = amt * (cgstRate / 100);
    const igstAmt = 0;
    const rowTotal = amt + sgstAmt + cgstAmt + igstAmt;
    const qtyDisplay = line.qty
      ? formatQty(line.qty)
      : 0;
    const rateDisplay = line.rate ? formatMoney(line.rate) : '';

    itemsBody.push([
      idx + 1,
      charge.label,
      qtyDisplay,
      rateDisplay,
      formatMoney(amt),
      sgstRate || '',
      formatMoney(sgstAmt),
      cgstRate || '',
      formatMoney(cgstAmt),
      igstRate || '',
      formatMoney(igstAmt),
      formatMoney(rowTotal)
    ]);
    totalAmt += amt;
    totalSgst += sgstAmt;
    totalCgst += cgstAmt;
    totalIgst += igstAmt;
    totalAll += rowTotal;
    if (line.qty) totalQty += line.qty;
  });

  const extraRows = [];
  if (data.customCharges?.length) {
    data.customCharges.forEach((cc) => {
      if (!cc.checked) return;
      const ccQty = parseFloat(cc.qty);
      const qtyVal = Number.isFinite(ccQty) ? ccQty : 0;
      const rate = parseFloat(cc.rate) || 0;
      const amt = qtyVal * rate;
      if (!String(cc.name || '').trim()) return;
      const gstPct = (parseFloat(data.taxRate) || 18) / 2;
      const sgstAmt = amt * (gstPct / 100);
      const cgstAmt = amt * (gstPct / 100);
      const rowTotal = amt + sgstAmt + cgstAmt;
      extraRows.push([
        extraRows.length + PI_CHARGES_LIST.length + 1,
        cc.name || '',
        qtyVal,
        formatMoney(rate),
        formatMoney(amt),
        gstPct,
        formatMoney(sgstAmt),
        gstPct,
        formatMoney(cgstAmt),
        '',
        '0.00',
        formatMoney(rowTotal)
      ]);
      totalAmt += amt;
      totalSgst += sgstAmt;
      totalCgst += cgstAmt;
      totalAll += rowTotal;
    });
  }

  for (let i = 0; i < PI_EMPTY_ROWS; i++) {
    if (extraRows[i]) {
      itemsBody.push(extraRows[i]);
    } else {
      itemsBody.push(['', '', '', '', '0.00', '', '0.00', '', '0.00', '', '0.00', '0.00']);
    }
  }
  extraRows.slice(PI_EMPTY_ROWS).forEach((row) => itemsBody.push(row));

  const discount = parseFloat(data.discount) || 0;
  if (discount > 0) {
    const grossAmt = totalAmt;
    totalAmt = Math.max(0, grossAmt - discount);
    const ratio = grossAmt > 0 ? totalAmt / grossAmt : 0;
    totalSgst *= ratio;
    totalCgst *= ratio;
    totalIgst *= ratio;
    totalAll = totalAmt + totalSgst + totalCgst + totalIgst;
  }

  itemsBody.push([
    { content: 'Total', colSpan: 2, styles: { halign: 'center', fontStyle: 'bold', ...fillStyle } },
    { content: totalQty || 0, styles: { halign: 'center', ...fillStyle } },
    { content: '', styles: fillStyle },
    { content: formatMoney(totalAmt), styles: { halign: 'right', fontStyle: 'bold', ...fillStyle } },
    { content: '', styles: fillStyle },
    { content: formatMoney(totalSgst), styles: { halign: 'right', ...fillStyle } },
    { content: '', styles: fillStyle },
    { content: formatMoney(totalCgst), styles: { halign: 'right', ...fillStyle } },
    { content: '', styles: fillStyle },
    { content: formatMoney(totalIgst), styles: { halign: 'right', ...fillStyle } },
    { content: formatMoney(totalAll), styles: { halign: 'right', fontStyle: 'bold', ...fillStyle } }
  ]);

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    head,
    body: itemsBody,
    theme: 'grid',
    styles: {
      lineColor: [0, 0, 0],
      lineWidth: 0.5,
      textColor: 0,
      fontSize: 8,
      cellPadding: 1.5,
      minCellHeight: 6,
      valign: 'top'
    },
    columnStyles: {
      0: { cellWidth: 8, halign: 'center' },
      1: { cellWidth: 'auto', halign: 'left' },
      2: { cellWidth: 10, halign: 'center' },
      3: { cellWidth: 15, halign: 'center' },
      4: { cellWidth: 17, halign: 'right' },
      5: { cellWidth: 8, halign: 'center' },
      6: { cellWidth: 14, halign: 'right' },
      7: { cellWidth: 8, halign: 'center' },
      8: { cellWidth: 14, halign: 'right' },
      9: { cellWidth: 8, halign: 'center' },
      10: { cellWidth: 14, halign: 'right' },
      11: { cellWidth: 20, halign: 'right', fontStyle: 'bold' }
    },
    margin: gridMargin
  });

  const tableY = doc.lastAutoTable.finalY;
  const contentWidth = pageWidth - PDF_MARGIN * 2;
  const leftWidth = contentWidth * 0.5;
  const rightWidth = contentWidth * 0.5;
  const bankGrid = { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 8, cellPadding: 2 };

  autoTable(doc, {
    startY: tableY,
    tableWidth: leftWidth,
    margin: { left: PDF_MARGIN, right: 0 },
    body: [
      [{
        content: `OUR BANK DETAILS\n\n${formatBankDetailsText(profile)}`,
        styles: { minCellHeight: 52, fontStyle: 'normal', valign: 'top', lineWidth: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 } }
      }]
    ],
    theme: 'grid',
    styles: bankGrid
  });
  const bankY = doc.lastAutoTable.finalY;

  autoTable(doc, {
    startY: tableY,
    tableWidth: rightWidth,
    margin: { left: PDF_MARGIN + leftWidth, right: PDF_MARGIN },
    body: [
      ['Total Amount before Tax', { content: formatMoney(totalAmt), styles: { halign: 'right', fontStyle: 'bold' } }],
      ['CGST', { content: formatMoney(totalCgst), styles: { halign: 'right' } }],
      ['SGST', { content: formatMoney(totalSgst), styles: { halign: 'right' } }],
      ['IGST', { content: formatMoney(totalIgst), styles: { halign: 'right' } }],
      ['Total Tax Amount', { content: formatMoney((totalCgst + totalSgst + totalIgst)), styles: { halign: 'right', fontStyle: 'bold' } }],
      [
        { content: 'Total Amount after Tax', styles: { fontStyle: 'bold', fontSize: 10, ...fillStyle } },
        { content: formatMoney(totalAll), styles: { halign: 'right', fontStyle: 'bold', fontSize: 10, ...fillStyle } }
      ]
    ],
    theme: 'grid',
    styles: { ...bankGrid, lineWidth: { top: 0.5, bottom: 0.5, left: 0, right: 0.5 }, fontSize: 9 },
    columnStyles: { 0: { cellWidth: rightWidth * 0.68 }, 1: { cellWidth: rightWidth * 0.32 } }
  });
  const totalsY = doc.lastAutoTable.finalY;
  const footerRow2Y = Math.max(bankY, totalsY);

  autoTable(doc, {
    startY: footerRow2Y,
    tableWidth: leftWidth,
    margin: { left: PDF_MARGIN, right: 0 },
    body: [[{
      content: 'NOTE:\n\nPACKING MATERIALS AND TRANSPORTATION\nCHARGES WILL BE CHARGE EXTRA AS ACTUAL\n\nTerms & conditions\n1) Subject to vadodara Jurisdiction.\n2) Payment 100% ADVANCE AGAINST Proforma Invoice',
      styles: { minCellHeight: 48, fontStyle: 'bold', valign: 'top', lineWidth: { top: 0, bottom: 0.5, left: 0.5, right: 0.5 }, fontSize: 8 }
    }]],
    theme: 'grid',
    styles: bankGrid
  });

  autoTable(doc, {
    startY: footerRow2Y,
    tableWidth: rightWidth,
    margin: { left: PDF_MARGIN + leftWidth, right: PDF_MARGIN },
    body: [
      [{
        content: 'Ceritified that the particulars given above are true and correct',
        colSpan: 2,
        styles: { halign: 'left', fontSize: 8, minCellHeight: 12, lineWidth: { top: 0, bottom: 0.5, left: 0, right: 0.5 } }
      }],
      [{
        content: `For ${profile.companyName}`,
        colSpan: 2,
        styles: { halign: 'center', fontStyle: 'bold', minCellHeight: 36, lineWidth: { top: 0, bottom: 0.5, left: 0, right: 0.5 } }
      }]
    ],
    theme: 'grid',
    styles: bankGrid,
    columnStyles: { 0: { cellWidth: rightWidth * 0.5 }, 1: { cellWidth: rightWidth * 0.5 } }
  });
  const signBlockY = doc.lastAutoTable.finalY;

  autoTable(doc, {
    startY: signBlockY,
    tableWidth: contentWidth,
    margin: gridMargin,
    body: [[
      { content: 'this is system generated Proforma Invoice so no need to sign', styles: { fontStyle: 'bold', fontSize: 8, cellWidth: leftWidth } },
      { content: 'Seal', styles: { halign: 'center', fontStyle: 'bold', minCellHeight: 14 } },
      { content: 'Authorised signatory', styles: { halign: 'center', fontStyle: 'bold', minCellHeight: 14 } }
    ]],
    theme: 'grid',
    styles: bankGrid,
    columnStyles: {
      0: { cellWidth: leftWidth },
      1: { cellWidth: contentWidth * 0.22 },
      2: { cellWidth: contentWidth - leftWidth - contentWidth * 0.22 }
    }
  });

  drawOuterPageBorder(doc);
};

const buildFormattedInvoice = (doc, docType, data) => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const isPI = docType === 'PI';
  const isPO = docType === 'PO';
  const profile = getProfile(data);
  
  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  if (!isPI && !isPO) {
    doc.text("Original\nDuplicate", pageWidth - 14, 12, { align: "right" });
  }

  drawPdfCompanyHeaderBoxed(doc, { profile });

  const titleText = isPO ? 'Purchase Order' : (isPI ? 'Performa Invoice' : 'Tax Invoice');
  const headerFill = (isPI || isPO) ? [180, 200, 240] : false;

  autoTable(doc, {
    startY: 45,
    body: [[{ content: titleText, styles: { halign: 'center', fontStyle: 'bold', fontSize: 16, fillColor: headerFill } }]],
    theme: 'grid',
    styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, cellPadding: 2 },
    margin: { left: 14, right: 14 }
  });
  
  const docNo = data.invoiceNo || data.poNo || 'N/A';
  const docDate = data.date || 'N/A';
  const refNo = data.partyDocNo || data.challanNo || '';
  const refDate = data.partyDocDate || '';

  if (isPI || isPO) {
    const noLabel = isPO ? 'Purchase Order Number:' : 'Proforma Invoice Number:';
    const dateLabel = isPO ? 'Purchase Order Date:' : 'Proforma Invoice Date:';
    const refLabel = isPO ? 'Ref No.' : 'Delivery Challan No.';
    const rDateLabel = isPO ? 'Ref Date :' : 'Date :';
    
    autoTable(doc, {
      startY: doc.lastAutoTable.finalY,
      body: [
        [noLabel, { content: docNo, styles: { fontStyle: 'bold' } }, refLabel, { content: isPO ? refNo : (data.dcNo || 'Verbal'), styles: { fontStyle: 'normal' } }],
        [dateLabel, { content: docDate, styles: { fontStyle: 'bold' } }, rDateLabel, { content: isPO ? refDate : (data.dcNo ? (data.dcDate || docDate) : ''), styles: { fontStyle: 'normal' } }]
      ],
      theme: 'grid',
      styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 9, fontStyle: 'bold', cellPadding: 1.5 },
      columnStyles: { 0: { cellWidth: 35 }, 1: { cellWidth: 56 }, 2: { cellWidth: 35 }, 3: { cellWidth: 56 } },
      margin: { left: 14, right: 14 }
    });

    autoTable(doc, {
      startY: doc.lastAutoTable.finalY,
      body: [
        ['State : GUJARAT', 'Code', '24', { content: '', styles: { lineWidth: { top: 0, bottom: 0.5, left: 0.5, right: 0.5 } } }, { content: '', colSpan: 2, styles: { lineWidth: { top: 0, bottom: 0.5, left: 0, right: 0.5 } } }]
      ],
      theme: 'grid',
      styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 9, fontStyle: 'bold', cellPadding: 1.5 },
      columnStyles: { 
        0: { cellWidth: 60 }, 1: { cellWidth: 15 }, 2: { cellWidth: 16 },
        3: { cellWidth: 35 }, 4: { cellWidth: 28 }, 5: { cellWidth: 28 } 
      },
      margin: { left: 14, right: 14 }
    });
  } else {
    autoTable(doc, {
      startY: doc.lastAutoTable.finalY,
      body: [
        ['Invoice No:', { content: docNo, styles: { fontStyle: 'bold' } }, 'Invoice Date:', { content: docDate, styles: { fontStyle: 'bold' } }],
        ['Delivery Challan No.', data.dcNo || '', 'Date :', data.dcDate || ''],
        [{ content: '', styles: { lineWidth: { top: 0, bottom: 0, left: 0.5, right: 0.5 } } }, { content: '', styles: { lineWidth: { top: 0, bottom: 0, left: 0, right: 0.5 } } }, 'Purchase Order Number/Challan No.', `${refNo}`]
      ],
      theme: 'grid',
      styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 9, fontStyle: 'bold', cellPadding: 1.5 },
      columnStyles: { 0: { cellWidth: 35 }, 1: { cellWidth: 56 }, 2: { cellWidth: 35 }, 3: { cellWidth: 56 } },
      margin: { left: 14, right: 14 }
    });

    autoTable(doc, {
      startY: doc.lastAutoTable.finalY,
      body: [
        ['State : GUJARAT', 'Code', '24', 'Date :', { content: refDate || '', colSpan: 2 }]
      ],
      theme: 'grid',
      styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 9, fontStyle: 'bold', cellPadding: 1.5 },
      columnStyles: { 
        0: { cellWidth: 60 }, 1: { cellWidth: 15 }, 2: { cellWidth: 16 },
        3: { cellWidth: 35 }, 4: { cellWidth: 28 }, 5: { cellWidth: 28 } 
      },
      margin: { left: 14, right: 14 }
    });
  }

  if (isPO) {
    autoTable(doc, {
      startY: doc.lastAutoTable.finalY,
      body: [[{ content: '', styles: { fillColor: headerFill, minCellHeight: 6 } }]],
      theme: 'grid',
      styles: { lineColor: [0, 0, 0], lineWidth: 0.5 },
      margin: { left: 14, right: 14 }
    });
    
    autoTable(doc, {
      startY: doc.lastAutoTable.finalY,
      body: [
        ['Name :', data.partyName || ''],
        ['Address :', data.address || data.billAddress || ''],
        ['State:', data.state || 'GUJARAT'],
        ['GSTIN:', data.gstin || ''],
        ['', `Mo: ${data.mobile || ''} E: ${data.email || ''}`]
      ],
      theme: 'grid',
      styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 9, cellPadding: 1.5, fontStyle: 'bold' },
      columnStyles: { 0: { cellWidth: 45, halign: 'center' }, 1: { cellWidth: 'auto', fontStyle: 'normal' } },
      margin: { left: 14, right: 14 }
    });
  } else {
    autoTable(doc, {
      startY: doc.lastAutoTable.finalY,
      body: [
        [{ content: 'Bill to Party', styles: { halign: 'center', fillColor: headerFill } }, { content: 'Ship to Party', styles: { halign: 'center', fillColor: headerFill } }]
      ],
      theme: 'grid',
      styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 9, fontStyle: 'bold', cellPadding: 1.5 },
      columnStyles: { 0: { cellWidth: 91 }, 1: { cellWidth: 91 } },
      margin: { left: 14, right: 14 }
    });
  }

  if (!isPO) {
    autoTable(doc, {
      startY: doc.lastAutoTable.finalY,
      body: [
        [`Name :          ${data.partyName || ''}`, `Name :          ${data.shipName || data.partyName || ''}`]
      ],
      theme: 'grid',
      styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 9, fontStyle: 'bold', cellPadding: 1.5 },
      columnStyles: { 0: { cellWidth: 91 }, 1: { cellWidth: 91 } },
      margin: { left: 14, right: 14 }
    });

    autoTable(doc, {
      startY: doc.lastAutoTable.finalY,
      body: [
        [`Address :\n${data.billAddress || data.address || ''}`, `Address :\n${data.shipAddress || data.address || ''}`]
      ],
      theme: 'grid',
      styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 9, fontStyle: 'normal', cellPadding: 1.5 },
      columnStyles: { 0: { cellWidth: 91 }, 1: { cellWidth: 91 } },
      margin: { left: 14, right: 14 }
    });

    autoTable(doc, {
      startY: doc.lastAutoTable.finalY,
      body: [
        ['State : GUJARAT', 'Code', '24', 'State : GUJARAT', 'Code', '24']
      ],
      theme: 'grid',
      styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 9, fontStyle: 'bold', cellPadding: 1.5 },
      columnStyles: { 
        0: { cellWidth: 60 }, 1: { cellWidth: 15 }, 2: { cellWidth: 16 },
        3: { cellWidth: 60 }, 4: { cellWidth: 15 }, 5: { cellWidth: 16 }
      },
      margin: { left: 14, right: 14 }
    });

    autoTable(doc, {
      startY: doc.lastAutoTable.finalY,
      body: [
        [`GSTIN : ${data.gstinBill || data.gstin || ''}`, `GSTIN : ${data.gstinShip || data.gstin || ''}`]
      ],
      theme: 'grid',
      styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 9, fontStyle: 'bold', cellPadding: 1.5 },
      columnStyles: { 0: { cellWidth: 91 }, 1: { cellWidth: 91 } },
      margin: { left: 14, right: 14 }
    });
  }

  const head = [
    [
      { content: 'S.\nNo.', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: headerFill } },
      { content: 'Description', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: headerFill } },
      { content: (isPO || isPI) ? 'Qty\nKg' : 'Qty', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: headerFill } },
      { content: 'Rate', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: headerFill } },
      { content: 'Amount', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: headerFill } },
      { content: 'SGST', colSpan: 2, styles: { halign: 'center', fillColor: headerFill } },
      { content: 'CGST', colSpan: 2, styles: { halign: 'center', fillColor: headerFill } },
      { content: 'IGST', colSpan: 2, styles: { halign: 'center', fillColor: headerFill } },
      { content: 'Total', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: headerFill } }
    ],
    [
      { content: 'Rate', styles: { halign: 'center', fillColor: headerFill } },
      { content: 'Amount', styles: { halign: 'center', fillColor: headerFill } },
      { content: 'Rate', styles: { halign: 'center', fillColor: headerFill } },
      { content: 'Amount', styles: { halign: 'center', fillColor: headerFill } },
      { content: 'Rate', styles: { halign: 'center', fillColor: headerFill } },
      { content: 'Amount', styles: { halign: 'center', fillColor: headerFill } }
    ]
  ];

  let itemsBody = [];
  let sno = 1;
  let totalAmt = 0, totalSgst = 0, totalCgst = 0, totalIgst = 0, totalAll = 0;
  
  const taxRate = parseFloat(data.taxRate) || 18;
  const cgstRate = taxRate / 2;
  const sgstRate = taxRate / 2;
  const igstRate = 0;
  let totalQty = 0;

  if (isPO && data.productName) {
      const qty = parseFloat(data.qty) || 0;
      const rate = parseFloat(data.rate) || 0;
      const amt = qty * rate > 0 ? (qty * rate) : (data.amount || 0);
      const isTaxable = amt > 0;
      
      const sgstAmt = isTaxable ? amt * (sgstRate / 100) : 0;
      const cgstAmt = isTaxable ? amt * (cgstRate / 100) : 0;
      const igstAmt = isTaxable ? amt * (igstRate / 100) : 0;
      const rowTotal = amt + sgstAmt + cgstAmt + igstAmt;

      itemsBody.push([
        sno++, data.productName, formatQty(qty), rate > 0 ? formatMoney(rate) : '0.00', formatMoney(amt),
        sgstRate, formatMoney(sgstAmt), cgstRate, formatMoney(cgstAmt), igstRate, formatMoney(igstAmt), formatMoney(rowTotal)
      ]);
      totalAmt += amt;
      totalSgst += sgstAmt;
      totalCgst += cgstAmt;
      totalIgst += igstAmt;
      totalAll += rowTotal;
      totalQty += qty;
  }

  if (data.customCharges && data.customCharges.length > 0) {
    data.customCharges.forEach(cc => {
       if (cc.checked) {
          const qty = parseFloat(cc.qty) || 0;
          const rate = parseFloat(cc.rate) || 0;
          const amt = qty * rate;
          const sgstAmt = amt * (sgstRate / 100);
          const cgstAmt = amt * (cgstRate / 100);
          const igstAmt = amt * (igstRate / 100);
          const rowTotal = amt + sgstAmt + cgstAmt + igstAmt;

          itemsBody.push([
            sno++, cc.name, formatQty(qty), formatMoney(rate), formatMoney(amt),
            sgstRate, formatMoney(sgstAmt), cgstRate, formatMoney(cgstAmt),
            igstRate, formatMoney(igstAmt), formatMoney(rowTotal)
          ]);
          if (cc.hsn) {
            itemsBody.push(['', `HSN CODE : ${cc.hsn}`, '', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00']);
          }
          totalAmt += amt;
          totalSgst += sgstAmt;
          totalCgst += cgstAmt;
          totalIgst += igstAmt;
          totalAll += rowTotal;
          totalQty += qty;
       }
    });
  }

  const chargesList = CANONICAL_CHARGES.map((charge) => ({
    key: charge.key,
    label: charge.name
  }));

  chargesList.forEach(c => {
     if (data.charges && data.charges[c.key]) {
        const isQty = ['cleaning', 'processing', 'sieving'].includes(c.key);
        const qty = isQty ? (parseFloat(data.qty) || 0) : (parseFloat(data.qtys?.[c.key]) || 0);
        const rate = parseFloat(data.rates?.[c.key] || 0);
        const amt = qty * rate;
        if (amt > 0 || rate > 0 || qty > 0) {
          const sgstAmt = amt * (sgstRate / 100);
          const cgstAmt = amt * (cgstRate / 100);
          const igstAmt = amt * (igstRate / 100);
          const rowTotal = amt + sgstAmt + cgstAmt + igstAmt;
          
          itemsBody.push([
            sno++, c.label, formatQty(qty), formatMoney(rate), formatMoney(amt),
            sgstRate, formatMoney(sgstAmt), cgstRate, formatMoney(cgstAmt),
            igstRate, formatMoney(igstAmt), formatMoney(rowTotal)
          ]);
          
          totalAmt += amt;
          totalSgst += sgstAmt;
          totalCgst += cgstAmt;
          totalIgst += igstAmt;
          totalAll += rowTotal;
          totalQty += qty;
        }
     }
  });

  const discount = parseFloat(data.discount) || 0;
  if (discount > 0) {
      itemsBody.push([ '', 'Discount', '', '', `-${formatMoney(discount)}`, '', '', '', '', '', '', `-${formatMoney(discount)}` ]);
      totalAmt -= discount;
      totalAll -= discount;
      totalSgst = totalAmt * (sgstRate / 100);
      totalCgst = totalAmt * (cgstRate / 100);
      totalIgst = totalAmt * (igstRate / 100);
      totalAll = totalAmt + totalSgst + totalCgst + totalIgst;
  }

  for(let i = itemsBody.length; i < 11; i++) {
      itemsBody.push(['', '', '', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00']);
  }

  itemsBody.push([
    { content: 'Total', colSpan: 2, styles: { halign: 'center', fontStyle: 'bold', fillColor: headerFill } },
    totalQty,
    '',
    formatMoney(totalAmt),
    '', formatMoney(totalSgst),
    '', formatMoney(totalCgst),
    '', formatMoney(totalIgst),
    formatMoney(totalAll)
  ]);

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    head: head,
    body: itemsBody,
    theme: 'grid',
    styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 8, cellPadding: 1.5, minCellHeight: 6, valign: 'top' },
    columnStyles: { 
      0: { cellWidth: 8, halign: 'center' },
      1: { cellWidth: 'auto' },
      2: { cellWidth: 10, halign: 'center' },
      3: { cellWidth: 15, halign: 'right' },
      4: { cellWidth: 17, halign: 'right' },
      5: { cellWidth: 8, halign: 'right' },
      6: { cellWidth: 14, halign: 'right' },
      7: { cellWidth: 8, halign: 'right' },
      8: { cellWidth: 14, halign: 'right' },
      9: { cellWidth: 8, halign: 'right' },
      10: { cellWidth: 14, halign: 'right' },
      11: { cellWidth: 20, halign: 'right', fontStyle: 'bold' }
    },
    margin: { left: 14, right: 14 }
  });

  const tableY = doc.lastAutoTable.finalY;
  const leftWidth = (pageWidth - 28) * 0.58;
  const rightWidth = (pageWidth - 28) * 0.42;

  let leftBody = [];
  if (isPI) {
    leftBody = [
      [{ content: 'OUR BANK DETAILS', styles: { fontStyle: 'bold', lineWidth: { top: 0.5, bottom: 0, left: 0.5, right: 0.5 } } }],
      [{ content: formatBankDetailsText(profile), styles: { lineWidth: { top: 0, bottom: 0.5, left: 0.5, right: 0.5 }, minCellHeight: 25 } }],
      [{ content: 'NOTE:\nPACKING MATERIALS AND TRANSPORTATION\nCHARGES WILL BE CHAGRE EXTRA AS ACTUAL', styles: { fontStyle: 'bold', minCellHeight: 15 } }],
      [{ content: 'Terms & conditions\n1) Subject to vadodara Juridiction.\n2) Payment 100% ADVANCE AGAINST Proforma Invoice\nthis is system generated Proforma Invoice so no need to sign', styles: { fontStyle: 'bold', minCellHeight: 20 } }]
    ];
  } else if (isPO) {
    leftBody = [
      [{ content: 'Terms & Conditions:', styles: { fontStyle: 'bold', lineWidth: { top: 0.5, bottom: 0, left: 0.5, right: 0.5 } } }],
      [{ content: `${data.terms || '1. Delivery 10 days from the date of Purchase Order.\n2. Transportation Extra As Actual.\n3. 10 Years Warranty'}`, styles: { lineWidth: { top: 0, bottom: 0, left: 0.5, right: 0.5 }, minCellHeight: 52, valign: 'top' } }],
      [{ content: 'this is system generated Purchase Order so no need to sign', styles: { fontStyle: 'bold', lineWidth: { top: 0, bottom: 0.5, left: 0.5, right: 0.5 } } }]
    ];
  } else {
    leftBody = [
      [{ content: 'OUR BANK DETAILS', styles: { fontStyle: 'bold', lineWidth: { top: 0.5, bottom: 0, left: 0.5, right: 0.5 } } }],
      [{ content: formatBankDetailsText(profile), styles: { lineWidth: { top: 0, bottom: 0.5, left: 0.5, right: 0.5 }, minCellHeight: 25 } }],
      [{ content: 'Terms & conditions\n1) Subject to vadodara Jurisdiction.\n2) Payment Term as per our agree terms.\n3) Interest will charged @ 24% per annum if\namount remaining unpaid from due date.', styles: { minCellHeight: 35 } }]
    ];
  }

  autoTable(doc, {
    startY: tableY,
    tableWidth: leftWidth,
    margin: { left: 14, right: 0 },
    body: leftBody,
    theme: 'grid',
    styles: { lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0, fontSize: 8, cellPadding: 2 }
  });

  const summaryBody = [
    ['Total Amount before Tax', { content: formatMoney(totalAmt), styles: { halign: 'right', fontStyle: 'bold' } }],
    ['CGST', { content: formatMoney(totalCgst), styles: { halign: 'right' } }],
    ['SGST', { content: formatMoney(totalSgst), styles: { halign: 'right' } }],
    ['IGST', { content: formatMoney(totalIgst), styles: { halign: 'right' } }],
    ['Total Tax Amount', { content: formatMoney((totalCgst + totalSgst + totalIgst)), styles: { halign: 'right', fontStyle: 'bold' } }],
    [{ content: 'Total Amount after Tax', styles: { fontStyle: 'bold', fontSize: 10 } }, { content: formatMoney(totalAll), styles: { halign: 'right', fontStyle: 'bold', fontSize: 10 } }],
    [{ content: `Certified that the particulars given above are true and correct\n\n                       For ${profile.companyName}\n\n\n\n\nSeal                                 Authorised signatory`, colSpan: 2, styles: { halign: 'left', minCellHeight: 38 } }]
  ];

  autoTable(doc, {
    startY: tableY,
    tableWidth: rightWidth,
    margin: { left: 14 + leftWidth, right: 14 },
    body: summaryBody,
    theme: 'grid',
    styles: { lineColor: [0, 0, 0], lineWidth: { top: 0.5, bottom: 0.5, left: 0, right: 0.5 }, textColor: 0, fontSize: 9, cellPadding: 2 },
    columnStyles: { 0: { cellWidth: rightWidth * 0.65 }, 1: { cellWidth: rightWidth * 0.35 } }
  });
};

const buildPDF = (docType, data) => {
  const doc = new jsPDF();
  let docNo = data.invoiceNo || data.bprNo || data.plNo || data.dcNo || data.psdNo || data.receiptNo || data.noteNo || 'N/A';
  
  if (docType === 'TI') {
    docNo = data.invoiceNo || 'N/A';
  } else if (docType === 'PO') {
    buildPurchaseOrderPDF(doc, data);
    docNo = data.poNo || 'N/A';
  } else if (docType === 'PI') {
    buildPerformaInvoicePDF(doc, data);
    docNo = data.invoiceNo || 'N/A';
  } else if (docType === 'BPR') {
    buildBPR(doc, data);
    docNo = data.bprNo || 'N/A';
  } else {
    buildOldLogic(doc, docType, data);
  }

  return { doc, docNo };
};

// Paste back the old logic for remaining doc types
const buildOldLogic = (doc, docType, data) => {
  const profile = getProfile(data);
  doc.setTextColor(0, 0, 0);
  drawCompanyLogo(doc, 15, 8, profile);
  doc.setFontSize(16);
  doc.setFont("helvetica", "bold");
  doc.text(profile.companyName, 50, 18);

  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  formatCompanyAddressLines(profile).forEach((line, i) => {
    doc.text(line, 50, 24 + i * 5);
  });
  const contact = getContactLine(profile);
  if (contact) doc.text(contact, 50, 24 + formatCompanyAddressLines(profile).length * 5);
  if (profile.gstNumber) {
    doc.setFont("helvetica", "bold");
    doc.text(`GSTIN: ${profile.gstNumber}`, 50, 34 + formatCompanyAddressLines(profile).length * 5);
  }

  let yPos = 55;
  doc.setFontSize(14);
  doc.text(docType === 'DC' ? 'Delivery Challan' : docType === 'PSD' ? 'PSD & TD Report' : docType, 15, yPos);
  yPos += 15;

  if (docType === 'PL' && data.batches) {
    const parseWt = (v) => (v === '' || v === undefined || v === null ? 0 : parseFloat(v) || 0);
    const groups = {};
    const groupOrder = [];
    data.batches.filter((b) => !isLinerPackingRow(b)).forEach((b) => {
      const key = b.batchNo || 'Unknown';
      if (!groups[key]) {
        groups[key] = { gross: 0, tare: 0, net: 0, drums: 0 };
        groupOrder.push(key);
      }
      const net = b.net !== '' && b.net !== undefined ? parseWt(b.net) : Math.max(0, parseWt(b.gross) - parseWt(b.tare));
      groups[key].gross += parseWt(b.gross);
      groups[key].tare += parseWt(b.tare);
      groups[key].net += net;
      groups[key].drums += 1;
    });

    const plBody = [];
    let sr = 1;
    let grandGross = 0, grandTare = 0, grandNet = 0;

    groupOrder.forEach((key) => {
      data.batches.filter(b => !isLinerPackingRow(b) && (b.batchNo || 'Unknown') === key).forEach((b) => {
        const net = b.net !== '' && b.net !== undefined ? parseWt(b.net) : Math.max(0, parseWt(b.gross) - parseWt(b.tare));
        plBody.push([sr++, b.batchNo, b.drumNo, b.gross !== '' && b.gross !== undefined ? `${formatQty(b.gross)} Kg` : '', b.tare !== '' && b.tare !== undefined ? `${formatQty(b.tare)} Kg` : '', net > 0 ? `${formatQty(net)} Kg` : '']);
      });
      const g = groups[key];
      plBody.push([
        { content: `Batch ${key} Total (${g.drums} Drums)`, colSpan: 3, styles: { fontStyle: 'bold', fillColor: [230, 245, 235] } },
        { content: g.gross > 0 ? `${formatQty(g.gross)} Kg` : '', styles: { fontStyle: 'bold' } },
        { content: g.tare > 0 ? `${formatQty(g.tare)} Kg` : '', styles: { fontStyle: 'bold' } },
        { content: g.net > 0 ? `${formatQty(g.net)} Kg` : '', styles: { fontStyle: 'bold' } }
      ]);
      grandGross += g.gross;
      grandTare += g.tare;
      grandNet += g.net;
    });

    plBody.push([
      { content: `ALL BATCHES GRAND TOTAL (${data.batches.length} Drums)`, colSpan: 3, styles: { fontStyle: 'bold', fillColor: [200, 220, 250] } },
      { content: grandGross > 0 ? `${formatQty(grandGross)} Kg` : '', styles: { fontStyle: 'bold' } },
      { content: grandTare > 0 ? `${formatQty(grandTare)} Kg` : '', styles: { fontStyle: 'bold' } },
      { content: grandNet > 0 ? `${formatQty(grandNet)} Kg` : '', styles: { fontStyle: 'bold' } }
    ]);

    autoTable(doc, {
      startY: yPos,
      head: [["Sr No", "Batch No", "Drum No", "Gross Weight", "Tare Weight", "Net Weight"]],
      body: plBody,
      theme: 'grid',
      styles: { fontSize: 10, cellPadding: 3 }
    });
  } else if (docType === 'PSD') {
    const purple = [61, 43, 125];
    const headStyles = { fillColor: purple, textColor: 255, fontStyle: 'bold', fontSize: 8, halign: 'center' };
    const reports = (data.reports && data.reports.length ? data.reports : [{
      batchNo: data.batchNo || '', method: data.method || '', requirement: data.requirement || '', result: data.result || '', fileName: data.fileName || ''
    }]).map(normalizePsdReport);

    autoTable(doc, {
      startY: yPos,
      body: [
        ['PSD Document No', data.psdNo || ''],
        ['PSD Date', data.date || ''],
        ['Customer / Party', data.partyName || ''],
        ['Product Name', data.productName || ''],
        ['Notes', data.notes || '']
      ],
      theme: 'grid',
      styles: { fontSize: 9, cellPadding: 2 },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 42, textColor: purple } }
    });

    reports.forEach((report, index) => {
      const startY = (doc.lastAutoTable?.finalY || yPos) + 8;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(purple[0], purple[1], purple[2]);
      doc.text(`Report ${index + 1} — Batch ${report.batchNo || '—'}`, 15, startY);
      doc.setTextColor(0, 0, 0);
      autoTable(doc, {
        startY: startY + 3,
        head: [['Batch No', 'Method', 'PSD Requirement', 'PSD Result', 'File']],
        body: [[report.batchNo || '', report.method || '', report.requirement || '', report.result || '', report.fileName || '']],
        theme: 'grid',
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles
      });
      const tdStart = (doc.lastAutoTable?.finalY || startY) + 6;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(purple[0], purple[1], purple[2]);
      doc.text('TD Analysis Details', 15, tdStart);
      doc.setTextColor(0, 0, 0);
      autoTable(doc, {
        startY: tdStart + 3,
        head: [['Parameter', ...TD_COLUMNS.map((col) => col.label)]],
        body: TD_PARAMETERS.map((row) => [
          row.label,
          ...TD_COLUMNS.map((col) => report.tdAnalysis?.[row.key]?.[col.key] || '')
        ]),
        theme: 'grid',
        styles: { fontSize: 8, cellPadding: 2, halign: 'center' },
        headStyles,
        columnStyles: { 0: { halign: 'left', fontStyle: 'bold' } }
      });
    });
  } else if (docType === 'DC') {
    const dcBody = [
      ["Party Name", data.partyName || 'N/A'],
      ["Ship To Address", data.shipAddress || 'N/A']
    ];
    if (data.productSummaries?.length > 1) {
      data.productSummaries.forEach((p) => {
        dcBody.push([`Material — ${p.prodName}`, `${formatQty(p.qty)} Kg (${p.drums || 0} Drums)`]);
      });
      dcBody.push(["Total Quantity", `${formatQty(data.qty)} Kg (${data.totalDrums} Drums)`]);
    } else {
      dcBody.push(["Dispatched Material", data.productName || 'N/A']);
      dcBody.push(["Quantity Sent", `${formatQty(data.qty)} Kg (${data.totalDrums} Drums)`]);
    }
    dcBody.push(["Value of Goods (₹)", formatMoney(data.value || 0, { grouped: true })]);
    dcBody.push(["Vehicle Number", data.vehicleNo || 'N/A']);
    autoTable(doc, {
      startY: yPos,
      body: dcBody,
      theme: 'grid',
      styles: { fontSize: 10, cellPadding: 3 }
    });
  }
};

export const exportToPDF = (docType, data, options = {}) => {
  const enriched = { ...data, companyProfile: data?.companyProfile || getStoredCompanyProfile() };
  const htmlTypes = ['TI', 'PI', 'PO', 'DN', 'CN', 'DC', 'BPR', 'PL', 'PSD', 'QUOTATION'];
  const upperType = String(docType || '').toUpperCase();
  if (htmlTypes.includes(upperType)) {
    runHtmlPdf(upperType, enriched, 'save', options).catch((err) => {
      console.error(`${upperType} PDF export failed:`, err);
      alert(`PDF download failed: ${err?.message || err}`);
    });
    return;
  }
  const { doc, docNo } = buildPDF(docType, enriched);
  doc.save(buildPdfDownloadFileName({ docType, docNo, data: enriched }));
};

export const viewPDF = (docType, data, options = {}) => {
  const enriched = { ...data, companyProfile: data?.companyProfile || getStoredCompanyProfile() };
  const htmlTypes = ['TI', 'PI', 'PO', 'DN', 'CN', 'DC', 'BPR', 'PL', 'PSD', 'QUOTATION'];
  const upperType = String(docType || '').toUpperCase();
  if (htmlTypes.includes(upperType)) {
    runHtmlPdf(upperType, enriched, 'view', options).catch((err) => {
      console.error(`${upperType} PDF view failed:`, err);
      alert(`PDF preview failed: ${err?.message || err}`);
    });
    return;
  }
  const { doc, docNo } = buildPDF(docType, enriched);
  const url = doc.output('bloburl');
  const win = window.open(url, '_blank');
  if (win) {
    win.document.title = buildPdfDownloadFileName({ docType, docNo, data: enriched }).replace(/\.pdf$/i, '');
  }
};

export const downloadPDF = (docType, data, options = {}) => {
  exportToPDF(docType, data, options);
};

export const downloadAllDocs = async (transactionId, data) => {
  const printPrefs = await promptPrintPrefs({ mode: 'save', docType: 'BPR' });
  if (!printPrefs) return;
  const opts = { printPrefs, skipPrintPrefs: true };
  exportToPDF('Material Receipt', { ...data, receiptNo: data.receiptNo || 'N/A' }, opts);
  setTimeout(() => {
    if (data.bprNo && data.bprNo !== '-') exportToPDF('BPR', { ...data, bprNo: data.bprNo }, opts);
  }, 500);
  setTimeout(() => {
    if (data.plNo && data.plNo !== '-') exportToPDF('PL', { ...data, plNo: data.plNo }, opts);
  }, 1000);
  setTimeout(() => {
    if (data.invNo && data.invNo !== '-') exportToPDF('TI', { ...data, invoiceNo: data.invNo }, opts);
  }, 1500);
};

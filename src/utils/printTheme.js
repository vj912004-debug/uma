/** Shared purple print theme for TI / PI / DC / DN / CN / BPR HTML PDFs. */

import { applyPrintPrefsToHtml, getStoredPrintPrefs, PRINT_ROOT_CLASS, getPrintDensity, getPrintMinFitScale, normalizePrintPrefs } from './printPrefs';
import { partyAddressHtml } from './taxInvoiceLayout';
import { DEFAULT_PRINT_LOGO_SRC } from './defaultPrintLogo';
import { getBankDetailRows, getPrintSignatureSrc, getStoredCompanyProfile } from './companyProfile';
import { buildPdfDownloadFileName } from './pdfFileName';
import { formatMoney, formatQty } from './numberFormat';
import { extractEditableBlocks } from './printSheetBlocks';

export { applyPrintPrefsToHtml } from './printPrefs';
export { DEFAULT_PRINT_LOGO_SRC } from './defaultPrintLogo';

export const PRINT_PAGE_W = 794;

export const escHtml = (v) => String(v ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

export const fmtMoney = (n) => formatMoney(n);

/** Empty / invalid qty → 0. Zero is kept as 0 (never coerced to 1). */
export const parseQty = (n) => {
  if (n === '' || n == null) return 0;
  const v = parseFloat(n);
  return Number.isFinite(v) ? v : 0;
};

/** Empty or untyped qty prints blank. A typed quantity always shows 3 decimal places. */
export const fmtQty = (n) => formatQty(n, { blankZero: true });

const BLANK_PRINT_RE = /^(n\/?a|-|—|–|none|null|undefined)$/i;
const GST_STATE_NAMES = {
  '24': 'GUJARAT',
  '27': 'MAHARASHTRA',
  '07': 'DELHI',
  '33': 'TAMIL NADU',
  '29': 'KARNATAKA',
  '36': 'TELANGANA',
  '37': 'ANDHRA PRADESH',
  '08': 'RAJASTHAN',
  '09': 'UTTAR PRADESH',
  '23': 'MADHYA PRADESH',
  '06': 'HARYANA',
  '03': 'PUNJAB'
};

const firstPrintText = (...vals) => {
  for (const v of vals) {
    if (v == null || v === false) continue;
    const s = Array.isArray(v)
      ? v.filter((x) => x != null && String(x).trim()).join('\n').trim()
      : String(v).trim();
    if (!s || BLANK_PRINT_RE.test(s)) continue;
    return s;
  }
  return '';
};

const normGstin = (s) => String(s || '').replace(/[\s-]/g, '').toUpperCase();
const normPartyName = (s) => String(s || '')
  .toLowerCase()
  .replace(/[.,'"()]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

const docHasAddress = (d) => Boolean(firstPrintText(
  d?.billAddress,
  d?.address,
  d?.shipAddress,
  d?.billingAddress,
  d?.partyAddress
));

export const loadUmaAppData = () => {
  try {
    const raw = localStorage.getItem('uma_erp_data');
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

/** Fill blank print addresses/GSTIN from Material Receipt or Parties master. */
export const fillPrintPartyFields = (data, appData = {}) => {
  if (!data) return data;
  const parties = appData.parties || [];
  const mrs = appData.materialReceipts || [];
  const extraDocs = [
    ...mrs,
    ...(appData.invoices || []),
    ...(appData.purchaseOrders || []),
    ...(appData.deliveryChallans || []),
    ...(appData.debitNotes || []),
    ...(appData.creditNotes || [])
  ];
  const partyName = data.partyName || data.customerName || data.shipName || '';
  const gstinHint = normGstin(data.gstinBill || data.gstin || data.gstinShip || '');

  const matchParty = (p) => {
    if (!p) return false;
    if (data.partyId && p.id === data.partyId) return true;
    if (partyName && normPartyName(p.name) === normPartyName(partyName)) return true;
    if (gstinHint && (
      normGstin(p.gstinBill) === gstinHint
      || normGstin(p.gstinShip) === gstinHint
      || normGstin(p.gstin) === gstinHint
    )) return true;
    return false;
  };

  let party = parties.find((p) => data.partyId && p.id === data.partyId)
    || parties.find((p) => partyName && normPartyName(p.name) === normPartyName(partyName))
    || parties.find((p) => gstinHint && (
      normGstin(p.gstinBill) === gstinHint
      || normGstin(p.gstinShip) === gstinHint
      || normGstin(p.gstin) === gstinHint
    ))
    || null;

  let mr = mrs.find((r) => data.receiptId && r.id === data.receiptId)
    || extraDocs.find((r) => data.receiptId && r.receiptId === data.receiptId && docHasAddress(r))
    || mrs.find((r) => partyName && normPartyName(r.partyName) === normPartyName(partyName) && docHasAddress(r))
    || extraDocs.find((r) => gstinHint && normGstin(r.gstinBill || r.gstin || r.gstinShip) === gstinHint && docHasAddress(r))
    || extraDocs.find((r) => partyName && normPartyName(r.partyName) === normPartyName(partyName) && docHasAddress(r))
    || mrs.find((r) => partyName && normPartyName(r.partyName) === normPartyName(partyName))
    || null;

  if (!party && mr) {
    party = parties.find((p) => p.id === mr.partyId)
      || parties.find((p) => matchParty(p) || normPartyName(p.name) === normPartyName(mr.partyName))
      || null;
  }

  const billAddress = firstPrintText(
    data.billAddress,
    data.address,
    data.billingAddress,
    data.partyAddress,
    mr?.billAddress,
    mr?.address,
    mr?.shipAddress,
    party?.billAddress,
    party?.address
  );
  const shipAddress = firstPrintText(
    data.shipAddress,
    data.shippingAddress,
    mr?.shipAddress,
    party?.shipAddress,
    billAddress
  );
  const gstinBill = firstPrintText(data.gstinBill, data.gstin, mr?.gstinBill, party?.gstinBill, party?.gstin);
  const gstinShip = firstPrintText(data.gstinShip, mr?.gstinShip, party?.gstinShip, gstinBill);
  const gstCode = /^\d{2}/.test(gstinBill) ? gstinBill.slice(0, 2) : '';
  const gstState = GST_STATE_NAMES[gstCode] || '';
  const billState = firstPrintText(data.billState, data.state, mr?.billState, party?.billState, party?.state, gstState);
  const shipState = firstPrintText(data.shipState, mr?.shipState, party?.shipState, data.billState, data.state, party?.state, gstState);
  const billStateCode = firstPrintText(data.billStateCode, data.stateCode, mr?.billStateCode, party?.billStateCode, party?.stateCode, gstCode);
  const shipStateCode = firstPrintText(data.shipStateCode, mr?.shipStateCode, party?.shipStateCode, data.billStateCode, data.stateCode, party?.stateCode, gstCode);

  return {
    ...data,
    billAddress,
    shipAddress,
    address: firstPrintText(data.address, billAddress),
    partyAddress: firstPrintText(data.partyAddress, billAddress),
    gstinBill,
    gstinShip,
    gstin: firstPrintText(data.gstin, gstinBill),
    state: firstPrintText(data.state, data.billState, party?.state, billState),
    stateCode: firstPrintText(data.stateCode, data.billStateCode, party?.stateCode, billStateCode),
    billState,
    shipState,
    billStateCode,
    shipStateCode
  };
};

/** Empty grid rows that stretch to fill leftover table height. */
export const buildFillerRowsHtml = (colCount, rowCount = 12) => {
  const cells = Array.from({ length: colCount }, () => '<td>&nbsp;</td>').join('');
  return Array.from({ length: rowCount }, () => `<tr class="filler-row">${cells}</tr>`).join('');
};

/** Add or remove blank item rows until the table fills leftover A4 space (keeps TOTAL at the bottom). */
const fillItemsBlankRowsToFit = (page, band, rowPx = 18) => {
  const doc = page.ownerDocument;
  if (!page || !band) return;
  const table = (band.querySelector && (
    band.querySelector('table.items') || band.querySelector('table.dt')
  )) || page.querySelector('table.items') || page.querySelector('table.dt');
  const tbody = table?.querySelector('tbody');
  if (!table || !tbody) return;

  const tfoot = table.querySelector('tfoot');
  const pinAnchor = tbody.querySelector(
    'tr.dc-pin-start, tr.bpr-pin-start, tr.dc-delivery-note, tr.dc-goods-value, tr.ti-note-row, tr.special-row, tr.summary-row'
  );
  const first = tbody.querySelector(
    'tr:not(.dc-delivery-note):not(.dc-goods-value):not(.dc-pin-gap):not(.ti-note-row):not(.special-row)'
  );
  let colCount = 0;
  if (first) {
    [...first.children].forEach((cell) => {
      colCount += Number(cell.colSpan) || 1;
    });
  }
  if (!colCount) colCount = 12;
  table.style.setProperty('height', 'auto', 'important');
  table.style.setProperty('max-height', 'none', 'important');
  table.style.setProperty('margin-bottom', '0', 'important');

  const blankRows = () => [
    ...tbody.querySelectorAll('tr.filler-row, tr.dc-pin-gap, tr.empty:not(.dc-delivery-note):not(.dc-goods-value)')
  ].filter((tr, idx, arr) => arr.indexOf(tr) === idx);

  const applyRowPx = (tr, px = rowPx) => {
    tr.style.setProperty('height', `${px}px`, 'important');
    tr.style.setProperty('min-height', `${px}px`, 'important');
    tr.style.setProperty('max-height', `${px}px`, 'important');
    [...tr.children].forEach((td) => {
      td.style.setProperty('height', `${px}px`, 'important');
      td.style.setProperty('min-height', `${px}px`, 'important');
      td.style.setProperty('max-height', `${px}px`, 'important');
      td.style.setProperty('padding-top', '0', 'important');
      td.style.setProperty('padding-bottom', '0', 'important');
      td.style.setProperty('line-height', `${px}px`, 'important');
      td.style.setProperty('font-size', '10px', 'important');
      td.style.setProperty('color', 'transparent', 'important');
      td.style.setProperty('-webkit-text-fill-color', 'transparent', 'important');
      td.style.setProperty('border', '1px solid var(--lav-border, #CFC4EA)', 'important');
      td.style.setProperty('vertical-align', 'middle', 'important');
      if (!td.innerHTML || !String(td.innerHTML).trim()) td.innerHTML = '&nbsp;';
    });
  };
  blankRows().forEach((tr) => applyRowPx(tr, rowPx));

  const insertFiller = (tr) => {
    if (pinAnchor && pinAnchor.parentNode === tbody) tbody.insertBefore(tr, pinAnchor);
    else tbody.appendChild(tr);
  };

  const leftover = () => {
    void page.offsetHeight;
    const bandH = Math.floor(band.clientHeight || 0);
    const tableH = Math.floor(table.offsetHeight || 0);
    if (bandH > 0) return bandH - tableH;
    const bandBox = band.getBoundingClientRect();
    const tableBox = table.getBoundingClientRect();
    const bandBottom = Math.floor(bandBox.bottom);
    const belowTable = bandBottom - Math.floor(tableBox.bottom);
    if (!tfoot) return belowTable;
    const tfootBox = tfoot.getBoundingClientRect();
    const lastBody = tbody.lastElementChild;
    const lastBodyBottom = lastBody
      ? Math.floor(lastBody.getBoundingClientRect().bottom)
      : Math.floor(tableBox.top);
    const belowFoot = bandBottom - Math.floor(tfootBox.bottom);
    const aboveFoot = Math.floor(tfootBox.top) - lastBodyBottom;
    return Math.max(belowTable, belowFoot, aboveFoot);
  };

  const lastFiller = () => {
    const fillers = tbody.querySelectorAll('tr.filler-row');
    return fillers.length ? fillers[fillers.length - 1] : null;
  };

  let guard = 0;
  while (leftover() < 0 && guard < 80) {
    const last = lastFiller();
    if (!last) break;
    last.remove();
    guard += 1;
  }
  guard = 0;
  while (leftover() >= rowPx && guard < 80) {
    const tr = doc.createElement('tr');
    tr.className = 'filler-row empty';
    for (let i = 0; i < colCount; i += 1) {
      const td = doc.createElement('td');
      td.innerHTML = '&nbsp;';
      tr.appendChild(td);
    }
    applyRowPx(tr, rowPx);
    insertFiller(tr);
    guard += 1;
  }
  if (leftover() < 0) {
    const last = lastFiller();
    if (last) last.remove();
  }

  // Same line spacing: distribute remaining leftover evenly; all blank rows identical height.
  const blanks = blankRows();
  if (blanks.length) {
    blanks.forEach((tr) => applyRowPx(tr, rowPx));
    void page.offsetHeight;
    const rem = Math.max(0, leftover());
    const each = Math.max(rowPx, rowPx + Math.floor(rem / blanks.length));
    blanks.forEach((tr) => applyRowPx(tr, each));
  }
};

/** Fill leftover A4 space with blank grid rows on BPR / quotation / other item tables. */
export const layoutFillOtherPrintPages = (doc, pageHeight) => {
  if (!doc) return;

  doc.querySelectorAll('.page-p2').forEach((page) => {
    const wrap = page.querySelector('.table-wrap');
    if (!wrap) return;
    page.style.setProperty('height', `${pageHeight}px`, 'important');
    page.style.setProperty('min-height', `${pageHeight}px`, 'important');
    wrap.style.setProperty('flex', '1 1 auto', 'important');
    wrap.style.setProperty('min-height', '0', 'important');
    wrap.style.setProperty('overflow', 'hidden', 'important');
    fillItemsBlankRowsToFit(page, wrap, 22);
  });

  doc.querySelectorAll('.sheet.pdf-page:not(.page2)').forEach((page) => {
    if (page.querySelector('.items-row') || page.classList.contains('pl-page')) return;
    // Quotation pages: never pad blank rows. Blank lines were filling the
    // commercial offer and pushing the notes off the page.
    if (page.querySelector('.quote-main-table, .terms-wrap, .features')) {
      page.querySelectorAll('tr.filler-row').forEach((tr) => tr.remove());
      page.querySelectorAll('table.dt').forEach((el) => {
        el.style.setProperty('height', 'auto', 'important');
        el.style.setProperty('flex', '0 0 auto', 'important');
        const headerRow = el.querySelector('thead tr');
        if (!headerRow) return;
        const qtyIndexes = [];
        [...headerRow.children].forEach((th, idx) => {
          const label = String(th.textContent || '').replace(/\s+/g, ' ').trim();
          if (/^qty$/i.test(label) || th.classList.contains('qty')) qtyIndexes.push(idx);
        });
        qtyIndexes.reverse().forEach((colIdx) => {
          el.querySelectorAll('tr').forEach((tr) => {
            const cell = tr.children[colIdx];
            if (cell) cell.remove();
          });
        });
      });
      const tablesBox = page.querySelector('.tables');
      if (tablesBox) tablesBox.style.setProperty('flex', '0 0 auto', 'important');
      return;
    }
    const lastTable = [...page.querySelectorAll('table.dt')].pop();
    if (!lastTable) return;
    const wrap = lastTable.parentElement;
    const tablesBox = page.querySelector('.tables');
    if (tablesBox) tablesBox.style.setProperty('flex', '1 1 auto', 'important');
    if (wrap) wrap.style.setProperty('flex', '1 1 auto', 'important');
    page.style.setProperty('height', `${pageHeight}px`, 'important');
    page.style.setProperty('min-height', `${pageHeight}px`, 'important');
    fillItemsBlankRowsToFit(page, wrap || lastTable, 16);
  });

};

/** Pages that pin Terms/Declaration/Signatory inside A4 without html2canvas flex clipping. */
export const FIT_FOOTER_PAGE_SEL = '.ti-page, .pi-page, .cn-page, .dn-page, .po-page, .pdf-page';

export const FIT_FOOTER_CSS = `
  .ti-page .content-wrapper,
  .pi-page .content-wrapper,
  .cn-page .content-wrapper,
  .dn-page .content-wrapper,
  .po-page .content-wrapper {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    border: 2px solid var(--purple);
    box-sizing: border-box;
  }
  .ti-page .inv-top,
  .pi-page .inv-top,
  .cn-page .inv-top,
  .dn-page .inv-top,
  .po-page .inv-top {
    flex: 0 0 auto;
    padding: 4px 10px 0;
  }
  .ti-page .items-row,
  .pi-page .items-row,
  .cn-page .items-row,
  .dn-page .items-row,
  .po-page .items-row {
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
    padding: 0 10px 4px;
  }
  .ti-page .inv-bot,
  .pi-page .inv-bot,
  .cn-page .inv-bot,
  .dn-page .inv-bot,
  .po-page .inv-bot {
    flex: 0 0 auto;
    padding: 8px 10px 0;
  }
  .ti-page .table-container,
  .pi-page .table-container,
  .cn-page .table-container,
  .dn-page .table-container,
  .po-page .table-container,
  .ti-page table.items,
  .pi-page table.items,
  .cn-page table.items,
  .dn-page table.items,
  .po-page table.items { height: auto; max-height: 100%; }
  table.footer3 {
    width: 100%;
    border-collapse: separate;
    border-spacing: 10px 0;
    margin: 6px 0 0;
    table-layout: fixed;
  }
  table.footer3 td.f3col {
    width: 33.33%;
    height: 128px;
    border: 1px solid var(--lav-border);
    vertical-align: top;
    padding: 0;
  }
  .pi-page table.footer3.has-notes td.f3col {
    width: 25%;
  }
  table.footer3 .f3-body {
    display: block;
    height: auto;
    min-height: 0;
    padding: 8px 10px;
  }
  table.footer3 .sig-body {
    display: block;
    height: auto;
    min-height: 0;
    padding-top: 8px;
  }
  table.footer3 .sig-space {
    display: block;
    height: 88px;
    min-height: 88px;
    max-height: 88px;
  }
`;

export const layoutFitFooterPages = (doc, pageHeight) => {
  if (!doc) return;
  doc.querySelectorAll(FIT_FOOTER_PAGE_SEL).forEach((page) => {
    if (page.classList.contains('pl-page')) return;
    const wrap = page.querySelector('.content-wrapper') || page;
    const topRow = page.querySelector('.inv-top, .dc-top');
    const itemsRow = page.querySelector('.items-row');
    const botRow = page.querySelector('.inv-bot, .dc-bot');
    if (!itemsRow || !botRow) return;

    page.style.setProperty('overflow', 'visible', 'important');
    wrap.style.setProperty('display', 'flex', 'important');
    wrap.style.setProperty('flex-direction', 'column', 'important');
    wrap.style.setProperty('height', 'auto', 'important');
    wrap.style.setProperty('max-height', 'none', 'important');

    itemsRow.style.setProperty('height', 'auto', 'important');
    itemsRow.style.setProperty('max-height', 'none', 'important');
    itemsRow.style.setProperty('flex', '0 0 auto', 'important');
    itemsRow.style.setProperty('overflow', 'visible', 'important');
    botRow.style.setProperty('height', 'auto', 'important');
    botRow.style.setProperty('max-height', 'none', 'important');
    botRow.style.setProperty('flex', '0 0 auto', 'important');
    botRow.style.setProperty('overflow', 'visible', 'important');
    page.querySelectorAll('.table-container, table.items').forEach((el) => {
      el.style.setProperty('height', 'auto', 'important');
      el.style.setProperty('max-height', 'none', 'important');
    });
    const isCnDn = page.classList.contains('cn-page') || page.classList.contains('dn-page');
    const isTiPi = page.classList.contains('ti-page') || page.classList.contains('pi-page');
    page.querySelectorAll('tr.filler-row, tr.dc-pin-gap, tr.empty').forEach((tr) => {
      if (tr.classList.contains('dc-delivery-note') || tr.classList.contains('dc-goods-value')) return;
      if (isCnDn) {
        tr.style.height = '1%';
        [...tr.children].forEach((td) => {
          td.style.height = 'auto';
          td.style.minHeight = '8px';
          td.style.maxHeight = 'none';
        });
      } else {
        const rowPx = isTiPi ? '18px' : '22px';
        tr.style.height = rowPx;
        [...tr.children].forEach((td) => {
          td.style.height = rowPx;
          td.style.minHeight = rowPx;
          td.style.maxHeight = rowPx;
          td.style.paddingTop = '0';
          td.style.paddingBottom = '0';
          td.style.lineHeight = '0';
          td.style.fontSize = '0';
        });
      }
    });
    page.querySelectorAll('table.items tbody tr:not(.filler-row) td').forEach((td) => {
      td.style.height = 'auto';
      td.style.minHeight = '22px';
      td.style.maxHeight = 'none';
      td.style.overflow = 'visible';
    });
    page.querySelectorAll('table.items tbody td.left').forEach((td) => {
      td.style.whiteSpace = 'normal';
      td.style.overflowWrap = 'break-word';
      td.style.wordBreak = 'break-word';
    });

    void page.offsetHeight;

    const topH = topRow ? Math.ceil(topRow.offsetHeight) : 0;
    let botH = Math.ceil(Math.max(botRow.offsetHeight, botRow.scrollHeight, 0));
    if (isCnDn) botH = Math.max(botH, 360);
    else if (botH < 80) botH = 320;
    const itemsH = Math.max(80, pageHeight - topH - botH - 4);

    wrap.style.setProperty('height', `${pageHeight}px`, 'important');
    wrap.style.setProperty('max-height', `${pageHeight}px`, 'important');
    wrap.style.setProperty('overflow', 'hidden', 'important');
    itemsRow.style.setProperty('height', `${itemsH}px`, 'important');
    itemsRow.style.setProperty('max-height', `${itemsH}px`, 'important');
    itemsRow.style.setProperty('flex', isCnDn ? '1 1 0' : `0 0 ${itemsH}px`, 'important');
    itemsRow.style.setProperty('min-height', '0', 'important');
    itemsRow.style.setProperty('overflow', 'hidden', 'important');
    botRow.style.setProperty('flex', '0 0 auto', 'important');
    botRow.style.setProperty('min-height', '0', 'important');
    botRow.style.setProperty('overflow', 'visible', 'important');
    page.querySelectorAll('.table-container').forEach((el) => {
      el.style.setProperty('height', isCnDn ? '100%' : 'auto', 'important');
      el.style.setProperty('max-height', '100%', 'important');
      el.style.setProperty('overflow', isCnDn ? 'hidden' : 'visible', 'important');
    });
    page.querySelectorAll('table.items').forEach((el) => {
      el.style.setProperty('height', isCnDn ? '100%' : 'auto', 'important');
      el.style.setProperty('max-height', '100%', 'important');
    });

    page.style.setProperty('height', `${pageHeight}px`, 'important');
    page.style.setProperty('max-height', `${pageHeight}px`, 'important');
    page.style.setProperty('overflow', 'hidden', 'important');

    void page.offsetHeight;
    const pageBottom = page.getBoundingClientRect().bottom;
    const footEl = page.querySelector('.barfoot') || botRow;
    const extra = Math.ceil(footEl.getBoundingClientRect().bottom - pageBottom);
    if (extra > 0) {
      const nextH = Math.max(60, itemsH - extra - 10);
      itemsRow.style.setProperty('height', `${nextH}px`, 'important');
      itemsRow.style.setProperty('max-height', `${nextH}px`, 'important');
      itemsRow.style.setProperty('flex', `0 0 ${nextH}px`, 'important');
    }

    if (page.classList.contains('ti-page') || page.classList.contains('pi-page')) {
      page.querySelectorAll('table.items').forEach((el) => {
        el.style.setProperty('height', 'auto', 'important');
        el.style.setProperty('max-height', 'none', 'important');
      });
    }

    const isDc = Boolean(page.querySelector('.dc-bot')) || page.classList.contains('dc-page');
    fillItemsBlankRowsToFit(page, itemsRow, isDc ? 22 : 18);

    const table = page.querySelector('table.items');
    const tableH = table ? Math.ceil(Math.max(table.scrollHeight, table.offsetHeight || 0)) : 0;
    const rowH = Math.ceil(itemsRow.clientHeight || itemsH);
    const fillersLeft = table?.querySelector('tr.filler-row');
    if (tableH > rowH + 8 && !fillersLeft) {
      wrap.style.setProperty('height', 'auto', 'important');
      wrap.style.setProperty('max-height', 'none', 'important');
      wrap.style.setProperty('overflow', 'visible', 'important');
      itemsRow.style.setProperty('height', 'auto', 'important');
      itemsRow.style.setProperty('max-height', 'none', 'important');
      itemsRow.style.setProperty('flex', '0 0 auto', 'important');
      itemsRow.style.setProperty('overflow', 'visible', 'important');
      page.style.setProperty('height', 'auto', 'important');
      page.style.setProperty('max-height', 'none', 'important');
      page.style.setProperty('min-height', `${pageHeight}px`, 'important');
      page.style.setProperty('overflow', 'visible', 'important');
    }
  });
};

export const layoutPackingListPages = (doc, pageHeight) => {
  if (!doc) return;
  const pages = [...doc.querySelectorAll('.pl-page')];
  pages.forEach((page, pageIndex) => {
    const isLastPage = pageIndex === pages.length - 1;
    const sheet = page.querySelector('.sheet') || page;
    const header = page.querySelector('.header');
    const products = page.querySelector('.products');
    const wraps = [...page.querySelectorAll('.table-wrap')];
    const foot = page.querySelector('.barfoot');
    const tables = [...page.querySelectorAll('table.items')];
    if (!wraps.length || !tables.length) return;

    sheet.style.setProperty('display', 'flex', 'important');
    sheet.style.setProperty('flex-direction', 'column', 'important');
    sheet.style.setProperty('min-height', '0', 'important');
    if (products) {
      products.style.setProperty('overflow', 'visible', 'important');
      products.style.setProperty('flex', '0 0 auto', 'important');
    }

    tables.forEach((table) => {
      const cols = [...table.querySelectorAll('colgroup col')];
      if (cols.length < 6) return;
      table.style.setProperty('table-layout', 'auto', 'important');
      let batchNeed = 0;
      table.querySelectorAll('td.batch').forEach((td) => {
        td.style.whiteSpace = 'nowrap';
        batchNeed = Math.max(batchNeed, Math.ceil(td.scrollWidth) + 16);
        td.style.whiteSpace = '';
      });
      void table.offsetWidth;
      const tableW = Math.max(1, Math.floor(table.getBoundingClientRect().width));
      const batchPct = Math.min(34, Math.max(18, Math.round((batchNeed / tableW) * 100)));
      const srPct = 10;
      const drumPct = 12;
      const wtPct = Math.max(14, (100 - srPct - batchPct - drumPct) / 3);
      cols[0].style.width = `${srPct}%`;
      cols[1].style.width = `${batchPct}%`;
      cols[2].style.width = `${drumPct}%`;
      cols[3].style.width = `${wtPct}%`;
      cols[4].style.width = `${wtPct}%`;
      cols[5].style.width = `${wtPct}%`;
      table.style.setProperty('table-layout', 'fixed', 'important');
      table.style.setProperty('height', 'auto', 'important');
      table.style.setProperty('max-height', 'none', 'important');
    });

    wraps.forEach((wrap) => {
      wrap.style.setProperty('flex', '0 0 auto', 'important');
      wrap.style.setProperty('height', 'auto', 'important');
      wrap.style.setProperty('max-height', 'none', 'important');
      wrap.style.setProperty('overflow', 'visible', 'important');
    });

    void page.offsetHeight;
    const used = (header?.offsetHeight || 0) + (products?.offsetHeight || 0) + (foot?.offsetHeight || 0) + 28;
    const overflows = used > pageHeight + 8;

    page.style.setProperty('overflow', 'visible', 'important');
    sheet.style.setProperty('overflow', 'visible', 'important');

    if (overflows) {
      page.style.setProperty('height', 'auto', 'important');
      page.style.setProperty('max-height', 'none', 'important');
      page.style.setProperty('min-height', `${pageHeight}px`, 'important');
      sheet.style.setProperty('height', 'auto', 'important');
      return;
    }

    page.style.setProperty('height', `${pageHeight}px`, 'important');
    page.style.setProperty('max-height', `${pageHeight}px`, 'important');
    sheet.style.setProperty('height', '100%', 'important');
    if (!isLastPage) {
      if (products) {
        products.style.setProperty('flex', '0 0 auto', 'important');
        products.style.setProperty('overflow', 'visible', 'important');
      }
      return;
    }
    if (products) {
      products.style.setProperty('flex', '0 0 auto', 'important');
      products.style.setProperty('overflow', 'visible', 'important');
    }
    wraps.forEach((wrap) => {
      wrap.style.setProperty('flex', '0 0 auto', 'important');
      wrap.style.setProperty('min-height', '0', 'important');
      wrap.style.setProperty('overflow', 'visible', 'important');
    });
  });
};


export const ITEMS_TABLE_FILL_CSS = `
  .content-wrapper tr.inv-top,
  .content-wrapper tr.inv-bot { height: 1px; }
  .content-wrapper tr.inv-bot > td { height: 1px; vertical-align: bottom; }
  .pi-page .content-wrapper tr.inv-bot,
  .ti-page .content-wrapper tr.inv-bot,
  .cn-page .content-wrapper tr.inv-bot,
  .dn-page .content-wrapper tr.inv-bot,
  .po-page .content-wrapper tr.inv-bot { height: auto; }
  .pi-page .content-wrapper tr.inv-bot > td,
  .ti-page .content-wrapper tr.inv-bot > td,
  .cn-page .content-wrapper tr.inv-bot > td,
  .dn-page .content-wrapper tr.inv-bot > td,
  .po-page .content-wrapper tr.inv-bot > td {
    height: auto;
    min-height: 280px;
    vertical-align: bottom;
  }
  .content-wrapper tr.items-row { height: 100%; }
  .content-wrapper tr.items-row > td {
    height: 100%;
    vertical-align: top;
    padding: 0 10px 6px;
  }
  .table-container { height: 100%; }
  table.items { height: 100%; }
  table.items thead,
  table.items tfoot { height: 1px; }
  table.items tbody tr.filler-row,
  table.items tbody tr.empty,
  table.items tbody tr.dc-pin-gap {
    height: 22px;
  }
  table.items tbody tr.filler-row td,
  table.items tbody tr.empty td,
  table.items tbody tr.dc-pin-gap td {
    height: 22px !important;
    min-height: 22px !important;
    max-height: 22px !important;
    padding: 0 3px !important;
    border: 1px solid var(--lav-border) !important;
    line-height: 22px !important;
    font-size: 10px !important;
    color: transparent !important;
    -webkit-text-fill-color: transparent !important;
    background: #fff;
    vertical-align: middle;
  }
`;


export const getSharedPrintStyles = () => `
  :root {
    --purple: #3D2B7D;
    --purple-dark: #3D2B7D;
    --lav-bg: #EFEAF7;
    --lav-border: #CFC4EA;
    --orange: #f47920;
    --green: #2fa84f;
    --text: #231f20;
    --grey-line: #d9d9d9;
    --primary-purple: #3D2B7D;
    --brand-green: #2fa84f;
    --light-purple-bg: #EFEAF7;
    --border-purple: #CFC4EA;
    --grid-line-purple: #d9d9d9;
    --text-black: #231f20;
  }
  
  * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    font-family: Cambria, Georgia, serif;
  }
  
  body {
    background-color: #fff;
    color: var(--text);
    font-size: 11px;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  
  .print-host {
    width: ${PRINT_PAGE_W}px;
    margin: 0;
    padding: 0;
    background: #ffffff;
  }
  
  .pdf-page {
    width: ${PRINT_PAGE_W}px;
    min-height: 1123px;
    padding: 2mm;
    box-sizing: border-box;
    background: #ffffff;
  }
  
  .invoice-box {
    border: 2px solid var(--purple);
    padding: 18px;
    height: 100%;
    min-height: 1050px;
    display: flex;
    flex-direction: column;
    position: relative;
  }

  /* ===== HEADER ===== */
  .header, .header-top {
    display: flex;
    justify-content: space-between;
    align-items: stretch;
    gap: 14px;
    margin-bottom: 14px;
    border-bottom: none;
    padding-bottom: 0;
  }
  .brand, .logo-container {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .logo, .logo-graphic {
    width: 78px;
    height: 78px;
    position: relative;
    flex-shrink: 0;
  }
  .logo svg, .logo img, .logo-graphic svg, .logo-graphic img { width: 100%; height: 100%; object-fit: contain; }
  .brand-lockup {
    width: 280px;
    height: 72px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
  }
  .brand-lockup img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    object-position: left center;
    display: block;
  }
  .brand-text h1, .logo-text h1 {
    margin: 0;
    font-family: Georgia, 'Times New Roman', serif;
    font-size: 38px;
    letter-spacing: 1px;
    color: var(--purple);
    line-height: 1;
    text-transform: uppercase;
  }
  .brand-text .tagline, .logo-text p {
    color: var(--green);
    font-weight: 700;
    font-size: 16px;
    margin-top: 2px;
  }
  .tax-invoice-box, .tax-invoice-badge {
    background: var(--purple);
    color: #fff;
    text-align: center;
    padding: 10px 22px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    min-width: 230px;
    border-radius: 0;
  }
  .tax-invoice-box .ti-title, .tax-invoice-badge h2 {
    font-size: 26px;
    font-weight: 800;
    letter-spacing: 1px;
    margin-bottom: 6px;
    margin-top: 0;
  }
  .tax-invoice-box .ti-sub, .tax-invoice-badge div {
    background: #fff;
    color: var(--purple);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: .5px;
    padding: 3px 10px;
    border-radius: 0;
    margin-top: 0;
  }

  /* ===== COMPANY / INVOICE INFO ROW ===== */
  .info-row, .meta-strip {
    display: flex;
    gap: 14px;
    margin-bottom: 14px;
    padding: 0;
    border-bottom: none;
  }
  .company-info {
    flex: 1.15;
    font-size: 12.5px;
    line-height: 1.55;
  }
  .company-info .line {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    margin-bottom: 4px;
  }
  .icon {
    color: var(--purple);
    flex-shrink: 0;
    width: 16px;
    height: 16px;
    text-align: center;
    margin-top: 1px;
  }
  .icon svg { width: 16px; height: 16px; display: block; fill: none; stroke: #3D2B7D; stroke: var(--purple); stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .m-icon svg { width: 15px; height: 15px; display: block; fill: none; stroke: #3D2B7D; stroke: var(--purple); stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .party-head svg, .box-head svg { width: 16px; height: 16px; display: block; fill: none; stroke: #3D2B7D; stroke: var(--purple); stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .reg-details {
    margin-top: 10px;
    font-size: 12.5px;
    line-height: 1.7;
  }
  .reg-details b { color: var(--purple); }
  .reg-row { display: flex; }
  .reg-row .label { width: 62px; font-weight: 700; color: var(--purple); }
  .reg-row .colon { width: 14px; }

  .invoice-meta, .meta-col.border-left {
    flex: 1;
    border: 1px solid var(--purple);
    border-left: 1px solid var(--purple);
    padding: 0;
  }
  .invoice-meta .block, .meta-col.border-left > div {
    padding: 8px 12px;
    font-size: 12.5px;
  }
  .invoice-meta .block + .block, .meta-col.border-left > div + div {
    border-top: 1px solid var(--purple);
  }
  .meta-row, .data-row {
    display: flex;
    margin-bottom: 3px;
    font-size: 11px;
  }
  .meta-row .m-icon { color: var(--purple); width: 18px; flex-shrink: 0; display: flex; align-items: center; }
  .meta-row .m-label, .data-label { width: 110px; flex-shrink: 0; color: #333; font-weight: normal; }
  .meta-row .m-colon, .data-value { flex-shrink: 0; font-weight: 600; }
  .meta-row.sub .m-label { width: 110px; padding-left: 18px; box-sizing: border-box; }
  .data-label i { margin-right: 6px; color: var(--purple); }

  /* ===== BILL TO / SHIP TO ===== */
  .parties, .billing-container {
    display: flex;
    gap: 14px;
    margin-bottom: 14px;
    margin-top: 0;
  }
  .party, .bill-card {
    flex: 1;
    border: 1px solid var(--lav-border);
    border-radius: 0;
  }
  .party-head, .card-title {
    background: var(--lav-bg);
    color: var(--purple);
    font-weight: 800;
    font-size: 13px;
    letter-spacing: .5px;
    padding: 7px 12px;
    display: flex;
    align-items: center;
    gap: 8px;
    border-bottom: 1px solid var(--lav-border);
  }
  .party-head svg, .box-head svg, .card-title i { flex-shrink: 0; }
  .party-body, .card-body {
    padding: 8px 12px;
    font-size: 12.5px;
    line-height: 1.4;
    min-height: 0;
    white-space: normal;
  }
  .party-body .cname, .client-title {
    color: var(--purple);
    font-weight: 800;
    font-size: 14px;
    margin: 0 0 2px;
  }
  .party-body .addr {
    margin: 0 0 3px;
    line-height: 1.45;
    white-space: normal;
    text-align: left;
  }
  .party-body .addr:last-child {
    margin-bottom: 0;
  }
  .party-foot, .card-footer-data {
    border-top: 1px solid var(--lav-border);
    padding: 8px 12px;
    font-size: 12.5px;
  }
  .party-foot .frow, .card-footer-data .data-row { display: flex; margin-bottom: 2px; font-size: 12.5px; }
  .party-foot .flabel, .card-footer-data .data-label-short { width: 50px; font-weight: 700; color: var(--text); }
  .party-foot .fcolon { width: 12px; }

  /* ===== TABLE ===== */
  .table-container { flex: 1; display: flex; flex-direction: column; margin-top: 0; }
  table.items, table.invoice-table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 14px;
    font-size: 12px;
  }
  table.items thead th, table.invoice-table th {
    background: var(--purple);
    color: #fff;
    font-weight: 700;
    padding: 8px 6px;
    text-align: left;
    border: 1px solid rgba(255,255,255,0.55);
  }
  table.items thead th.num, table.invoice-table th.center { text-align: center; }
  table.items tbody td, table.invoice-table td {
    border: 1px solid var(--lav-border);
    padding: 6px 6px;
    height: 20px;
    text-align: right;
  }
  table.items tbody tr:nth-child(even):not(.filler-row) td,
  table.invoice-table tbody tr:nth-child(even):not(.filler-row) td {
    background: var(--lav-bg, #EFEAF7);
  }
  table.items tbody td.num, table.invoice-table td.center { text-align: center; }
  table.items tbody td.left, table.invoice-table td.left { text-align: left; }
  table.items tbody tr.empty td, table.invoice-table tr.filler-row td { height: 22px; }
  table.items tfoot td, table.invoice-table tr.total-row td {
    border: 1px solid var(--purple);
    background: var(--lav-bg);
    font-weight: 800;
    padding: 8px 6px;
    color: var(--purple-dark);
  }
  table.items tfoot td.num, table.invoice-table tr.total-row td.center { text-align: center; }

  /* ===== BOTTOM SECTION: bank + totals ===== */
  .bottom, .bottom-summary-grid {
    display: flex;
    gap: 14px;
    margin-bottom: 14px;
    align-items: stretch;
    margin-top: 0;
  }
  .bottom > div:nth-child(1), .bottom-summary-grid > div:nth-child(1) { flex: 1.15; }
  .bottom > div:nth-child(2), .bottom-summary-grid > div:nth-child(2) { flex: 0.85; }

  .bank, .bank-details-box {
    flex: 1;
    border: 1px solid var(--lav-border);
    padding: 0;
    border-radius: 0;
  }
  .box-head, .box-heading {
    background: var(--lav-bg);
    color: var(--purple);
    font-weight: 800;
    font-size: 13px;
    padding: 7px 12px;
    display: flex;
    align-items: center;
    gap: 8px;
    border-bottom: 1px solid var(--lav-border);
    margin-bottom: 0;
  }
  .bank-body {
    padding: 10px 12px;
    font-size: 12.5px;
  }
  .bank-row, .bank-details-box .data-row { display: flex; margin-bottom: 5px; font-size: 12.5px; }
  .bank-row .blabel, .bank-details-box .data-label { width: 120px; font-weight: 700; color: var(--text); }
  .bank-row .bcolon, .bank-details-box .data-value { width: 12px; }

  .totals, .totals-box {
    flex: 1;
    display: flex;
    flex-direction: column;
    border-radius: 0;
    border: none;
  }
  .totals-body, .totals-box > div:first-child {
    border: 1px solid var(--lav-border);
    border-bottom: none;
    padding: 10px 14px;
    font-size: 12.5px;
    flex: 1;
  }
  .trow, .charge-row { display: flex; justify-content: space-between; padding: 2px 0; font-size: 11px; }
  .tval, .charge-row span:last-child { font-variant-numeric: tabular-nums; min-width: 90px; text-align: right; }
  .trow.rule, .charge-row.bold { border-top: 1px solid var(--grey-line); margin-top: 4px; padding-top: 5px; font-weight: bold; }
  
  .grand, .grand-total-banner {
    background: var(--purple);
    color: #fff;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px 14px;
    font-size: 17px;
    font-weight: 800;
  }

  /* ===== TERMS / DECLARATION / SIGNATORY ===== */
  table.footer3, .footer-terms-container {
    width: 100%;
    border-collapse: separate;
    border-spacing: 10px 0;
    margin: 8px 0 0;
    table-layout: fixed;
    border: none;
    padding: 0;
  }
  table.footer3 td.f3col, .terms-column {
    width: 33.33%;
    height: 128px;
    min-width: 0;
    border: 1px solid var(--lav-border);
    padding: 0;
    vertical-align: top;
    overflow: visible;
  }
  .pi-page table.footer3.has-notes td.f3col {
    width: 25%;
  }
  .f3-body {
    padding: 6px 10px;
    font-size: 11px;
    line-height: 1.4;
    white-space: normal;
    overflow: visible;
    overflow-wrap: break-word;
    word-break: normal;
    display: block;
  }
  .f3-body ol, .terms-column ol {
    margin: 0;
    padding-left: 18px;
    font-size: inherit;
    line-height: 1.4;
    list-style-position: outside;
  }
  .f3-body li {
    white-space: normal;
    margin: 0 0 4px;
    padding-left: 4px;
  }
  .f3-body .term-line {
    margin: 0 0 4px;
    white-space: normal;
    overflow-wrap: break-word;
  }
  .f3-body .term-line.term-highlight {
    font-weight: 800;
  }
  .f3-body .term-note {
    margin: 0 0 8px;
    font-weight: 700;
    line-height: 1.35;
    white-space: normal;
    overflow-wrap: break-word;
  }
  .sig-col .for-company {
    font-weight: 800;
    color: var(--purple);
    padding: 8px 12px 0;
    font-size: 12.5px;
    text-align: center;
  }
  .sig-col .sig-body {
    display: block;
    padding-top: 4px;
  }
  .sig-col .sig-space {
    display: block;
    height: 88px;
    min-height: 88px;
    max-height: 88px;
  }
  .sig-col .sig-line, .signature-space {
    margin: 0;
    border-top: 1px solid #333;
    text-align: center;
    padding-top: 4px;
    font-size: 11px;
    width: auto;
    color: #231f20;
    visibility: visible;
    flex-shrink: 0;
  }
  
  /* Additional overrides for DC custom grid bottom */
  .dc-footer-grid {
      display: flex;
      gap: 14px;
      margin-top: 0;
  }
  .dc-footer-grid > div:nth-child(1) { flex: 1.15; }
  .dc-footer-grid > div:nth-child(2) { flex: 0.85; }
  .dc-meta-card {
      border: 1px solid var(--lav-border);
      border-radius: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
  }
  .dc-meta-card > div:not(.box-heading) { padding: 2px 12px; }
  .dc-meta-row { display: flex; margin-bottom: 6px; font-size: 11px; }
  .dc-meta-label { color: var(--text-black); font-weight: bold; width: 130px; flex-shrink: 0; }
  .dc-sign-stack { display: flex; flex-direction: column; gap: 14px; }
  .dc-sign-card {
      flex: 1;
      border: 1px solid var(--lav-border);
      border-radius: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: space-between;
      padding: 8px;
      text-align: center;
  }
  .dc-sign-space { width: 80%; border-bottom: 1px solid #333; margin-top: 30px; margin-bottom: 3px; }

  /* ===== BAR FOOTER ===== */
  .barfoot, .bottom-status-bar {
    background: var(--purple);
    color: #fff;
    margin: 8px -10px 0 -10px;
    padding: 7px 14px;
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    column-gap: 12px;
    font-size: 11.5px;
    border-radius: 0;
  }
  .barfoot .foot-msg, .bottom-status-bar .foot-msg { text-align: center; justify-self: center; }
  .barfoot .foot-page, .bottom-status-bar .foot-page { justify-self: end; text-align: right; white-space: nowrap; }
  .barfoot .foot-side, .bottom-status-bar .foot-side { justify-self: start; text-align: left; }
`;

export const getPrintLogoSrc = (profile) => {
  const custom = profile?.logo && String(profile.logo).startsWith('data:image') ? profile.logo : '';
  return custom || DEFAULT_PRINT_LOGO_SRC;
};

/** Icon/image only — used inside .logo boxes */
export const buildPrintLogoHtml = (profile) => {
  const src = getPrintLogoSrc(profile);
  return `<img src="${src}" alt="UMA MICRON" style="width:100%;height:100%;object-fit:contain;display:block;" />`;
};

/**
 * Exact UMA MICRON brand lockup for print headers.
 * Default logo already includes name + tagline, so no duplicate text is rendered.
 * Custom uploaded logos keep the classic logo + name + tagline layout.
 */
export const buildPrintBrandHtml = (profile, {
  companyName = 'UMA MICRON',
  tagline = "Micronization of API's"
} = {}) => {
  const custom = profile?.logo && String(profile.logo).startsWith('data:image') ? profile.logo : '';
  if (custom) {
    return `
      <div class="logo"><img src="${custom}" alt="Logo" style="width:100%;height:100%;object-fit:contain;display:block;" /></div>
      <div class="brand-text">
        <h1>${escHtml(companyName)}</h1>
        <div class="tagline">${escHtml(tagline)}</div>
      </div>`;
  }
  return `
    <div class="brand-lockup">
      <img src="${DEFAULT_PRINT_LOGO_SRC}" alt="UMA MICRON" />
    </div>`;
};

export const buildPrintHeader = (profile, title, badgeText = 'ORIGINAL FOR RECIPIENT') => `
  <div class="header">
    <div class="brand">
      ${buildPrintBrandHtml(profile, {
        companyName: profile.companyName || 'UMA MICRON',
        tagline: profile.tagline || "Micronization of API's"
      })}
    </div>
    <div class="tax-invoice-box">
      <div class="ti-title">${escHtml(title)}</div>
      ${badgeText ? `<div class="ti-sub">${escHtml(badgeText)}</div>` : ''}
    </div>
  </div>`;

export const buildMetaStrip = (profile, companyState, companyPan, rightColHtml) => `
  <div class="info-row">
    <div class="company-info">
      <div class="line"><span class="icon"><svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.3"/></svg></span><span>${escHtml(profile.addressLine1 || 'Plot No. 1116, G.I.D.C., Ranoli,')} ${escHtml(profile.city || 'Vadodara')} - ${escHtml(profile.pincode || '391350')}, ${escHtml(companyState)}, India</span></div>
      <div class="line"><span class="icon"><svg viewBox="0 0 24 24"><path d="M6.6 10.8c1.4 2.8 3.8 5.2 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C11.4 21 3 12.6 3 2.9c0-.5.4-1 1-1h3.4c.6 0 1 .4 1 1 0 1.2.2 2.4.6 3.5.1.4 0 .8-.3 1.1L6.6 10.8z"/></svg></span><span>${escHtml(profile.phone || '+91 97120 00297')}</span></div>
      <div class="line"><span class="icon"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M3 6.5l9 7 9-7"/></svg></span><span>${escHtml(profile.email || 'umamicron@gmail.com')}</span></div>
      <div class="line"><span class="icon"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.4 2.4 3.6 5.7 3.6 9s-1.2 6.6-3.6 9c-2.4-2.4-3.6-5.7-3.6-9S9.6 5.4 12 3z"/></svg></span><span>${escHtml(profile.website || 'www.umamicron.com')}</span></div>

      <div class="reg-details">
        <div class="reg-row"><span class="label">GSTIN</span><span class="colon">:</span><span>${escHtml(profile.gstNumber || '')}</span></div>
        <div class="reg-row"><span class="label">PAN</span><span class="colon">:</span><span>${escHtml(companyPan)}</span></div>
        <div class="reg-row"><span class="label">State</span><span class="colon">:</span><span>${escHtml(companyState)}</span></div>
      </div>
    </div>

    <div class="invoice-meta">
      <div class="block" style="padding-top: 10px;">
        ${rightColHtml}
      </div>
    </div>
  </div>`;

export const hasPrintVal = (v) => {
  const s = String(v ?? '').trim();
  return s !== '' && s !== '-' && s !== '—' && s !== 'N/A';
};

export const buildPartyFootHtml = (gstin, state, stateCode) => {
  const rows = [];
  if (hasPrintVal(gstin)) {
    rows.push(`<div class="frow"><span class="flabel">GSTIN</span><span class="fcolon">:</span><span>${escHtml(gstin)}</span></div>`);
  }
  if (hasPrintVal(state) || hasPrintVal(stateCode)) {
    const stateText = hasPrintVal(stateCode)
      ? `${escHtml(state)}${hasPrintVal(state) ? ' ' : ''}(${escHtml(stateCode)})`
      : escHtml(state);
    rows.push(`<div class="frow"><span class="flabel">State</span><span class="fcolon">:</span><span>${stateText}</span></div>`);
  }
  return rows.length ? `<div class="party-foot">${rows.join('')}</div>` : '';
};

/** Stroke icons with real paint attributes so they stay visible in print and PDF. */
const printStrokeIcon = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#3D2B7D" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

export const PRINT_ICON_DOC = printStrokeIcon(
  '<path d="M6 2h9l5 5v15H6z" fill="none" stroke="#3D2B7D" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M15 2v5h5" fill="none" stroke="#3D2B7D" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
);

export const PRINT_ICON_CAL = printStrokeIcon(
  '<rect x="3" y="4.5" width="18" height="16" rx="1.5" fill="none" stroke="#3D2B7D" stroke-width="1.6"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4" fill="none" stroke="#3D2B7D" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
);

export const buildOptionalMetaRowHtml = (label, value, { iconHtml = '', sub = false } = {}) => {
  if (!hasPrintVal(value)) return '';
  return `<div class="meta-row${sub ? ' sub' : ''}"><span class="m-icon">${iconHtml || ''}</span><span class="m-label">${escHtml(label)}</span><span class="m-colon">:</span><span class="m-value">${escHtml(value)}</span></div>`;
};

export const buildPartyCard = (title, iconClass, name, addressLines, gstin, state, stateCode) => {
  const iconHtml = iconClass.includes('bi-') 
    ? `<i class="${iconClass}" style="margin-right: 6px;"></i>` 
    : `<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.9 3.1-7 7-7s7 3.1 7 7"/></svg>`;
  const lines = (addressLines || []).filter((l) => hasPrintVal(l));
    
  return `
  <div class="party">
    <div class="party-head">${iconHtml} ${escHtml(title)}</div>
    <div class="party-body">
      ${hasPrintVal(name) ? `<div class="cname">${escHtml(name)}</div>` : ''}${partyAddressHtml(lines)}
    </div>
    ${buildPartyFootHtml(gstin, state, stateCode)}
  </div>`;
};

export const buildBankDetailsBox = (profile) => {
  const rows = getBankDetailRows(profile);

  return `
  <div class="bank">
    <div class="box-head"><svg viewBox="0 0 24 24"><path d="M3 10l9-6 9 6"/><path d="M4 10h16v9H4z"/><path d="M4 19h16M8 10v9M12 10v9M16 10v9"/></svg> OUR BANK DETAILS</div>
    <div class="bank-body">
      ${rows.map(([label, value]) =>
        `<div class="bank-row"><span class="blabel">${escHtml(label)}</span><span class="bcolon">:</span><span>${escHtml(value)}</span></div>`
      ).join('')}
    </div>
  </div>`;
};

export const DEFAULT_INVOICE_TERMS = [
  'Subject to vadodara Jurisdiction.',
  'Payment Term as per our agree terms.',
  'Interest will charged @ 24% per annum if amount remaining unpaid from due date.'
];

export const DEFAULT_INVOICE_TERMS_TEXT = DEFAULT_INVOICE_TERMS
  .map((line, i) => `${i + 1}) ${line}`)
  .join('\n');

/** Old TI/PI placeholder — treat as unset so print uses the document defaults. */
export const isPlaceholderInvoiceTerms = (terms) =>
  /^(payment against delivery\.?|100% advance against pi\.?|payment 100% advance against pi\.?)$/i.test(String(terms || '').trim());

export const DEFAULT_PI_NOTE =
  'PACKING MATERIALS AND TRANSPORTATION CHARGES WILL BE CHARGE EXTRA AS ACTUAL';

export const DEFAULT_PI_TERMS = [
  'Packing materials and transportation charges will be charge extra as actual.',
  'Payment 100% advance against Proforma Invoice.',
  'Subject to Vadodara Jurisdiction.'
];

export const DEFAULT_PI_TERMS_TEXT = DEFAULT_PI_TERMS
  .map((line, i) => `${i + 1}) ${line}`)
  .join('\n');

/** Earlier PI default (jurisdiction + advance only) should print the current three lines. */
const isLegacyPiTerms = (terms) => {
  const lines = String(terms || '')
    .split(/\r?\n/)
    .map((line) => String(line || '').replace(/^\s*\d{1,2}[.)]\s*/, '').trim())
    .filter(Boolean);
  if (lines.length !== 2) return false;
  const hasJurisdiction = lines.some((line) => /vadodara\s+jurisdiction/i.test(line));
  const hasAdvance = lines.some((line) => /100%\s*advance against pi/i.test(line));
  const hasPacking = lines.some((line) => /packing materials/i.test(line));
  return hasJurisdiction && hasAdvance && !hasPacking;
};

export const formatPiPrintTermsHtml = (terms) => formatPrintTermsHtml(
  isPlaceholderInvoiceTerms(terms) || isLegacyPiTerms(terms) ? '' : terms,
  DEFAULT_PI_TERMS,
  (line) => /packing materials and transportation/i.test(line)
);

export const DEFAULT_PO_TERMS = [
  'Delivery 10 days from the date of Purchase Order.',
  'Transportation Extra As Actual.',
  '10 Years Warranty'
];

export const DEFAULT_INVOICE_DECLARATION =
  'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.';

/** Split stored terms into numbered lines (real newlines; no CSS list markers). */
export const formatPrintTermsHtml = (terms, fallbackLines = DEFAULT_INVOICE_TERMS, highlightLine = null) => {
  const raw = String(terms || '').trim();
  const source = raw ? raw.split(/\r?\n/) : fallbackLines;
  const stripNum = (line) => String(line || '')
    .replace(/^\s*\d{1,2}[.)]\s*/, '')
    .replace(/^\s*\d{1,2}(?=[A-Za-z])/, '')
    .trim();
  const lines = source.map(stripNum).filter(Boolean);
  const items = lines.length ? lines : fallbackLines;
  return items.map((line, i) => {
    const mark = typeof highlightLine === 'function' && highlightLine(line);
    return `<div class="term-line${mark ? ' term-highlight' : ''}">${i + 1}. ${escHtml(line)}</div>`;
  }).join('');
};

export const buildFooterTerms = (companyName, termsHtml, declarationHtml, notesHtml = '', stampUrl = '') => {
  const rawTerms = String(termsHtml || '');
  const termsBlock = /<[^>]+>/.test(rawTerms)
    ? rawTerms
    : formatPrintTermsHtml(rawTerms, DEFAULT_INVOICE_TERMS);
  const declarationRaw = String(declarationHtml || DEFAULT_INVOICE_DECLARATION).trim();
  const declaration = /</.test(declarationRaw) ? declarationRaw : escHtml(declarationRaw);
  const notesRaw = String(notesHtml || '').trim();
  const notesBlock = !notesRaw
    ? ''
    : (/</.test(notesRaw) ? notesRaw : escHtml(notesRaw));
  const notesCell = notesBlock
    ? `<td class="f3col">
        <div class="box-head">${PRINT_ICON_DOC} NOTES</div>
        <div class="f3-body">${notesBlock}</div>
      </td>`
    : '';
  const activeStampUrl = String(stampUrl || getPrintSignatureSrc(getStoredCompanyProfile()) || '').trim();
  const stampImg = activeStampUrl
    ? `<img src="${activeStampUrl}" alt="Stamp" style="max-height:88px;max-width:160px;object-fit:contain;display:block;margin:0 auto;mix-blend-mode:multiply;" />`
    : '';
  return `
  <table class="footer3${notesCell ? ' has-notes' : ''}">
    <tr>
      ${notesCell}
      <td class="f3col">
        <div class="box-head">${PRINT_ICON_DOC} TERMS &amp; CONDITIONS</div>
        <div class="f3-body">${termsBlock}</div>
      </td>
      <td class="f3col">
        <div class="box-head"><svg viewBox="0 0 24 24"><path d="M12 2l8 3v6c0 5-3.5 8.5-8 11-4.5-2.5-8-6-8-11V5z"/><path d="M9 12l2 2 4-4"/></svg> DECLARATION</div>
        <div class="f3-body">${declaration}</div>
      </td>
      <td class="f3col sig-col">
        <div class="box-head" style="justify-content:center;">For ${escHtml(companyName || 'UMA MICRON')}</div>
        <div class="f3-body sig-body">
          <div class="sig-space" style="display:flex;align-items:center;justify-content:center;">${stampImg}</div>
          <div class="sig-line">Authorised Signatory</div>
        </div>
      </td>
    </tr>
  </table>`;
};

export const PRINT_FOOTER_MESSAGES = {
  TI: 'This is a computer-generated invoice.',
  QT: 'We look forward to doing business with you.',
  PO: 'Please acknowledge receipt and acceptance of this Purchase Order.',
  PI: 'This is a computer-generated proforma invoice.',
  DN: 'Issued for accounting and reconciliation purposes.',
  CN: 'Issued for accounting and reconciliation purposes.',
  BPR: 'This document is a controlled record of the batch processing activity.',
  PL: 'Prepared for packing and dispatch reference purposes.',
  DC: 'Goods delivered as per the details mentioned above.',
  PSD: 'This document records the PSD and TD analysis for the batch.',
  PFU: 'This statement is issued for payment follow-up and account reconciliation purposes.',
  PS: 'Prepared for salary disbursement reference.',
  MS: 'This monthly summary is issued for billing and account reconciliation purposes.',
  SL: 'This is a computer-generated Customer Ledger.'
};

/** Purple status bar: optional Thank you + E.&O.E. | doc message | Page X of Y.
 *  `showThanks` is for TI / CN / DN only. */
export const buildStatusBar = (
  pageText = 'Page 1 of 1',
  customText = PRINT_FOOTER_MESSAGES.TI,
  { showThanks = false } = {}
) => `
  <div class="barfoot">
    <span class="foot-side">${showThanks ? 'Thank you for your business! &nbsp;&nbsp; E. &amp; O.E.' : ''}</span>
    <span class="foot-msg">${escHtml(customText)}</span>
    <span class="foot-page">${escHtml(pageText)}</span>
  </div>`;

/**
 * html2canvas often fails to paint SVG strokes/fills that rely on CSS `var(--…)`.
 * Resolve paints onto real attributes so icons stay visible in PDF output.
 */
export const bakePrintSvgPaints = (root) => {
  if (!root || typeof root.querySelectorAll !== 'function') return;

  const readVar = (el, name, fallback) => {
    try {
      const scope = el.closest?.(':root, html, body, .page, .sheet, .pdf-page, .uma-print-root') || el;
      const v = getComputedStyle(scope).getPropertyValue(name).trim();
      return v || fallback;
    } catch {
      return fallback;
    }
  };

  const resolvePaint = (el, value) => {
    if (!value || typeof value !== 'string') return value;
    const v = value.trim();
    if (!v.includes('var(')) return v;
    if (v.includes('--purple-dark')) return readVar(el, '--purple-dark', '#3D2B7D');
    if (v.includes('--purple-light')) return readVar(el, '--purple-light', '#EFEAF7');
    if (v.includes('--purple')) return readVar(el, '--purple', '#3D2B7D');
    if (v.includes('--green') || v.includes('--brand-green')) return readVar(el, '--green', '#2fa84f');
    if (v.includes('--orange')) return readVar(el, '--orange', '#f47920');
    if (v.includes('--lav-bg')) return readVar(el, '--lav-bg', '#EFEAF7');
    if (v.includes('--text')) return readVar(el, '--text', '#231f20');
    return v;
  };

  const applyResolvedAttrs = (el) => {
    ['fill', 'stroke', 'color'].forEach((attr) => {
      const raw = el.getAttribute?.(attr);
      if (!raw) return;
      const next = resolvePaint(el, raw);
      if (next && next !== raw) el.setAttribute(attr, next);
    });
    const style = el.getAttribute?.('style');
    if (style && style.includes('var(')) {
      el.setAttribute(
        'style',
        style
          .replace(/var\(\s*--purple-dark\s*\)/gi, readVar(el, '--purple-dark', '#3D2B7D'))
          .replace(/var\(\s*--purple\s*\)/gi, readVar(el, '--purple', '#3D2B7D'))
          .replace(/var\(\s*--green\s*\)/gi, readVar(el, '--green', '#2fa84f'))
          .replace(/var\(\s*--brand-green\s*\)/gi, readVar(el, '--brand-green', '#2fa84f'))
          .replace(/var\(\s*--orange\s*\)/gi, readVar(el, '--orange', '#f47920'))
      );
    }
  };

  const isStrokeIconHost = (svg) => Boolean(
    svg.closest?.(
      '.icon, .m-icon, .party-head, .box-head, .sign, .signature-label, .dc-sign-title, .company-strip .icon'
    )
  );

  const isFilledIconHost = (svg) => Boolean(
    svg.classList?.contains('ic')
    || svg.classList?.contains('ticon')
    || svg.classList?.contains('seal')
    || svg.closest?.('.feat .circ, .tbl-title, .pill-head, .page2-header, .bottom-banner, .bbox-head, .fr-sign, .sign2')
  );

  root.querySelectorAll('svg').forEach((svg) => {
    applyResolvedAttrs(svg);
    svg.querySelectorAll('*').forEach(applyResolvedAttrs);

    const purple = readVar(svg, '--purple', '#3D2B7D');

    if (isStrokeIconHost(svg)) {
      let stroke = purple;
      try {
        const cs = getComputedStyle(svg);
        if (cs.stroke && cs.stroke !== 'none') stroke = cs.stroke;
      } catch { /* ignore */ }
      if (!svg.getAttribute('width')) svg.setAttribute('width', '16');
      if (!svg.getAttribute('height')) svg.setAttribute('height', '16');
      if (!svg.getAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', stroke);
      if (!svg.getAttribute('stroke-width')) svg.setAttribute('stroke-width', '1.6');
      if (!svg.getAttribute('stroke-linecap')) svg.setAttribute('stroke-linecap', 'round');
      if (!svg.getAttribute('stroke-linejoin')) svg.setAttribute('stroke-linejoin', 'round');
      const w = svg.getAttribute('width');
      const h = svg.getAttribute('height');
      if (w && !String(w).includes('%')) svg.style.width = `${w}px`;
      if (h && !String(h).includes('%')) svg.style.height = `${h}px`;
      svg.querySelectorAll('path, circle, rect, line, polyline, polygon, ellipse').forEach((node) => {
        node.setAttribute('fill', 'none');
        node.setAttribute('stroke', stroke);
        if (!node.getAttribute('stroke-width')) node.setAttribute('stroke-width', '1.6');
        if (!node.getAttribute('stroke-linecap')) node.setAttribute('stroke-linecap', 'round');
        if (!node.getAttribute('stroke-linejoin')) node.setAttribute('stroke-linejoin', 'round');
      });
    }

    if (isFilledIconHost(svg)) {
      let fill = svg.getAttribute('fill');
      if (!fill || fill.includes('var(')) {
        try {
          const cs = getComputedStyle(svg);
          fill = (cs.fill && cs.fill !== 'none') ? cs.fill : purple;
        } catch {
          fill = purple;
        }
        svg.setAttribute('fill', resolvePaint(svg, fill) || purple);
      }
      // White icons on purple banners must stay white
      const onPurpleBanner = svg.closest?.('.tbl-title, .pill-head, .page2-header, .bottom-banner, .dc-title-box, .title-box');
      if (onPurpleBanner && (!svg.getAttribute('fill') || svg.getAttribute('fill') === 'none')) {
        svg.setAttribute('fill', '#ffffff');
      }
      if (!svg.getAttribute('width') || !svg.getAttribute('height')) {
        let w = 16;
        let h = 16;
        try {
          const cs = getComputedStyle(svg);
          const pw = parseFloat(cs.width);
          const ph = parseFloat(cs.height);
          if (pw > 0 && pw < 80) w = Math.round(pw);
          if (ph > 0 && ph < 80) h = Math.round(ph);
        } catch { /* ignore */ }
        if (!svg.getAttribute('width')) svg.setAttribute('width', String(w));
        if (!svg.getAttribute('height')) svg.setAttribute('height', String(h));
      }
      const painted = svg.getAttribute('fill');
      if (painted && painted !== 'none') {
        svg.querySelectorAll('path, circle, rect, polygon, ellipse').forEach((node) => {
          const nodeFill = node.getAttribute('fill');
          if (!nodeFill || nodeFill === 'inherit' || nodeFill.includes('var(')) {
            node.setAttribute('fill', painted);
          }
        });
      }
    }
  });
};

const waitForPrintImages = async (doc, timeoutMs = 4000) => {
  const imgs = [...(doc?.images || [])];
  if (!imgs.length) return;
  await Promise.all(
    imgs.map(
      (img) => new Promise((resolve) => {
        if (img.complete && img.naturalWidth > 0) {
          resolve();
          return;
        }
        const done = () => resolve();
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
        setTimeout(done, timeoutMs);
      })
    )
  );
};

const autoPaginateInvoicePages = (idoc, singlePageHeight) => {
  if (!idoc) return;
  const pages = [...idoc.querySelectorAll('.pdf-page')];
  if (pages.length !== 1) return;
  const page = pages[0];
  const isInvDoc = ['.ti-page', '.pi-page', '.po-page', '.cn-page', '.dn-page']
    .some((sel) => page.classList.contains(sel.slice(1)));
  if (!isInvDoc) return;

  const wrapper = page.querySelector('.content-wrapper') || page.querySelector('.sheet');
  const wrapperClass = wrapper?.className || 'content-wrapper';
  const table = page.querySelector('table.items');
  const tbody = table?.querySelector('tbody');
  const invBot = page.querySelector('.inv-bot');
  const barfoot = page.querySelector('.barfoot');
  if (!wrapper || !table || !tbody || !invBot || !barfoot) return;

  // Measure natural height without filler rows first (using !important to beat CSS height:1123px)
  const fillers = [...tbody.querySelectorAll('tr.filler-row')];
  fillers.forEach((tr) => { tr.style.display = 'none'; });
  layoutFitFooterPages(idoc, singlePageHeight);
  page.style.setProperty('height', 'auto', 'important');
  page.style.setProperty('min-height', '0', 'important');
  page.style.setProperty('max-height', 'none', 'important');
  page.style.setProperty('overflow', 'visible', 'important');
  wrapper.style.setProperty('height', 'auto', 'important');
  wrapper.style.setProperty('min-height', '0', 'important');
  const realTotalH = Math.max(page.scrollHeight || 0, page.offsetHeight || 0, wrapper.scrollHeight || 0);
  if (realTotalH <= singlePageHeight + 4) {
    fillers.forEach((tr) => { tr.style.display = ''; });
    // Trim excess static filler rows if they push this 1-page document past A4 height
    while (fillers.length > 0) {
      const h = Math.max(page.scrollHeight || 0, page.offsetHeight || 0, wrapper.scrollHeight || 0);
      if (h <= singlePageHeight) break;
      const lastFiller = fillers.pop();
      lastFiller?.remove();
    }
    return;
  }

  // Remove fillers permanently for multi-page layout
  fillers.forEach((tr) => tr.remove());
  const realRows = [...tbody.querySelectorAll('tr')];
  if (realRows.length <= 1) return;

  const headerEl = wrapper.querySelector('.header');
  const infoEl = wrapper.querySelector('.info-row');
  const partiesEl = wrapper.querySelector('.parties');
  const theadEl = table.querySelector('thead');
  const tfootEl = table.querySelector('tfoot');

  const headerH = (headerEl?.offsetHeight || 0) + (infoEl?.offsetHeight || 0);
  const partiesH = partiesEl?.offsetHeight || 0;
  const theadH = theadEl?.offsetHeight || 0;
  const tfootH = tfootEl?.offsetHeight || 0;
  const invBotH = invBot.offsetHeight || 0;
  const barfootH = barfoot.offsetHeight || 34;
  const contH = 34;

  const availP1 = Math.max(120, singlePageHeight - headerH - partiesH - theadH - barfootH - contH - 28);
  const availMid = Math.max(160, singlePageHeight - headerH - theadH - barfootH - contH - 28);
  const availLast = Math.max(120, singlePageHeight - headerH - theadH - tfootH - invBotH - 28);

  const rowHeights = realRows.map((tr) => tr.offsetHeight || 22);
  const chunks = [];

  // Pack Page 1
  let idx = 0;
  let used = 0;
  const p1Rows = [];
  while (idx < realRows.length) {
    const rh = rowHeights[idx];
    if (p1Rows.length > 0 && used + rh > availP1) break;
    p1Rows.push(realRows[idx]);
    used += rh;
    idx += 1;
  }
  chunks.push({ rows: p1Rows, isFirst: true, isLast: false });

  // Pack remaining pages
  while (idx < realRows.length) {
    const remH = rowHeights.slice(idx).reduce((s, h) => s + h, 0);
    if (remH <= availLast) {
      chunks.push({ rows: realRows.slice(idx), isFirst: false, isLast: true });
      idx = realRows.length;
      break;
    }
    const midRows = [];
    let midUsed = 0;
    while (idx < realRows.length) {
      const rh = rowHeights[idx];
      if (midRows.length > 0 && midUsed + rh > availMid) break;
      midRows.push(realRows[idx]);
      midUsed += rh;
      idx += 1;
    }
    chunks.push({ rows: midRows, isFirst: false, isLast: idx >= realRows.length });
  }

  chunks.forEach((c, cIdx) => {
    c.isFirst = cIdx === 0;
    c.isLast = cIdx === chunks.length - 1;
  });

  if (chunks.length <= 1) return;

  const totalPages = chunks.length;
  const pageClass = page.className;
  const colgroupClone = table.querySelector('colgroup')?.cloneNode(true);

  const makeContDiv = (nextPageNum) => {
    const d = idoc.createElement('div');
    d.style.cssText = 'text-align:right;font-style:italic;font-weight:700;color:#3D2B7D;font-size:12px;padding:8px 10px 4px;margin-top:auto;';
    d.textContent = `Continued on Page ${nextPageNum}...`;
    return d;
  };

  const updateBarfootPage = (bf, pageNum) => {
    const fp = bf?.querySelector('.foot-page');
    if (fp) fp.textContent = `Page ${pageNum} of ${totalPages}`;
  };

  // Rebuild Page 1
  tbody.innerHTML = '';
  chunks[0].rows.forEach((r) => tbody.appendChild(r));
  if (tfootEl) tfootEl.remove();
  const invBotClone = invBot.cloneNode(true);
  invBot.remove();

  wrapper.appendChild(makeContDiv(2));
  const p1Bar = barfoot.cloneNode(true);
  updateBarfootPage(p1Bar, 1);
  wrapper.appendChild(p1Bar);

  // Build continuation pages
  let insertAfter = page;
  for (let cIdx = 1; cIdx < totalPages; cIdx++) {
    const ch = chunks[cIdx];
    const newPage = idoc.createElement('div');
    newPage.className = pageClass;
    const newWrap = idoc.createElement('div');
    newWrap.className = wrapperClass;
    newWrap.style.cssText = 'display:flex;flex-direction:column;width:100%;height:100%;min-height:0;box-sizing:border-box;';

    const topDiv = idoc.createElement('div');
    topDiv.className = 'inv-top';
    if (headerEl) topDiv.appendChild(headerEl.cloneNode(true));
    if (infoEl) topDiv.appendChild(infoEl.cloneNode(true));

    const tableWrap = idoc.createElement('div');
    tableWrap.className = 'table-wrap';
    tableWrap.style.cssText = 'padding:6px 0 0;';
    const newTable = idoc.createElement('table');
    newTable.className = table.className;
    if (colgroupClone) newTable.appendChild(colgroupClone.cloneNode(true));
    if (theadEl) newTable.appendChild(theadEl.cloneNode(true));
    const newTbody = idoc.createElement('tbody');
    ch.rows.forEach((r) => newTbody.appendChild(r));
    newTable.appendChild(newTbody);
    if (ch.isLast && tfootEl) {
      newTable.appendChild(tfootEl.cloneNode(true));
    }
    tableWrap.appendChild(newTable);
    topDiv.appendChild(tableWrap);
    newWrap.appendChild(topDiv);

    if (ch.isLast) {
      const botNode = invBotClone.cloneNode(true);
      updateBarfootPage(botNode.querySelector('.barfoot'), cIdx + 1);
      newWrap.appendChild(botNode);
    } else {
      newWrap.appendChild(makeContDiv(cIdx + 2));
      const midBar = barfoot.cloneNode(true);
      updateBarfootPage(midBar, cIdx + 1);
      newWrap.appendChild(midBar);
    }

    newPage.appendChild(newWrap);
    insertAfter.parentNode.insertBefore(newPage, insertAfter.nextSibling);
    insertAfter = newPage;
  }
};

export const renderHtmlToPdf = async (html, {
  mode = 'save',
  filePrefix = 'DOC',
  docNo = 'N/A',
  partyName = '',
  data = null,
  width = PRINT_PAGE_W,
  fitPage = false,
  printPrefs,
  skipPrintPrefs = false,
  prepareDoc = null,
  splitOverflowPages = false,
  orientation = 'portrait',
  output = 'pdf',
  pageFormat = 'a4'
} = {}) => {
  const { jsPDF } = await import('jspdf');
  const html2canvas = (await import('html2canvas')).default;
  const resolvedPrefs = skipPrintPrefs
    ? null
    : normalizePrintPrefs(printPrefs || getStoredPrintPrefs());
  const htmlWithPrefs = skipPrintPrefs
    ? html
    : applyPrintPrefsToHtml(html, resolvedPrefs);
  const minFitScale = resolvedPrefs ? getPrintMinFitScale(resolvedPrefs) : 0.82;
  let density = resolvedPrefs ? getPrintDensity(resolvedPrefs) : 'base';
  const isLandscape = String(orientation || '').toLowerCase() === 'landscape';

  // Render inside an iframe so document <style> (e.g. * { font-size })
  // cannot leak into the live ERP UI and shrink app fonts on Preview.
  const iframe = document.createElement('iframe');
  iframe.setAttribute('title', 'pdf-render-host');
  iframe.style.cssText = `position:fixed;left:-12000px;top:0;width:${width}px;height:1400px;border:0;opacity:0;pointer-events:none;`;
  document.body.appendChild(iframe);

  const idoc = iframe.contentDocument || iframe.contentWindow.document;
  idoc.open();
  idoc.write(htmlWithPrefs);
  idoc.close();
  const stampRoot = (el) => {
    if (!el || skipPrintPrefs) return;
    el.classList.add(PRINT_ROOT_CLASS, `print-density-${density}`);
  };
  stampRoot(idoc.documentElement);
  stampRoot(idoc.body);

  try {
    await new Promise((r) => {
      if (idoc.readyState === 'complete') {
        requestAnimationFrame(() => requestAnimationFrame(r));
      } else {
        iframe.onload = () => requestAnimationFrame(() => requestAnimationFrame(r));
      }
    });
    // Allow images/fonts inside iframe to settle, then bake SVG paints for html2canvas
    await waitForPrintImages(idoc);
    await new Promise((r) => setTimeout(r, 80));
    bakePrintSvgPaints(idoc.body || idoc.documentElement);

    if (output === 'sheet') {
      return {
        blocks: extractEditableBlocks(idoc),
        orientation: isLandscape ? 'landscape' : 'portrait'
      };
    }

    // Portrait A4 = 210×297, A5 = 148×210, 16:9 = 338.67×190.5 (1280×720).
    const rawFormat = String(pageFormat || 'a4').toLowerCase();
    const is16x9 = rawFormat === '16:9';
    const formatKey = rawFormat === 'a5' ? 'a5' : (is16x9 ? [338.67, 190.5] : 'a4');
    const pageMm = rawFormat === 'a5'
      ? { w: 148, h: 210 }
      : (is16x9 ? { w: 338.67, h: 190.5 } : { w: 210, h: 297 });
    const pageRatio = is16x9
      ? (pageMm.h / pageMm.w)
      : (isLandscape ? (pageMm.w / pageMm.h) : (pageMm.h / pageMm.w));
    const singlePageHeight = Math.round(width * pageRatio);
    if (typeof prepareDoc === 'function') {
      prepareDoc(idoc, { width, singlePageHeight, printPrefs: resolvedPrefs, density });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }

    if (splitOverflowPages) {
      autoPaginateInvoicePages(idoc, singlePageHeight);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }

    // Quotation pages already flow onto extra sheets. Do not shrink the type to force fewer pages.
    const isQuoteDoc = Boolean(idoc.querySelector('.quote-main-table, .terms-wrap'));
    if (!skipPrintPrefs && resolvedPrefs && !isQuoteDoc) {
      const escalate = ['md', 'lg', 'xl'];
      let tierIdx = Math.max(0, escalate.indexOf(density));
      for (let step = 0; step < 3; step++) {
        const pages = [...idoc.querySelectorAll('.pdf-page')];
        if (!pages.length) break;
        let needsMore = false;
        pages.forEach((page) => {
          page.style.height = 'auto';
          page.style.maxHeight = 'none';
          page.style.minHeight = '0';
          page.style.overflow = 'visible';
          page.style.transform = 'none';
          page.style.zoom = '1';
          const h = Math.max(page.scrollHeight, page.offsetHeight || 0);
          if (h > singlePageHeight + 8) needsMore = true;
        });
        if (!needsMore) break;
        tierIdx = Math.min(escalate.length - 1, tierIdx + 1);
        const nextDensity = escalate[tierIdx];
        density = nextDensity;
        [idoc.documentElement, idoc.body].forEach((el) => {
          if (!el) return;
          el.classList.remove('print-density-base', 'print-density-sm', 'print-density-md', 'print-density-lg', 'print-density-xl');
          el.classList.add(PRINT_ROOT_CLASS, `print-density-${nextDensity}`);
        });
        // eslint-disable-next-line no-await-in-loop
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
      // Re-fit after density changes (quotation compact/feature hide must re-run).
      if (typeof prepareDoc === 'function') {
        prepareDoc(idoc, { width, singlePageHeight, printPrefs: resolvedPrefs, density });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
    }

    const pdf = new jsPDF({
      orientation: isLandscape ? 'landscape' : 'portrait',
      unit: 'mm',
      format: formatKey
    });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const margin = 0;
    const usableW = pageW - margin * 2;
    const usableH = pageH - margin * 2;

    const pageNodes = [...idoc.querySelectorAll('.pdf-page')];
    const targets = pageNodes.length
      ? pageNodes
      : [idoc.querySelector('.print-host') || idoc.body?.firstElementChild].filter(Boolean);

    const captureScale = 2;
    const clipCanvasToA4 = (sourceCanvas) => {
      // Exact A4 pixel box at capture scale — keeps right/bottom borders visible
      const expectedW = Math.round(width * captureScale);
      const expectedH = Math.round(expectedW * pageRatio);
      if (
        Math.abs(sourceCanvas.width - expectedW) <= 1 &&
        Math.abs(sourceCanvas.height - expectedH) <= 1
      ) {
        return sourceCanvas;
      }
      const clipped = document.createElement('canvas');
      clipped.width = expectedW;
      clipped.height = expectedH;
      const ctx = clipped.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, expectedW, expectedH);
      ctx.drawImage(sourceCanvas, 0, 0);
      return clipped;
    };

    let pdfHasPage = false;
    const outputImages = output === 'images';
    const pageImages = [];
    const storePage = (canvas) => {
      pageImages.push(canvas.toDataURL('image/png'));
    };

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      const originalCss = target.style.cssText;
      let fitScale = 1;

      target.style.width = `${width}px`;
      target.style.height = 'auto';
      target.style.minHeight = '0';
      target.style.maxHeight = 'none';
      target.style.overflow = 'visible';
      target.style.boxSizing = 'border-box';
      target.style.margin = '0';
      target.style.zoom = '1';
      target.style.transform = 'none';
      layoutFitFooterPages(idoc, singlePageHeight);
      layoutPackingListPages(idoc, singlePageHeight);
      layoutFillOtherPrintPages(idoc, singlePageHeight);
      // Pages were already split in prepareDoc. Do not run it again here:
      // a second pass removes continuation sheets while they are still queued for capture.
      const isQuotationPage = Boolean(
        target.classList?.contains('page2')
        || target.classList?.contains('quot-continue')
        || target.querySelector?.('.quote-main-table')
      );
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const naturalH = Math.max(target.scrollHeight, target.offsetHeight || 0);
      const minorOverflow = fitPage && naturalH <= Math.round(singlePageHeight * 1.12);
      const overflows = naturalH > singlePageHeight + 4;
      // Lock designed pages to A4 when fitPage minor overflow applies, or when splitting isn't needed
      const lockThisPage = (fitPage || pageNodes.length > 0) && (!splitOverflowPages || !overflows || minorOverflow);

      if (isQuotationPage && !overflows) {
        fitScale = 1;
        target.style.height = `${singlePageHeight}px`;
        target.style.minHeight = `${singlePageHeight}px`;
        target.style.maxHeight = `${singlePageHeight}px`;
        target.style.overflow = 'hidden';
      } else if (isQuotationPage && overflows) {
        fitScale = 1;
        const pages = Math.max(2, Math.ceil(naturalH / singlePageHeight));
        target.style.height = 'auto';
        target.style.maxHeight = 'none';
        target.style.minHeight = `${pages * singlePageHeight}px`;
        target.style.overflow = 'visible';
      } else if (lockThisPage) {
        // Auto-fit any locked page that overflows (font/size changes included).
        fitScale = overflows
          ? Math.max(minFitScale, Math.min(1, singlePageHeight / naturalH))
          : 1;
        target.style.height = `${singlePageHeight}px`;
        target.style.minHeight = `${singlePageHeight}px`;
        target.style.maxHeight = `${singlePageHeight}px`;
        target.style.overflow = 'hidden';
        if (fitScale < 1) {
          // Widen layout so after zoom the visual width still fills the page
          target.style.width = `${Math.round(width / fitScale)}px`;
          target.style.zoom = String(fitScale);
        }
      } else if (overflows) {
        const pages = Math.max(1, Math.ceil(naturalH / singlePageHeight));
        target.style.minHeight = `${pages * singlePageHeight}px`;
        target.style.height = 'auto';
        target.style.maxHeight = 'none';
        target.style.overflow = 'visible';
      } else if (pageNodes.length > 0) {
        target.style.height = `${singlePageHeight}px`;
        target.style.minHeight = `${singlePageHeight}px`;
        target.style.maxHeight = `${singlePageHeight}px`;
        target.style.overflow = 'hidden';
      }

      if (!isQuotationPage) {
        layoutFitFooterPages(idoc, singlePageHeight);
        layoutPackingListPages(idoc, singlePageHeight);
        layoutFillOtherPrintPages(idoc, singlePageHeight);
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const captureH = ((lockThisPage || isQuotationPage) && !overflows) || (!overflows && pageNodes.length > 0)
        ? singlePageHeight
        : Math.max(naturalH, target.scrollHeight, singlePageHeight);

      const canvasRaw = await html2canvas(target, {
        scale: captureScale,
        useCORS: true,
        backgroundColor: '#ffffff',
        width,
        windowWidth: width,
        height: captureH,
        windowHeight: captureH,
        x: 0,
        y: 0,
        scrollX: 0,
        scrollY: 0,
        logging: false,
        onclone: (clonedDoc, clonedElement) => {
          bakePrintSvgPaints(clonedDoc.body || clonedDoc.documentElement);
          // Keep the following sheet off this capture so its header is not sliced onto this page.
          clonedDoc.querySelectorAll('.pdf-page').forEach((el) => {
            if (!clonedElement || el === clonedElement || clonedElement.contains(el)) return;
            el.style.setProperty('display', 'none', 'important');
          });
          if (clonedDoc.body) clonedDoc.body.style.background = '#ffffff';
          const pinQuoteFooter = (el) => {
            el.style.setProperty('margin', '0', 'important');
            el.style.setProperty('margin-top', 'auto', 'important');
            el.style.setProperty('flex-shrink', '0', 'important');
          };
          clonedDoc.querySelectorAll('.quot-continue .barfoot, .page2 .barfoot').forEach(pinQuoteFooter);
          if (clonedElement?.querySelector?.('.quote-main-table, .terms-wrap')) {
            clonedElement.querySelectorAll('.barfoot').forEach(pinQuoteFooter);
          }
          if (!lockThisPage && !isQuotationPage && !(pageNodes.length > 0 && !overflows)) return;
          const htmlEl = clonedDoc.documentElement;
          const bodyEl = clonedDoc.body;
          if (htmlEl) {
            htmlEl.style.width = `${width}px`;
            htmlEl.style.margin = '0';
            htmlEl.style.padding = '0';
            htmlEl.style.overflow = 'hidden';
          }
          if (bodyEl) {
            bodyEl.style.width = `${width}px`;
            bodyEl.style.margin = '0';
            bodyEl.style.padding = '0';
            bodyEl.style.overflow = 'hidden';
          }
          clonedDoc.querySelectorAll('.pdf-page, .print-host, .page').forEach((el) => {
            const isQuote = Boolean(el.querySelector?.('.quote-main-table, .terms-wrap, .features, .page2-notes'));
            if (isQuotationPage && overflows && clonedElement && (el === clonedElement || clonedElement.contains(el))) {
              el.style.height = 'auto';
              el.style.maxHeight = 'none';
              el.style.minHeight = '0';
              el.style.overflow = 'visible';
              return;
            }
            const existingTransform = el.style.transform;
            const existingZoom = el.style.zoom;
            el.style.width = (!isQuote && fitScale < 1) ? `${Math.round(width / fitScale)}px` : (el.style.width || `${width}px`);
            el.style.height = `${singlePageHeight}px`;
            el.style.minHeight = `${singlePageHeight}px`;
            el.style.maxHeight = `${singlePageHeight}px`;
            el.style.overflow = 'hidden';
            if (isQuote) {
              // Keep prepareDoc scale/transform — do not reset to zoom.
              if (existingTransform && existingTransform !== 'none') {
                el.style.transform = existingTransform;
                el.style.transformOrigin = 'top left';
              }
              el.style.zoom = existingZoom || '1';
            } else {
              el.style.transform = 'none';
              el.style.zoom = fitScale < 1 ? String(fitScale) : '1';
            }
            el.style.margin = '0';
            el.style.padding = '0';
            el.style.boxSizing = 'border-box';
          });
          clonedDoc.querySelectorAll('.header').forEach((el) => {
            el.style.marginTop = '0';
            el.style.paddingTop = '0';
            el.style.width = '100%';
            el.style.minHeight = '0';
            el.style.height = 'auto';
          });
          clonedDoc.querySelectorAll('.company-strip').forEach((el) => {
            el.style.display = 'flex';
            el.style.flexDirection = 'column';
            el.style.width = '100%';
          });
          clonedDoc.querySelectorAll('.company-strip .dc-strip-addr').forEach((el) => {
            el.style.display = 'flex';
            el.style.alignItems = 'center';
            el.style.justifyContent = 'center';
            el.style.textAlign = 'center';
          });
          clonedDoc.querySelectorAll('.company-strip .dc-strip-contacts').forEach((el) => {
            el.style.display = 'flex';
            el.style.alignItems = 'center';
            el.style.justifyContent = 'space-between';
          });
          clonedDoc.querySelectorAll('.company-strip .dc-ci').forEach((el) => {
            el.style.whiteSpace = 'nowrap';
            el.style.overflow = 'visible';
          });
          clonedDoc.querySelectorAll('.contact-bar').forEach((el) => {
            el.style.width = '100%';
            el.style.boxSizing = 'border-box';
            el.style.margin = '0';
            el.style.overflow = 'visible';
          });
          clonedDoc.querySelectorAll('.contact-bar .citem, .contact-bar .citem span').forEach((el) => {
            el.style.overflow = 'visible';
            el.style.maxWidth = 'none';
            el.style.textOverflow = 'clip';
          });
          clonedDoc.querySelectorAll('.contact-bar .citem.c-tight').forEach((el) => {
            el.style.minWidth = 'max-content';
            el.style.flex = '0 0 auto';
          });
          clonedDoc.querySelectorAll('.contact-bar .citem.c-tight span').forEach((el) => {
            el.style.whiteSpace = 'nowrap';
          });
          // Keep quotation tables fully visible — never clip mid-row in capture clone.
          clonedDoc.querySelectorAll('.quote-main-table, .quote-optional-table, .tables, .tables > div').forEach((el) => {
            el.style.maxHeight = 'none';
            el.style.overflow = 'visible';
            el.style.height = 'auto';
            el.style.flex = '0 0 auto';
          });
          clonedDoc.querySelectorAll('.sheet.quot-features-fill .body-pad').forEach((el) => {
            el.style.flex = '1 1 auto';
            el.style.minHeight = '0';
            el.style.overflow = 'visible';
            el.style.height = 'auto';
          });
          clonedDoc.querySelectorAll('.sheet.quot-features-fill .features').forEach((el) => {
            el.style.display = 'grid';
            el.style.flex = '1 1 auto';
            el.style.alignContent = 'stretch';
            el.style.overflow = 'hidden';
            // Preserve measured fill height from prepareDoc
            if (!el.style.height || el.style.height === 'auto') {
              el.style.minHeight = '0';
            }
          });
          clonedDoc.querySelectorAll('.sheet.quot-features-fill .feat').forEach((el) => {
            el.style.height = '100%';
            el.style.minHeight = '0';
          });
          clonedDoc.querySelectorAll('.sheet:not(.quot-features-fill) .body-pad').forEach((el) => {
            if (!el.closest('.sheet')?.querySelector('.quote-main-table')) return;
            el.style.flex = '0 0 auto';
            el.style.height = 'auto';
            el.style.maxHeight = 'none';
            el.style.overflow = 'visible';
          });
          clonedDoc.querySelectorAll('.sheet.quot-hide-features .features').forEach((el) => {
            el.style.display = 'none';
          });
          clonedDoc.querySelectorAll('.content-wrapper td[valign="top"], .content-wrapper .pad-top').forEach((el) => {
            el.style.paddingTop = '4px';
            el.style.verticalAlign = 'top';
          });
          clonedDoc.querySelectorAll('.f3-body, .f3-body ol, .f3-body li, .f3-body .term-line').forEach((el) => {
            el.style.whiteSpace = 'normal';
            el.style.overflow = 'visible';
            el.style.wordBreak = 'normal';
            el.style.overflowWrap = 'break-word';
          });
          clonedDoc.querySelectorAll('table.footer3 td.f3col').forEach((el) => {
            el.style.display = 'table-cell';
            const notePage = clonedDoc.querySelector('.cn-page, .dn-page');
            el.style.height = notePage ? '100px' : '128px';
            el.style.maxHeight = 'none';
            el.style.overflow = 'visible';
            el.style.verticalAlign = 'top';
          });
          clonedDoc.querySelectorAll('table.footer3 .f3-body, table.footer3 .sig-body').forEach((el) => {
            el.style.display = 'block';
            el.style.flex = 'none';
            el.style.height = 'auto';
            el.style.minHeight = '0';
            el.style.overflow = 'visible';
          });
          clonedDoc.querySelectorAll('table.footer3 .sig-space').forEach((el) => {
            el.style.display = 'block';
            el.style.flex = 'none';
            el.style.height = '88px';
            el.style.minHeight = '88px';
            el.style.maxHeight = '88px';
          });
          clonedDoc.querySelectorAll('.sig-col .sig-line, .sig-line').forEach((el) => {
            el.style.margin = '0';
            el.style.visibility = 'visible';
            el.style.display = 'block';
            el.style.color = '#231f20';
            el.style.webkitTextFillColor = '#231f20';
          });
          clonedDoc.querySelectorAll('.footer3, .barfoot').forEach((el) => {
            el.style.overflow = 'visible';
            el.style.flexShrink = '0';
          });
          clonedDoc.querySelectorAll('.barfoot').forEach((el) => {
            el.style.display = 'grid';
            el.style.gridTemplateColumns = '1fr auto 1fr';
            el.style.alignItems = 'center';
            el.style.columnGap = '12px';
            el.style.lineHeight = '1.35';
            el.style.minHeight = '32px';
            el.style.paddingTop = el.style.paddingTop || '8px';
            el.style.paddingBottom = '10px';
            el.querySelectorAll('.foot-msg').forEach((msg) => {
              msg.style.textAlign = 'center';
              msg.style.justifySelf = 'center';
            });
            el.querySelectorAll('.foot-page').forEach((pageNo) => {
              pageNo.style.justifySelf = 'end';
              pageNo.style.textAlign = 'right';
            });
          });
          layoutFitFooterPages(clonedDoc, singlePageHeight);
          layoutPackingListPages(clonedDoc, singlePageHeight);
          layoutFillOtherPrintPages(clonedDoc, singlePageHeight);
        }
      });

      target.style.cssText = originalCss;

      if (lockThisPage || (!overflows && pageNodes.length > 0)) {
        const canvas = clipCanvasToA4(canvasRaw);
        if (outputImages) {
          storePage(canvas);
          continue;
        }
        if (pdfHasPage) pdf.addPage();
        pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, pageW, pageH);
        pdfHasPage = true;
        continue;
      }

      // Overflowing sheet: slice full-bleed A4 pages so nothing is clipped
      if (splitOverflowPages && overflows) {
        const expectedW = Math.round(width * captureScale);
        const pageHpx = Math.round(expectedW * pageRatio);
        let yPx = 0;
        let pageIndex = 0;
        while (yPx < canvasRaw.height - 1) {
          const sliceH = Math.min(pageHpx, canvasRaw.height - yPx);
          const pageCanvas = document.createElement('canvas');
          pageCanvas.width = expectedW;
          pageCanvas.height = pageHpx;
          const ctx = pageCanvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, expectedW, pageHpx);
          ctx.drawImage(
            canvasRaw,
            0, yPx, Math.min(canvasRaw.width, expectedW), sliceH,
            0, 0, Math.min(canvasRaw.width, expectedW), sliceH
          );
          if (outputImages) {
            storePage(pageCanvas);
          } else {
            if (pdfHasPage || pageIndex > 0) pdf.addPage();
            pdf.addImage(pageCanvas.toDataURL('image/png'), 'PNG', 0, 0, pageW, pageH);
            pdfHasPage = true;
          }
          yPx += sliceH;
          pageIndex += 1;
        }
        continue;
      }

      const canvas = canvasRaw;
      const imgW = usableW;
      const pxPerMm = canvas.width / imgW;
      const pageHeightPx = usableH * pxPerMm;
      let yPx = 0;
      let pageIndex = 0;
      while (yPx < canvas.height - 1) {
        const sliceH = Math.min(pageHeightPx, canvas.height - yPx);
        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = canvas.width;
        pageCanvas.height = Math.ceil(sliceH);
        const ctx = pageCanvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        ctx.drawImage(canvas, 0, yPx, canvas.width, sliceH, 0, 0, canvas.width, sliceH);
        const sliceHmm = sliceH / pxPerMm;
        if (outputImages) {
          storePage(pageCanvas);
        } else {
          if (pdfHasPage || pageIndex > 0) pdf.addPage();
          pdf.addImage(pageCanvas.toDataURL('image/png'), 'PNG', margin, margin, imgW, sliceHmm);
          pdfHasPage = true;
        }
        yPx += sliceH;
        pageIndex += 1;
      }
    }

    if (outputImages) {
      return { pages: pageImages, orientation: isLandscape ? 'landscape' : 'portrait' };
    }

    const downloadName = buildPdfDownloadFileName({
      filePrefix,
      docNo,
      partyName,
      data
    });
    const titleBase = downloadName.replace(/\.pdf$/i, '');

    if (mode === 'view') {
      const url = pdf.output('bloburl');
      const win = window.open(url, '_blank');
      if (win) win.document.title = titleBase;
    } else {
      pdf.save(downloadName);
    }
  } finally {
    iframe.remove();
  }
};

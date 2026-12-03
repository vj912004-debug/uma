import { formatQty } from './numberFormat';
import { mergeCompanyProfile } from './companyProfile';
import { formatPdfDateDmy } from './taxInvoiceLayout';
import {
  escHtml,
  fmtQty,
  buildPrintBrandHtml,
  applyPrintPrefsToHtml,
  renderHtmlToPdf,
  loadUmaAppData,
  buildStatusBar,
  PRINT_FOOTER_MESSAGES,
  layoutPackingListPages
} from './printTheme';
import {
  alignDrumRowsToProducts,
  countPackingDrums,
  getReceiptProductNames,
  packingRowStaysWithAnchor,
  plRowMicron,
  receiptProductOptions
} from './receiptProducts';

const parseWeight = (value) => {
  if (value === '' || value === null || value === undefined) return 0;
  return parseFloat(value) || 0;
};

const padDrums = (n) => {
  const v = parseInt(n, 10);
  if (!Number.isFinite(v) || v < 0) return '00';
  return String(v).padStart(2, '0');
};

const isLumpBatch = (batch = {}) => {
  const text = `${batch.batchNo || ''} ${batch.drumNo || ''} ${batch.productName || ''}`.toLowerCase();
  return /(?:sieving\s*)?lumps?/.test(text);
};

const lumpsForProductName = (data, productName, totalLumps, groupCount, groupIndex = 0) => {
  const map = data.productSievingLumps && typeof data.productSievingLumps === 'object'
    ? data.productSievingLumps
    : null;
  if (map && Object.keys(map).length > 0) {
    const want = normKey(productName);
    const hit = Object.entries(map).find(([k]) => normKey(k) === want);
    if (hit) return parseWeight(hit[1]);
    // Map exists but this product has no entry — don't invent a value.
    return 0;
  }
  // No per-product map: use shared lumps on the sole product, or last product when multi.
  if (groupCount <= 1) return totalLumps;
  if (groupIndex === groupCount - 1) return totalLumps;
  return 0;
};

const normKey = (s) => String(s || '').trim().toLowerCase();

export const packingBatchIdentity = (row) => {
  const anchor = String(row?.anchorBatch || '').trim();
  if (packingRowStaysWithAnchor(row) && anchor && anchor !== '—') return anchor;
  return String(row?.batchNo ?? '').trim() || '—';
};

export const packingBatchLumpKey = (productName, micron, batchNo) =>
  [normKey(productName), normKey(micron), normKey(batchNo || '—')].join('|||');

export const readPackingBatchLumps = (map, productName, micron, batchNo) => {
  if (!map || typeof map !== 'object') return undefined;
  const exact = packingBatchLumpKey(productName, micron, batchNo);
  if (map[exact] !== undefined && map[exact] !== null) return map[exact];
  const loose = packingBatchLumpKey(productName, '', batchNo);
  if (!normKey(micron) && map[loose] !== undefined && map[loose] !== null) return map[loose];
  const wantProd = normKey(productName);
  const wantBatch = normKey(batchNo || '—');
  const wantMicron = normKey(micron);
  const hit = Object.entries(map).find(([key]) => {
    const [product, rowMicron, batch] = String(key).split('|||');
    if (normKey(product) !== wantProd || normKey(batch) !== wantBatch) return false;
    if (!wantMicron || !normKey(rowMicron)) return true;
    return normKey(rowMicron) === wantMicron;
  });
  return hit ? hit[1] : undefined;
};

const rowNet = (batch) => {
  const gross = parseWeight(batch.gross);
  const tare = parseWeight(batch.tare);
  if (batch.net !== '' && batch.net !== null && batch.net !== undefined) {
    return parseWeight(batch.net);
  }
  return Math.max(0, gross - tare);
};

const rowMatchesProduct = (batch, name) => {
  const want = normKey(name);
  if (!want) return false;
  const raw = String(batch?.productName || '').trim();
  if (!raw) return false;
  if (normKey(raw) === want) return true;
  return raw.split(',').map((part) => normKey(part)).filter(Boolean).includes(want);
};

const expectedGroupRows = (data, name) => {
  const sum = (data.productSummaries || []).find((p) => normKey(p.prodName) === normKey(name));
  if (!sum) return 0;
  const drums = parseInt(sum.drums, 10);
  if (Number.isFinite(drums) && drums > 0) return drums;
  const count = parseInt(sum.batchCount, 10);
  return Number.isFinite(count) && count > 0 ? count : 0;
};

const buildProductGroups = (batches, data, extraNames = []) => {
  const names = [];
  const addName = (name) => {
    String(name || '').split(',').forEach((part) => {
      const t = String(part || '').trim();
      if (!t || /^empty\s*drums?$/i.test(t)) return;
      if (names.some((n) => normKey(n) === normKey(t))) return;
      names.push(t);
    });
  };

  extraNames.forEach(addName);
  (data.productSummaries || []).forEach((p) => addName(p.prodName));
  batches.forEach((b) => addName(b.productName));
  addName(data.productName);

  const used = new Set();
  const take = (pred) => {
    const rows = [];
    batches.forEach((b, i) => {
      if (used.has(i) || !pred(b)) return;
      used.add(i);
      rows.push(b);
    });
    return rows;
  };

  const groups = names.map((name) => ({
    name,
    rows: take((b) => rowMatchesProduct(b, name))
  }));

  const leftover = take(() => true);
  if (leftover.length) {
    if (!groups.length) {
      groups.push({
        name: String(data.productName || 'Product').split(',')[0].trim() || 'Product',
        rows: leftover
      });
    } else {
      let li = 0;
      groups.forEach((group) => {
        const need = Math.max(0, expectedGroupRows(data, group.name) - group.rows.length);
        if (need > 0 && li < leftover.length) {
          group.rows.push(...leftover.slice(li, li + need));
          li += need;
        }
      });
      leftover.slice(li).forEach((row) => {
        const empty = groups.find((g) => !g.rows.length);
        (empty || groups[groups.length - 1]).rows.push(row);
      });
    }
  }

  const filled = groups.filter((g) => g.rows.length);
  const base = filled.length
    ? filled
    : [{ name: names[0] || String(data.productName || '').split(',')[0].trim() || 'Product', rows: [] }];

  // One printed block per micron when a product has more than one PSD.
  const split = [];
  base.forEach((group, productIndex) => {
    const blocks = [];
    const seen = new Map();
    group.rows.forEach((row) => {
      const micron = String(row.psdReq || '').trim();
      const id = micron.toLowerCase();
      if (!seen.has(id)) {
        const block = { ...group, micron, rows: [] };
        seen.set(id, block);
        blocks.push(block);
      }
      seen.get(id).rows.push(row);
    });
    const named = blocks.filter((block) => block.micron);
    if (named.length > 1 || (named.length === 1 && blocks.length > 1)) {
      blocks.forEach((block, index) => {
        split.push({
          ...block,
          name: group.name,
          lumpName: group.name,
          includeLumps: index === 0,
          productIndex,
          productCount: base.length
        });
      });
    } else {
      split.push({
        ...group,
        lumpName: group.name,
        includeLumps: true,
        micron: named[0]?.micron || '',
        productIndex,
        productCount: base.length
      });
    }
  });
  return split;
};

export const buildPackingListHtml = (data, profileInput) => {
  const profile = mergeCompanyProfile(profileInput);
  const appData = data.appData || loadUmaAppData();
  const mr = (appData.materialReceipts || []).find((r) => r.id && r.id === data.receiptId) || null;
  const prodOpts = mr ? receiptProductOptions(mr, appData) : {};
  const mrProductNames = mr ? getReceiptProductNames(mr, prodOpts) : [];
  const rawBatches = (data.batches || []).filter((batch) => {
    const hasWeight = parseWeight(batch.gross) > 0 || parseWeight(batch.tare) > 0 || parseWeight(batch.net) > 0;
    const hasId = String(batch.batchNo || '').trim() || String(batch.drumNo ?? '').trim();
    return hasWeight || hasId;
  });

  let sievingLumps = parseWeight(
    data.sievingLumps ?? data.sievingLumpsNet ?? data.lumpsNet ?? data.lumpsNetWeight ?? ''
  );
  if (data.productSievingLumps && typeof data.productSievingLumps === 'object') {
    const sumLumps = Object.values(data.productSievingLumps).reduce((acc, v) => acc + parseWeight(v), 0);
    if (sumLumps > 0) sievingLumps = sumLumps;
  }
  const batches = [];
  rawBatches.forEach((batch) => {
    if (isLumpBatch(batch)) {
      const net = rowNet(batch);
      if (net > 0 && sievingLumps <= 0) sievingLumps = net;
      return;
    }
    batches.push(batch);
  });

  const plNo = escHtml(data.plNo || '');
  const plDate = escHtml(formatPdfDateDmy(data.date) || '');
  const taggedBatches = mr ? alignDrumRowsToProducts(batches, mr, prodOpts) : batches;
  const productGroups = buildProductGroups(taggedBatches, data, mrProductNames);

  const colgroup = `
          <colgroup>
            <col style="width:10%">
            <col style="width:28%">
            <col style="width:12%">
            <col style="width:16.67%">
            <col style="width:16.67%">
            <col style="width:16.66%">
          </colgroup>`;

  const thead = `
          <thead>
            <tr>
              <th>Sr. No.</th>
              <th>Batch No.</th>
              <th>Drum No.</th>
              <th>Gross Wt. (kg)</th>
              <th>Tare Wt. (kg)</th>
              <th>Net Wt. (kg)</th>
            </tr>
          </thead>`;

  const productBlocksHtml = productGroups.map((group, groupIndex) => {
    let productNet = 0;
    // Group drum rows by batch no. so lumps can print under each batch.
    const byBatch = [];
    const batchMap = {};
    group.rows.forEach((batch) => {
      const anchor = String(batch.anchorBatch || '').trim();
      const key = (packingRowStaysWithAnchor(batch) && anchor && anchor !== '—')
        ? anchor
        : (String(batch.batchNo ?? '').trim() || '—');
      if (!batchMap[key]) {
        batchMap[key] = { batchNo: key, rows: [] };
        byBatch.push(batchMap[key]);
      }
      batchMap[key].rows.push(batch);
    });
    const batchList = byBatch.length ? byBatch : [{ batchNo: '—', rows: group.rows }];
    const hasBatchLumpsMap = data.batchSievingLumps && typeof data.batchSievingLumps === 'object'
      && Object.keys(data.batchSievingLumps).length > 0;
    const legacyProductLumps = group.includeLumps === false
      ? 0
      : lumpsForProductName(
        data,
        group.lumpName || group.name,
        sievingLumps,
        group.productCount || productGroups.length,
        group.productIndex ?? groupIndex
      );

    const bodyRows = batchList.map((batchGroup, bIdx) => {
      let batchGross = 0;
      let batchTare = 0;
      let batchNet = 0;
      const drumRows = batchGroup.rows.map((batch, idx) => {
        const gross = parseWeight(batch.gross);
        const tare = parseWeight(batch.tare);
        const net = rowNet(batch);
        batchGross += gross;
        batchTare += tare;
        batchNet += net;
        productNet += net;
        const sr = batchList.slice(0, bIdx).reduce((n, g) => n + g.rows.length, 0) + idx + 1;
        return `
            <tr>
              <td>${sr}</td>
              <td class="batch">${escHtml(batch.batchNo || '')}</td>
              <td>${escHtml(batch.drumNo ?? '')}</td>
              <td class="num">${gross > 0 ? fmtQty(gross) : ''}</td>
              <td class="num">${tare > 0 ? fmtQty(tare) : ''}</td>
              <td class="num">${net > 0 ? fmtQty(net) : ''}</td>
            </tr>`;
      }).join('');

      const sample = batchGroup.rows[0] || {};
      const mappedLumps = hasBatchLumpsMap
        ? parseWeight(readPackingBatchLumps(
          data.batchSievingLumps,
          group.lumpName || group.name,
          plRowMicron(sample, mr) || group.micron || sample.psdReq || '',
          batchGroup.batchNo
        ))
        : 0;
      // Prefer per-batch map; if keys do not match, still print shared/product lumps once.
      const batchLumps = mappedLumps > 0
        ? mappedLumps
        : (bIdx === 0 ? legacyProductLumps : 0);
      if (batchLumps > 0) productNet += batchLumps;
      const lumpsRow = batchLumps > 0 ? `
            <tr class="special-row">
              <td colspan="5" class="special-label">Lumps — Batch ${escHtml(batchGroup.batchNo)}</td>
              <td class="num">${fmtQty(batchLumps)}</td>
            </tr>` : '';
      const emptyRaw = readPackingBatchLumps(
        data.batchPartyEmptyDrums,
        group.lumpName || group.name,
        plRowMicron(sample, mr) || group.micron || sample.psdReq || '',
        batchGroup.batchNo
      );
      const hasEmptyDrums = emptyRaw !== undefined && emptyRaw !== null && emptyRaw !== '';
      const emptyDrumsRow = hasEmptyDrums ? `
            <tr class="special-row">
              <td colspan="5" class="special-label">Party Empty Drums — Batch ${escHtml(batchGroup.batchNo)}</td>
              <td class="num">${formatQty(emptyRaw)}</td>
            </tr>` : '';
      const batchTotalRow = `
            <tr class="special-row">
              <td colspan="3" class="special-label">TOTAL — Batch ${escHtml(batchGroup.batchNo)}</td>
              <td class="num">${batchGross > 0 ? fmtQty(batchGross) : ''}</td>
              <td class="num">${batchTare > 0 ? fmtQty(batchTare) : ''}</td>
              <td class="num">${fmtQty(batchNet + batchLumps)}</td>
            </tr>`;

      const gap = bIdx < batchList.length - 1 ? `
            <tr class="batch-gap"><td>&nbsp;</td><td class="batch"></td><td></td><td class="num"></td><td class="num"></td><td class="num"></td></tr>
            <tr class="batch-gap"><td>&nbsp;</td><td class="batch"></td><td></td><td class="num"></td><td class="num"></td><td class="num"></td></tr>` : '';
      return `${drumRows}${lumpsRow}${emptyDrumsRow}${batchTotalRow}${gap}`;
    }).join('');

    const qtyText = `${fmtQty(productNet)} KGS`;
    const drumsText = padDrums(countPackingDrums(group.rows));

    return `
      <section class="product-block">
        <div class="pl-meta">
          <div class="meta-field"><span class="lbl">Name of Product</span><span class="colon">:</span><span class="val">${escHtml(group.name) || '&nbsp;'}</span></div>
          <div class="meta-field"><span class="lbl">Date</span><span class="colon">:</span><span class="val">${plDate || '&nbsp;'}</span></div>
          <div class="meta-field"><span class="lbl">Total Quantity</span><span class="colon">:</span><span class="val">${escHtml(qtyText) || '&nbsp;'}</span></div>
          <div class="meta-field"><span class="lbl">Total Drums</span><span class="colon">:</span><span class="val">${escHtml(drumsText)}</span></div>
        </div>
        <div class="table-wrap">
          <table class="items">
            ${colgroup}
            ${thead}
            <tbody>
              ${bodyRows || `
            <tr>
              <td>&nbsp;</td><td class="batch"></td><td></td><td class="num"></td><td class="num"></td><td class="num"></td>
            </tr>`}
            </tbody>
            <tfoot>
              <tr class="total-row">
                <td></td>
                <td></td>
                <td></td>
                <td></td>
                <td class="total-label">TOTAL</td>
                <td class="num">${fmtQty(productNet)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>UMA MICRON - Packing List</title>
<style>
  :root{
    --purple:#3D2B7D;
    --purple-dark:#3D2B7D;
    --lav-bg:#EFEAF7;
    --lav-border:#CFC4EA;
    --green:#2fa84f;
    --text:#231f20;
  }
  *{box-sizing:border-box;margin:0;padding:0;font-family:Cambria,Georgia,serif;}
  html,body{margin:0;padding:0;background:#fff;color:var(--text);}
  .page{
    width:794px;min-height:1123px;padding:0;margin:0;background:#fff;
    display:flex;flex-direction:column;box-sizing:border-box;overflow:visible;
  }
  .sheet{
    flex:1;border:2px solid var(--purple);padding:4px 10px 0;
    display:flex;flex-direction:column;box-sizing:border-box;min-height:0;overflow:visible;
  }

  .header{
    display:flex;justify-content:space-between;align-items:stretch;gap:16px;
    margin:0 0 4px;padding:0 0 4px;flex:0 0 auto;min-width:0;
    border-bottom:1.5px solid var(--purple);
  }
  .brand{display:flex;align-items:center;gap:10px;min-width:0;flex:1 1 auto;}
  .logo{width:64px;height:64px;flex-shrink:0;}
  .logo img,.logo svg{width:100%;height:100%;object-fit:contain;display:block;}
  .brand-lockup{width:100%;max-width:280px;height:70px;flex-shrink:1;min-width:0;display:flex;align-items:center;}
  .brand-lockup img{width:100%;height:100%;object-fit:contain;object-position:left center;display:block;}
  .brand-text{min-width:0;}
  .brand-text h1{
    margin:0;font-size:30px;letter-spacing:.4px;color:var(--purple);
    line-height:1.1;text-transform:uppercase;
  }
  .brand-text .tagline{
    color:var(--green);font-weight:700;font-size:13px;margin-top:2px;line-height:1.2;
  }
  .tax-invoice-box{
    background:var(--purple);color:#fff;text-align:center;padding:6px 14px;
    flex:0 0 auto;min-width:200px;min-height:64px;border-radius:6px;box-sizing:border-box;
    display:flex;flex-direction:column;justify-content:center;align-items:center;
  }
  .tax-invoice-box .ti-title{
    font-size:22px;font-weight:800;margin:0;padding:0;line-height:1.05;
    letter-spacing:.5px;white-space:nowrap;
  }
  .tax-invoice-box .ti-sub{
    margin:4px 0 0;background:#fff;color:var(--purple);font-size:11px;font-weight:800;
    padding:2px 8px;border-radius:3px;line-height:1.2;white-space:nowrap;
  }

  .products{flex:0 0 auto;min-height:0;overflow:visible;display:flex;flex-direction:column;}
  .product-block{flex:0 0 auto;margin:0 0 16px;}
  .product-block:last-child{margin-bottom:8px;}

  .pl-meta{
    display:grid;grid-template-columns:1.2fr 1fr;gap:2px 28px;
    margin:0 0 8px;padding:0;flex:0 0 auto;
    border:none;background:transparent;
  }
  .meta-field{
    display:flex;align-items:baseline;min-width:0;font-size:13px;line-height:1.4;
  }
  .meta-field .lbl{
    font-weight:700;color:var(--purple);white-space:nowrap;flex:0 0 118px;
  }
  .meta-field .colon{
    font-weight:700;color:var(--purple);flex:0 0 auto;padding:0 8px 0 0;
  }
  .meta-field .val{
    font-weight:600;color:var(--text);flex:1 1 auto;min-width:0;
    overflow-wrap:break-word;word-break:break-word;
  }

  .table-wrap{
    flex:0 0 auto;min-height:0;margin:0;overflow:visible;
  }
  table.items{
    width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px;
    background:#fff;height:auto;
  }
  table.items thead,
  table.items tfoot{height:1px;}
  table.items thead th{
    background:var(--purple);color:#fff;font-weight:700;padding:7px 8px;
    text-align:center;vertical-align:middle;border:1px solid rgba(255,255,255,.55);
    line-height:1.25;white-space:nowrap;
  }
  table.items tbody td,
  table.items tfoot td{
    border:1px solid var(--lav-border);padding:5px 8px;text-align:center;
    vertical-align:middle;background:#fff;color:var(--text);
    height:auto;min-height:22px;font-weight:600;line-height:1.3;
    overflow-wrap:break-word;word-break:break-word;white-space:normal;
  }
  table.items tbody td.batch{padding:5px 10px;}
  table.items tbody td.num,
  table.items tfoot td.num{text-align:center;font-variant-numeric:tabular-nums;}
  table.items tbody tr.special-row td,
  table.items tfoot tr.total-row td{
    background:var(--lav-bg);color:var(--purple-dark);font-weight:800;
    border-color:var(--purple);padding:6px 8px;
  }
  table.items td.special-label,
  table.items td.total-label{
    font-weight:800;text-align:center;white-space:nowrap;color:var(--purple);
  }

  .barfoot{
    background:var(--purple);color:#fff;margin:auto -10px 0 -10px;padding:7px 14px;
    display:flex;justify-content:space-between;align-items:center;gap:8px;
    font-size:12px;flex-shrink:0;min-width:0;
  }
  .barfoot span{min-width:0;overflow-wrap:anywhere;}

  table.items tbody tr:nth-child(even):not(.filler-row):not(.batch-gap) td{background:#EFEAF7;}
  table.items tbody tr.batch-gap td{background:#fff;}
</style>
</head>
<body>
  <div class="page pdf-page pl-page">
    <div class="sheet">
      <div class="header">
        <div class="brand">
      ${buildPrintBrandHtml(profile, {
        companyName: profile.companyName || 'UMA MICRON',
        tagline: profile.tagline || "Micronization of API's"
      })}
    </div>
        <div class="tax-invoice-box">
          <div class="ti-title">PACKING LIST</div>
          <div class="ti-sub">${plNo || 'ORIGINAL'}</div>
        </div>
      </div>

      <div class="products">
        ${productBlocksHtml}
      </div>

      ${buildStatusBar('Page 1 of 1', PRINT_FOOTER_MESSAGES.PL)}
    </div>
  </div>
</body>
</html>`;
};

const pageContentHeight = (page) => {
  page.style.setProperty('height', 'auto', 'important');
  page.style.setProperty('max-height', 'none', 'important');
  page.style.setProperty('min-height', '0', 'important');
  page.style.setProperty('overflow', 'visible', 'important');
  const sheet = page.querySelector('.sheet');
  if (sheet) {
    sheet.style.setProperty('height', 'auto', 'important');
    sheet.style.setProperty('max-height', 'none', 'important');
    sheet.style.setProperty('overflow', 'visible', 'important');
  }
  return Math.max(page.scrollHeight, page.offsetHeight || 0);
};

/**
 * Split a tall packing list into A4 pages. Each page repeats the first-page
 * header (logo, company, PACKING LIST) and footer. Rows move whole, so a
 * page break never drops a drum.
 */
export const paginatePackingListPages = (doc, pageHeight) => {
  if (!doc || !pageHeight) return;
  layoutPackingListPages(doc, pageHeight);
  const limit = pageHeight - 28;

  const openSection = (productsEl, seg) => {
    const section = doc.createElement('section');
    section.className = 'product-block';
    if (seg.meta) section.appendChild(seg.meta.cloneNode(true));
    const wrap = doc.createElement('div');
    wrap.className = 'table-wrap';
    const table = doc.createElement('table');
    table.className = 'items';
    if (seg.colgroup) table.appendChild(seg.colgroup.cloneNode(true));
    if (seg.thead) table.appendChild(seg.thead.cloneNode(true));
    const tbody = doc.createElement('tbody');
    table.appendChild(tbody);
    wrap.appendChild(table);
    section.appendChild(wrap);
    productsEl.appendChild(section);
    return { section, tbody, table };
  };

  const splitPage = (page) => {
    page.querySelectorAll('tr.filler-row').forEach((row) => row.remove());
    if (pageContentHeight(page) <= pageHeight + 8) return;
    const sheet = page.querySelector('.sheet');
    const header = page.querySelector('.header');
    const foot = page.querySelector('.barfoot');
    const products = page.querySelector('.products');
    if (!sheet || !header || !products) return;

    const segments = [...products.children].filter((el) => el.classList?.contains('product-block')).map((block) => ({
      meta: block.querySelector('.pl-meta'),
      colgroup: block.querySelector('colgroup'),
      thead: block.querySelector('thead'),
      tfoot: block.querySelector('tfoot'),
      rows: [...block.querySelectorAll('tbody > tr')]
    })).filter((seg) => seg.rows.length || seg.meta);
    if (!segments.length) return;

    products.textContent = '';
    let pageEl = page;
    let productsEl = products;
    let after = page;
    let current = null;

    const startPage = () => {
      const next = doc.createElement('div');
      next.className = page.className;
      const nextSheet = doc.createElement('div');
      nextSheet.className = sheet.className || 'sheet';
      nextSheet.appendChild(header.cloneNode(true));
      const nextProducts = doc.createElement('div');
      nextProducts.className = 'products';
      nextSheet.appendChild(nextProducts);
      if (foot) nextSheet.appendChild(foot.cloneNode(true));
      next.appendChild(nextSheet);
      after.parentNode.insertBefore(next, after.nextSibling);
      after = next;
      pageEl = next;
      productsEl = nextProducts;
      current = null;
    };

    segments.forEach((seg) => {
      const rows = seg.rows.length ? seg.rows : [null];
      rows.forEach((row, idx) => {
        const isLast = idx === rows.length - 1;
        if (!current || current.seg !== seg) current = { seg, ...openSection(productsEl, seg) };
        if (row) current.tbody.appendChild(row);
        let footRow = null;
        if (isLast && seg.tfoot) {
          footRow = seg.tfoot.cloneNode(true);
          current.table.appendChild(footRow);
        }
        const alone = current.tbody.children.length <= 1 && productsEl.children.length === 1;
        if (!alone && pageContentHeight(pageEl) > limit) {
          if (footRow) footRow.remove();
          if (row) row.remove();
          if (!current.tbody.children.length) current.section.remove();
          startPage();
          current = { seg, ...openSection(productsEl, seg) };
          if (row) current.tbody.appendChild(row);
          if (isLast && seg.tfoot) current.table.appendChild(seg.tfoot.cloneNode(true));
        }
      });
    });
  };

  [...doc.querySelectorAll('.pl-page')].forEach(splitPage);

  const pages = [...doc.querySelectorAll('.pl-page')];
  const total = Math.max(1, pages.length);
  pages.forEach((page, index) => {
    const label = page.querySelector('.foot-page');
    if (label) label.textContent = `Page ${index + 1} of ${total}`;
  });
};

export const renderPackingListPdf = async (data, { mode = 'save', printPrefs, output } = {}) => {
  const html = applyPrintPrefsToHtml(buildPackingListHtml(data, data.companyProfile), printPrefs);
  return renderHtmlToPdf(html, {
    mode,
    filePrefix: 'PL',
    docNo: data.plNo || 'N/A',
    partyName: data.partyName || '',
    data,
    fitPage: true,
    splitOverflowPages: true,
    printPrefs,
    output,
    prepareDoc: (doc, ctx) => paginatePackingListPages(doc, ctx?.singlePageHeight)
  });
};

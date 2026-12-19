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
  isEmptyDrumsBatch,
  isLinerPackingRow,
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
  if (map[exact] !== undefined && map[exact] !== null && map[exact] !== '') return map[exact];
  const wantProd = normKey(productName);
  const wantBatch = normKey(batchNo || '—');
  const wantMicron = normKey(micron);
  const entries = Object.entries(map).map(([key, value]) => {
    const [product, rowMicron, batch] = String(key).split('|||');
    return {
      product: normKey(product),
      micron: normKey(rowMicron),
      batch: normKey(batch),
      value
    };
  }).filter((entry) => entry.value !== undefined && entry.value !== null && entry.value !== '');
  const sameBatch = entries.filter((entry) => entry.batch === wantBatch);
  const sameProduct = wantProd
    ? sameBatch.filter((entry) => entry.product === wantProd)
    : sameBatch;
  const pool = sameProduct.length ? sameProduct : (sameBatch.length === 1 ? sameBatch : []);
  if (!pool.length) return undefined;
  if (wantMicron) {
    const micronHit = pool.find((entry) => entry.micron === wantMicron);
    if (micronHit) return micronHit.value;
  }
  return pool.length === 1 ? pool[0].value : undefined;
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
      leftover.forEach((row) => {
        const named = String(row.productName || '').trim();
        const namedGroup = named
          ? groups.find((group) => normKey(group.name) === normKey(named))
          : null;
        if (namedGroup) {
          namedGroup.rows.push(row);
          return;
        }
        const batch = normKey(row.batchNo);
        const byBatch = batch
          ? groups.find((group) => group.rows.some((existing) => normKey(existing.batchNo) === batch))
          : null;
        (byBatch || groups[groups.length - 1]).rows.push(row);
      });
    }
  }

  const filled = groups.filter((g) => g.rows.length);
  const base = filled.length
    ? filled
    : [{ name: names[0] || String(data.productName || '').split(',')[0].trim() || 'Product', rows: [] }];

  // One printed block per real micron. Rows with no micron stay on that product
  // so an unfilled drum does not become a second copy of the same product.
  const split = [];
  base.forEach((group, productIndex) => {
    const micronOfBatch = new Map();
    group.rows.forEach((row) => {
      const micron = String(row.psdReq || '').trim();
      const batch = normKey(row.batchNo);
      if (micron && batch && !micronOfBatch.has(batch)) micronOfBatch.set(batch, micron);
    });
    const distinct = [...new Set(
      group.rows.map((row) => String(row.psdReq || '').trim().toLowerCase()).filter(Boolean)
    )];
    if (distinct.length <= 1) {
      const micron = group.rows.map((row) => String(row.psdReq || '').trim()).find(Boolean) || '';
      split.push({
        ...group,
        lumpName: group.name,
        includeLumps: true,
        micron,
        productIndex,
        productCount: base.length
      });
      return;
    }
    const blocks = [];
    const seen = new Map();
    group.rows.forEach((row) => {
      const own = String(row.psdReq || '').trim();
      const micron = own || micronOfBatch.get(normKey(row.batchNo)) || '';
      const id = micron.toLowerCase() || '__same__';
      if (!seen.has(id)) {
        const block = { ...group, micron, rows: [] };
        seen.set(id, block);
        blocks.push(block);
      }
      seen.get(id).rows.push(row);
    });
    const unnamed = seen.get('__same__');
    if (unnamed && blocks.length > 1) {
      const host = blocks.find((block) => block !== unnamed) || blocks[0];
      host.rows.push(...unnamed.rows);
      const dropAt = blocks.indexOf(unnamed);
      if (dropAt >= 0) blocks.splice(dropAt, 1);
    }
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
  });
  return split;
};

const rowHasWeight = (row) =>
  parseWeight(row?.gross) > 0 || parseWeight(row?.tare) > 0 || rowNet(row) > 0;

const rowWeightSig = (row) =>
  `${parseWeight(row?.gross)}|${parseWeight(row?.tare)}|${rowNet(row)}`;

/** One drum of a batch prints once, on the product that owns that batch. */
const preparePackingRows = (rows, mr) => {
  const batchMeta = new Map();
  (mr?.batches || []).forEach((batch) => {
    if (isEmptyDrumsBatch(batch)) return;
    const key = normKey(batch.batchNo);
    if (!key) return;
    const entry = batchMeta.get(key) || { names: new Set(), psd: '' };
    const name = String(batch.productName || '').trim();
    if (name) entry.names.add(name);
    if (!entry.psd) entry.psd = String(batch.psdReq || '').trim();
    batchMeta.set(key, entry);
  });

  const prepared = (rows || []).map((row) => {
    if (!row || packingRowStaysWithAnchor(row)) return row;
    const meta = batchMeta.get(normKey(row.batchNo));
    if (!meta) return row;
    const next = { ...row };
    if (meta.names.size === 1) next.productName = [...meta.names][0];
    if (!String(next.psdReq || '').trim() && meta.psd) next.psdReq = meta.psd;
    return next;
  });

  const best = new Map();
  const order = [];
  prepared.forEach((row) => {
    if (!row || packingRowStaysWithAnchor(row)) {
      order.push(row);
      return;
    }
    const key = [normKey(row.productName), normKey(row.batchNo), normKey(String(row.drumNo ?? ''))].join('|');
    const prev = best.get(key);
    if (!prev) {
      best.set(key, row);
      order.push(row);
      return;
    }
    const score = (item) => (rowHasWeight(item) ? 2 : 0) + (String(item.psdReq || '').trim() ? 1 : 0);
    if (score(row) > score(prev)) {
      const at = order.indexOf(prev);
      if (at >= 0) order[at] = row;
      best.set(key, row);
    }
  });

  const copies = new Map();
  order.forEach((row) => {
    if (!row || packingRowStaysWithAnchor(row) || !rowHasWeight(row)) return;
    const key = [normKey(row.batchNo), normKey(String(row.drumNo ?? '')), rowWeightSig(row)].join('|');
    const list = copies.get(key) || [];
    list.push(row);
    copies.set(key, list);
  });
  const drop = new Set();
  copies.forEach((list) => {
    if (list.length < 2) return;
    const batch = String(list[0].batchNo || '').toLowerCase();
    const preferred = list.find((row) => {
      const name = String(row.productName || '').trim().toLowerCase();
      return name && batch.includes(name);
    }) || list[0];
    list.forEach((row) => {
      if (row !== preferred) drop.add(row);
    });
  });
  return order.filter((row) => row && !drop.has(row));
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
    // Liners are stored with the packing list for the tax invoice and left off the print.
    if (isLinerPackingRow(batch)) return;
    batches.push(batch);
  });

  const plNo = escHtml(data.plNo || '');
  const plDate = escHtml(formatPdfDateDmy(data.date) || '');
  const taggedBatches = preparePackingRows(
    mr
      ? alignDrumRowsToProducts(batches, mr, prodOpts, { fillMissingSlots: false })
      : batches,
    mr
  );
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
      // A saved batch amount stays on that batch. Older lists with only a
      // product total still print that total once, on the first batch.
      const batchLumps = hasBatchLumpsMap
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
      const batchDrums = countPackingDrums(batchGroup.rows);
      const batchTotalRow = `
            <tr class="special-row batch-total-row">
              <td colspan="2" class="special-label">TOTAL — Batch ${escHtml(batchGroup.batchNo)}</td>
              <td class="num">${padDrums(batchDrums)}</td>
              <td class="num">${formatQty(batchGross)}</td>
              <td class="num">${formatQty(batchTare)}</td>
              <td class="num">${formatQty(batchNet + batchLumps)}</td>
            </tr>`;

      const gap = bIdx < batchList.length - 1 ? `
            <tr class="batch-gap"><td></td><td class="batch"></td><td></td><td class="num"></td><td class="num"></td><td class="num"></td></tr>` : '';
      return `${drumRows}${lumpsRow}${emptyDrumsRow}${batchTotalRow}${gap}`;
    }).join('');

    const qtyText = `${formatQty(productNet)} KGS`;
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
                <td colspan="5" class="total-label">TOTAL</td>
                <td class="num">${formatQty(productNet)}</td>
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
    display:flex;justify-content:space-between;align-items:center;gap:10px;
    margin:0 0 2px;padding:0 0 2px;flex:0 0 auto;min-width:0;
    border-bottom:1.5px solid var(--purple);
  }
  .brand{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 auto;}
  .logo{width:48px;height:48px;flex-shrink:0;}
  .logo img,.logo svg{width:100%;height:100%;object-fit:contain;display:block;}
  .brand-lockup{width:100%;max-width:240px;height:48px;flex-shrink:1;min-width:0;display:flex;align-items:center;}
  .brand-lockup img{width:100%;height:100%;object-fit:contain;object-position:left center;display:block;}
  .brand-text{min-width:0;}
  .brand-text h1{
    margin:0;font-size:24px;letter-spacing:.3px;color:var(--purple);
    line-height:1.05;text-transform:uppercase;
  }
  .brand-text .tagline{
    color:var(--green);font-weight:700;font-size:11px;margin-top:1px;line-height:1.15;
  }
  .tax-invoice-box{
    background:var(--purple);color:#fff;text-align:center;padding:4px 10px;
    flex:0 0 auto;min-width:168px;min-height:0;border-radius:6px;box-sizing:border-box;
    display:flex;flex-direction:column;justify-content:center;align-items:center;
  }
  .tax-invoice-box .ti-title{
    font-size:16px;font-weight:800;margin:0;padding:0;line-height:1.05;
    letter-spacing:.4px;white-space:nowrap;
  }
  .tax-invoice-box .ti-sub{
    margin:2px 0 0;background:#fff;color:var(--purple);font-size:10px;font-weight:800;
    padding:1px 6px;border-radius:3px;line-height:1.15;white-space:nowrap;
  }

  .products{flex:0 0 auto;min-height:0;overflow:visible;display:flex;flex-direction:column;}
  .product-block{flex:0 0 auto;margin:0 0 8px;}
  .product-block:last-child{margin-bottom:4px;}

  .pl-meta{
    display:grid;grid-template-columns:1.2fr 1fr;gap:1px 16px;
    margin:0 0 4px;padding:0;flex:0 0 auto;
    border:none;background:transparent;
  }
  .meta-field{
    display:flex;align-items:baseline;min-width:0;font-size:12px;line-height:1.2;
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
    background:var(--purple);color:#fff;font-weight:700;padding:3px 4px;
    text-align:center;vertical-align:middle;border:1px solid rgba(255,255,255,.55);
    line-height:1.15;white-space:nowrap;
  }
  table.items tbody td,
  table.items tfoot td{
    border:1px solid var(--lav-border);padding:2px 4px;text-align:center;
    vertical-align:middle;background:#fff;color:var(--text);
    height:auto;min-height:16px;font-weight:600;line-height:1.15;
    overflow-wrap:break-word;word-break:break-word;white-space:normal;
  }
  table.items tbody td.batch{padding:2px 6px;}
  table.items tbody td.num,
  table.items tfoot td.num{text-align:center;font-variant-numeric:tabular-nums;}
  table.items tbody tr.batch-gap td{
    height:6px;min-height:6px;max-height:6px;padding:0;line-height:0;
    border-left-color:transparent;border-right-color:transparent;background:#fff;
    font-size:0;
  }
  table.items tbody tr.special-row td,
  table.items tbody tr.batch-total-row td,
  table.items tfoot tr.total-row td{
    background:var(--lav-bg);color:var(--purple-dark);font-weight:800;
    -webkit-text-fill-color:var(--purple-dark);
    border-color:var(--purple);padding:2px 4px;min-height:16px;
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

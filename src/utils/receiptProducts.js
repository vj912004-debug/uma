import { numberInputValue } from './numberInput';
/** Shared helpers for multi-product Material Receipt data. */

const norm = (s) => (s || '').trim().toLowerCase();

export const isEmptyDrumsLabel = (value) =>
  /^empty\s*drums?$/i.test(String(value || '').trim());

export const isEmptyDrumsBatch = (b) =>
  !!b?.isEmptyDrums
  || isEmptyDrumsLabel(b?.batchNo)
  || isEmptyDrumsLabel(b?.productName);

export const isLinerPackingRow = (row) => {
  if (!row) return false;
  if (row.liner) return true;
  return /\bliner(s)?\b/i.test(String(row.batchNo || '').trim())
    || /^liners?$/i.test(String(row.productName || '').trim());
};

export const packingRowStaysWithAnchor = (row) => {
  if (!row) return false;
  if (row.umaNewDrum || row.partyEmptyDrum || isLinerPackingRow(row)) return true;
  const name = String(row.batchNo || '').trim();
  return /^(new uma drum|uma new drum)$/i.test(name)
    || /^party\s*empty\s*drums?$/i.test(name);
};

export const countPackingDrums = (rows) =>
  (rows || []).filter((row) => row && !isLinerPackingRow(row)).length;

/** Next drum number after the highest non-liner drum already in these rows. */
export const nextPackingDrumNo = (rows) => (rows || []).reduce((max, row) => {
  if (!row || isLinerPackingRow(row)) return max;
  const n = parseInt(row.drumNo, 10);
  return Number.isFinite(n) ? Math.max(max, n) : max;
}, 0) + 1;

const canonicalPartyName = (name, party) => {
  const n = (name || '').trim();
  if (!n) return '';
  const match = (party?.products || []).find(p => norm(p.name) === norm(n));
  return match?.name || n;
};

const plansForReceipt = (productionPlans, receiptId) =>
  (productionPlans || []).filter(p => p.receiptId === receiptId);

const planForBatch = (productionPlans, mr, batch, batchIdx) => {
  if (!mr?.id) return null;
  const plans = plansForReceipt(productionPlans, mr.id);
  if (batchIdx >= 0) {
    const byIdx = plans.find(p => p.id === `${mr.id}_batch_${batchIdx}`);
    if (byIdx) return byIdx;
  }
  if (batch?.batchNo) {
    return plans.find(p => p.batchNo && norm(p.batchNo) === norm(batch.batchNo)) || null;
  }
  return null;
};

const resolveBatchProductName = (batch, mr, party, batchIdx = -1, productionPlans = []) => {
  if (!batch || isEmptyDrumsBatch(batch)) return null;

  const partyProducts = party?.products || [];
  const settings = mr?.productSettings || {};

  if (batch.productName) {
    return canonicalPartyName(batch.productName, party) || batch.productName.trim();
  }

  if (batch.nickName) {
    for (const p of partyProducts) {
      const settingNick = settings[p.name]?.nickName || p.nickname || '';
      if (settingNick && norm(batch.nickName) === norm(settingNick)) {
        return p.name;
      }
    }
  }

  if (batch.psdReq && partyProducts.length) {
    const psdMatches = partyProducts.filter(p => norm(p.psdReq) === norm(batch.psdReq));
    if (psdMatches.length === 1) return psdMatches[0].name;
  }

  const plan = planForBatch(productionPlans, mr, batch, batchIdx);
  if (plan?.productName) {
    return canonicalPartyName(plan.productName, party) || plan.productName.trim();
  }

  return null;
};

const batchMatchesProduct = (batch, batchIdx, mr, prodName, options = {}) => {
  const { party = null, productionPlans = [] } = options;
  const resolved = resolveBatchProductName(batch, mr, party, batchIdx, productionPlans);
  if (resolved && norm(resolved) === norm(prodName)) return true;
  if (batch.productName && norm(batch.productName) === norm(prodName)) return true;

  const plan = planForBatch(productionPlans, mr, batch, batchIdx);
  if (plan?.productName && norm(plan.productName) === norm(prodName)) return true;

  return false;
};

/** Drums entered on Material Receipt → Empty Drums (All Products). */
export const getEmptyDrumsCount = (mr) =>
  (mr?.batches || [])
    .filter(isEmptyDrumsBatch)
    .reduce((sum, b) => sum + (parseInt(b.drums, 10) || 0), 0);

export const getProductBatches = (mr, prodName, options = {}) =>
  (mr.batches || []).filter((b, idx) =>
    !isEmptyDrumsBatch(b) && batchMatchesProduct(b, idx, mr, prodName, options)
  );

/** Distinct micron / PSD values for one product on a receipt. */
export const getProductMicronSlots = (mr, prodName, options = {}) => {
  if (!prodName) return [''];
  const seen = new Set();
  const list = [];
  const push = (value) => {
    const m = String(value || '').trim();
    const key = m.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    list.push(m);
  };
  getProductBatches(mr, prodName, options).forEach((b) => push(b.psdReq));
  Object.entries(mr?.productSettings || {}).forEach(([key, block]) => {
    const raw = String(key || '');
    const base = raw.includes('|||') ? raw.split('|||')[0] : raw;
    if (norm(base) !== norm(prodName) && norm(raw) !== norm(prodName)) return;
    const fromKey = raw.includes('|||') ? raw.split('|||').slice(1).join('|||') : '';
    push(fromKey || block?.micronSize || '');
  });
  const filled = list.filter(Boolean);
  return filled.length ? filled : [''];
};

const uniqueNames = (list) => {
  const seen = new Set();
  const out = [];
  (list || []).forEach((item) => {
    const name = String(item || '').trim();
    const key = norm(name);
    if (!name || seen.has(key)) return;
    seen.add(key);
    out.push(name);
  });
  return out;
};

/**
 * Products a saved document actually belongs to.
 * An explicit selection, summary, or batch list wins over a combined header
 * such as "Fenofibrate, Leflunomide", so one product's document does not
 * cover the other products on the same receipt.
 */
export const productsCoveredByDoc = (doc) => {
  const selected = uniqueNames(doc?.selectedProducts);
  if (selected.length) return selected;
  const summaries = uniqueNames((doc?.productSummaries || []).map((p) => p?.prodName));
  if (summaries.length) return summaries;
  const batchNames = uniqueNames([
    ...(doc?.batches || []),
    ...(doc?.receivedBatches || []),
    ...(doc?.dispatchedBatches || [])
  ].map((row) => row?.productName));
  if (batchNames.length) return batchNames;
  const header = String(doc?.productName || '').trim();
  if (header && !header.includes(',')) return [header];
  if (header.includes(',')) return uniqueNames(header.split(','));
  return [];
};

/** Match a BPR to one product + micron (same product name can have several BPRs). */
export const findBprForProductMicron = (bprs, mrId, productName, psdReq = '') => {
  const pool = (bprs || []).filter(
    (d) => !d?.isDeleted && String(d.receiptId) === String(mrId)
  );
  const named = pool.filter((d) => !productName || docCoversProduct(d, productName));
  const want = norm(psdReq);
  if (want) {
    return named.find((d) => norm(d.psdRequirement || d.psdReq) === want) || null;
  }
  return named.find((d) => !String(d.psdRequirement || d.psdReq || '').trim()) || named[0] || null;
};

export const getReceiptProductNames = (mr, options = {}) => {
  const { party = null, productionPlans = [] } = options;
  const seen = new Set();
  const names = [];
  const add = (name) => {
    const canonical = canonicalPartyName(name, party);
    if (!canonical || isEmptyDrumsLabel(canonical)) return;
    const key = norm(canonical);
    if (seen.has(key)) return;
    seen.add(key);
    names.push(canonical);
  };

  const activeBatches = (mr.batches || []).filter(b => !isEmptyDrumsBatch(b));
  const receiptPlans = plansForReceipt(productionPlans, mr.id);

  activeBatches.forEach((batch, idx) => {
    const resolved = resolveBatchProductName(batch, mr, party, idx, productionPlans);
    if (resolved) add(resolved);
  });

  if (mr.productName?.includes(',')) {
    mr.productName.split(',').forEach(part => add(part));
  } else if (mr.productName) {
    add(mr.productName);
  }

  receiptPlans.forEach(p => add(p.productName));

  if (party?.products?.length) {
    party.products.forEach(p => {
      const hasBatch = activeBatches.some((b, idx) =>
        batchMatchesProduct(b, idx, mr, p.name, options)
      );
      const inSummary = mr.productName?.includes(',')
        && mr.productName.split(',').some(s => norm(s) === norm(p.name));
      const inPlans = receiptPlans.some(plan => norm(plan.productName) === norm(p.name));
      if (hasBatch || inSummary || inPlans) add(p.name);
    });
  }

  activeBatches.forEach(b => {
    if (b.productName) add(b.productName);
  });

  if (!names.length && mr.productName) add(mr.productName);

  if (activeBatches.length > 0 || receiptPlans.length > 0) {
    const validated = names.filter(n =>
      getProductBatches(mr, n, options).length > 0
      || receiptPlans.some(p => norm(p.productName) === norm(n))
    );
    if (validated.length) return validated;
  }

  return names;
};

export const getProductQty = (mr, prodName, options = {}) => {
  const batches = getProductBatches(mr, prodName, options);
  const fromBatches = batches.reduce((sum, b) => sum + (parseFloat(b.qty) || 0), 0);
  if (fromBatches > 0) return fromBatches;

  const { productionPlans = [] } = options;
  const fromPlans = plansForReceipt(productionPlans, mr.id)
    .filter(p => norm(p.productName) === norm(prodName))
    .reduce((sum, p) => sum + (parseFloat(p.qty) || 0), 0);
  if (fromPlans > 0) return fromPlans;

  const names = getReceiptProductNames(mr, options);
  if (names.length <= 1) return parseFloat(mr.totalQty) || 0;
  return 0;
};

export const getProductDrums = (mr, prodName, options = {}) =>
  getProductBatches(mr, prodName, options).reduce((sum, b) => sum + (parseInt(b.drums) || 0), 0);

export const getReceiptProductSummaries = (mr, options = {}) => {
  const { productionPlans = [] } = options;
  const names = getReceiptProductNames(mr, options);
  const mrTotal = parseFloat(mr.totalQty) || 0;
  return names.map(prodName => {
    const batches = getProductBatches(mr, prodName, options);
    const plans = plansForReceipt(productionPlans, mr.id)
      .filter(p => norm(p.productName) === norm(prodName));

    const batchCount = batches.length || plans.length;
    const drums = batches.reduce((sum, b) => sum + (parseInt(b.drums) || 0), 0);
    const qty = batches.reduce((sum, b) => sum + (parseFloat(b.qty) || 0), 0)
      || plans.reduce((sum, p) => sum + (parseFloat(p.qty) || 0), 0)
      || (names.length <= 1 ? mrTotal : 0);

    return { prodName, batchCount, drums, qty };
  });
};

export const getReceiptTotals = (mr, options = {}) => {
  const summaries = getReceiptProductSummaries(mr, options);
  const fromSummaries = {
    batchCount: summaries.reduce((s, p) => s + p.batchCount, 0),
    drums: summaries.reduce((s, p) => s + p.drums, 0),
    qty: summaries.reduce((s, p) => s + p.qty, 0)
  };
  if (fromSummaries.batchCount > 0) return fromSummaries;
  const active = (mr.batches || []).filter(b => !isEmptyDrumsBatch(b));
  return {
    batchCount: active.length,
    drums: mr.totalDrums || active.reduce((s, b) => s + (parseInt(b.drums) || 0), 0),
    qty: mr.totalQty || active.reduce((s, b) => s + (parseFloat(b.qty) || 0), 0)
  };
};

export const getReceiptProductLabel = (mr, options = {}) =>
  getReceiptProductNames(mr, options).join(', ') || mr.productName || '';

/** Display label for saved PI/TI docs (uses productSummaries when present). */
export const getDocProductLabel = (doc, mr = null, options = {}) => {
  if (doc?.selectedProducts?.length) {
    return doc.selectedProducts.filter(Boolean).join(', ');
  }
  if (doc?.productSummaries?.length) {
    const names = doc.productSummaries.map((p) => p.prodName).filter(Boolean);
    if (names.length) return names.join(', ');
  }
  if (doc?.productName) return doc.productName;
  return mr ? getReceiptProductLabel(mr, options) : '';
};

/** One PL per Material Receipt — ignores per-product duplicate records. */
export const findAnyPackingList = (packingLists, receiptId) =>
  (packingLists || []).find(pl => pl.receiptId === receiptId && !pl.isDeleted) || null;

/** Ordered drum slots from MR (one slot per drum per product). */
export const buildMRDrumSlots = (mr, prodOpts = {}) => {
  if (!mr) return [];
  const opts = {
    ...prodOpts,
    productionPlans: prodOpts.productionPlans || []
  };
  const productNames = getReceiptProductNames(mr, opts);
  const slots = [];

  productNames.forEach(prodName => {
    getProductBatches(mr, prodName, opts).forEach(b => {
      const drumCount = parseInt(b.drums, 10) || 1;
      for (let d = 1; d <= drumCount; d += 1) {
        slots.push({
          batchNo: b.batchNo || '',
          drumNo: String(d),
          productName: prodName,
          psdReq: String(b.psdReq || '').trim()
        });
      }
    });
  });

  if (!slots.length) {
    (mr.batches || []).filter(b => !isEmptyDrumsBatch(b)).forEach((b, idx) => {
      const drumCount = parseInt(b.drums, 10) || 1;
      const pName = b.productName || productNames[0] || mr.productName || '';
      for (let d = 1; d <= drumCount; d += 1) {
        slots.push({
          batchNo: b.batchNo || '',
          drumNo: String(d),
          productName: pName,
          psdReq: String(b.psdReq || '').trim()
        });
      }
    });
  }

  return slots;
};

const formatPlDrumRow = (row, slot = {}) => {
  const productName = slot.productName || row?.productName || '';
  const batchNo = (row?.batchNo && String(row.batchNo).trim())
    ? row.batchNo
    : (slot.batchNo || '');
  const drumNo =
    row?.drumNo != null && String(row.drumNo).trim() !== ''
      ? String(row.drumNo)
      : (slot.drumNo != null ? String(slot.drumNo) : '');
  return {
    ...(row || {}),
    batchNo,
    drumNo,
    productName,
    psdReq: String(slot.psdReq || row?.psdReq || '').trim(),
    gross: numberInputValue(row?.gross ?? ''),
    tare: numberInputValue(row?.tare ?? ''),
    net: numberInputValue(row?.net ?? '')
  };
};

/** Micron / PSD for a packing-list drum. Saved value wins, otherwise the MR batch. */
export const plRowMicron = (row, mr) => {
  const saved = String(row?.psdReq || '').trim();
  if (saved) return saved;
  if (!mr) return '';
  const batchNo = String((row?.umaNewDrum && row?.anchorBatch) ? row.anchorBatch : (row?.batchNo || '')).trim();
  if (!batchNo) return '';
  const wantProd = norm(row?.productName);
  const hit = (mr.batches || []).find((b) => {
    if (isEmptyDrumsBatch(b)) return false;
    if (String(b.batchNo || '').trim() !== batchNo) return false;
    if (wantProd && b.productName && norm(b.productName) !== wantProd) return false;
    return true;
  });
  return String(hit?.psdReq || '').trim();
};

const isMeaningfulPlRow = (r) => {
  if (!r) return false;
  const hasWeight = [r.gross, r.tare, r.net].some((v) => {
    if (v === '' || v === undefined || v === null) return false;
    const n = typeof v === 'number' ? v : parseFloat(v);
    return !Number.isNaN(n) && n !== 0;
  });
  const hasId = String(r.batchNo || '').trim() || String(r.drumNo ?? '').trim();
  return hasWeight || !!hasId;
};

/** Map BPR/PL weight rows onto MR product drum slots (fixes multi-product PL).
 *  fillMissingSlots is for the entry form. Print passes false so a deleted row stays off the page.
 */
export const alignDrumRowsToProducts = (rows, mr, prodOpts = {}, { fillMissingSlots = true } = {}) => {
  const slots = buildMRDrumSlots(mr, prodOpts);
  const pool = [...(rows || [])].filter(isMeaningfulPlRow);
  if (!slots.length) {
    return pool.map((r) => formatPlDrumRow(r, { productName: r.productName, batchNo: r.batchNo, drumNo: r.drumNo }));
  }

  const used = new Set();
  const mapped = slots.map((slot) => {
    let pi = pool.findIndex((r, i) => !used.has(i)
      && norm(r.batchNo) === norm(slot.batchNo)
      && norm(String(r.drumNo)) === norm(String(slot.drumNo))
      && r.productName
      && norm(r.productName) === norm(slot.productName));

    // Do not give this drum to a different product. That was copying one batch
    // onto two product sections and splitting the batch total.
    if (pi < 0) {
      pi = pool.findIndex((r, i) => !used.has(i)
        && norm(r.batchNo) === norm(slot.batchNo)
        && norm(String(r.drumNo)) === norm(String(slot.drumNo))
        && (!norm(r.productName) || !norm(slot.productName) || norm(r.productName) === norm(slot.productName)));
    }

    // Prefer weight-filled rows for positional fallback so empty pads don't steal slots.
    // Print must not borrow another row, or recreate a drum the user deleted.
    if (pi < 0 && fillMissingSlots) {
      pi = pool.findIndex((r, i) => {
        if (used.has(i)) return false;
        const hasWeight = [r.gross, r.tare, r.net].some((v) => {
          if (v === '' || v == null) return false;
          const n = parseFloat(v);
          return !Number.isNaN(n) && n !== 0;
        });
        return hasWeight;
      });
    }

    if (pi < 0 && fillMissingSlots) {
      pi = pool.findIndex((r, i) => !used.has(i));
    }

    if (pi < 0) {
      return fillMissingSlots ? formatPlDrumRow(null, slot) : null;
    }

    used.add(pi);
    return formatPlDrumRow(pool[pi], slot);
  }).filter(Boolean);
  const extras = pool
    .filter((_, i) => !used.has(i))
    .map((r) => formatPlDrumRow(r, {
      productName: r.productName,
      batchNo: r.batchNo,
      drumNo: r.drumNo
    }));
  return extras.length ? [...mapped, ...extras] : mapped;
};

/** Build PL batch rows from Material Receipt drums, overlaying BPR/existing weights. */
export const buildPLBatchesFromMR = (data, mr, prodOpts = {}, existingRows = null) => {
  if (!mr?.id) return [];
  const opts = {
    ...prodOpts,
    productionPlans: prodOpts.productionPlans || data?.productionPlans || []
  };
  const allBprs = (data?.bprs || []).filter((b) => b.receiptId === mr.id && !b.isDeleted);
  const dispatchedRows = allBprs.flatMap((bpr) => bpr.dispatchedBatches || []).filter(isMeaningfulPlRow);
  const receivedRows = allBprs.flatMap((bpr) => bpr.receivedBatches || []).filter(isMeaningfulPlRow);
  // Prefer dispatched weights; fall back to received when dispatch side is still empty
  const bprRows = dispatchedRows.some((r) => {
    const g = parseFloat(r.gross);
    const t = parseFloat(r.tare);
    const n = parseFloat(r.net);
    return (!Number.isNaN(g) && g !== 0) || (!Number.isNaN(t) && t !== 0) || (!Number.isNaN(n) && n !== 0);
  })
    ? dispatchedRows
    : (receivedRows.length ? receivedRows : dispatchedRows);
  const source = Array.isArray(existingRows) && existingRows.length
    ? existingRows.filter(isMeaningfulPlRow)
    : bprRows;
  return alignDrumRowsToProducts(source, mr, opts);
};

/** All dispatched BPR drum rows for a receipt (multi-product combined PL). */
export const getBPRDispatchedRowsForPL = (data, mr, prodOpts = {}) =>
  buildPLBatchesFromMR(data, mr, prodOpts, null);

/** One received/dispatch slot per drum for a single MR product. */
export const buildProductDrumSlots = (mr, prodName, options = {}) => {
  const name = resolveReceiptProductName(mr, prodName, options) || String(prodName || '').trim();
  const wantPsd = String(options.psdReq || '').trim();
  const batches = (name ? getProductBatches(mr, name, options) : []).filter((b) => {
    if (!wantPsd) return true;
    const batchPsd = String(b.psdReq || '').trim();
    if (!batchPsd) return false;
    return norm(batchPsd) === norm(wantPsd);
  });
  const rows = [];
  batches.forEach((b) => {
    const count = Math.max(1, parseInt(b.drums, 10) || 1);
    for (let d = 1; d <= count; d++) {
      rows.push({
        batchNo: b.batchNo || '',
        drumNo: String(d),
        productName: name,
        psdReq: String(b.psdReq || '').trim(),
        gross: '',
        tare: '',
        net: ''
      });
    }
  });
  return { name, batches, rows };
};

/** Overlay PL/BPR weights onto product drum slots without mixing other products. */
export const overlayWeightsOnDrumSlots = (slots, weightRows = [], productName = '') => {
  const wantProd = norm(productName);
  const pool = [...(weightRows || [])].filter((r) => {
    if (!r) return false;
    if (!isMeaningfulPlRow(r)) return false;
    if (!wantProd || !r.productName) return true;
    return norm(r.productName) === wantProd;
  });
  const used = new Set();
  const mapped = (slots || []).map((slot) => {
    let pi = pool.findIndex((r, i) => !used.has(i)
      && norm(r.batchNo) === norm(slot.batchNo)
      && norm(String(r.drumNo)) === norm(String(slot.drumNo))
      && (!wantProd || !r.productName || norm(r.productName) === wantProd));

    if (pi < 0) {
      pi = pool.findIndex((r, i) => !used.has(i)
        && norm(r.batchNo) === norm(slot.batchNo)
        && (!wantProd || !r.productName || norm(r.productName) === wantProd));
    }

    if (pi < 0) {
      return { ...slot };
    }

    used.add(pi);
    const src = pool[pi];
    return {
      ...slot,
      batchNo: slot.batchNo || src.batchNo || '',
      drumNo: slot.drumNo || (src.drumNo != null && src.drumNo !== '' ? String(src.drumNo) : ''),
      productName: slot.productName || productName || src.productName || '',
      psdReq: String(slot.psdReq || src.psdReq || '').trim(),
      gross: src.gross ?? '',
      tare: src.tare ?? '',
      net: src.net ?? ''
    };
  });
  const extras = pool.filter((_, i) => !used.has(i)).map((src) => ({
    batchNo: src.batchNo || '',
    drumNo: src.drumNo != null && src.drumNo !== '' ? String(src.drumNo) : '',
    productName: src.productName || productName || '',
    psdReq: String(src.psdReq || '').trim(),
    gross: src.gross ?? '',
    tare: src.tare ?? '',
    net: src.net ?? ''
  }));
  return extras.length ? [...mapped, ...extras] : mapped;
};

/** Build BPR drum tables for one product only (never mixes other products on the same MR). */
export const buildBprRowsForProduct = (mr, prodName, options = {}, weightRows = []) => {
  const { name, batches, rows } = buildProductDrumSlots(mr, prodName, options);
  const overlaid = weightRows?.length
    ? overlayWeightsOnDrumSlots(rows, weightRows, name)
    : rows.map((r) => ({ ...r }));

  // Optionally attach Empty Drums (All Products) onto this product's BPR table.
  // For multi-product MRs, only attach when explicitly requested (print enrich still adds if missing).
  const withEmpty = [...overlaid];
  const productNames = getReceiptProductNames(mr, options);
  const includeEmpty = options.includeEmptyDrums === true
    || (options.includeEmptyDrums !== false && productNames.length <= 1);
  if (includeEmpty) {
    const emptyCount = getEmptyDrumsCount(mr);
    const already = withEmpty.some((r) => isEmptyDrumsBatch(r) || isEmptyDrumsLabel(r.batchNo));
    if (emptyCount > 0 && !already) {
      for (let d = 1; d <= emptyCount; d += 1) {
        withEmpty.push({
          batchNo: 'Empty Drums',
          drumNo: String(d),
          productName: '',
          isEmptyDrums: true,
          gross: '',
          tare: '',
          net: ''
        });
      }
    }
  }

  const scopedQty = String(options.psdReq || '').trim()
    ? batches.reduce((sum, b) => sum + (parseFloat(b.qty) || 0), 0)
    : getProductQty(mr, name, options);
  const scopedDrums = String(options.psdReq || '').trim()
    ? withEmpty.length
    : (withEmpty.length || getProductDrums(mr, name, options));

  return {
    productName: name,
    batches,
    receivedRows: withEmpty,
    dispatchedRows: withEmpty.map((r) => ({ ...r })),
    qty: scopedQty,
    drums: scopedDrums,
    batchNo: batches.map((b) => b.batchNo).filter((no) => no && !isEmptyDrumsLabel(no)).join(', '),
    totalNoBatch: batches.length,
    emptyDrums: getEmptyDrumsCount(mr),
    psdReq: String(options.psdReq || batches[0]?.psdReq || '').trim()
  };
};

export const getPLDisplayProductLabel = (pl, appData = {}) => {
  const mr = (appData.materialReceipts || []).find(r => r.id === pl?.receiptId);
  const opts = mr ? receiptProductOptions(mr, appData) : {};
  return getDocProductLabel(pl, mr, opts);
};

export const getPLProductNetQty = (pl, prodName, mr, prodOpts = {}) => {
  const nk = norm(prodName);
  const rows = (pl?.batches || []).filter(r => (r.productName || '').trim() && norm(r.productName) === nk);
  if (rows.length) {
    return rows.reduce((sum, r) => sum + (parseFloat(r.net) || 0), 0);
  }
  return getProductQty(mr, prodName, prodOpts);
};

const isSievingLumpPlRow = (r = {}) =>
  /sieving\s*lumps?/.test(`${r.batchNo || ''} ${r.drumNo || ''} ${r.productName || ''}`.toLowerCase());

const isPlDispatchDrumRow = (r) =>
  isMeaningfulPlRow(r) && !isEmptyDrumsBatch(r) && !isSievingLumpPlRow(r);

/** Packing-list drum rows for one product (falls back when PL rows have no productName). */
export const getPLRowsForProduct = (pl, prodName, mr = null, prodOpts = {}) => {
  const rows = (pl?.batches || []).filter(isPlDispatchDrumRow);
  if (!prodName) return rows;
  const nk = norm(prodName);
  const named = rows.filter((r) => (r.productName || '').trim() && norm(r.productName) === nk);
  if (named.length) return named;
  const unlabeled = rows.filter((r) => !String(r.productName || '').trim());
  if (unlabeled.length && mr) {
    const batchNos = new Set(
      getProductBatches(mr, prodName, prodOpts)
        .map((b) => String(b.batchNo || '').trim().toLowerCase())
        .filter(Boolean)
    );
    if (batchNos.size) {
      const matched = unlabeled.filter((r) => batchNos.has(String(r.batchNo || '').trim().toLowerCase()));
      if (matched.length) return matched;
    }
  }
  const plLabel = String(pl?.productName || '').trim();
  if (plLabel && !plLabel.includes(',') && norm(plLabel) === nk) return rows;
  if (plLabel.includes(',')) {
    const parts = plLabel.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length === 1 && norm(parts[0]) === nk) return rows;
  }
  return [];
};

export const getPLProductDrums = (pl, prodName, mr = null, prodOpts = {}) =>
  getPLRowsForProduct(pl, prodName, mr, prodOpts).length;

const isUmaAddedDrumRow = (row) => {
  if (!row) return false;
  if (row.umaNewDrum) return true;
  return /^(new uma drum|uma new drum)$/i.test(String(row.batchNo || '').trim());
};

const isPartyEmptyDrumRow = (row) => {
  if (!row) return false;
  if (row.partyEmptyDrum) return true;
  return /^party\s*empty\s*drums?$/i.test(String(row.batchNo || '').trim());
};

const parseDrumCount = (value) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const selectedNameSet = (selectedProductNames = []) =>
  new Set((selectedProductNames || []).map((name) => norm(name)).filter(Boolean));

const rowBelongsToSelection = (row, selected) => {
  if (!selected.size) return true;
  const prod = norm(row?.productName);
  return !prod || selected.has(prod);
};

/** Party empty drum rows for the selected products, including unlabeled rows. */
const getPLPartyEmptyDrumRows = (pl, selectedProductNames = []) => {
  const selected = selectedNameSet(selectedProductNames);
  return (pl?.batches || []).filter((row) => (
    isPartyEmptyDrumRow(row)
    && (isMeaningfulPlRow(row) || row.partyEmptyDrum)
    && rowBelongsToSelection(row, selected)
  ));
};

/** Typed Party Empty Drums counts saved per packing-list batch. */
const getPLTypedPartyEmptyDrums = (pl, selectedProductNames = []) => {
  const selected = selectedNameSet(selectedProductNames);
  let sum = 0;
  Object.entries(pl?.batchPartyEmptyDrums || {}).forEach(([key, value]) => {
    const count = parseDrumCount(value);
    if (!count) return;
    const product = norm(String(key).split('|||')[0] || '');
    if (selected.size && product && !selected.has(product)) return;
    sum += count;
  });
  return sum;
};

const getPLEmptyDrumRowCount = (pl) =>
  (pl?.batches || []).filter((row) => (
    isMeaningfulPlRow(row) && isEmptyDrumsBatch(row) && !isPartyEmptyDrumRow(row)
  )).length;

/** Empty drums that belong on a Delivery Challan total.
 * Material Receipt empty drums and packing-list party empty drums can describe
 * the same drums, so the challan uses the larger count. */
export const getDCEmptyDrumCount = (mr, pl, selectedProductNames = []) => Math.max(
  getEmptyDrumsCount(mr),
  getPLEmptyDrumRowCount(pl),
  getPLPartyEmptyDrumRows(pl, selectedProductNames).length,
  getPLTypedPartyEmptyDrums(pl, selectedProductNames)
);

const getPLFilledProductDrums = (pl, prodName, mr = null, prodOpts = {}) => {
  const rows = getPLRowsForProduct(pl, prodName, mr, prodOpts);
  if (!rows.length) return 0;
  return rows.filter((row) => !isPartyEmptyDrumRow(row) && !isEmptyDrumsBatch(row) && !isLinerPackingRow(row)).length;
};

/** Drum counts per real batch. New Uma drums, party empty drums, and liners are not included. */
export const getPLBatchDrumCounts = (pl, prodName, mr = null, prodOpts = {}) => {
  const map = {};
  getPLRowsForProduct(pl, prodName, mr, prodOpts).forEach((r) => {
    if (isPartyEmptyDrumRow(r) || isLinerPackingRow(r) || isUmaAddedDrumRow(r)) return;
    const key = String(r.batchNo || '').trim() || '—';
    if (isUmaAddedDrumRow({ batchNo: key }) || isPartyEmptyDrumRow({ batchNo: key })) return;
    map[key] = (map[key] || 0) + 1;
  });
  return map;
};

/** Material declared value from MR (₹). Prefers per-product settings; optional product filter for DC. */
export const getMRMaterialValue = (mr, selectedProductNames = null) => {
  const settings = mr?.productSettings || {};
  const settingsEntries = Object.entries(settings);
  const wanted = (selectedProductNames || [])
    .map((n) => String(n || '').trim())
    .filter(Boolean);

  let fromProducts = 0;
  let sawProductValue = false;

  const addValue = (block) => {
    const v = parseFloat(block?.value);
    if (Number.isFinite(v) && v > 0) {
      fromProducts += v;
      sawProductValue = true;
    }
  };

  if (wanted.length) {
    wanted.forEach((name) => {
      const exact = settings[name];
      if (exact) {
        addValue(exact);
        return;
      }
      const match = settingsEntries.find(([k]) => norm(k) === norm(name));
      if (match) addValue(match[1]);
    });
  } else {
    settingsEntries.forEach(([, block]) => addValue(block));
  }

  if (sawProductValue) return fromProducts;

  const v = parseFloat(mr?.value);
  return Number.isFinite(v) && v > 0 ? v : 0;
};

/** Build DC qty/drums/value/labels.
 * Qty always from Material Receipt. Drums come from Packing List when present. */
export const buildDCFieldsFromProducts = (mr, pl, prodOpts, selectedProductNames = []) => {
  if (!mr) {
    return { productSummaries: [], productName: '', qty: 0, totalDrums: 0, emptyDrums: 0, value: 0 };
  }
  const allSummaries = getReceiptProductSummaries(mr, prodOpts).filter(p => p.batchCount > 0 || p.qty > 0);
  const selectedSet = new Set((selectedProductNames || []).map(n => norm(n)));
  const selected = selectedProductNames?.length
    ? allSummaries.filter(p => selectedSet.has(norm(p.prodName)))
    : allSummaries;

  const productSummaries = selected.map((p) => {
    const mrDrums = getProductDrums(mr, p.prodName, prodOpts) || p.drums || 0;
    const plRows = getPLRowsForProduct(pl, p.prodName, mr, prodOpts);
    const plDrums = getPLFilledProductDrums(pl, p.prodName, mr, prodOpts);
    return {
      ...p,
      qty: getProductQty(mr, p.prodName, prodOpts) || p.qty || 0,
      drums: plRows.length ? plDrums : mrDrums
    };
  });

  const qtyFromProducts = productSummaries.reduce((s, p) => s + (parseFloat(p.qty) || 0), 0);
  const drumsFromProducts = productSummaries.reduce((s, p) => s + (parseInt(p.drums, 10) || 0), 0);
  const selectedNames = selected.map((p) => p.prodName);
  const emptyDrums = getDCEmptyDrumCount(mr, pl, selectedNames);
  const mrTotalQty = parseFloat(mr.totalQty) || 0;
  const mrTotalDrums = parseInt(mr.totalDrums, 10) || 0;
  const plTotalDrums = pl?.batches?.length
    ? countPackingDrums(pl.batches)
    : (parseInt(pl?.totalDrums, 10) || 0);
  const plHasDrums = selected.some((p) => getPLRowsForProduct(pl, p.prodName, mr, prodOpts).length > 0);

  // When all MR products are selected (or none specified), use authoritative MR totalQty
  const selectingAll = !selectedProductNames?.length
    || (allSummaries.length > 0 && selected.length === allSummaries.length)
    || (allSummaries.length <= 1);

  const qty = selectingAll && mrTotalQty > 0
    ? mrTotalQty
    : (qtyFromProducts > 0 ? qtyFromProducts : mrTotalQty);
  const totalDrums = plHasDrums
    ? Math.max(drumsFromProducts + emptyDrums, selectingAll ? plTotalDrums : 0)
    : (selectingAll && (mrTotalDrums > 0 || plTotalDrums > 0)
      ? Math.max(mrTotalDrums, plTotalDrums, drumsFromProducts + emptyDrums)
      : drumsFromProducts + emptyDrums);

  const namedSelection = uniqueNames(selectedProductNames);
  const productName = productSummaries.map(p => p.prodName).filter(Boolean).join(', ')
    || namedSelection.join(', ')
    || (namedSelection.length ? '' : (mr.productName || ''));

  return {
    productSummaries,
    productName,
    qty,
    totalDrums,
    emptyDrums,
    value: (() => {
      const v = getMRMaterialValue(mr, selectedProductNames);
      return v > 0 ? v : '';
    })()
  };
};

/**
 * Authoritative Material Receipt quantity for billing (PI/TI/DC).
 * Prefer product batch-sum (same as PI create) so PI and TI qty/totals match;
 * fall back to mr.totalQty only when batches have no qty.
 */
export const getMRReceivedQty = (mr, prodOpts = {}, selectedProductNames = null) => {
  if (!mr) return 0;
  const mrTotal = parseFloat(mr.totalQty) || 0;
  if (!selectedProductNames?.length) {
    const fromProducts = getReceiptProductSummaries(mr, prodOpts)
      .reduce((s, p) => s + (parseFloat(p.qty) || 0), 0);
    return fromProducts > 0 ? fromProducts : mrTotal;
  }

  const selectedSet = new Set(selectedProductNames.map((n) => norm(n)));
  const summaries = getReceiptProductSummaries(mr, prodOpts)
    .filter((p) => selectedSet.has(norm(p.prodName)));
  const fromProducts = summaries.reduce((s, p) => s + (parseFloat(p.qty) || 0), 0);
  return fromProducts > 0 ? fromProducts : mrTotal;
};

export const buildPLProductSummaries = (pl, mr, prodOpts = {}) => {
  // Billing docs (TI/DC) use Material Receipt qty — ignore packing-list net weight
  const summaries = getReceiptProductSummaries(mr, prodOpts).filter(p => p.batchCount > 0 || p.qty > 0);
  if (!summaries.length) return [];
  return summaries.map(p => ({
    ...p,
    qty: getProductQty(mr, p.prodName, prodOpts) || p.qty || 0
  }));
};

export const syncReceiptProductSummary = (batches, party = null, mr = null, productionPlans = []) => {
  const active = (batches || []).filter(b => !isEmptyDrumsBatch(b));
  const seen = new Set();
  const names = [];
  const add = (name) => {
    const canonical = canonicalPartyName(name, party);
    if (!canonical || isEmptyDrumsLabel(canonical)) return;
    const key = norm(canonical);
    if (seen.has(key)) return;
    seen.add(key);
    names.push(canonical);
  };

  active.forEach((b, idx) => {
    const resolved = resolveBatchProductName(b, mr || { productSettings: {} }, party, idx, productionPlans);
    if (resolved) add(resolved);
    else if (b.productName) add(b.productName);
  });

  if (party?.products?.length) {
    party.products.forEach(p => {
      if (active.some((b, idx) => batchMatchesProduct(b, idx, mr || {}, p.name, { party, productionPlans }))) {
        add(p.name);
      }
    });
  }

  const nicks = [...new Set(active.map(b => b.nickName).filter(Boolean))];
  return {
    productName: names.length ? names.join(', ') : '',
    nickName: nicks.length ? nicks.join(', ') : ''
  };
};

export const receiptProductOptions = (mr, data) => {
  const parties = data?.parties || [];
  let party = parties.find(p => p.id === mr.partyId) || null;
  if (!party && mr.partyName) {
    party = parties.find(p => norm(p.name) === norm(mr.partyName)) || null;
  }
  return {
    party,
    productionPlans: data?.productionPlans || []
  };
};

export const normProduct = (s) => norm(s);

/** Find party product config by name or nickname (case-insensitive). Prefer name + PSD when psdReq given. */
export const findPartyProduct = (party, productName, psdReq = '') => {
  if (!party || !productName) return null;
  const n = norm(productName);
  const psd = norm(psdReq);
  const products = party.products || [];
  if (psd) {
    const byNamePsd = products.find((p) => norm(p.name) === n && norm(p.psdReq) === psd);
    if (byNamePsd) return byNamePsd;
    const byNickPsd = products.find(
      (p) => p.nickname && norm(p.nickname) === n && norm(p.psdReq) === psd
    );
    if (byNickPsd) return byNickPsd;
  }
  return products.find((p) => norm(p.name) === n)
    || products.find((p) => p.nickname && norm(p.nickname) === n)
    || null;
};

/** Nick Name + PSD Req for PI/TI forms (from saved doc, MR settings, or party product). */
export const resolveDocNickAndPsd = (mr, party, productName = '', saved = {}) => {
  const first = String(productName || '').split(',')[0].trim();
  const settingsMap = mr?.productSettings && typeof mr.productSettings === 'object'
    ? mr.productSettings
    : {};
  const settingsKey = Object.keys(settingsMap).find((k) => norm(k) === norm(first)) || first;
  const settings = settingsMap[settingsKey] || {};
  const psdHint = String(
    saved.psdReq ?? saved.psdRequirement ?? settings.micronSize ?? ''
  ).trim();
  const prod = findPartyProduct(party, first, psdHint)
    || findPartyProduct(party, settingsKey, psdHint)
    || (party?.products || [])[0]
    || null;
  return {
    nickName: String(
      saved.nickName ?? settings.nickName ?? prod?.nickname ?? mr?.nickName ?? ''
    ).trim(),
    psdReq: String(
      saved.psdReq ?? saved.psdRequirement ?? settings.micronSize ?? prod?.psdReq ?? ''
    ).trim()
  };
};

/** Match a product name to the canonical name from the receipt's product list. */
export const resolveReceiptProductName = (mr, name, options = {}) => {
  if (!name) return '';
  const names = getReceiptProductNames(mr, options);
  const match = names.find(p => norm(p) === norm(name));
  if (match) return match;
  const party = options.party || null;
  const partyMatch = (party?.products || []).find(p => norm(p.name) === norm(name));
  return partyMatch?.name || name.trim();
};

/** Resolve party product from MR using receipt product names, batches, and settings. */
export const getPartyProductForMR = (mr, data, productNameHint = '', psdReq = '') => {
  if (!mr) return null;
  const prodOpts = receiptProductOptions(mr, data);
  const { party } = prodOpts;
  if (!party) return null;
  const forcedPsd = String(psdReq || '').trim();

  const names = getReceiptProductNames(mr, prodOpts);
  const candidates = [];

  if (productNameHint) {
    const hints = String(productNameHint).includes(',')
      ? String(productNameHint).split(',').map((s) => s.trim()).filter(Boolean)
      : [productNameHint];
    hints.forEach((hint) => candidates.push(resolveReceiptProductName(mr, hint, prodOpts)));
  }
  names.forEach((n) => candidates.push(n));
  (mr.productName || '').split(',').forEach((s) => {
    const t = s.trim();
    if (t) candidates.push(t);
  });
  Object.keys(mr.productSettings || {}).forEach((k) => candidates.push(k));

  const settingsMicron = (() => {
    if (forcedPsd) return forcedPsd;
    const hint = String(productNameHint || '').split(',')[0].trim();
    if (hint && mr.productSettings) {
      const keyed = Object.entries(mr.productSettings).find(([k, v]) => {
        const base = String(k).includes('|||') ? String(k).split('|||')[0] : k;
        return norm(base) === norm(hint) || norm(k) === norm(hint);
      });
      if (keyed) return String(keyed[1]?.micronSize || '').trim();
      const plain = mr.productSettings[hint];
      if (plain?.micronSize) return String(plain.micronSize).trim();
    }
    const firstBatch = (mr.batches || []).find(
      (b) => !b.isEmptyDrums && (!hint || norm(b.productName) === norm(hint)) && b.psdReq
    );
    return String(firstBatch?.psdReq || '').trim();
  })();

  const seen = new Set();
  for (const cand of candidates) {
    const key = norm(cand);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const prod = findPartyProduct(party, cand, settingsMicron);
    if (prod) return prod;
  }
  return null;
};

/** Fill missing BPR PSD fields from party master before PDF export. */
export const enrichBPRForPrint = (bpr, appData = {}) => {
  if (!bpr) return bpr;
  const mr = (appData.materialReceipts || []).find(r => r.id === bpr.receiptId)
    || (appData.materialReceipts || []).find(r =>
      String(r.partyName || '').trim().toLowerCase() === String(bpr.partyName || bpr.customerName || '').trim().toLowerCase()
      && String(bpr.productName || '')
      && String(r.productName || '').toLowerCase().includes(String(bpr.productName || '').trim().toLowerCase())
    );
  let prod = mr ? getPartyProductForMR(mr, appData, bpr.productName) : null;
  if (!prod && bpr.productName) {
    const party = (appData.parties || []).find((p) =>
      String(p.name || '').trim().toLowerCase() === String(bpr.partyName || bpr.customerName || '').trim().toLowerCase()
    );
    if (party) {
      prod = findPartyProduct(party, bpr.productName, bpr.psdRequirement || bpr.psdReq || '');
    }
  }
  const pl = findAnyPackingList(appData.packingLists, bpr.receiptId || mr?.id);

  const sumKey = (rows, key) => (rows || []).reduce((s, r) => {
    const n = parseFloat(r[key]);
    return s + (!Number.isNaN(n) && r[key] !== '' && r[key] != null ? n : 0);
  }, 0);
  const countDrums = (rows) => (rows || []).filter((r) => r.batchNo || r.drumNo).length;

  const receivedBatches = [...(bpr.receivedBatches || [])];
  const dispatchedBatches = [...(bpr.dispatchedBatches || [])];

  // Ensure Empty Drums from Material Receipt print on BPR page 2 when missing from the table.
  const emptyCount = getEmptyDrumsCount(mr);
  const hasEmptyRow = [...receivedBatches, ...dispatchedBatches].some(
    (r) => isEmptyDrumsBatch(r) || isEmptyDrumsLabel(r?.batchNo)
  );
  if (emptyCount > 0 && !hasEmptyRow) {
    for (let d = 1; d <= emptyCount; d += 1) {
      const row = {
        batchNo: 'Empty Drums',
        drumNo: String(d),
        productName: '',
        isEmptyDrums: true,
        gross: '',
        tare: '',
        net: ''
      };
      receivedBatches.push({ ...row });
      dispatchedBatches.push({ ...row });
    }
  }

  const sievingLumps = parseFloat(
    bpr.lumpsNetWeight ?? bpr.sievingLumps ?? pl?.sievingLumps ?? pl?.sievingLumpsNet ?? ''
  );
  const lumpsVal = Number.isFinite(sievingLumps) && sievingLumps > 0 ? sievingLumps : 0;

  const totalReceivedGross = bpr.totalReceivedGross ?? sumKey(receivedBatches, 'gross');
  const totalDispatchedGross = bpr.totalDispatchedGross ?? sumKey(dispatchedBatches, 'gross');
  const totalReceivedNet = bpr.totalReceivedNet ?? sumKey(receivedBatches, 'net');
  const computedDispatchNet = sumKey(dispatchedBatches, 'net') + lumpsVal;
  const totalDispatchedNet = (bpr.totalDispatchedNet > 0 ? bpr.totalDispatchedNet : null)
    ?? (computedDispatchNet > 0 ? computedDispatchNet : 0);
  const filledDrums = Math.max(
    countDrums(dispatchedBatches),
    countDrums(receivedBatches),
    parseInt(bpr.totalDrums, 10) || 0,
    parseInt(mr?.totalDrums, 10) || 0
  );

  const packingConsumables = {
    whiteLdBags: '',
    blackLdBags: '',
    brownTapes: '',
    drumUsed: '',
    otherDetails: '',
    fiberDrumsUsed: '',
    hdpeDrumsUsed: '',
    linersUsed: '',
    ...(bpr.packingMaterials || {}),
    ...(bpr.packingConsumables || {})
  };
  packingConsumables.drumUsed = String(
    packingConsumables.drumUsed
      || packingConsumables.fiberDrumsUsed
      || packingConsumables.hdpeDrumsUsed
      || (filledDrums ? filledDrums : '')
      || ''
  ).trim();

  const prodNameKey = norm(bpr.productName || prod?.name || '');
  const mrProductNote = prodNameKey
    ? (mr?.productSettings?.[bpr.productName]?.psdNote
      || Object.entries(mr?.productSettings || {}).find(([k]) => norm(k) === prodNameKey)?.[1]?.psdNote
      || '')
    : '';
  const planNote = (appData.productionPlans || []).find((p) =>
    p && !p.isDeleted
    && String(p.receiptId) === String(bpr.receiptId || mr?.id || '')
    && (!bpr.productName || norm(p.productName) === prodNameKey)
    && String(p.psdNote || '').trim()
  )?.psdNote || '';
  const resolvedPsdNote = String(
    bpr.psdNote || prod?.psdNote || mrProductNote || planNote || ''
  ).trim();
  const mrSpecialNote = prodNameKey
    ? (mr?.productSettings?.[bpr.productName]?.specialNote
      || Object.entries(mr?.productSettings || {}).find(([k]) => norm(k) === prodNameKey)?.[1]?.specialNote
      || '')
    : '';
  const resolvedSpecialNote = String(
    bpr.specialNote || prod?.specialNote || mrSpecialNote || bpr.remarks || ''
  ).trim();
  const resolvedPsdReq = String(
    bpr.psdRequirement || prod?.psdReq || ''
  ).trim();

  return {
    ...bpr,
    partyName: bpr.partyName || bpr.customerName || mr?.partyName || '',
    customerName: bpr.customerName || bpr.partyName || mr?.partyName || '',
    productName: bpr.productName || mr?.productName || '',
    psdNote: resolvedPsdNote,
    specialNote: resolvedSpecialNote,
    psdRequirement: resolvedPsdReq || bpr.psdRequirement || prod?.psdReq || '',
    totalDrums: filledDrums || bpr.totalDrums || '',
    receivedBatches,
    dispatchedBatches,
    totalReceivedGross,
    totalDispatchedGross,
    totalReceivedNet,
    totalDispatchedNet,
    lumpsNetWeight: bpr.lumpsNetWeight || lumpsVal || bpr.dispatchQty?.lumpsNet || '',
    sievingLumps: lumpsVal || bpr.sievingLumps || '',
    sampleNetWeight: bpr.sampleNetWeight || bpr.dispatchQty?.sampleNet || '',
    floorDustNetWeight: bpr.floorDustNetWeight || bpr.dispatchQty?.floorDustNet || '',
    irrecoverableLoss: bpr.irrecoverableLoss || bpr.processLoss || bpr.dispatchQty?.netProcessLoss || '',
    processLoss: bpr.processLoss || bpr.irrecoverableLoss || bpr.dispatchQty?.netProcessLoss || '',
    packingConsumables,
    packingMaterials: {
      ...(bpr.packingMaterials || {}),
      drumUsed: packingConsumables.drumUsed
    }
  };
};

/** 1-based index for display (Product 1, Product 2, …) in party/MR order. */
export const getProductDisplayIndex = (mr, prodName, options = {}) => {
  const names = getReceiptProductNames(mr, options);
  const idx = names.findIndex(p => norm(p) === norm(prodName));
  return idx >= 0 ? idx + 1 : 1;
};

export const docMatchesProduct = (docProductName, targetProductName) => {
  if (!targetProductName) return true;
  if (!docProductName) return false;
  if (norm(docProductName) === norm(targetProductName)) return true;
  if (docProductName.includes(',')) {
    return docProductName.split(',').some(p => norm(p) === norm(targetProductName));
  }
  return false;
};

/** True when a saved doc covers the given product, and only that product unless it is listed. */
export const docCoversProduct = (doc, productName) => {
  if (!productName) return true;
  return productsCoveredByDoc(doc).some((p) => norm(p) === norm(productName));
};

/**
 * Default product list when creating a Delivery Challan.
 * Prefer the active Under Process product; otherwise only products that already
 * have packing-list drums (so one ready product does not force both onto the DC).
 */
export const getDCDefaultSelectedProducts = (mr, pl, prodOpts = {}, preferredProductName = '') => {
  if (!mr) return [];
  const allNames = getReceiptProductNames(mr, prodOpts);
  if (!allNames.length) return [];

  if (preferredProductName) {
    const resolved = resolveReceiptProductName(mr, preferredProductName, prodOpts) || preferredProductName;
    return [resolved];
  }

  const readyFromPl = allNames.filter(
    (name) => getPLProductDrums(pl, name, mr, prodOpts) > 0
  );
  if (readyFromPl.length) return readyFromPl;

  const plLabel = String(pl?.productName || '').trim();
  if (plLabel && !plLabel.includes(',')) {
    return [resolveReceiptProductName(mr, plLabel, prodOpts) || plLabel];
  }
  if (plLabel.includes(',')) {
    return plLabel
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((n) => resolveReceiptProductName(mr, n, prodOpts) || n);
  }

  // Multi-product MR with no PL product signal: start with first product only
  if (allNames.length > 1) return [allNames[0]];
  return allNames;
};

/** Products on a packing list that still need a Delivery Challan. */
const packingListHasDispatchContent = (pl) => {
  if (String(pl?.plNo || '').trim()) return true;
  if (productsCoveredByDoc(pl).length) return true;
  return (pl?.batches || []).some((row) => row && !isLinerPackingRow(row) && (
    String(row.batchNo || '').trim()
    || String(row.drumNo ?? '').trim()
    || parseFloat(row.net) > 0
    || parseFloat(row.gross) > 0
  ));
};

export const getProductsNeedingDC = (mr, pl, deliveryChallans = [], prodOpts = {}) => {
  if (!mr || !packingListHasDispatchContent(pl)) return [];
  const allNames = getReceiptProductNames(mr, prodOpts);
  const onPl = allNames.filter((name) => getPLProductDrums(pl, name, mr, prodOpts) > 0);
  const candidates = onPl.length ? onPl : allNames;
  return candidates.filter(
    (name) => !findReceiptDoc(deliveryChallans, mr.id, name)
  );
};

/**
 * Default products when creating a Packing List.
 * Prefer the active Under Process / BPR product; otherwise products that do not
 * already have a packing list (so one ready product does not force both onto one PL).
 */
export const getPLDefaultSelectedProducts = (mr, packingLists = [], prodOpts = {}, preferredProductName = '') => {
  if (!mr) return [];
  const allNames = getReceiptProductNames(mr, prodOpts);
  if (!allNames.length) return [];

  if (preferredProductName) {
    const resolved = resolveReceiptProductName(mr, preferredProductName, prodOpts) || preferredProductName;
    return [resolved];
  }

  const stillNeeded = allNames.filter((name) => !findReceiptDoc(packingLists, mr.id, name));
  if (stillNeeded.length) return stillNeeded;

  if (allNames.length > 1) return [allNames[0]];
  return allNames;
};

/** Receipt products that still need a Packing List. */
export const getProductsNeedingPL = (mr, packingLists = [], prodOpts = {}) => {
  if (!mr) return [];
  return getReceiptProductNames(mr, prodOpts).filter(
    (name) => !findReceiptDoc(packingLists, mr.id, name)
  );
};

/** Keep only drum rows belonging to the selected PL products. */
export const filterPLBatchesForProducts = (batches, selectedProducts) => {
  if (!selectedProducts?.length) return batches || [];
  const keys = new Set(selectedProducts.map((n) => norm(n)));
  return (batches || []).filter((r) => keys.has(norm(r.productName)));
};

/** Stable identity for one packing-list drum, liner, or added drum. */
export const plBatchRowKey = (r) => [
  norm(r?.productName),
  String(r?.batchNo || '').trim().toLowerCase(),
  String(r?.drumNo ?? '').trim().toLowerCase()
].join('|');

export const buildPLFieldsFromProducts = (
  mr,
  allBatches,
  selectedProducts,
  prodOpts = {},
  prevBatches = [],
  lumpMap = {},
  omittedBatchKeys = []
) => {
  const allNames = getReceiptProductNames(mr, prodOpts);
  const selected = (selectedProducts?.length ? selectedProducts : allNames).filter(Boolean);
  const omitted = new Set((omittedBatchKeys || []).map((key) => String(key)));
  const base = filterPLBatchesForProducts(allBatches, selected)
    .filter((row) => !omitted.has(plBatchRowKey(row)));
  const rowKey = plBatchRowKey;
  const anchorOf = (r) => {
    const anchor = String(r?.anchorBatch || '').trim();
    if (packingRowStaysWithAnchor(r) && anchor && anchor !== '—') return anchor.toLowerCase();
    return String(r?.batchNo || '').trim().toLowerCase();
  };
  const usedPrev = new Set();
  const batches = base.map((row) => {
    const pi = (prevBatches || []).findIndex(
      (r, i) => !usedPrev.has(i) && rowKey(r) === rowKey(row)
    );
    if (pi < 0) return row;
    usedPrev.add(pi);
    const prev = prevBatches[pi];
    return {
      ...row,
      gross: prev.gross !== undefined ? prev.gross : row.gross,
      tare: prev.tare !== undefined ? prev.tare : row.tare,
      net: prev.net !== undefined ? prev.net : row.net,
      psdReq: String(prev.psdReq || row.psdReq || '').trim(),
      ...(prev.umaNewDrum ? { umaNewDrum: true } : {}),
      ...(prev.partyEmptyDrum ? { partyEmptyDrum: true } : {}),
      ...(prev.liner ? { liner: true } : {}),
      ...(prev.anchorBatch ? { anchorBatch: prev.anchorBatch } : {})
    };
  });
  // Rows added on this packing list (beyond the material-receipt drums) stay on the PL only.
  const selectedKeys = new Set(selected.map((name) => norm(name)));
  (prevBatches || []).forEach((prev, i) => {
    if (usedPrev.has(i) || !isMeaningfulPlRow(prev) || omitted.has(rowKey(prev))) return;
    const prod = norm(prev.productName);
    if (selectedKeys.size && prod && !selectedKeys.has(prod)) return;
    if (batches.some((row) => rowKey(row) === rowKey(prev))) return;
    const anchor = anchorOf(prev);
    let insertAt = -1;
    batches.forEach((row, idx) => {
      if (norm(row.productName) !== prod) return;
      if (anchor && anchorOf(row) === anchor) insertAt = idx;
    });
    if (insertAt < 0) {
      batches.forEach((row, idx) => {
        if (norm(row.productName) === prod) insertAt = idx;
      });
    }
    const copy = { ...prev };
    if (insertAt >= 0) batches.splice(insertAt + 1, 0, copy);
    else batches.push(copy);
  });
  const summaries = getReceiptProductSummaries(mr, prodOpts).filter((p) =>
    selected.some((s) => norm(s) === norm(p.prodName))
  );
  const productSievingLumps = {};
  selected.forEach((name) => {
    if (lumpMap?.[name] !== undefined && lumpMap[name] !== null) {
      productSievingLumps[name] = lumpMap[name];
    }
  });
  const totalLumps = Object.values(productSievingLumps).reduce(
    (sum, v) => sum + (parseFloat(v) || 0),
    0
  );
  return {
    selectedProducts: selected,
    productName: selected.join(', '),
    productSummaries: summaries,
    batches,
    productSievingLumps,
    sievingLumps: totalLumps || '',
    totalDrums: batches.length
  };
};

export const findReceiptDoc = (docs, mrId, productName, extraMatch = () => true) => {
  const pool = (docs || []).filter(
    (d) => !d?.isDeleted && String(d.receiptId) === String(mrId) && extraMatch(d)
  );
  if (!productName) return pool[0] || null;
  return pool.find((d) => docCoversProduct(d, productName)) || null;
};

/** Match only a single-product document (ignores legacy comma-combined docs). */
export const findDedicatedReceiptDoc = (docs, mrId, productName, extraMatch = () => true) => {
  const pool = (docs || []).filter(d => d.receiptId === mrId && extraMatch(d));
  if (!productName) {
    return pool.find(d => d.productName && !d.productName.includes(',')) || null;
  }
  return pool.find(d =>
    d.productName &&
    !d.productName.includes(',') &&
    norm(d.productName) === norm(productName)
  ) || null;
};

export const buildUnderProcessRows = (materialReceipts, data) =>
  (materialReceipts || []).flatMap(mr => {
    const prodOpts = receiptProductOptions(mr, data);
    const productNames = getReceiptProductNames(mr, prodOpts);
    if (productNames.length <= 1) {
      return [{ mr, productName: productNames[0] || mr.productName || '', prodOpts }];
    }
    return productNames.map(productName => ({ mr, productName, prodOpts }));
  });

const productFlag = (mr, productName, field, type) => {
  const map = mr?.[field];
  if (!map || typeof map !== 'object') return false;
  const key = String(productName || '_').trim() || '_';
  return !!map[key]?.[type];
};

/** Manual done / not-required is stored per product, never for the whole receipt. */
export const isProductStepPassed = (mr, productName, type) =>
  productFlag(mr, productName, 'processManualDone', type)
  || productFlag(mr, productName, 'processNotRequired', type);

const taxInvoiceForReceipt = (invoices, mrId) =>
  (invoices || []).find((inv) =>
    !inv?.isDeleted
    && !inv?.monthlyBilling
    && String(inv.receiptId) === String(mrId)
    && (inv.type === 'Tax Invoice' || String(inv.invoiceNo || '').includes('/IN/'))
  ) || null;

/** E-Way for one product: that product's Delivery Challan, not a sibling product's challan. */
export const isProductEwayDone = (data, mr, productName = '') => {
  if (!mr) return false;
  if (isProductStepPassed(mr, productName, 'EWAY')) return true;
  const dc = findReceiptDoc(data?.deliveryChallans, mr.id, productName);
  const ti = taxInvoiceForReceipt(data?.invoices, mr.id);
  const dcOk = !!(dc && String(dc.ewayBillNo || '').trim())
    || productFlag(mr, productName, 'processManualDone', 'EWDC');
  const tiOk = !!(ti && String(ti.ewayBillNo || '').trim())
    || productFlag(mr, productName, 'processManualDone', 'EWTI');
  return Boolean(dcOk && tiOk);
};

/** BPR, Packing List, Delivery Challan, and E-Way are complete for this product only. */
export const isProductDispatchComplete = (data, mr, productName = '') => {
  if (!mr) return false;
  const opts = receiptProductOptions(mr, data);
  const microns = getProductMicronSlots(mr, productName, opts);
  const bpr = microns.every((micron) => findBprForProductMicron(data?.bprs, mr.id, productName, micron))
    || isProductStepPassed(mr, productName, 'BPR');
  const pl = !!findReceiptDoc(data?.packingLists, mr.id, productName)
    || isProductStepPassed(mr, productName, 'PL');
  const dc = !!findReceiptDoc(data?.deliveryChallans, mr.id, productName)
    || isProductStepPassed(mr, productName, 'DC');
  return Boolean(bpr && pl && dc && isProductEwayDone(data, mr, productName));
};

/** Pending, Partially Completed, or Completed across every product on the receipt. */
export const receiptDispatchStatus = (data, mr) => {
  if (!mr) return 'Pending';
  const names = getReceiptProductNames(mr, receiptProductOptions(mr, data));
  const products = names.length ? names : [mr.productName].filter(Boolean);
  if (!products.length) return 'Pending';
  const done = products.filter((name) => isProductDispatchComplete(data, mr, name)).length;
  if (done <= 0) return 'Pending';
  if (done >= products.length) return 'Completed';
  return 'Partially Completed';
};

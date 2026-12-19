import {
  getMRReceivedQty,
  getProductQty,
  getReceiptProductLabel,
  getReceiptProductNames,
  getReceiptProductSummaries,
  isEmptyDrumsBatch,
  receiptProductOptions,
  buildDCFieldsFromProducts
} from './receiptProducts';
import {
  applyProformaFinancialsToTaxInvoice,
  calcProductChargesSubtotal,
  calcStandardChargesSubtotal,
  initProductChargesFromMR,
  sanitizeProductCharges
} from './documentCharges';

const sameId = (a, b) => String(a ?? '') !== '' && String(a) === String(b);
const norm = (value) => String(value || '').trim().toLowerCase();

const activeBatches = (mr) => (mr?.batches || []).filter((batch) => batch && !isEmptyDrumsBatch(batch));

const uniqueBatches = (mr) => {
  const seen = new Set();
  const list = [];
  activeBatches(mr).forEach((batch) => {
    const batchNo = String(batch.batchNo || '').trim();
    if (!batchNo || seen.has(norm(batchNo))) return;
    seen.add(norm(batchNo));
    list.push(batch);
  });
  return list;
};

const productRenameMap = (previousMr, nextMr, data) => {
  const map = new Map();
  if (!previousMr || !nextMr) return map;
  const oldNames = getReceiptProductNames(previousMr, receiptProductOptions(previousMr, data));
  const newNames = getReceiptProductNames(nextMr, receiptProductOptions(nextMr, data));
  if (oldNames.length && oldNames.length === newNames.length) {
    oldNames.forEach((name, index) => {
      if (name) map.set(norm(name), newNames[index]);
    });
  }
  const oldLabel = getReceiptProductLabel(previousMr, receiptProductOptions(previousMr, data));
  const newLabel = getReceiptProductLabel(nextMr, receiptProductOptions(nextMr, data));
  if (oldLabel && newLabel) map.set(norm(oldLabel), newLabel);
  return map;
};

const renamedProduct = (name, renameMap) => {
  const key = norm(name);
  if (key && renameMap.has(key)) return renameMap.get(key);
  if (String(name || '').includes(',')) {
    const parts = String(name).split(',').map((part) => part.trim()).filter(Boolean);
    const next = parts.map((part) => renameMap.get(norm(part)) || part);
    if (next.some((part, index) => part !== parts[index])) return next.join(', ');
  }
  return name || '';
};

const renameList = (names, renameMap) => (names || []).map((name) => renamedProduct(name, renameMap) || name);

const batchMap = (previousMr, nextMr) => {
  const map = new Map();
  const oldBatches = uniqueBatches(previousMr);
  const newBatches = uniqueBatches(nextMr);
  if (oldBatches.length && oldBatches.length === newBatches.length) {
    oldBatches.forEach((batch, index) => map.set(norm(batch.batchNo), { oldBatch: batch, nextBatch: newBatches[index] }));
    return map;
  }
  newBatches.forEach((batch) => {
    const oldBatch = oldBatches.find((item) => norm(item.batchNo) === norm(batch.batchNo));
    if (oldBatch) map.set(norm(oldBatch.batchNo), { oldBatch, nextBatch: batch });
  });
  return map;
};

const syncBatchIdentity = (rows, previousMr, nextMr) => {
  const mapped = batchMap(previousMr, nextMr);
  if (!mapped.size) return rows || [];
  return (rows || []).map((row) => {
    if (!row || row.isEmptyDrums) return row;
    const hit = mapped.get(norm(row.batchNo));
    if (!hit) return row;
    const next = hit.nextBatch;
    return {
      ...row,
      batchNo: next.batchNo || row.batchNo,
      productName: next.productName || row.productName,
      psdReq: next.psdReq || row.psdReq
    };
  });
};

const customChargeSum = (charges) => (charges || []).reduce((sum, charge) => {
  if (charge?.checked === false) return sum;
  return sum + ((parseFloat(charge?.qty) || 0) * (parseFloat(charge?.rate) || 0));
}, 0);

const recomputeInvoiceTotals = (doc, subtotal) => {
  const discountAmount = parseFloat(doc.discount) || 0;
  const taxable = Math.max(0, subtotal - discountAmount);
  const taxRate = parseFloat(doc.taxRate);
  const rate = Number.isFinite(taxRate) ? taxRate : 18;
  const taxAmount = taxable * (rate / 100);
  return {
    subtotal,
    taxAmount,
    total: taxable + taxAmount
  };
};

const receiptIdentityForDoc = (doc, mr) => {
  const names = (doc.selectedProducts?.length
    ? doc.selectedProducts
    : String(doc.productName || '').split(',').map((part) => part.trim()).filter(Boolean)
  ).map(norm).filter(Boolean);
  const batches = uniqueBatches(mr).filter((batch) => (
    !names.length || !batch.productName || names.includes(norm(batch.productName))
  ));
  const source = batches.length ? batches : uniqueBatches(mr);
  const psds = [];
  const nicks = [];
  source.forEach((batch) => {
    const psd = String(batch.psdReq || '').trim();
    const nick = String(batch.nickName || '').trim();
    if (psd && !psds.includes(psd)) psds.push(psd);
    if (nick && !nicks.includes(nick)) nicks.push(nick);
  });
  return {
    psdReq: psds.join(', ') || doc.psdReq || '',
    nickName: nicks[0] || mr.nickName || doc.nickName || ''
  };
};

const syncInvoiceFromReceipt = (doc, mr, party, data) => {
  const opts = receiptProductOptions(mr, data);
  const productCharges = sanitizeProductCharges(initProductChargesFromMR(mr, party, opts));
  const productSummaries = getReceiptProductSummaries(mr, opts).filter((row) => row.batchCount > 0 || row.qty > 0);
  const productName = getReceiptProductLabel(mr, opts) || doc.productName || '';
  const identity = receiptIdentityForDoc({ ...doc, productName }, mr);
  const qty = getMRReceivedQty(mr, opts) || parseFloat(mr.totalQty) || 0;
  const customSum = customChargeSum(doc.customCharges);
  const hasProductCharges = Object.keys(productCharges || {}).length > 0;
  const firstBlock = hasProductCharges ? Object.values(productCharges)[0] : null;
  const subtotal = (hasProductCharges
    ? calcProductChargesSubtotal(productCharges, mr, opts)
    : calcStandardChargesSubtotal(mr.charges || doc.charges, mr.rates || doc.rates, {
      ...(doc.qtys || {}),
      ...(mr.qtys || {}),
      processing: qty
    }, qty)) + customSum;
  const totals = recomputeInvoiceTotals(doc, subtotal);
  return {
    ...doc,
    partyId: mr.partyId || doc.partyId || '',
    partyName: mr.partyName || doc.partyName || '',
    productName,
    selectedProducts: doc.selectedProducts,
    productSummaries,
    productCharges: hasProductCharges ? productCharges : doc.productCharges,
    charges: firstBlock?.charges || mr.charges || doc.charges,
    rates: firstBlock?.rates || mr.rates || doc.rates,
    qtys: firstBlock?.qtys || mr.qtys || doc.qtys,
    qty,
    partyDocNo: mr.partyDocNo || doc.partyDocNo || '',
    partyDocDate: mr.partyDocDate || doc.partyDocDate || '',
    billAddress: mr.billAddress || doc.billAddress || '',
    shipAddress: mr.shipAddress || doc.shipAddress || '',
    gstinBill: mr.gstinBill || doc.gstinBill || '',
    gstinShip: mr.gstinShip || doc.gstinShip || '',
    nickName: identity.nickName,
    psdReq: identity.psdReq,
    ...totals
  };
};

const syncPsdFromReceipt = (psd, mr, previousMr, party) => {
  const savedReports = psd.reports || [];
  const savedByBatch = new Map();
  savedReports.forEach((report) => {
    const key = norm(report?.batchNo);
    if (key && !savedByBatch.has(key)) savedByBatch.set(key, report);
  });
  const mapped = batchMap(previousMr, mr);
  const oldByNew = new Map();
  mapped.forEach((hit, oldKey) => oldByNew.set(norm(hit.nextBatch.batchNo), { ...hit, oldKey }));

  const reports = [];
  const seen = new Set();
  uniqueBatches(mr).forEach((batch) => {
    const batchNo = String(batch.batchNo || '').trim();
    if (!batchNo || seen.has(norm(batchNo))) return;
    seen.add(norm(batchNo));
    const link = oldByNew.get(norm(batchNo));
    const saved = savedByBatch.get(norm(batchNo))
      || (link ? savedByBatch.get(link.oldKey) : null)
      || {};
    const micronChanged = link && norm(link.oldBatch.psdReq) !== norm(batch.psdReq);
    const methodChanged = link && norm(link.oldBatch.psdMethod) !== norm(batch.psdMethod);
    reports.push({
      ...saved,
      batchNo,
      productName: batch.productName || saved.productName || mr.productName || '',
      requirement: micronChanged
        ? (batch.psdReq || saved.requirement || '')
        : (saved.requirement || batch.psdReq || ''),
      method: methodChanged
        ? (batch.psdMethod || saved.method || 'Dry')
        : (saved.method || batch.psdMethod || 'Dry')
    });
  });

  return {
    ...psd,
    partyId: mr.partyId || psd.partyId || '',
    partyName: mr.partyName || party?.name || psd.partyName || '',
    productName: getReceiptProductLabel(mr, receiptProductOptions(mr, { parties: party ? [party] : [] })) || mr.productName || psd.productName || '',
    reports: reports.length ? reports : savedReports
  };
};

const clearSheetIdentityOverrides = (receipt, previousMr) => {
  if (!receipt?.sheetOverrides || !previousMr) return receipt;
  const overrides = { ...receipt.sheetOverrides };
  if (String(previousMr.partyName || '') !== String(receipt.partyName || '')) delete overrides.partyName;
  if (String(previousMr.productName || '') !== String(receipt.productName || '')) delete overrides.productName;
  if (String(previousMr.totalQty ?? '') !== String(receipt.totalQty ?? '')) delete overrides.receivedQty;
  if (String(previousMr.date || '') !== String(receipt.date || '')) delete overrides.date;
  if (overrides.byProduct) {
    const byProduct = { ...overrides.byProduct };
    Object.keys(byProduct).forEach((key) => {
      const row = { ...(byProduct[key] || {}) };
      delete row.productName;
      delete row.receivedQty;
      byProduct[key] = row;
    });
    overrides.byProduct = byProduct;
  }
  return { ...receipt, sheetOverrides: overrides };
};

const docProductQty = (doc, mr, opts, renameMap) => {
  const names = renameList(
    doc.selectedProducts?.length
      ? doc.selectedProducts
      : String(doc.productName || '').split(',').map((part) => part.trim()).filter(Boolean),
    renameMap
  );
  if (names.length === 1) return getProductQty(mr, names[0], opts) || 0;
  return 0;
};

const nextMicron = (doc, previousMr, nextMr, renameMap) => {
  const productName = renamedProduct(doc.productName, renameMap);
  const oldReq = String(doc.psdRequirement || '').trim();
  const oldBatch = uniqueBatches(previousMr).find((batch) => (
    (!productName || norm(batch.productName) === norm(doc.productName) || norm(renamedProduct(batch.productName, renameMap)) === norm(productName))
    && (!oldReq || norm(batch.psdReq) === norm(oldReq))
  ));
  if (!oldBatch) return oldReq;
  const mapped = batchMap(previousMr, nextMr).get(norm(oldBatch.batchNo));
  return mapped?.nextBatch?.psdReq || oldReq;
};

/**
 * After a Material Receipt edit, copy the changed receipt fields onto every
 * linked record through the Processing Sheet.
 */
export const syncReceiptDownstream = (data, receipt, previousMr = null) => {
  if (!data || !receipt?.id) return data;
  const syncedReceipt = clearSheetIdentityOverrides(receipt, previousMr);
  const party = (data.parties || []).find((item) => sameId(item.id, syncedReceipt.partyId))
    || (data.parties || []).find((item) => norm(item.name) === norm(syncedReceipt.partyName));
  const renameMap = productRenameMap(previousMr, syncedReceipt, data);
  const opts = receiptProductOptions(syncedReceipt, data);
  const productLabel = getReceiptProductLabel(syncedReceipt, opts) || syncedReceipt.productName || '';
  const receiptId = syncedReceipt.id;

  const mapLinked = (rows, updater) => (rows || []).map((row) => (
    row && !row.isDeleted && sameId(row.receiptId, receiptId) ? updater(row) : row
  ));

  const bprs = mapLinked(data.bprs, (bpr) => {
    const productName = renamedProduct(bpr.productName, renameMap) || productLabel;
    const productQty = docProductQty({ ...bpr, productName }, syncedReceipt, opts, renameMap);
    return {
      ...bpr,
      partyId: syncedReceipt.partyId || bpr.partyId || '',
      partyName: syncedReceipt.partyName || bpr.partyName || '',
      productName,
      selectedProducts: renameList(bpr.selectedProducts?.length ? bpr.selectedProducts : (productName ? [productName] : []), renameMap),
      psdRequirement: nextMicron(bpr, previousMr, syncedReceipt, renameMap) || bpr.psdRequirement || '',
      totalInputQty: productQty || bpr.totalInputQty,
      receivedBatches: syncBatchIdentity(bpr.receivedBatches, previousMr, syncedReceipt),
      dispatchedBatches: syncBatchIdentity(bpr.dispatchedBatches, previousMr, syncedReceipt)
    };
  });

  const psds = mapLinked(data.psds, (psd) => syncPsdFromReceipt(psd, syncedReceipt, previousMr, party));

  const packingLists = mapLinked(data.packingLists, (pl) => {
    const selectedProducts = renameList(pl.selectedProducts || [], renameMap);
    const summaries = getReceiptProductSummaries(syncedReceipt, opts).filter((row) => row.batchCount > 0 || row.qty > 0);
    const chosen = selectedProducts.length
      ? summaries.filter((row) => selectedProducts.some((name) => norm(name) === norm(row.prodName)))
      : summaries;
    return {
      ...pl,
      partyId: syncedReceipt.partyId || pl.partyId || '',
      partyName: syncedReceipt.partyName || pl.partyName || '',
      productName: chosen.map((row) => row.prodName).filter(Boolean).join(', ')
        || renamedProduct(pl.productName, renameMap)
        || productLabel,
      selectedProducts: selectedProducts.length ? selectedProducts : chosen.map((row) => row.prodName).filter(Boolean),
      productSummaries: chosen.length ? chosen : (pl.productSummaries || []).map((row) => ({
        ...row,
        prodName: renamedProduct(row.prodName, renameMap) || row.prodName
      })),
      batches: syncBatchIdentity(pl.batches, previousMr, syncedReceipt)
    };
  });

  const deliveryChallans = mapLinked(data.deliveryChallans, (dc) => {
    const selectedProducts = renameList(dc.selectedProducts || [], renameMap);
    const pl = packingLists.find((item) => !item.isDeleted && sameId(item.receiptId, receiptId)) || null;
    const fields = buildDCFieldsFromProducts(syncedReceipt, pl, opts, selectedProducts);
    return {
      ...dc,
      partyId: syncedReceipt.partyId || dc.partyId || '',
      partyName: syncedReceipt.partyName || dc.partyName || '',
      selectedProducts: selectedProducts.length ? selectedProducts : dc.selectedProducts,
      productName: fields.productName || renamedProduct(dc.productName, renameMap) || productLabel,
      productSummaries: fields.productSummaries || dc.productSummaries,
      qty: fields.qty || dc.qty,
      totalDrums: fields.totalDrums || dc.totalDrums,
      billAddress: syncedReceipt.billAddress || dc.billAddress || '',
      shipAddress: syncedReceipt.shipAddress || dc.shipAddress || '',
      gstinBill: syncedReceipt.gstinBill || dc.gstinBill || '',
      gstinShip: syncedReceipt.gstinShip || dc.gstinShip || ''
    };
  });

  const purchaseOrders = mapLinked(data.purchaseOrders, (po) => ({
    ...po,
    partyId: syncedReceipt.partyId || po.partyId || '',
    partyName: syncedReceipt.partyName || po.partyName || '',
    productName: renamedProduct(po.productName, renameMap) || productLabel,
    qty: getMRReceivedQty(syncedReceipt, opts) || po.qty,
    billAddress: syncedReceipt.billAddress || po.billAddress || '',
    shipAddress: syncedReceipt.shipAddress || po.shipAddress || ''
  }));

  let invoices = mapLinked(data.invoices, (invoice) => {
    const isPi = invoice.type === 'Proforma Invoice' || String(invoice.invoiceNo || '').includes('/PI/');
    if (!isPi) return invoice;
    return syncInvoiceFromReceipt(invoice, syncedReceipt, party, { ...data, packingLists, bprs });
  });

  invoices = invoices.map((invoice) => {
    if (!invoice || invoice.isDeleted || !sameId(invoice.receiptId, receiptId)) return invoice;
    const isPi = invoice.type === 'Proforma Invoice' || String(invoice.invoiceNo || '').includes('/PI/');
    if (isPi) return invoice;
    const updated = syncInvoiceFromReceipt(invoice, syncedReceipt, party, { ...data, packingLists, bprs });
    const pi = invoices.find((item) => (
      item && !item.isDeleted && sameId(item.receiptId, receiptId)
      && (item.type === 'Proforma Invoice' || String(item.invoiceNo || '').includes('/PI/'))
    ));
    return pi ? applyProformaFinancialsToTaxInvoice(updated, pi) : updated;
  });

  const payments = (data.payments || []).map((payment) => (
    payment && sameId(payment.receiptId, receiptId)
      ? {
        ...payment,
        partyId: syncedReceipt.partyId || payment.partyId || '',
        partyName: syncedReceipt.partyName || payment.partyName || ''
      }
      : payment
  ));

  return {
    ...data,
    materialReceipts: (data.materialReceipts || []).map((row) => (
      sameId(row.id, receiptId) ? syncedReceipt : row
    )),
    bprs,
    psds,
    packingLists,
    deliveryChallans,
    purchaseOrders,
    invoices,
    payments
  };
};

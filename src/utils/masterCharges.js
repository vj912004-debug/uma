/** Master Data charge catalog. Party products, quotations and quotation PDFs read this list. */

export const MASTER_CHARGE_DEFS = [
  {
    key: 'cleaning',
    field: 'minimum',
    label: 'Minimum Cleaning Charge',
    hint: 'Printed as Minimum Cleaning Charges (998842)',
    printLabel: 'Minimum Cleaning Charges (998842)',
    hsn: '998842',
    header: true,
    mandatoryMain: true,
    isQtyRate: true
  },
  {
    key: 'filterBag',
    field: 'filterBag',
    label: 'Filter Bag Charge',
    hint: 'HSN / SAC 591190',
    printLabel: 'Filter Bag Charge (591190)',
    hsn: '591190',
    header: true,
    isQtyRate: false
  },
  {
    key: 'processing',
    field: 'processing',
    label: 'Processing Charge',
    hint: 'HSN / SAC 998842',
    printLabel: 'Processing Charges (998842)',
    hsn: '998842',
    header: true,
    mandatoryMain: true,
    isQtyRate: true
  },
  {
    key: 'sieving',
    field: 'sieving',
    label: 'Sieving Charge',
    hint: 'HSN / SAC 998842',
    printLabel: 'Sieving Charge (998842)',
    hsn: '998842',
    header: true,
    isQtyRate: false
  },
  {
    key: 'psdReportDry',
    label: 'PSD Report Dry',
    hint: 'HSN / SAC 998346',
    printLabel: 'PSD Report Dry (998346)',
    hsn: '998346',
    isQtyRate: false
  },
  {
    key: 'psdReportWet',
    label: 'PSD Report Wet',
    hint: 'HSN / SAC 998346',
    printLabel: 'PSD Report Wet (998346)',
    hsn: '998346',
    isQtyRate: false
  },
  {
    key: 'liner',
    label: 'Liner',
    hint: 'HSN 39233090',
    printLabel: 'Liner (39233090)',
    hsn: '39233090',
    isQtyRate: false
  },
  {
    key: 'courier',
    label: 'Courier',
    hint: 'HSN / SAC 996812',
    printLabel: 'Courier (996812)',
    hsn: '996812',
    isQtyRate: false
  },
  {
    key: 'fiberDrum',
    label: 'Fiber Drum',
    hint: 'HSN 7310',
    printLabel: 'Fiber Drum (7310)',
    hsn: '7310',
    isQtyRate: false
  },
  {
    key: 'transportation',
    label: 'Transportation',
    hint: 'HSN / SAC 996511',
    printLabel: 'Transportation (996511)',
    hsn: '996511',
    isQtyRate: false
  },
  {
    key: 'hdpeDrum',
    label: 'HDPE Drum',
    hint: 'HSN 39233090',
    printLabel: 'HDPE Drum (39233090)',
    hsn: '39233090',
    isQtyRate: false
  },
  {
    key: 'batchChangeover',
    label: 'Batch Change Over',
    hint: 'HSN / SAC 998842',
    printLabel: 'Batch Change Over (998842)',
    hsn: '998842',
    isQtyRate: false
  }
];

export const masterChargeByKey = (key) => MASTER_CHARGE_DEFS.find((item) => item.key === key);

/** Saved quotation amount wins. Master fills the rate only when the quotation has none. */
export const rateFromQuoteOrMaster = (quoteValue, masterValue) => {
  const quote = parseFloat(quoteValue);
  if (Number.isFinite(quote) && quote > 0) return quote;
  const master = parseFloat(masterValue);
  return Number.isFinite(master) && master > 0 ? master : (Number.isFinite(quote) ? quote : 0);
};

export const partyProductByName = (party, productName, micron = '') => {
  const name = String(productName || '').trim().toLowerCase();
  if (!name) return null;
  const named = (party?.products || []).filter((prod) => String(prod?.name || '').trim().toLowerCase() === name);
  if (!named.length) return null;
  const want = String(micron || '').trim().toLowerCase();
  if (!want) return named[0];
  return named.find((prod) => String(prod?.psdReq || prod?.psdRequirement || '').trim().toLowerCase() === want) || named[0];
};

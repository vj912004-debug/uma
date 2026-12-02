/**
 * Canonical charge names and display sequence.
 * Keys match saved quotations, receipts and invoices.
 * Quotation cards keep their own labels in masterCharges.js.
 */

export const CANONICAL_CHARGES = [
  { key: 'cleaning', name: 'Minimum Cleaning Charges', hsn: '998842', isQtyRate: true },
  { key: 'processing', name: 'Processing Charges', hsn: '998842', isQtyRate: true },
  { key: 'psdReport', name: 'PSD Report Charges', hsn: '998346', isQtyRate: false },
  { key: 'filterBag', name: 'Filter Bag Charges', hsn: '591190', isQtyRate: false },
  { key: 'liner', name: 'Liner', hsn: '39233090', isQtyRate: false },
  { key: 'hdpeDrum', name: 'HDPE Drum', hsn: '39233090', isQtyRate: false },
  { key: 'courier', name: 'Courier Charges', hsn: '996812', isQtyRate: false },
  { key: 'transportation', name: 'Transportation', hsn: '996511', isQtyRate: false },
  { key: 'batchChangeover', name: 'Batch Changeover Charges', hsn: '998842', isQtyRate: false },
  { key: 'sieving', name: 'Sieving Charges', hsn: '998842', isQtyRate: true },
  { key: 'fiberDrum', name: 'Fiber Drum', hsn: '7310', isQtyRate: false }
];

const PSD_METHOD_NAMES = {
  psdReportDry: 'PSD Report Charges (Dry)',
  psdReportWet: 'PSD Report Charges (Wet)'
};

const SPACED_HSN = new Set(['39233090', '996511', '7310']);

export const CANONICAL_CHARGE_KEYS = CANONICAL_CHARGES.map((charge) => charge.key);

export const canonicalChargeByKey = (key) => CANONICAL_CHARGES.find((charge) => charge.key === key);

/** Name shown on forms. PSD Dry/Wet stay separate and use the parent charge name. */
export const chargeDisplayName = (key) => {
  if (PSD_METHOD_NAMES[key]) return PSD_METHOD_NAMES[key];
  return canonicalChargeByKey(key)?.name || '';
};

export const canonicalScreenLabel = (charge) => `${charge.name} (${charge.hsn})`;

/** Invoice description cell: same name, with the HSN attached the way the office sheet prints it. */
export const canonicalPrintLabel = (charge) => (
  SPACED_HSN.has(charge.hsn) ? `${charge.name} (${charge.hsn})` : `${charge.name}(${charge.hsn})`
);

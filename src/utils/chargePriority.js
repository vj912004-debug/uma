/** Single source of truth for Main / Optional charge order. */
export const CHARGE_PRIORITY = [
  'cleaning',
  'processing',
  'psdReportDry',
  'psdReportWet',
  'psdReport',
  'filterBag',
  'liner',
  'hdpeDrum',
  'courier',
  'transportation',
  'batchChangeover',
  'sieving',
  'fiberDrum'
];

export const MANDATORY_MAIN_CHARGE_KEYS = ['cleaning', 'processing'];

const priorityIndex = new Map(CHARGE_PRIORITY.map((key, index) => [key, index]));

export const isMandatoryMainCharge = (key) => MANDATORY_MAIN_CHARGE_KEYS.includes(key);

export const chargePriorityRank = (key) => {
  const rank = priorityIndex.get(key);
  return rank == null ? CHARGE_PRIORITY.length : rank;
};

/**
 * Known charges follow CHARGE_PRIORITY.
 * Charges outside that list keep their existing relative order, after the known ones.
 * Drop position is never the display order.
 */
export const sortChargesByPriority = (charges, keyOf = (item) => item?.key || item?.sectionKey || item) => (
  [...(charges || [])]
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const keyA = keyOf(a.item);
      const keyB = keyOf(b.item);
      const rankA = chargePriorityRank(keyA);
      const rankB = chargePriorityRank(keyB);
      const knownA = rankA < CHARGE_PRIORITY.length;
      const knownB = rankB < CHARGE_PRIORITY.length;
      if (knownA && knownB && rankA !== rankB) return rankA - rankB;
      if (knownA !== knownB) return knownA ? -1 : 1;
      return a.index - b.index;
    })
    .map(({ item }) => item)
);

export const lockMandatoryChargeSection = (chargeSection = {}) => {
  const next = { ...(chargeSection || {}) };
  MANDATORY_MAIN_CHARGE_KEYS.forEach((key) => {
    next[key] = 'main';
  });
  return next;
};

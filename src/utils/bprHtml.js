import { mergeCompanyProfile } from './companyProfile';
import { formatQty } from './numberFormat';
import { formatPdfDateSlash } from './taxInvoiceLayout';
import { formatTime } from './dateUtils';
import { escHtml, buildPrintBrandHtml, applyPrintPrefsToHtml, layoutFillOtherPrintPages, buildStatusBar, PRINT_FOOTER_MESSAGES } from './printTheme';
import { PRINT_ROOT_CLASS } from './printPrefs';
import { buildPdfDownloadFileName } from './pdfFileName';

const NOTE_UNIT = /^(kg|g|gm|mm|cm|m|sec|min|hr|hrs|nos|%)$/i;
const isTitleWord = (word) => /^[A-Z][a-z]/.test(word) || /^[A-Z]{2,}$/.test(word);
const hasDigit = (word) => /\d/.test(word);

/** Turn a one-line note into one detail per row: Old mill / New jet / Fast ventury. */
const splitNoteDetails = (text) => {
  const raw = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return [];
  if (raw.includes('\n')) return raw.split('\n').map((line) => line.trim()).filter(Boolean);
  const words = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/\s+/)
    .filter(Boolean);
  const lines = [];
  let current = [];
  const flush = () => {
    if (current.length) lines.push(current.join(' '));
    current = [];
  };
  words.forEach((word) => {
    if (word.startsWith('/') && current.length) {
      current[current.length - 1] += word;
      return;
    }
    if (!current.length) {
      current.push(word);
      return;
    }
    const prev = current[current.length - 1];
    const newTitle = isTitleWord(word) && !isTitleWord(prev);
    const nextMeasure = hasDigit(word) && current.some(hasDigit);
    const newPhrase = hasDigit(prev) && /^[a-z]/.test(word) && !NOTE_UNIT.test(word);
    if (newTitle || nextMeasure || newPhrase) flush();
    current.push(word);
  });
  flush();
  return lines;
};

/** One ruled row per detail so PSD / Special notes print line by line. */
const renderNoteLines = (text, minLines = 5) => {
  const parts = splitNoteDetails(text);
  const count = Math.max(minLines, parts.length);
  return Array.from({ length: count }, (_, i) => {
    const line = parts[i] || '';
    return `<div class="psd-note-line">${line ? escHtml(line) : '&nbsp;'}</div>`;
  }).join('');
};

const hasWeight = (row = {}) => {
  const vals = [row.gross, row.tare, row.net];
  return vals.some((v) => {
    if (v === '' || v === undefined || v === null) return false;
    const n = typeof v === 'number' ? v : parseFloat(v);
    return !Number.isNaN(n) && n !== 0;
  });
};

/** Hide dispatch weight cells that are only an empty mirror of received. Keep drum labels. */
const resolveDispatchRow = (received = {}, dispatched = {}) => {
  if (!dispatched || (!dispatched.batchNo && !dispatched.drumNo && !hasWeight(dispatched))) {
    return dispatched;
  }
  if (hasWeight(dispatched)) return dispatched;
  const sameBatch = String(dispatched.batchNo || '') === String(received.batchNo || '');
  const sameDrum = String(dispatched.drumNo || '') === String(received.drumNo || '');
  if (sameBatch && sameDrum && (dispatched.batchNo || dispatched.drumNo)) {
    // Keep batch/drum identity so auto-added drums print; clear only mirrored empty weights
    return { ...dispatched, gross: '', tare: '', net: '' };
  }
  return dispatched;
};

const bprMark = (val) => {
  if (val === true || val === 'Yes' || val === 'yes' || val === '✓') return '✓';
  return '';
};

const emptyMetrics = () => ({ volBefore: '', volAfter: '', bd: '', td: '', micron: '' });

const METRIC_ROWS = [
  { key: 'volBefore', label: 'Vol before tap' },
  { key: 'volAfter', label: 'Vol after Tap' },
  { key: 'bd', label: 'B.D.' },
  { key: 'td', label: 'T.D.' },
  { key: 'micron', label: 'Micron' }
];

const BD_COLS = [
  { key: 'asSuch', label: 'As Such' },
  { key: 'sp', label: 'S.P.' },
  { key: 'dp', label: 'D.P.' },
  { key: 'tp', label: 'T.P.' },
  { key: 'fp', label: 'F.P.' },
  { key: 'fip', label: 'Fi.P.' },
  { key: 'sip', label: 'Si.P.' },
  { key: 'sep', label: 'Se.P.' },
  { key: 'ep', label: 'E.P.' },
  { key: 'np', label: 'N.P.' }
];

const cell = (obj, colKey, metricKey) => escHtml((obj?.[colKey] || {})[metricKey] || '');

const penIcon = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#3D2B7D" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;

const emptyBatchRow = () => ({ batchNo: '', drumNo: '', gross: '', tare: '', net: '' });

/**
 * Empty handwriting rows on Batch Packing Record page 2.
 * Only a small starter pad — layoutFillOtherPrintPages fills remaining space to one A4.
 * Do NOT force ~40 rows (that caused an extra blank sheet when many drums were added).
 */
export const BPR_PAGE2_BLANK_ROWS = 8;
/** Compact sample row height for page-2 weight boxes (do not let print prefs stretch this). */
const BPR_P2_ROW_PX = 18;
const BPR_P2_SIGN_PX = 72;
/** Form pad target for received/dispatched editors (not the print blank count). */
export const BPR_PAGE2_ROW_COUNT = 14;

/** Blank BPR print payload — empty Page 1 (Processing) + Page 2 (Packing). */
export const buildBlankBprPayload = ({ partyName = '', productName = '', companyProfile } = {}) => {
  const rows = Array.from({ length: BPR_PAGE2_ROW_COUNT }, emptyBatchRow);
  return {
    bprNo: '',
    date: '',
    partyName: partyName || '',
    productName: productName || '',
    totalInputQty: '',
    batchNo: '',
    totalNoBatch: '',
    totalDrums: '',
    psdRequirement: '',
    sizingReportRequired: '',
    particleSizeResult: '',
    psdNote: '',
    specialNote: '',
    materialReceivedDate: '',
    materialReceivedTime: '',
    committedDate: '',
    committedTime: '',
    processingStartDate: '',
    processingStartTime: '',
    processingSupervisor: '',
    processCompletionDate: '',
    processCompletionTime: '',
    lumpsNetWeight: '',
    floorDustNetWeight: '',
    sampleNetWeight: '',
    processLoss: '',
    irrecoverableLoss: '',
    remark: '',
    dispatchRemark: '',
    filterBagPacked: false,
    cleaningChecklist: {
      equipmentCleaned: false,
      areaCleaned: false,
      lineClearance: false,
      bagClean: false
    },
    pressureMetrics: {},
    packingConsumables: {},
    machineParams: {},
    previousBulkDensity: {},
    bulkDensity: {},
    receivedBatches: rows,
    dispatchedBatches: rows.map(emptyBatchRow),
    totalDispatchedNet: '',
    companyProfile,
    _blankSheet: true
  };
};

const isEmptyDrumsLabel = (value) =>
  /^empty\s*drums?$/i.test(String(value || '').trim());

/** Product batch numbers only — Empty Drum stays on the BPR table, not this header. */
const productBatchNos = (rows = []) => {
  const nos = [];
  const seen = new Set();
  (rows || []).forEach((b) => {
    if (b?.isEmptyDrums) return;
    String(b?.batchNo || '').split(',').forEach((part) => {
      const t = part.trim();
      if (!t || isEmptyDrumsLabel(t)) return;
      const key = t.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      nos.push(t);
    });
  });
  return nos;
};

export const buildBprHtml = (data, profileInput) => {
  const profile = mergeCompanyProfile(profileInput);
  const batchNos = productBatchNos(data.receivedBatches);
  const fallbackBatchNo = String(data.batchNo || '')
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p && !isEmptyDrumsLabel(p))
    .join(', ');
  const primaryBatchNo = batchNos.join(', ') || fallbackBatchNo;
  const batchNoLines = (batchNos.length ? batchNos : fallbackBatchNo.split(',').map((p) => p.trim()).filter(Boolean));
  const batchNoHtml = batchNoLines.length
    ? batchNoLines.map((no) => `<div class="bpr-batch-no">${escHtml(no)}</div>`).join('')
    : '';
  const totalNoBatch = batchNos.length || data.totalNoBatch || '';
  const psdNoteText = String(data.psdNote || '').replace(/\r\n/g, '\n').trim();
  const specialNoteText = String(
    data.specialNote || data.specialNotes || data.remarks || data.specialInstructions || ''
  ).trim();
  const psdNoteParts = splitNoteDetails(psdNoteText);
  const specialNoteParts = splitNoteDetails(specialNoteText);
  const noteLineCount = Math.max(5, psdNoteParts.length, specialNoteParts.length);
  const pc = {
    ...(data.packingMaterials || {}),
    ...(data.packingConsumables || {})
  };
  const drumCount = Math.max(
    (data.dispatchedBatches || []).filter((r) => r.batchNo || r.drumNo).length,
    (data.receivedBatches || []).filter((r) => r.batchNo || r.drumNo).length,
    parseInt(data.totalDrums, 10) || 0
  );
  pc.drumUsed = String(
    pc.drumUsed || pc.fiberDrumsUsed || pc.hdpeDrumsUsed || (drumCount ? drumCount : '') || ''
  ).trim();
  const bd = data.bulkDensity || {};

  const customerName = data.partyName || data.customerName || data.party || '';
  const productName = data.productName || data.product || '';
  const bprNo = escHtml(data.bprNo || 'N/A');

  const isSievingLumpRow = (r = {}) => {
    const batch = String(r.batchNo || '').trim().toLowerCase();
    const drum = String(r.drumNo || '').trim().toLowerCase();
    return /sieving\s*lumps?/.test(batch) || /sieving\s*lumps?/.test(drum);
  };

  const lumpWeightFromRow = (r = {}) => {
    const candidates = [r.net, r.tare, r.gross];
    for (const v of candidates) {
      if (v === '' || v == null) continue;
      const n = parseFloat(v);
      if (!Number.isNaN(n) && n !== 0) return n;
    }
    return 0;
  };

  // Pull sieving lumps from BPR field, PL, or a special batch row
  let sievingLumps = parseFloat(
    data.lumpsNetWeight ?? data.sievingLumps ?? data.sievingLumpsNet ?? data.lumpsNet ?? ''
  );
  if (!Number.isFinite(sievingLumps) || sievingLumps <= 0) sievingLumps = 0;

  const stripLumpRows = (rows) => {
    const kept = [];
    (rows || []).forEach((row) => {
      if (isSievingLumpRow(row)) {
        const w = lumpWeightFromRow(row);
        if (w > 0 && sievingLumps <= 0) sievingLumps = w;
        return;
      }
      kept.push(row);
    });
    return kept;
  };

  let receivedRaw = stripLumpRows(data.receivedBatches || []);
  let dispatchedRaw = stripLumpRows(data.dispatchedBatches || []);
  const isLiveRow = (r) => !!(r && (r.batchNo || r.drumNo || hasWeight(r)));
  const rowKey = (r = {}) => `${String(r.batchNo || '').trim().toLowerCase()}||${String(r.drumNo ?? '').trim().toLowerCase()}`;
  const pairKey = (r = {}, d = {}) => {
    const batch = String(r.batchNo || d.batchNo || '').trim().toLowerCase();
    const drum = String(
      (r.drumNo != null && r.drumNo !== '') ? r.drumNo : (d.drumNo ?? '')
    ).trim().toLowerCase();
    return `${batch}||${drum}`;
  };
  const pairScore = ({ r = {}, d = {} }) =>
    (hasWeight(r) ? 2 : 0) + (hasWeight(d) ? 2 : 0) + ((r.batchNo || d.batchNo) ? 1 : 0) + ((r.drumNo != null && r.drumNo !== '') || (d.drumNo != null && d.drumNo !== '') ? 1 : 0);

  // Drop trailing empty pad rows so pairing stays aligned with real drums.
  const trimTrailingEmpty = (rows) => {
    const copy = [...(rows || [])];
    while (copy.length && !isLiveRow(copy[copy.length - 1])) copy.pop();
    return copy;
  };
  // Collapse duplicate batch+drum rows in source arrays (keeps first weighted row).
  const dedupeBatchRows = (rows) => {
    const seen = new Map();
    const out = [];
    (rows || []).forEach((row) => {
      if (!isLiveRow(row)) return;
      const key = rowKey(row);
      if (key === '||') {
        out.push(row);
        return;
      }
      if (!seen.has(key)) {
        seen.set(key, out.length);
        out.push(row);
        return;
      }
      const idx = seen.get(key);
      const prev = out[idx];
      // Prefer the row that actually has weights
      if (!hasWeight(prev) && hasWeight(row)) out[idx] = row;
    });
    return out;
  };
  receivedRaw = dedupeBatchRows(trimTrailingEmpty(receivedRaw));
  dispatchedRaw = dedupeBatchRows(trimTrailingEmpty(dispatchedRaw));

  // If received has drum labels but no weights, mirror matching dispatched / fill from pair
  const fillEmptyReceived = (received, dispatched) => {
    if (hasWeight(received)) return received;
    if (!hasWeight(dispatched)) return received;
    return {
      ...received,
      batchNo: received.batchNo || dispatched.batchNo || '',
      drumNo: received.drumNo != null && received.drumNo !== '' ? received.drumNo : (dispatched.drumNo ?? ''),
      gross: dispatched.gross ?? '',
      tare: dispatched.tare ?? '',
      net: dispatched.net ?? ''
    };
  };

  // Pair by batch+drum identity — never emit the same drum twice.
  const dispatchPool = dispatchedRaw.map((d, i) => ({ d: d || {}, i, used: false }));
  let paired = [];
  const usedPairKeys = new Set();

  receivedRaw.forEach((r) => {
    const row = r || {};
    const key = rowKey(row);
    if (key !== '||' && usedPairKeys.has(key)) return;

    let match = key !== '||'
      ? dispatchPool.find((x) => !x.used && rowKey(x.d) === key)
      : null;
    // Only greedily take an unlabeled dispatch row when received itself has no identity
    if (!match && key === '||') {
      match = dispatchPool.find((x) => !x.used && isLiveRow(x.d) && rowKey(x.d) === '||');
    }
    if (match) match.used = true;
    const d = match?.d || {};
    const pk = pairKey(row, d);
    if (pk !== '||') usedPairKeys.add(pk);
    paired.push({ r: fillEmptyReceived(row, d), d });
  });

  dispatchPool.filter((x) => !x.used && isLiveRow(x.d)).forEach((x) => {
    const key = rowKey(x.d);
    if (key !== '||' && usedPairKeys.has(key)) return;
    if (key !== '||') usedPairKeys.add(key);
    paired.push({ r: fillEmptyReceived({}, x.d), d: x.d });
  });

  // Final safety: one printed line per batch+drum (prefer fuller weight data).
  const livePairs = (() => {
    const best = new Map();
    const anonymous = [];
    paired.filter(({ r, d }) => isLiveRow(r) || isLiveRow(d)).forEach((pair) => {
      const key = pairKey(pair.r, pair.d);
      if (key === '||') {
        anonymous.push(pair);
        return;
      }
      const prev = best.get(key);
      if (!prev || pairScore(pair) >= pairScore(prev)) best.set(key, pair);
    });
    return [...best.values(), ...anonymous];
  })();

  // Group by batch so each Batch No gets its own TOTAL on the print
  const batchGroups = [];
  const groupMap = {};
  livePairs.forEach((pair) => {
    const r = pair.r || {};
    const d = pair.d || {};
    const key = String(r.batchNo || d.batchNo || '').trim() || '—';
    if (!groupMap[key]) {
      groupMap[key] = { batchNo: key, pairs: [] };
      batchGroups.push(groupMap[key]);
    }
    groupMap[key].pairs.push(pair);
  });

  const packingRows = [];
  batchGroups.forEach((group) => {
    const emptyGroup = isEmptyDrumsLabel(group.batchNo);
    group.pairs.forEach(({ r: rawR, d: rawD }) => {
      const r = rawR || {};
      const d = resolveDispatchRow(r, rawD || {});
      const rBatch = r.batchNo || d.batchNo || '';
      const rDrum = (r.drumNo != null && r.drumNo !== '') ? r.drumNo : (d.drumNo ?? '');
      const dBatch = d.batchNo || r.batchNo || '';
      const dDrum = (d.drumNo != null && d.drumNo !== '') ? d.drumNo : (r.drumNo ?? '');
      packingRows.push(`
      <tr class="${emptyGroup ? 'empty-drums-row' : ''}">
        <td>${escHtml(rBatch)}</td>
        <td>${escHtml(rDrum)}</td>
        <td class="wt"></td>
        <td class="wt"></td>
        <td class="wt"></td>
        <td>${escHtml(dBatch)}</td>
        <td>${escHtml(dDrum)}</td>
        <td class="wt"></td>
        <td class="wt"></td>
        <td class="wt"></td>
      </tr>`);
    });
    const totalLabel = emptyGroup
      ? 'TOTAL — Empty Drums'
      : `TOTAL — Batch ${escHtml(group.batchNo)}`;
    packingRows.push(`
      <tr class="batch-total-row${emptyGroup ? ' empty-drums-total' : ''}">
        <td colspan="2" class="batch-total-label">${totalLabel}</td>
        <td class="wt"></td>
        <td class="wt"></td>
        <td class="wt"></td>
        <td colspan="2" class="batch-total-label">${totalLabel}</td>
        <td class="wt"></td>
        <td class="wt"></td>
        <td class="wt"></td>
      </tr>`);
  });

  if (sievingLumps > 0) {
    packingRows.push(`
      <tr class="lump-row">
        <td></td><td></td><td></td><td></td><td></td>
        <td></td>
        <td></td>
        <td class="lump-label">Sieving Lumps</td>
        <td></td>
        <td class="wt"></td>
      </tr>`);
  }

  // Only pad a few blank handwriting rows when the table is short.
  // Extra fixed blanks (old 40) overflowed A4 and created a near-empty extra PDF page.
  const fillerCount = Math.max(0, BPR_PAGE2_BLANK_ROWS - packingRows.length);
  const fillerRowsHtml = Array.from({ length: fillerCount }, () => `
            <tr class="filler-row">
              <td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td>
              <td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td>
            </tr>`).join('');

  const savedDispatchNet = typeof data.totalDispatchedNet === 'number'
    ? data.totalDispatchedNet
    : (parseFloat(data.totalDispatchedNet) || 0);
  const finalDispatchNet = savedDispatchNet;
  const dq = data.dispatchQty || {};
  const micronizedPrint = (
    finalDispatchNet > 0
      ? formatQty(finalDispatchNet)
      : (dq.micronizedNet || data.micronizedNetWeight || '')
  );
  const lumpsPrint = String(
    data.lumpsNetWeight
      || dq.lumpsNet
      || (sievingLumps > 0 ? formatQty(sievingLumps) : '')
      || ''
  );
  const samplePrint = String(data.sampleNetWeight || dq.sampleNet || '');
  const irrecoverablePrint = String(
    data.irrecoverableLoss || data.processLoss || dq.netProcessLoss || ''
  );
  const dispatchedNet = micronizedPrint && String(micronizedPrint) !== '0.00' ? String(micronizedPrint) : '';

  const summaryRowHtml = (label, value, pin = false) => `
            <tr class="summary-row${pin ? ' bpr-pin-start' : ''}">
              <td colspan="4" class="summary-label">${escHtml(label)}</td>
              <td class="wt">${escHtml(value)}</td>
              <td colspan="5"></td>
            </tr>`;
  const summaryRowsHtml = [
    summaryRowHtml('Micronized Material Net Weight', dispatchedNet, true),
    summaryRowHtml('Lumps Net Weight', lumpsPrint),
    summaryRowHtml('Sample Net Weight', samplePrint),
    summaryRowHtml('Irrecoverable loss', irrecoverablePrint)
  ].join('');

  const bdRows = METRIC_ROWS.map((m) => `
    <tr>
      <td class="left-align">${m.label}</td>
      ${BD_COLS.map((c) => `<td>${cell(bd, c.key, m.key)}</td>`).join('')}
    </tr>`).join('');

  const docNoLabel = data._blankSheet
    ? (bprNo && bprNo !== 'N/A' ? bprNo : '________')
    : bprNo;

  const page1Html = `
  <div class="page page-p1">
    <div class="sheet">
      <table class="header-table">
        <tr>
          <td style="width:70%;" colspan="2" class="left-align">
            ${buildPrintBrandHtml(profile, {
              companyName: profile.companyName || 'UMA MICRON',
              tagline: profile.tagline || "Micronization of API's"
            })}
          </td>
          <td style="width:30%;">
            <div class="bpr-badge">
              <div class="title">BATCH PROCESSING RECORD</div>
              <div class="code">${docNoLabel}</div>
            </div>
          </td>
        </tr>
      </table>

      <table class="g">
        <tr>
          <td style="width:20%;" class="purple-header left-align">Customer Name :</td>
          <td colspan="5" class="left-align">${escHtml(customerName)}</td>
        </tr>
        <tr>
          <td class="purple-header left-align">Product Name :</td>
          <td colspan="5" class="left-align">${escHtml(productName)}</td>
        </tr>
        <tr>
          <td style="width:18%;" class="left-align">Total Quantity (kg) :</td>
          <td style="width:12%;">${escHtml(data.totalInputQty || '0')}</td>
          <td style="width:13%;" class="left-align">Batch No. :</td>
          <td style="width:27%;" class="bpr-batch-nos">${batchNoHtml}</td>
          <td style="width:16%;" class="left-align">Total No. Batch :</td>
          <td style="width:14%;">${escHtml(totalNoBatch)}</td>
        </tr>
      </table>

      <table class="g">
        <tr class="light-purple-header">
          <td style="width:16%;"></td>
          <td style="width:22%;">Material<br>Received</td>
          <td style="width:18%;">Committed</td>
          <td style="width:22%;">Processing<br>Start</td>
          <td style="width:22%;">Processing<br>Supervisor</td>
        </tr>
        <tr>
          <td class="left-align">Date</td>
          <td>${escHtml(formatPdfDateSlash(data.materialReceivedDate) || '')}</td>
          <td>${escHtml(formatPdfDateSlash(data.committedDate) || '')}</td>
          <td>${escHtml(formatPdfDateSlash(data.processingStartDate) || '')}</td>
          <td rowspan="2">${escHtml(data.processingSupervisor || '')}</td>
        </tr>
        <tr>
          <td class="left-align">Time</td>
          <td>${escHtml(formatTime(data.materialReceivedTime) || '')}</td>
          <td>${escHtml(formatTime(data.committedTime) || '')}</td>
          <td>${escHtml(formatTime(data.processingStartTime) || '')}</td>
        </tr>
      </table>

      <table class="g">
        <tr class="light-purple-header">
          <td style="width:40%;">PARTICLE SIZE REQUIRED</td>
          <td style="width:30%;">Sizing report<br>require</td>
          <td style="width:30%;">Particle size<br>result</td>
        </tr>
        <tr style="height:30px;">
          <td>${escHtml(data.psdRequirement || '')}</td>
          <td>${escHtml(data.sizingReportRequired || '')}</td>
          <td>${escHtml(data.particleSizeResult || '')}</td>
        </tr>
      </table>

      <div class="psd-note-box">
        <div class="psd-note-split">
          <div class="psd-note-part">
            <div class="psd-note-head">PSD Note</div>
            <div class="psd-note-lines">${renderNoteLines(psdNoteText, noteLineCount)}</div>
          </div>
          <div class="psd-note-part">
            <div class="psd-note-head">Special Note</div>
            <div class="psd-note-lines">${renderNoteLines(specialNoteText, noteLineCount)}</div>
          </div>
        </div>
      </div>

      <table class="g">
        <tr>
          <td class="left-align" style="width:80%;">Is the processing Area Cleaned?</td>
          <td style="width:20%;">${bprMark(data.cleaningChecklist?.areaCleaned)}</td>
        </tr>
        <tr>
          <td class="left-align">Is the filter Bag before process packed and labeled in LDPE Bag ?</td>
          <td>${bprMark(data.cleaningChecklist?.lineClearance)}</td>
        </tr>
        <tr>
          <td class="left-align">Is the bag is clean and black spot free?</td>
          <td>${bprMark(data.cleaningChecklist?.bagClean)}</td>
        </tr>
      </table>

      <table class="g">
        <tr class="light-purple-header">
          <td style="width:15%;">Bulk Density</td>
          ${BD_COLS.map((c) => `<td>${c.label}</td>`).join('')}
        </tr>
        ${bdRows}
      </table>

      <div class="section-badge"><span class="pill-badge">Packing Materials Used</span></div>
      <table class="g">
        <tr class="light-purple-header">
          <td style="width:22%;">White LD<br>Bags</td>
          <td style="width:20%;">Black LD<br>Bags</td>
          <td style="width:18%;">Brown<br>Tapes</td>
          <td style="width:18%;">Drum<br>Used</td>
          <td style="width:22%;">Other<br>Details</td>
        </tr>
        <tr style="height:25px;">
          <td>${escHtml(pc.whiteLdBags || pc.linersUsed || '')}</td>
          <td>${escHtml(pc.blackLdBags || '')}</td>
          <td>${escHtml(pc.brownTapes || '')}</td>
          <td>${escHtml(pc.drumUsed || pc.fiberDrumsUsed || pc.hdpeDrumsUsed || '')}</td>
          <td>${escHtml(pc.otherDetails || '')}</td>
        </tr>
      </table>

      <div class="section-badge"><span class="pill-badge">Dispatch Material Quantity Details</span></div>
      <table class="g">
        <tr class="light-purple-header">
          <td style="width:25%;">Micronized Material<br>Net Weight</td>
          <td style="width:25%;">Lumps Net<br>Weight</td>
          <td style="width:25%;">Sample Net<br>Weight</td>
          <td style="width:25%;">Irrecoverable<br>loss</td>
        </tr>
        <tr style="height:25px;">
          <td>${escHtml(dispatchedNet)}</td>
          <td>${escHtml(lumpsPrint)}</td>
          <td>${escHtml(samplePrint)}</td>
          <td>${escHtml(irrecoverablePrint)}</td>
        </tr>
      </table>

      <table class="g">
        <tr>
          <td style="width:20%;" class="left-align">Process completion</td>
          <td style="width:8%;" class="left-align">Date</td>
          <td style="width:25%;">${escHtml(formatPdfDateSlash(data.processCompletionDate) || '')}</td>
          <td style="width:8%;" class="left-align">Time</td>
          <td style="width:20%;">${escHtml(formatTime(data.processCompletionTime) || '')}</td>
          <td style="width:19%;"></td>
        </tr>
        <tr>
          <td colspan="5" class="left-align">Is Filter Bag Packed in HDPE bag and lable &amp; stored properly after processing ?</td>
          <td>${bprMark(data.filterBagPacked)}</td>
        </tr>
      </table>
      <div class="bpr-page1-foot">
      <div class="remark-box">
        <div class="remark-label">Remark</div>
        <div class="remark-content">${escHtml(data.remark || data.dispatchRemark || '')}</div>
      </div>

      <div class="signature-container">
        <div class="signature-box">
          <div class="signature-label">${penIcon} Operator's Signature</div>
        </div>
        <div class="signature-box">
          <div class="signature-label">${penIcon} Plant Supervisor's Signature</div>
        </div>
      </div>
      ${buildStatusBar('Page 1 of 2', PRINT_FOOTER_MESSAGES.BPR)}
      </div>
    </div>
  </div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>BPR - ${escHtml(profile.companyName)}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0;font-family:Cambria,Georgia,serif;}
  html,body{margin:0;padding:0;background:#fff;}
  .page{
    width:794px;height:1123px;min-height:1123px;max-height:1123px;padding:8px 8px 14px 8px;margin:0;background:#fff;
    display:flex;flex-direction:column;page-break-after:always;box-sizing:border-box;overflow:hidden;
  }
  .page.page-p2{
    height:auto;min-height:1123px;max-height:none;overflow:visible;padding:8px;
  }
  .sheet{
    flex:1 1 auto;height:auto;max-height:100%;min-height:0;border:2px solid #3D2B7D;padding:10px 10px 8px 10px;
    display:flex;flex-direction:column;box-sizing:border-box;position:relative;overflow:hidden;
  }
  table{width:100%;border-collapse:collapse;table-layout:fixed;margin-bottom:-1px;}
  table.g th,table.g td{
    border:1px solid #3D2B7D;text-align:center;vertical-align:middle;
    font-size:11px;font-weight:700;color:#231f20 !important;padding:4px 3px;
    word-break:normal;overflow-wrap:normal;white-space:normal;hyphens:none;
    line-height:1.2;
    background:#ffffff;
    -webkit-print-color-adjust:exact;print-color-adjust:exact;
  }
  table.g .light-purple-header td,
  table.g tr.light-purple-header td{
    font-size:10.5px;line-height:1.25;padding:5px 3px;
    word-break:normal;overflow-wrap:normal;white-space:normal;hyphens:none;
  }
  table.g td.left-align{
    word-break:normal;overflow-wrap:anywhere;white-space:normal;
  }
  table.g td.nowrap{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  table.g td.bpr-batch-nos{
    white-space:nowrap;overflow:visible;word-break:keep-all;overflow-wrap:normal;
    text-align:center;padding:4px 4px;
  }
  table.g td.bpr-batch-nos .bpr-batch-no{
    white-space:nowrap;display:block;line-height:1.25;
  }
  .purple-header{background:#3D2B7D !important;color:#fff !important;}
  .light-purple-header td,.light-purple-header th{background:#EFEAF7 !important;color:#3D2B7D !important;}
  .left-align{text-align:left !important;padding-left:6px !important;}
  .header-table{border:none;margin-bottom:8px;}
  .header-table td{border:none !important;padding:2px;}
  .logo-box{display:flex;align-items:center;justify-content:center;}
  .logo-wrap{width:56px;height:44px;display:flex;align-items:center;justify-content:center;}
  .logo-wrap img{width:100%;height:100%;object-fit:contain;display:block;}
  .brand-lockup{width:280px;height:70px;flex-shrink:0;display:flex;align-items:center;}
  .brand-lockup img{width:100%;height:100%;object-fit:contain;object-position:left center;display:block;}
  .company-title{font-size:26px;font-weight:900;color:#3D2B7D;letter-spacing:1px;line-height:1.1;}
  .company-subtitle{font-size:12px;font-weight:700;color:#2fa84f;margin-top:2px;}
  .bpr-badge{
    background:#3D2B7D;color:#fff;border-radius:6px;padding:8px 10px;text-align:center;
  }
  .bpr-badge .title{font-size:12px;font-weight:700;letter-spacing:.4px;}
  .bpr-badge .code{font-size:12px;font-weight:700;margin-top:3px;}
  .badge-row td{border:none !important;text-align:left;padding:4px 0 2px !important;height:auto;}
  .section-badge{
    display:block;
    width:100%;
    margin:6px 0 0 0;
    padding:0;
    position:relative;
    z-index:2;
    line-height:1.2;
  }
  .pill-badge{
    background:#3D2B7D;color:#fff;border-radius:6px;padding:4px 14px;
    display:inline-block;font-size:12px;font-weight:700;line-height:1.25;
    position:relative;z-index:2;
    -webkit-print-color-adjust:exact;print-color-adjust:exact;
  }
  .section-badge + table.g{
    margin-top:2px;
    position:relative;
    z-index:1;
  }
  .psd-note-box{
    flex:0 0 auto;
    min-height:min-content;
    display:flex;
    flex-direction:column;
    border:1px solid #3D2B7D;
    margin-bottom:-1px;
    overflow:visible;
  }
  .psd-note-head{
    background:#EFEAF7;
    color:#3D2B7D;
    font-size:12px;
    font-weight:700;
    padding:3px 8px;
    text-align:left;
    border-bottom:1px solid #3D2B7D;
    flex-shrink:0;
  }
  .psd-note-split{
    flex:0 0 auto;
    min-height:min-content;
    display:flex;
    flex-direction:row;
    align-items:stretch;
    overflow:visible;
  }
  .psd-note-part{
    flex:1 0 50%;
    width:50%;
    min-width:0;
    min-height:min-content;
    display:flex;
    flex-direction:column;
    border-right:1px solid #3D2B7D;
    overflow:visible;
  }
  .psd-note-part:last-child{
    border-right:none;
  }
  .psd-note-part .psd-note-head{
    border-right:none;
  }
  .psd-note-body{
    flex:0 0 auto;
    min-height:18px;
    padding:4px 8px 0;
    text-align:left;
    font-size:12px;
    font-weight:700;
    color:#3D2B7D !important;
    -webkit-text-fill-color:#3D2B7D !important;
    white-space:pre-wrap;
    word-break:break-word;
    line-height:1.25;
    overflow:visible;
  }
  .psd-note-lines{
    flex:0 0 auto;
    min-height:min-content;
    display:flex;
    flex-direction:column;
    justify-content:flex-start;
    align-items:stretch;
    padding:0;
    margin:0;
    gap:0;
    overflow:visible;
  }
  .psd-note-line{
    flex:0 0 auto;
    min-height:22px;
    height:auto;
    margin:0;
    padding:2px 8px;
    border-bottom:1px solid #3D2B7D;
    box-sizing:border-box;
    display:flex;
    align-items:center;
    text-align:left;
    font-size:11px;
    font-weight:700;
    line-height:1.3;
    color:#3D2B7D !important;
    -webkit-text-fill-color:#3D2B7D !important;
    white-space:normal;
    overflow:visible;
    word-break:normal;
    overflow-wrap:break-word;
  }
  .psd-note-line:last-child{
    border-bottom:none;
  }
  .remark-box {
    flex: 0 0 auto;
    display: flex;
    border: 1px solid #3D2B7D;
    margin: 0;
    min-height: 36px;
  }
  .remark-label {
    width: 20%;
    border-right: 1px solid #3D2B7D;
    color: #3D2B7D;
    font-size:12px;
    font-weight: 700;
    padding: 6px;
    flex-shrink: 0;
  }
  .remark-content {
    width: 80%;
    color: #3D2B7D;
    font-size:12px;
    font-weight: 700;
    padding: 6px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .page-p1 .sheet{height:auto;max-height:100%;min-height:0;overflow:hidden;}
  .page-p1 .bpr-page1-foot{
    flex:0 0 auto;
    margin-top:auto;
    display:flex;
    flex-direction:column;
  }
  .signature-container{
    display:flex;justify-content:space-between;margin:0;
    border:1px solid #3D2B7D;flex:0 0 auto;
  }
  .signature-box{
    width:50%;min-height:52px;height:52px;max-height:56px;
    display:flex;align-items:flex-end;justify-content:center;padding-bottom:6px;
    box-sizing:border-box;
  }
  .signature-box:first-child{border-right:1px solid #3D2B7D;}
  .signature-label{
    font-size:11px;font-weight:700;color:#3D2B7D;display:flex;align-items:center;gap:6px;
  }

  .p2-header{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:6px;padding-bottom:6px;border-bottom:1px solid #3D2B7D;}
  .p2-brand{display:flex;align-items:center;gap:10px;}
  .p2-logo{width:50px;height:50px;}
  .p2-logo img,.p2-logo > div,.p2-logo .logo-wrap{width:100%;height:100%;object-fit:contain;}
  .meta{display:flex;flex-wrap:wrap;border:1.5px solid #3D2B7D;margin-bottom:6px;border-radius:4px;overflow:hidden;}
  .meta-item{padding:4px 8px;border-right:1px solid #EFEAF7;border-bottom:1px solid #EFEAF7;font-size:12px;width:32%;box-sizing:border-box;color:#3D2B7D;font-weight:600;}
  .meta-item.label{color:#3D2B7D;font-weight:700;background:#EFEAF7;width:18%;}
  table.items{
    width:100%;border-collapse:separate;border-spacing:0;empty-cells:show;margin:0;font-size:12px;
    flex:0 0 auto;height:auto;table-layout:fixed;background:#fff;
    border-top:1px solid #3D2B7D;border-left:1px solid #3D2B7D;
  }
  .page-p2 .table-wrap{
    flex:0 0 auto;min-height:0;display:block;margin-bottom:6px;
  }
  .page-p2 table.items{
    flex:0 0 auto;height:auto;width:100%;
    border-collapse:separate;border-spacing:0;
  }
  table.items col.c-batch{width:22%;}
  table.items col.c-drum{width:6%;}
  table.items col.c-wt{width:7.333%;}
  table.items thead th{
    background:#3D2B7D !important;color:#fff !important;font-weight:700;
    padding:3px 2px;text-align:center;vertical-align:middle;
    border:none;border-right:1px solid #3D2B7D;border-bottom:1px solid #3D2B7D;
    border-radius:0;margin:0;
    font-size:10px;line-height:1.15;height:auto;max-height:none;
    white-space:normal;word-break:break-word;
  }
  table.items tbody td{
    border:none;border-right:1px solid #3D2B7D;border-bottom:1px solid #3D2B7D;
    border-radius:0;margin:0;padding:1px 2px;height:${BPR_P2_ROW_PX}px;min-height:${BPR_P2_ROW_PX}px;max-height:${BPR_P2_ROW_PX}px;
    text-align:center;vertical-align:middle;color:#231f20 !important;font-weight:700;
    font-size:10px;line-height:1.2 !important;white-space:nowrap;
    overflow:visible !important;text-overflow:clip !important;
    background:#ffffff !important;
    -webkit-print-color-adjust:exact;print-color-adjust:exact;
    -webkit-text-fill-color:#231f20 !important;
  }
  table.items tbody tr{margin:0;padding:0;border:none;height:${BPR_P2_ROW_PX}px;}
  table.items tbody tr.summary-row{height:${BPR_P2_ROW_PX}px;}
  table.items tbody td.wt{
    color:#231f20 !important;
    -webkit-text-fill-color:#231f20 !important;
    font-weight:700;
    overflow:visible !important;
  }
  table.items tbody td.lump-label{
    font-weight:700;font-size:10px;white-space:nowrap;overflow:visible;
  }
  table.items tbody tr.total-hl td{
    background:#EFEAF7 !important;color:#3D2B7D !important;font-weight:700;height:36px;min-height:36px;
  }
  table.items tbody tr.filler-row{
    height:${BPR_P2_ROW_PX}px;
  }
  table.items tbody tr.filler-row td{
    height:${BPR_P2_ROW_PX}px;min-height:${BPR_P2_ROW_PX}px;max-height:${BPR_P2_ROW_PX}px;padding:1px 2px;
    line-height:1 !important;font-size:10px;color:transparent !important;
    -webkit-text-fill-color:transparent !important;
  }
  table.items tbody tr.summary-row td{
    background:#fff !important;color:#231f20 !important;font-weight:700;
    height:${BPR_P2_ROW_PX}px;min-height:${BPR_P2_ROW_PX}px;max-height:${BPR_P2_ROW_PX}px;padding:1px 2px;
    border:none;border-right:1px solid #3D2B7D;border-bottom:1px solid #3D2B7D;
    border-radius:0;margin:0;font-size:10px;line-height:1;
    -webkit-print-color-adjust:exact;print-color-adjust:exact;
  }
  table.items tbody td.summary-label{
    text-align:left !important;padding-left:6px !important;font-weight:700;
    white-space:nowrap;overflow:visible;font-size:10px;
  }
  table.items tbody tr.batch-total-row td{
    background:#EFEAF7 !important;color:#3D2B7D !important;font-weight:700;
    height:${BPR_P2_ROW_PX}px;min-height:${BPR_P2_ROW_PX}px;max-height:${BPR_P2_ROW_PX}px;
    -webkit-print-color-adjust:exact;print-color-adjust:exact;
  }
  table.items tbody td.batch-total-label{
    text-align:right;font-size:10px;font-weight:800;white-space:nowrap;
  }
  .table-wrap{
    flex:0 0 auto;min-height:0;display:flex;flex-direction:column;margin-bottom:8px;
  }
  .page-p2 .table-wrap{
    flex:0 0 auto;min-height:0;display:block;
  }
  .barfoot{
    background:#3D2B7D;color:#fff;padding:7px 14px;display:flex;justify-content:space-between;align-items:center;
    font-size:12px;margin:auto -10px -10px -10px;border-radius:0;flex-shrink:0;width:auto;box-sizing:border-box;
    letter-spacing:0.01px;word-spacing:normal;
  }
  .page-p2 .barfoot{
    margin:auto -10px -10px -10px !important;
  }
  .barfoot span{white-space:normal;letter-spacing:0.01px;word-spacing:0.02em;line-height:1.2;}
  .barfoot span:last-child{white-space:nowrap;flex-shrink:0;}
  .page-p2 .signs{
    display:flex;border:1.5px solid #3D2B7D;margin:10px 0 0 0;border-radius:4px;overflow:hidden;
    flex:0 0 ${BPR_P2_SIGN_PX}px;width:420px;max-width:58%;height:${BPR_P2_SIGN_PX}px;min-height:${BPR_P2_SIGN_PX}px;max-height:${BPR_P2_SIGN_PX}px;
    box-sizing:border-box;align-self:flex-start;
  }
  .page-p2 .sign{flex:1;padding:10px 14px;min-height:0;height:${BPR_P2_SIGN_PX}px;max-height:${BPR_P2_SIGN_PX}px;display:flex;align-items:center;gap:8px;font-size:14px;line-height:1.2;font-weight:700;color:#3D2B7D;box-sizing:border-box;}
  .page-p2 .sign svg{width:18px;height:18px;flex-shrink:0;}
  .page-p2 .sign .line{flex:1;border-bottom:1.5px solid #777;margin-left:6px;min-height:0;height:1px;align-self:center;}
  .signs{
    display:flex;border:1.5px solid #3D2B7D;margin:0;border-radius:4px;overflow:hidden;
    flex:0 0 ${BPR_P2_SIGN_PX}px;width:420px;max-width:58%;height:${BPR_P2_SIGN_PX}px;min-height:${BPR_P2_SIGN_PX}px;max-height:${BPR_P2_SIGN_PX}px;
    box-sizing:border-box;align-self:flex-start;
  }
  .sign{flex:1;padding:10px 14px;min-height:0;height:${BPR_P2_SIGN_PX}px;max-height:${BPR_P2_SIGN_PX}px;display:flex;align-items:center;gap:8px;font-size:14px;line-height:1.2;font-weight:700;color:#3D2B7D;box-sizing:border-box;}
  .sign + .sign{border-left:1px solid #3D2B7D;}
  .sign svg{width:18px;height:18px;flex-shrink:0;}
  .sign .line{flex:1;border-bottom:1.5px solid #777;margin-left:6px;min-height:0;height:1px;align-self:center;}
  .page-p2 .sheet{height:100%;}

  table.items tbody tr:nth-child(even):not(.filler-row) td{background:#EFEAF7;}
</style>
</head>
<body>

  ${page1Html}

  <div class="page page-p2">
    <div class="sheet">
      <div class="p2-header">
        <div class="p2-brand">
          ${buildPrintBrandHtml(profile, {
            companyName: profile.companyName || 'UMA MICRON',
            tagline: profile.tagline || "Micronization of API's"
          })}
        </div>
        <div class="bpr-badge">
          <div class="title">BATCH PACKING RECORD</div>
          <div class="code">${docNoLabel}</div>
        </div>
      </div>

      <div class="meta">
        <div class="meta-item label">BPR No.</div><div class="meta-item">${docNoLabel}</div>
        <div class="meta-item label">Date</div><div class="meta-item">${escHtml(formatPdfDateSlash(data.date) || '')}</div>
        <div class="meta-item label">Product</div><div class="meta-item">${escHtml(productName)}</div>
        <div class="meta-item label">Customer</div><div class="meta-item">${escHtml(customerName)}</div>
      </div>

      <div class="table-wrap">
        <table class="items">
          <colgroup>
            <col class="c-batch" /><col class="c-drum" /><col class="c-wt" /><col class="c-wt" /><col class="c-wt" />
            <col class="c-batch" /><col class="c-drum" /><col class="c-wt" /><col class="c-wt" /><col class="c-wt" />
          </colgroup>
          <thead>
            <tr>
              <th colspan="5">RECEIVED MATERIALS WEIGHT</th>
              <th colspan="5">DISPATCHED (MICRONIZED) MATERIALS WEIGHT</th>
            </tr>
            <tr>
              <th>BATCH NO.</th>
              <th>DRUM NO</th><th>GROSS</th><th>TARE</th><th>NET</th>
              <th>BATCH NO.</th>
              <th>DRUM NO</th><th>GROSS</th><th>TARE</th><th>NET</th>
            </tr>
          </thead>
          <tbody>
            ${packingRows.join('')}
            ${fillerRowsHtml}
            ${summaryRowsHtml}
          </tbody>
        </table>
      </div>

      <div class="signs">
        <div class="sign">${penIcon} Plant Supervisor Sign<span class="line"></span></div>
      </div>

      ${buildStatusBar('Page 2 of 2', PRINT_FOOTER_MESSAGES.BPR)}
    </div>
  </div>

</body>
</html>`;
};

/**
 * When drum/weight rows overflow one A4 packing page, move the overflow onto
 * continuation page-p2 sheets (header + table thead repeated). Summary + supervisor
 * sign stay on the last packing page. Updates "Page X of Y" footers.
 *
 * Important: do NOT trust scrollHeight while the page is locked to A4 with
 * overflow:hidden — child .sheet clipping makes scrollHeight look like it fits
 * even when rows are cut in half. Always measure natural (unlocked) height.
 */
const paginateBprWeightPages = (idoc, a4H = 1123) => {
  const firstP2 = idoc.querySelector('.page.page-p2');
  if (!firstP2) return;

  const tbody = firstP2.querySelector('table.items tbody');
  if (!tbody) return;

  /** Leave breathing room so the last row is never flush-cut by html2canvas. */
  const FIT_BUDGET = a4H - 24;

  const unlockNatural = (pageEl) => {
    if (!pageEl) return;
    const sheet = pageEl.querySelector('.sheet');
    const wrap = pageEl.querySelector('.table-wrap');
    pageEl.style.height = 'auto';
    pageEl.style.minHeight = '0';
    pageEl.style.maxHeight = 'none';
    pageEl.style.overflow = 'visible';
    if (sheet) {
      sheet.style.height = 'auto';
      sheet.style.maxHeight = 'none';
      sheet.style.minHeight = '0';
      sheet.style.overflow = 'visible';
      sheet.style.flex = '0 0 auto';
    }
    if (wrap) {
      wrap.style.flex = '0 0 auto';
      wrap.style.overflow = 'visible';
      wrap.style.maxHeight = 'none';
      wrap.style.minHeight = '0';
    }
    void pageEl.offsetHeight;
  };

  const naturalHeight = (pageEl) => {
    unlockNatural(pageEl);
    const sheet = pageEl.querySelector('.sheet');
    return Math.ceil(Math.max(
      pageEl.scrollHeight || 0,
      pageEl.offsetHeight || 0,
      sheet?.scrollHeight || 0,
      sheet?.offsetHeight || 0
    ));
  };

  const pageFits = (pageEl) => naturalHeight(pageEl) <= FIT_BUDGET;

  const lockPage = (pageEl) => {
    if (!pageEl) return;
    const sheet = pageEl.querySelector('.sheet');
    const wrap = pageEl.querySelector('.table-wrap');
    pageEl.style.height = `${a4H}px`;
    pageEl.style.minHeight = `${a4H}px`;
    pageEl.style.maxHeight = `${a4H}px`;
    pageEl.style.overflow = 'hidden';
    pageEl.style.boxSizing = 'border-box';
    if (sheet) {
      sheet.style.height = '100%';
      sheet.style.maxHeight = '100%';
      sheet.style.minHeight = '0';
      sheet.style.overflow = 'hidden';
      sheet.style.flex = '1 1 auto';
    }
    if (wrap) {
      wrap.style.flex = '0 0 auto';
      wrap.style.overflow = 'visible';
      wrap.style.maxHeight = 'none';
    }
    void pageEl.offsetHeight;
  };

  // Start unlocked so we can detect real overflow
  unlockNatural(firstP2);
  if (pageFits(firstP2)) {
    lockPage(firstP2);
    return;
  }

  // Overflowing — drop handwriting fillers and split real drum rows across pages
  tbody.querySelectorAll('tr.filler-row').forEach((r) => r.remove());
  unlockNatural(firstP2);
  if (pageFits(firstP2)) {
    lockPage(firstP2);
    return;
  }

  const allRows = [...tbody.querySelectorAll('tr')];
  const summaryRows = allRows.filter((r) => r.classList.contains('summary-row'));
  const packingRows = allRows.filter((r) => !r.classList.contains('summary-row'));
  tbody.innerHTML = '';

  const signsHtml = firstP2.querySelector('.signs')?.outerHTML || '';
  const cloneContinuation = (afterEl) => {
    const clone = firstP2.cloneNode(true);
    const ct = clone.querySelector('table.items tbody');
    if (ct) ct.innerHTML = '';
    clone.querySelector('.signs')?.remove();
    afterEl.after(clone);
    unlockNatural(clone);
    return { page: clone, tbody: ct };
  };

  let currentPage = firstP2;
  let currentTbody = tbody;
  firstP2.querySelector('.signs')?.remove();

  const tryAppend = (row) => {
    currentTbody.appendChild(row);
    if (pageFits(currentPage)) return true;
    currentTbody.removeChild(row);
    return false;
  };

  packingRows.forEach((row) => {
    if (tryAppend(row)) return;
    if (!currentTbody.children.length) {
      // Single row taller than budget — still place it (avoid infinite empty pages)
      currentTbody.appendChild(row);
      return;
    }
    // Keep batch-total with its last drum when possible
    if (row.classList.contains('batch-total-row') && currentTbody.children.length) {
      const last = currentTbody.lastElementChild;
      if (last && !last.classList.contains('batch-total-row') && !last.classList.contains('lump-row')) {
        currentTbody.removeChild(last);
        const next = cloneContinuation(currentPage);
        currentPage = next.page;
        currentTbody = next.tbody;
        currentTbody.appendChild(last);
        currentTbody.appendChild(row);
        if (!pageFits(currentPage) && currentTbody.children.length > 1) {
          // Oversized pair — leave together on this sheet
        }
        return;
      }
    }
    const next = cloneContinuation(currentPage);
    currentPage = next.page;
    currentTbody = next.tbody;
    currentTbody.appendChild(row);
  });

  summaryRows.forEach((row) => currentTbody.appendChild(row));

  const attachSigns = (pageEl) => {
    if (!signsHtml) return;
    pageEl.querySelector('.signs')?.remove();
    const wrap = idoc.createElement('div');
    wrap.innerHTML = signsHtml;
    const signsEl = wrap.firstElementChild;
    if (!signsEl) return;
    const barfoot = pageEl.querySelector('.barfoot');
    if (barfoot) pageEl.querySelector('.sheet')?.insertBefore(signsEl, barfoot);
    else pageEl.querySelector('.sheet')?.appendChild(signsEl);
  };

  attachSigns(currentPage);

  // If summary + sign push past A4, peel packing rows / move footer block to next sheet(s)
  let peelGuard = 0;
  while (!pageFits(currentPage) && peelGuard < 80) {
    peelGuard += 1;
    const kids = [...currentTbody.children];
    const packingOnPage = kids.filter((r) => !r.classList.contains('summary-row'));
    const summariesOnPage = kids.filter((r) => r.classList.contains('summary-row'));

    if (packingOnPage.length === 0) {
      // Only summary/signs — cannot peel further
      break;
    }

    // Prefer moving summary+signs alone onto a new page when packing still fits without them
    if (summariesOnPage.length) {
      summariesOnPage.forEach((r) => r.remove());
      currentPage.querySelector('.signs')?.remove();
      if (pageFits(currentPage)) {
        const next = cloneContinuation(currentPage);
        currentPage = next.page;
        currentTbody = next.tbody;
        summariesOnPage.forEach((r) => currentTbody.appendChild(r));
        attachSigns(currentPage);
        continue;
      }
      // Packing alone still overflows — restore summaries and peel last packing row
      summariesOnPage.forEach((r) => currentTbody.appendChild(r));
      attachSigns(currentPage);
    }

    const lastPack = packingOnPage[packingOnPage.length - 1];
    if (!lastPack) break;
    // Keep total with preceding drum when peeling
    const toMove = [lastPack];
    if (
      lastPack.classList.contains('batch-total-row')
      && packingOnPage.length >= 2
    ) {
      const prev = packingOnPage[packingOnPage.length - 2];
      if (prev && !prev.classList.contains('batch-total-row')) {
        toMove.unshift(prev);
      }
    }
    toMove.forEach((r) => r.remove());
    currentPage.querySelector('.signs')?.remove();
    summariesOnPage.forEach((r) => r.remove());

    const next = cloneContinuation(currentPage);
    currentPage = next.page;
    currentTbody = next.tbody;
    toMove.forEach((r) => currentTbody.appendChild(r));
    summariesOnPage.forEach((r) => currentTbody.appendChild(r));
    attachSigns(currentPage);
  }

  const p2Pages = [...idoc.querySelectorAll('.page.page-p2')];
  p2Pages.forEach((p) => lockPage(p));

  const totalPages = 1 + p2Pages.length;
  const p1 = idoc.querySelector('.page-p1');
  const setPageLabel = (pageEl, label) => {
    const spans = pageEl?.querySelectorAll('.barfoot > span');
    if (!spans?.length) return;
    spans[spans.length - 1].textContent = label;
  };
  setPageLabel(p1, `Page 1 of ${totalPages}`);
  p2Pages.forEach((p, idx) => setPageLabel(p, `Page ${idx + 2} of ${totalPages}`));
};

/**
 * After filler-row padding, re-check each packing page and push overflowing
 * drum rows onto a new continuation sheet (never clip mid-row).
 */
const ensureBprP2PagesFit = (idoc, a4H = 1123) => {
  const FIT_BUDGET = a4H - 24;

  const unlockNatural = (pageEl) => {
    const sheet = pageEl.querySelector('.sheet');
    const wrap = pageEl.querySelector('.table-wrap');
    pageEl.style.height = 'auto';
    pageEl.style.minHeight = '0';
    pageEl.style.maxHeight = 'none';
    pageEl.style.overflow = 'visible';
    if (sheet) {
      sheet.style.height = 'auto';
      sheet.style.maxHeight = 'none';
      sheet.style.overflow = 'visible';
      sheet.style.flex = '0 0 auto';
    }
    if (wrap) {
      wrap.style.flex = '0 0 auto';
      wrap.style.overflow = 'visible';
      wrap.style.maxHeight = 'none';
    }
    void pageEl.offsetHeight;
  };

  const naturalHeight = (pageEl) => {
    unlockNatural(pageEl);
    const sheet = pageEl.querySelector('.sheet');
    return Math.ceil(Math.max(
      pageEl.scrollHeight || 0,
      pageEl.offsetHeight || 0,
      sheet?.scrollHeight || 0,
      sheet?.offsetHeight || 0
    ));
  };

  const lockPage = (pageEl) => {
    pageEl.style.height = `${a4H}px`;
    pageEl.style.minHeight = `${a4H}px`;
    pageEl.style.maxHeight = `${a4H}px`;
    pageEl.style.overflow = 'hidden';
    const sheet = pageEl.querySelector('.sheet');
    if (sheet) {
      sheet.style.height = '100%';
      sheet.style.maxHeight = '100%';
      sheet.style.overflow = 'hidden';
      sheet.style.flex = '1 1 auto';
    }
  };

  let pages = [...idoc.querySelectorAll('.page.page-p2')];
  let i = 0;
  while (i < pages.length) {
    const page = pages[i];
    const tbody = page.querySelector('table.items tbody');
    if (!tbody) {
      lockPage(page);
      i += 1;
      continue;
    }

    // Prefer dropping fillers first
    let guard = 0;
    while (naturalHeight(page) > FIT_BUDGET && guard < 60) {
      const fillers = tbody.querySelectorAll('tr.filler-row');
      if (!fillers.length) break;
      fillers[fillers.length - 1].remove();
      guard += 1;
    }

    if (naturalHeight(page) <= FIT_BUDGET) {
      lockPage(page);
      i += 1;
      continue;
    }

    // Move overflow packing rows (keep summary+signs on last sheet of this split)
    const rows = [...tbody.querySelectorAll('tr')];
    const summaryRows = rows.filter((r) => r.classList.contains('summary-row'));
    const packingRows = rows.filter(
      (r) => !r.classList.contains('summary-row') && !r.classList.contains('filler-row')
    );

    const signsHtml = page.querySelector('.signs')?.outerHTML || '';
    const makeClone = () => {
      const clone = page.cloneNode(true);
      const ct = clone.querySelector('table.items tbody');
      if (ct) ct.innerHTML = '';
      clone.querySelector('.signs')?.remove();
      page.after(clone);
      return { clone, ct };
    };
    const attachSignsTo = (pageEl) => {
      if (!signsHtml) return;
      pageEl.querySelector('.signs')?.remove();
      const wrap = idoc.createElement('div');
      wrap.innerHTML = signsHtml;
      const signsEl = wrap.firstElementChild;
      if (!signsEl) return;
      const barfoot = pageEl.querySelector('.barfoot');
      if (barfoot) pageEl.querySelector('.sheet')?.insertBefore(signsEl, barfoot);
      else pageEl.querySelector('.sheet')?.appendChild(signsEl);
    };

    // Only summary/signs overflowing — put them on a fresh sheet
    if (packingRows.length <= 1 && summaryRows.length) {
      page.querySelector('.signs')?.remove();
      summaryRows.forEach((r) => r.remove());
      tbody.querySelectorAll('tr.filler-row').forEach((r) => r.remove());
      if (naturalHeight(page) <= FIT_BUDGET) {
        const { clone, ct } = makeClone();
        summaryRows.forEach((r) => ct.appendChild(r));
        attachSignsTo(clone);
        pages = [...idoc.querySelectorAll('.page.page-p2')];
        lockPage(page);
        i += 1;
        continue;
      }
      // restore and lock — cannot split further
      summaryRows.forEach((r) => tbody.appendChild(r));
      attachSignsTo(page);
      lockPage(page);
      i += 1;
      continue;
    }

    if (packingRows.length <= 1) {
      lockPage(page);
      i += 1;
      continue;
    }

    page.querySelector('.signs')?.remove();
    summaryRows.forEach((r) => r.remove());
    tbody.querySelectorAll('tr.filler-row').forEach((r) => r.remove());

    // Keep as many packing rows as fit, move the rest
    const move = [...packingRows];
    tbody.innerHTML = '';
    while (move.length) {
      const next = move[0];
      tbody.appendChild(next);
      if (naturalHeight(page) <= FIT_BUDGET) {
        move.shift();
      } else {
        tbody.removeChild(next);
        break;
      }
    }
    if (!tbody.children.length && move.length) {
      // At least one row must stay
      tbody.appendChild(move.shift());
    }

    const { clone, ct } = makeClone();
    move.forEach((r) => ct.appendChild(r));
    summaryRows.forEach((r) => ct.appendChild(r));
    attachSignsTo(clone);

    pages = [...idoc.querySelectorAll('.page.page-p2')];
    lockPage(page);
    i += 1;
  }

  pages = [...idoc.querySelectorAll('.page.page-p2')];
  pages.forEach((p) => lockPage(p));
  const totalPages = 1 + pages.length;
  const p1 = idoc.querySelector('.page-p1');
  const setPageLabel = (pageEl, label) => {
    const spans = pageEl?.querySelectorAll('.barfoot > span');
    if (!spans?.length) return;
    spans[spans.length - 1].textContent = label;
  };
  setPageLabel(p1, `Page 1 of ${totalPages}`);
  pages.forEach((p, idx) => setPageLabel(p, `Page ${idx + 2} of ${totalPages}`));
};

/** Keep every PSD / Special note line inside the note box, including rows after the last pressure line. */
const lockBprPsdNote = (psdNote) => {
  if (!psdNote) return;
  psdNote.style.flex = '0 0 auto';
  psdNote.style.flexShrink = '0';
  psdNote.style.maxHeight = 'none';
  psdNote.style.overflow = 'visible';
  const split = psdNote.querySelector('.psd-note-split');
  if (split) {
    split.style.flex = '0 0 auto';
    split.style.flexShrink = '0';
    split.style.minHeight = 'min-content';
    split.style.maxHeight = 'none';
    split.style.overflow = 'visible';
  }
  psdNote.querySelectorAll('.psd-note-part').forEach((part) => {
    part.style.flexShrink = '0';
    part.style.minHeight = 'min-content';
    part.style.maxHeight = 'none';
    part.style.overflow = 'visible';
  });
  psdNote.querySelectorAll('.psd-note-lines').forEach((el) => {
    el.style.flex = '0 0 auto';
    el.style.flexShrink = '0';
    el.style.minHeight = 'min-content';
    el.style.maxHeight = 'none';
    el.style.overflow = 'visible';
  });
  psdNote.querySelectorAll('.psd-note-body').forEach((body) => {
    body.style.setProperty('color', '#3D2B7D', 'important');
    body.style.setProperty('-webkit-text-fill-color', '#3D2B7D', 'important');
    body.style.setProperty('visibility', 'visible', 'important');
    body.style.setProperty('opacity', '1', 'important');
  });
  psdNote.style.minHeight = 'min-content';
  void psdNote.offsetHeight;
  const parts = [...psdNote.querySelectorAll('.psd-note-part')];
  const needed = Math.ceil(Math.max(
    psdNote.scrollHeight || 0,
    psdNote.getBoundingClientRect().height || 0,
    ...parts.map((part) => Math.max(part.scrollHeight || 0, part.getBoundingClientRect().height || 0)),
    0
  ));
  if (needed > 0) psdNote.style.minHeight = `${needed}px`;
};

const trimTrailingBlankNoteRows = (psdNote) => {
  if (!psdNote) return false;
  const cols = [...psdNote.querySelectorAll('.psd-note-lines')];
  if (!cols.length) return false;
  const rowLists = cols.map((col) => [...col.querySelectorAll('.psd-note-line')]);
  const minLen = Math.min(...rowLists.map((r) => r.length));
  if (minLen <= 1) return false;
  const allLastBlank = rowLists.every((rows) => {
    const last = rows[rows.length - 1];
    return last && !String(last.textContent || '').trim();
  });
  if (!allLastBlank) return false;
  rowLists.forEach((rows) => {
    rows[rows.length - 1].remove();
  });
  return true;
};

/**
 * Keep BPR page-1 Remark + signatures fully inside A4 (no bottom clip).
 * Measures the foot block against the page edge — not just scrollHeight.
 */
const fitBprPage1ToA4 = (pageEl, pageHeightPx = 1123) => {
  if (!pageEl || !pageEl.classList.contains('page-p1')) return;

  pageEl.style.zoom = '1';
  pageEl.style.transform = 'none';
  pageEl.style.height = `${pageHeightPx}px`;
  pageEl.style.minHeight = `${pageHeightPx}px`;
  pageEl.style.maxHeight = `${pageHeightPx}px`;
  pageEl.style.overflow = 'hidden';
  pageEl.style.boxSizing = 'border-box';
  pageEl.style.padding = '8px 8px 14px 8px';

  const sheet = pageEl.querySelector('.sheet');
  const foot = pageEl.querySelector('.bpr-page1-foot');
  const remark = pageEl.querySelector('.remark-box');
  const sig = pageEl.querySelector('.signature-container');
  const sigBoxes = [...pageEl.querySelectorAll('.signature-box')];
  const psdNote = pageEl.querySelector('.psd-note-box');

  if (sheet) {
    sheet.style.height = 'auto';
    sheet.style.maxHeight = '100%';
    sheet.style.minHeight = '0';
    sheet.style.flex = '1 1 auto';
    sheet.style.overflow = 'hidden';
    sheet.style.boxSizing = 'border-box';
    sheet.style.padding = '8px 8px 6px 8px';
    sheet.style.display = 'flex';
    sheet.style.flexDirection = 'column';
  }
  if (foot) {
    foot.style.flex = '0 0 auto';
    foot.style.marginTop = 'auto';
    foot.style.flexShrink = '0';
  }
  if (sig) {
    sig.style.flex = '0 0 auto';
    sig.style.flexShrink = '0';
    sig.style.margin = '0';
  }
  if (remark) {
    remark.style.flex = '0 0 auto';
    remark.style.minHeight = '32px';
    remark.style.maxHeight = 'none';
    remark.style.overflow = 'visible';
  }
  if (psdNote) lockBprPsdNote(psdNote);

  pageEl.querySelectorAll('table.g, .header-table, .section-badge').forEach((el) => {
    el.style.flexShrink = '0';
  });

  const footClipped = () => {
    void pageEl.offsetHeight;
    const pageBox = pageEl.getBoundingClientRect();
    const footEl = foot || sig || remark;
    if (!footEl) {
      return Math.max(pageEl.scrollHeight, pageEl.offsetHeight || 0) > pageHeightPx + 2;
    }
    const footBox = footEl.getBoundingClientRect();
    // Need a few px of page padding under the foot border.
    return footBox.bottom > pageBox.bottom - 4;
  };

  const steps = [
    () => {
      sigBoxes.forEach((el) => {
        el.style.minHeight = '44px';
        el.style.height = '44px';
        el.style.maxHeight = '44px';
        el.style.paddingBottom = '4px';
      });
      if (psdNote) lockBprPsdNote(psdNote);
    },
    () => {
      pageEl.querySelectorAll('.section-badge').forEach((el) => {
        el.style.margin = '2px 0 0 0';
      });
      pageEl.querySelectorAll('.pill-badge').forEach((el) => {
        el.style.padding = '2px 8px';
        el.style.fontSize = '10.5px';
      });
      if (remark) {
        remark.style.minHeight = '28px';
        remark.querySelectorAll('div').forEach((el) => {
          el.style.padding = '4px';
          el.style.fontSize = '11px';
        });
      }
      if (psdNote) lockBprPsdNote(psdNote);
    },
    () => {
      pageEl.querySelectorAll('table.g td').forEach((el) => {
        el.style.padding = '2px 2px';
        el.style.fontSize = '10px';
        el.style.lineHeight = '1.1';
      });
      pageEl.querySelectorAll('table.g tr[style*="height"]').forEach((el) => {
        el.style.height = '22px';
      });
      if (sheet) sheet.style.padding = '6px 6px 4px 6px';
    },
    () => {
      sigBoxes.forEach((el) => {
        el.style.minHeight = '36px';
        el.style.height = '36px';
        el.style.maxHeight = '36px';
        el.style.paddingBottom = '3px';
      });
      pageEl.querySelectorAll('.signature-label').forEach((el) => {
        el.style.fontSize = '10px';
      });
      const brand = pageEl.querySelector('.brand-lockup');
      if (brand) {
        brand.style.width = '220px';
        brand.style.height = '50px';
      }
      pageEl.querySelectorAll('.header-table').forEach((el) => {
        el.style.marginBottom = '2px';
      });
      pageEl.querySelectorAll('.bpr-badge').forEach((el) => {
        el.style.padding = '5px 8px';
      });
    },
    () => {
      // Keep every note line. Drop only unused blank ruled rows if the page is still tight.
      if (psdNote) {
        let guard = 0;
        while (guard < 12 && trimTrailingBlankNoteRows(psdNote)) {
          guard += 1;
          lockBprPsdNote(psdNote);
          if (!footClipped()) break;
        }
        lockBprPsdNote(psdNote);
      }
    }
  ];

  for (let i = 0; i < steps.length && footClipped(); i += 1) {
    steps[i]();
  }
  if (psdNote) lockBprPsdNote(psdNote);

  // Last resort: slight scale so Remark + signatures stay on the page.
  if (footClipped()) {
    pageEl.style.height = 'auto';
    pageEl.style.maxHeight = 'none';
    pageEl.style.overflow = 'visible';
    void pageEl.offsetHeight;
    const natural = Math.max(pageEl.scrollHeight, pageEl.offsetHeight || 0);
    const scale = Math.max(0.82, Math.min(1, (pageHeightPx - 2) / natural));
    pageEl.style.width = `${Math.round(794 / scale)}px`;
    pageEl.style.transform = `scale(${scale})`;
    pageEl.style.transformOrigin = 'top left';
    pageEl.style.height = `${pageHeightPx}px`;
    pageEl.style.minHeight = `${pageHeightPx}px`;
    pageEl.style.maxHeight = `${pageHeightPx}px`;
    pageEl.style.overflow = 'hidden';
  }
};

export const renderBprPdf = async (data, { mode = 'save', printPrefs, output } = {}) => {
  let printData = data;
  try {
    const raw = localStorage.getItem('uma_erp_data');
    const appData = raw ? JSON.parse(raw) : {};
    const { enrichBPRForPrint } = await import('./receiptProducts');
    printData = enrichBPRForPrint(data, appData) || data;
  } catch {
    printData = data;
  }

  const html = applyPrintPrefsToHtml(buildBprHtml(printData, printData.companyProfile || data.companyProfile), printPrefs);
  const { jsPDF } = await import('jspdf');
  const html2canvas = (await import('html2canvas')).default;

  // iframe isolates BPR styles from ERP dark-theme table CSS (which was hiding weights)
  const iframe = document.createElement('iframe');
  iframe.setAttribute('title', 'bpr-pdf-render');
  iframe.style.cssText = 'position:fixed;left:0;top:0;width:794px;height:1123px;border:0;opacity:0;pointer-events:none;z-index:-1;';
  document.body.appendChild(iframe);
  const idoc = iframe.contentDocument || iframe.contentWindow.document;
  idoc.open();
  idoc.write(html);
  idoc.close();
  if (idoc.documentElement) idoc.documentElement.classList.add(PRINT_ROOT_CLASS);
  if (idoc.body) idoc.body.classList.add(PRINT_ROOT_CLASS);

  const fileBase = printData._blankSheet
    ? buildPdfDownloadFileName({
      filePrefix: 'BPR',
      docNo: '01',
      partyName: printData.partyName || data.partyName || 'Blank'
    }).replace(/\.pdf$/i, '')
    : buildPdfDownloadFileName({
      filePrefix: 'BPR',
      docNo: printData.bprNo || data.bprNo || 'N/A',
      partyName: printData.partyName || data.partyName || '',
      data: printData
    }).replace(/\.pdf$/i, '');
  try {
    await new Promise((r) => {
      if (idoc.readyState === 'complete') {
        requestAnimationFrame(() => requestAnimationFrame(r));
      } else {
        iframe.onload = () => requestAnimationFrame(() => requestAnimationFrame(r));
      }
    });
    await new Promise((r) => setTimeout(r, 50));

    if (output === 'sheet') {
      const { extractEditableBlocks } = await import('./printSheetBlocks');
      return { blocks: extractEditableBlocks(idoc), orientation: 'portrait' };
    }

    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const outputImages = output === 'images';
    const pageImages = [];
    const a4H = 1123;
    // Auto-split packing drums onto extra A4 sheets when the table overflows
    paginateBprWeightPages(idoc, a4H);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    // Light blank-row fill only — then re-split if fillers / layout pushed past A4
    try {
      layoutFillOtherPrintPages(idoc, a4H);
    } catch {
      /* ignore fill errors */
    }
    ensureBprP2PagesFit(idoc, a4H);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    const pageNodes = [...idoc.querySelectorAll('.page')];
    const placeCanvas = (canvas) => {
      if (outputImages) {
        pageImages.push(canvas.toDataURL('image/png'));
        return;
      }
      pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 210, 297);
    };
    const addCanvasPages = (canvas) => {
      // Slice overflow at exact A4 height — using 2×A4 previously left a near-blank extra sheet.
      const pageHpx = a4H * 2; // html2canvas scale:2 → 1123 CSS px = 2246 canvas px
      if (canvas.height <= pageHpx + 4) {
        placeCanvas(canvas);
        return;
      }
      let yPx = 0;
      let pageIndex = 0;
      while (yPx < canvas.height - 1) {
        const sliceH = Math.min(pageHpx, canvas.height - yPx);
        // Skip a trailing near-empty slice (leftover padding / borders)
        if (sliceH < pageHpx * 0.08 && pageIndex > 0) break;
        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = canvas.width;
        pageCanvas.height = pageHpx;
        const ctx = pageCanvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, pageCanvas.width, pageHpx);
        ctx.drawImage(canvas, 0, yPx, canvas.width, sliceH, 0, 0, canvas.width, sliceH);
        if (pageIndex > 0 && !outputImages) pdf.addPage();
        placeCanvas(pageCanvas);
        yPx += sliceH;
        pageIndex += 1;
      }
    };
    for (let i = 0; i < pageNodes.length; i++) {
      if (i > 0 && !outputImages) pdf.addPage();
      const target = pageNodes[i];
      const isP2 = target.classList.contains('page-p2');
      if (!isP2) {
        fitBprPage1ToA4(target, a4H);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
      if (isP2) {
        // Packing pages are already paginated to A4 — keep each sheet fixed height
        target.style.height = `${a4H}px`;
        target.style.minHeight = `${a4H}px`;
        target.style.maxHeight = `${a4H}px`;
        target.style.overflow = 'hidden';
        const sheet = target.querySelector('.sheet');
        if (sheet) {
          sheet.style.height = '100%';
          sheet.style.maxHeight = '100%';
          sheet.style.overflow = 'hidden';
        }
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const captureH = a4H;
      const captureHSafe = a4H;
      const canvas = await html2canvas(target, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        width: 794,
        windowWidth: 794,
        height: captureHSafe,
        windowHeight: captureHSafe,
        logging: false,
        onclone: (clonedDoc) => {
          clonedDoc.querySelectorAll('.page').forEach((el) => {
            const p2 = el.classList.contains('page-p2');
            const existingTransform = el.style.transform;
            const existingWidth = el.style.width;
            el.style.height = '1123px';
            el.style.minHeight = '1123px';
            el.style.maxHeight = '1123px';
            el.style.overflow = 'hidden';
            el.style.padding = p2 ? '8px' : '8px 8px 14px 8px';
            if (!p2 && existingTransform && existingTransform !== 'none') {
              el.style.transform = existingTransform;
              el.style.transformOrigin = 'top left';
              if (existingWidth) el.style.width = existingWidth;
            } else {
              el.style.transform = 'none';
              el.style.width = '794px';
            }
            el.style.display = 'flex';
            el.style.flexDirection = 'column';
            el.style.boxSizing = 'border-box';
          });
          clonedDoc.querySelectorAll('.sheet').forEach((el) => {
            const p1 = el.closest('.page-p1');
            el.style.flex = '1 1 auto';
            el.style.height = p1 ? 'auto' : '100%';
            el.style.maxHeight = '100%';
            el.style.minHeight = '0';
            el.style.display = 'flex';
            el.style.flexDirection = 'column';
            el.style.boxSizing = 'border-box';
            el.style.overflow = 'hidden';
            if (p1) el.style.padding = el.style.padding || '8px 8px 6px 8px';
          });
          clonedDoc.querySelectorAll('.page-p1 .bpr-page1-foot').forEach((el) => {
            el.style.flex = '0 0 auto';
            el.style.marginTop = 'auto';
            el.style.flexShrink = '0';
            el.style.visibility = 'visible';
          });
          clonedDoc.querySelectorAll('.page-p1 .remark-box').forEach((el) => {
            el.style.flex = '0 0 auto';
            el.style.minHeight = '28px';
            el.style.marginBottom = '0';
            el.style.overflow = 'visible';
            el.style.visibility = 'visible';
          });
          clonedDoc.querySelectorAll('.page-p1 .signature-container').forEach((el) => {
            el.style.flex = '0 0 auto';
            el.style.flexShrink = '0';
            el.style.margin = '0';
            el.style.visibility = 'visible';
          });
          clonedDoc.querySelectorAll('.page-p1 .signature-box').forEach((el) => {
            el.style.visibility = 'visible';
            el.style.boxSizing = 'border-box';
          });
          clonedDoc.querySelectorAll('.page-p1 .psd-note-box').forEach((el) => {
            el.style.setProperty('visibility', 'visible', 'important');
            el.querySelectorAll('.psd-note-line').forEach((line) => {
              const fs = parseFloat(getComputedStyle(line).fontSize) || 11;
              const minH = Math.max(22, Math.round(fs * 1.8));
              line.style.setProperty('flex', '0 0 auto', 'important');
              line.style.setProperty('display', 'flex', 'important');
              line.style.setProperty('align-items', 'center', 'important');
              line.style.setProperty('min-height', `${minH}px`, 'important');
              line.style.setProperty('height', 'auto', 'important');
              line.style.setProperty('max-height', 'none', 'important');
              line.style.setProperty('padding', '2px 8px', 'important');
              line.style.setProperty('line-height', '1.3', 'important');
              line.style.setProperty('overflow', 'visible', 'important');
              line.style.setProperty('white-space', 'normal', 'important');
              line.style.setProperty('visibility', 'visible', 'important');
            });
            lockBprPsdNote(el);
          });
          clonedDoc.querySelectorAll('.page.page-p2 .table-wrap').forEach((el) => {
            el.style.flex = '0 0 auto';
            el.style.minHeight = '0';
            el.style.height = 'auto';
            el.style.display = 'block';
            el.style.marginBottom = '6px';
            el.style.overflow = 'visible';
          });
          clonedDoc.querySelectorAll('.page.page-p2 table.items').forEach((el) => {
            el.style.flex = '0 0 auto';
            el.style.height = 'auto';
            el.style.margin = '0';
            el.style.overflow = 'visible';
            el.style.setProperty('border-collapse', 'separate', 'important');
            el.style.setProperty('border-spacing', '0', 'important');
            el.style.setProperty('border-top', '1px solid #3D2B7D', 'important');
            el.style.setProperty('border-left', '1px solid #3D2B7D', 'important');
          });
          clonedDoc.querySelectorAll('.page.page-p2 table.items thead th, .page.page-p2 table.items tbody td').forEach((el) => {
            el.style.setProperty('border-top', 'none', 'important');
            el.style.setProperty('border-left', 'none', 'important');
            el.style.setProperty('border-right', '1px solid #3D2B7D', 'important');
            el.style.setProperty('border-bottom', '1px solid #3D2B7D', 'important');
            el.style.setProperty('border-radius', '0', 'important');
            el.style.margin = '0';
            el.style.boxSizing = 'border-box';
          });
          clonedDoc.querySelectorAll('.page.page-p2 table.items tbody td').forEach((el) => {
            el.style.setProperty('height', `${BPR_P2_ROW_PX}px`, 'important');
            el.style.setProperty('min-height', `${BPR_P2_ROW_PX}px`, 'important');
            el.style.setProperty('max-height', `${BPR_P2_ROW_PX}px`, 'important');
            el.style.setProperty('padding-top', '1px', 'important');
            el.style.setProperty('padding-bottom', '1px', 'important');
            el.style.setProperty('font-size', '10px', 'important');
            el.style.setProperty('line-height', '1', 'important');
          });
          clonedDoc.querySelectorAll('.page.page-p2 table.items thead th').forEach((el) => {
            el.style.setProperty('height', 'auto', 'important');
            el.style.setProperty('min-height', '0', 'important');
            el.style.setProperty('max-height', 'none', 'important');
            el.style.setProperty('padding', '3px 2px', 'important');
            el.style.setProperty('font-size', '10px', 'important');
          });
          clonedDoc.querySelectorAll('.page:not(.page-p2) .table-wrap').forEach((el) => {
            el.style.flex = '0 0 auto';
            el.style.minHeight = '0';
            el.style.display = 'flex';
            el.style.flexDirection = 'column';
            el.style.marginBottom = '10px';
            el.style.overflow = 'visible';
          });
          clonedDoc.querySelectorAll('.page:not(.page-p2) table.items').forEach((el) => {
            el.style.flex = '0 0 auto';
            el.style.height = 'auto';
            el.style.margin = '0';
            el.style.overflow = 'visible';
          });
          clonedDoc.querySelectorAll('table.items thead th').forEach((el) => {
            if (el.closest('.page-p2')) return;
            const fs = getComputedStyle(clonedDoc.documentElement).getPropertyValue('--print-fs').trim() || '11px';
            el.style.height = 'auto';
            el.style.padding = '4px 3px';
            el.style.verticalAlign = 'middle';
            el.style.whiteSpace = 'normal';
            el.style.fontSize = fs;
            el.style.lineHeight = '1.15';
          });
          clonedDoc.querySelectorAll('table.g th, table.g td').forEach((el) => {
            el.style.wordBreak = 'normal';
            el.style.overflowWrap = 'normal';
            el.style.hyphens = 'none';
            el.style.whiteSpace = el.classList.contains('bpr-batch-nos') ? 'nowrap' : 'normal';
            el.style.lineHeight = '1.2';
          });
          clonedDoc.querySelectorAll('table.g td.bpr-batch-nos .bpr-batch-no').forEach((el) => {
            el.style.whiteSpace = 'nowrap';
            el.style.display = 'block';
          });
          clonedDoc.querySelectorAll('table.g .light-purple-header td, table.g tr.light-purple-header td').forEach((el) => {
            const fs = getComputedStyle(clonedDoc.documentElement).getPropertyValue('--print-fs').trim() || '11px';
            el.style.fontSize = fs;
            el.style.lineHeight = '1.25';
            el.style.padding = '5px 3px';
          });
          clonedDoc.querySelectorAll('table.items tbody td').forEach((el) => {
            if (el.closest('.page-p2')) return;
            const isFiller = el.closest('tr.filler-row');
            const isSummary = el.closest('tr.summary-row');
            if (isFiller) {
              el.style.height = 'auto';
              el.style.minHeight = '16px';
              el.style.maxHeight = 'none';
              el.style.padding = '2px';
              el.style.verticalAlign = 'middle';
              el.style.visibility = 'visible';
              el.style.setProperty('background', '#ffffff', 'important');
              el.style.setProperty('color', 'transparent', 'important');
              el.style.setProperty('-webkit-text-fill-color', 'transparent', 'important');
              return;
            }
            el.style.height = '26px';
            el.style.minHeight = '26px';
            el.style.maxHeight = '';
            el.style.padding = '3px 2px';
            el.style.verticalAlign = 'middle';
            el.style.overflow = 'visible';
            el.style.textOverflow = 'clip';
            el.style.whiteSpace = 'nowrap';
            el.style.lineHeight = '1.1';
            el.style.fontSize = getComputedStyle(clonedDoc.documentElement).getPropertyValue('--print-fs').trim() || '11px';
            const stripeRow = el.closest('tr');
            const stripe = stripeRow && Array.prototype.indexOf.call(stripeRow.parentElement.children, stripeRow) % 2 === 1;
            el.style.setProperty('background', el.classList.contains('purple-header') ? '#3D2B7D' : (stripe ? '#EFEAF7' : '#ffffff'), 'important');
            el.style.setProperty('color', el.classList.contains('purple-header') ? '#ffffff' : '#231f20', 'important');
            el.style.setProperty('-webkit-text-fill-color', el.classList.contains('purple-header') ? '#ffffff' : '#231f20', 'important');
            el.style.setProperty('opacity', '1', 'important');
            el.style.setProperty('visibility', 'visible', 'important');
            if (isSummary) {
              el.style.height = '26px';
              el.style.minHeight = '26px';
            }
          });
          // Do NOT re-run fill here — html2canvas clone layout is unreliable and
          // would wipe blank rows added on the live iframe.
          clonedDoc.querySelectorAll('table.items tbody td.wt').forEach((el) => {
            el.style.setProperty('color', '#231f20', 'important');
            el.style.setProperty('-webkit-text-fill-color', '#231f20', 'important');
            el.style.fontWeight = '700';
            el.style.overflow = 'visible';
          });
          clonedDoc.querySelectorAll('table.items tbody td.lump-label').forEach((el) => {
            el.style.overflow = 'visible';
            el.style.whiteSpace = 'nowrap';
          });
          clonedDoc.querySelectorAll('.page-p2 .signs').forEach((el) => {
            el.style.setProperty('margin', '10px 0 0 0', 'important');
            el.style.setProperty('flex', `0 0 ${BPR_P2_SIGN_PX}px`, 'important');
            el.style.setProperty('width', '420px', 'important');
            el.style.setProperty('max-width', '58%', 'important');
            el.style.setProperty('height', `${BPR_P2_SIGN_PX}px`, 'important');
            el.style.setProperty('min-height', `${BPR_P2_SIGN_PX}px`, 'important');
            el.style.setProperty('max-height', `${BPR_P2_SIGN_PX}px`, 'important');
            el.style.setProperty('align-self', 'flex-start', 'important');
            el.style.setProperty('overflow', 'hidden', 'important');
            el.style.boxSizing = 'border-box';
          });
          clonedDoc.querySelectorAll('.page-p2 .sign').forEach((el) => {
            el.style.setProperty('padding', '10px 14px', 'important');
            el.style.setProperty('height', `${BPR_P2_SIGN_PX}px`, 'important');
            el.style.setProperty('min-height', '0', 'important');
            el.style.setProperty('max-height', `${BPR_P2_SIGN_PX}px`, 'important');
            el.style.setProperty('line-height', '1.2', 'important');
            el.style.setProperty('font-size', '14px', 'important');
            el.style.alignItems = 'center';
            el.style.boxSizing = 'border-box';
          });
          clonedDoc.querySelectorAll('.page-p2 .sign svg').forEach((el) => {
            el.style.width = '18px';
            el.style.height = '18px';
          });
          clonedDoc.querySelectorAll('.page-p2 .sign .line').forEach((el) => {
            el.style.setProperty('border-bottom-width', '1.5px', 'important');
            el.style.marginLeft = '6px';
          });
          clonedDoc.querySelectorAll('.page.page-p2 .barfoot').forEach((el) => {
            el.style.margin = 'auto -10px -10px -10px';
            el.style.borderRadius = '0';
            el.style.flexShrink = '0';
            el.style.width = 'auto';
            el.style.boxSizing = 'border-box';
          });
          clonedDoc.querySelectorAll('.page:not(.page-p2) .barfoot').forEach((el) => {
            el.style.margin = 'auto -10px -10px -10px';
            el.style.borderRadius = '0';
            el.style.flexShrink = '0';
            el.style.width = 'auto';
            el.style.boxSizing = 'border-box';
          });
          clonedDoc.querySelectorAll('table.g td').forEach((el) => {
            const light = el.classList.contains('light-purple-header') || el.parentElement?.classList.contains('light-purple-header');
            const dark = el.classList.contains('purple-header');
            el.style.setProperty('background', dark ? '#3D2B7D' : (light ? '#EFEAF7' : '#ffffff'), 'important');
            el.style.setProperty('color', dark ? '#ffffff' : (light ? '#3D2B7D' : '#231f20'), 'important');
            el.style.setProperty('-webkit-text-fill-color', dark ? '#ffffff' : (light ? '#3D2B7D' : '#231f20'), 'important');
            el.style.setProperty('opacity', '1', 'important');
            el.style.setProperty('visibility', 'visible', 'important');
          });
          clonedDoc.querySelectorAll('table.items thead th, table.g .light-purple-header td').forEach((el) => {
            if (el.closest('thead')) {
              el.style.setProperty('background', '#3D2B7D', 'important');
              el.style.setProperty('color', '#ffffff', 'important');
            }
          });
        }
      });
      addCanvasPages(canvas);
    }

    if (outputImages) return { pages: pageImages, orientation: 'portrait' };

    if (mode === 'view') {
      const url = pdf.output('bloburl');
      const win = window.open(url, '_blank');
      if (win) win.document.title = fileBase;
    } else {
      pdf.save(`${fileBase}.pdf`);
    }
  } finally {
    iframe.remove();
  }
};

export { emptyMetrics };

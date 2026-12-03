const classOf = (el) => (typeof el?.className === 'string' ? el.className : el?.getAttribute?.('class') || '');

const cleanText = (el) => {
  if (!el) return '';
  const clone = el.cloneNode(true);
  const alts = [...clone.querySelectorAll('img')]
    .map((img) => img.getAttribute('alt') || '')
    .map((alt) => alt.trim())
    .filter((alt) => alt && !/^logo$/i.test(alt));
  clone.querySelectorAll('svg, style, script, img').forEach((node) => node.remove());
  const text = (clone.innerText || clone.textContent || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  const extra = alts.filter((alt) => !text.includes(alt));
  return [extra.join('\n'), text].filter(Boolean).join('\n');
};

const BAND = /\b(header|info-row|parties|bottom|bottom-grid|dc-footer-grid|dc-signs|sign-row|company-strip)\b/;

const roleOf = (el) => {
  const c = classOf(el);
  if (/tax-invoice-box|ti-title|bpr-badge|doc-badge/.test(c)) return 'title';
  if (/\bbarfoot\b/.test(c)) return 'footer';
  if (/\bgrand\b/.test(c)) return 'grand';
  return '';
};

const tableBlock = (table) => {
  const rows = [];
  [...table.rows].forEach((tr) => {
    if (tr.classList.contains('filler-row') || tr.classList.contains('dc-pin-gap')) return;
    const section = tr.parentElement?.tagName === 'THEAD'
      ? 'head'
      : tr.parentElement?.tagName === 'TFOOT'
        ? 'foot'
        : 'body';
    const cells = [...tr.cells].map((td) => ({
      text: cleanText(td),
      colspan: td.colSpan || 1,
      rowspan: td.rowSpan || 1,
      header: td.tagName === 'TH' || td.classList.contains('purple-header'),
      title: Boolean(td.querySelector?.('.bpr-badge, .tax-invoice-box, .ti-title')),
      align: td.classList.contains('num') || td.classList.contains('right')
        ? 'right'
        : (td.classList.contains('center') || td.classList.contains('left-align') ? (td.classList.contains('left-align') ? 'left' : 'center') : 'left')
    }));
    if (section === 'body' && cells.every((cell) => !cell.text)) return;
    rows.push({ cells, section });
  });
  const cols = rows.reduce((max, row) => Math.max(max, row.cells.reduce((sum, cell) => sum + cell.colspan, 0)), 0);
  return { kind: 'table', rows, cols };
};

const visit = (el, blocks) => {
  if (!el || el.nodeType !== 1) return;
  const tag = el.tagName;
  if (tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT') return;
  if (tag === 'TABLE') {
    const block = tableBlock(el);
    if (block.rows.length) blocks.push(block);
    return;
  }
  if (el.classList?.contains('barfoot')) {
    const text = cleanText(el);
    if (text) blocks.push({ kind: 'text', text, role: 'footer' });
    return;
  }
  const kids = [...el.children].filter((child) => child.nodeType === 1 && !['STYLE', 'SCRIPT', 'SVG'].includes(child.tagName));
  if (BAND.test(classOf(el)) && kids.length >= 2 && kids.every((child) => !child.querySelector?.('table'))) {
    const columns = kids.map((child) => ({ text: cleanText(child), role: roleOf(child) })).filter((col) => col.text);
    if (columns.length) blocks.push({ kind: 'columns', columns });
    return;
  }
  if (kids.length) {
    kids.forEach((child) => visit(child, blocks));
    return;
  }
  const text = cleanText(el);
  if (text) blocks.push({ kind: 'text', text, role: roleOf(el) });
};

/** Turn a rendered print document into editable rows and tables. */
export const extractEditableBlocks = (doc) => {
  const root = doc?.body || doc;
  if (!root) return [];
  const blocks = [];
  [...root.children].forEach((child) => visit(child, blocks));
  return blocks;
};

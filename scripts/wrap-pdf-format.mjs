import fs from 'fs';

const file = new URL('../src/utils/pdfExport.js', import.meta.url);
let source = fs.readFileSync(file, 'utf8');
if (!source.includes("from './numberFormat'")) {
  source = source.replace(
    "import { jsPDF } from 'jspdf';",
    "import { jsPDF } from 'jspdf';\nimport { formatMoney, formatQty } from './numberFormat';"
  );
}
const needle = '.toFixed(2)';
let out = '';
let i = 0;
while (i < source.length) {
  const at = source.indexOf(needle, i);
  if (at < 0) {
    out += source.slice(i);
    break;
  }
  let j = at - 1;
  while (j >= 0 && /\s/.test(source[j])) j -= 1;
  const exprEnd = j + 1;
  if (source[j] === ')') {
    let depth = 0;
    for (; j >= 0; j -= 1) {
      if (source[j] === ')') depth += 1;
      else if (source[j] === '(') {
        depth -= 1;
        if (depth === 0) {
          j -= 1;
          break;
        }
      }
    }
    while (j >= 0 && /[\w$.?]/.test(source[j])) j -= 1;
  } else {
    while (j >= 0 && /[\w$.?]/.test(source[j])) j -= 1;
  }
  const expr = source.slice(j + 1, exprEnd).trim();
  out += `${source.slice(i, j + 1)}formatMoney(${expr})`;
  i = at + needle.length;
}
const qtyExprs = [
  'qty',
  'line.qty',
  'data.totalDispatchedNet',
  'parseFloat(data.totalDispatchedNet) || 0',
  'net',
  'g.gross',
  'g.tare',
  'g.net',
  'grandGross',
  'grandTare',
  'grandNet',
  'parseFloat(p.qty || 0)'
];
qtyExprs.forEach((expr) => {
  out = out.replaceAll(`formatMoney(${expr})`, `formatQty(${expr === 'parseFloat(data.totalDispatchedNet) || 0' ? 'data.totalDispatchedNet' : expr === 'parseFloat(p.qty || 0)' ? 'p.qty' : expr})`);
});
out = out.replace('qty.toFixed(0)', 'formatQty(qty)');
fs.writeFileSync(file, out);
console.log('toFixed left', (out.match(/toFixed\(/g) || []).length);
console.log('formatQty', (out.match(/formatQty\(/g) || []).length);
console.log('formatMoney', (out.match(/formatMoney\(/g) || []).length);

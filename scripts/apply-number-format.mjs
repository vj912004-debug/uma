import fs from 'fs';
import path from 'path';

const root = new URL('../src', import.meta.url);
const rootPath = decodeURIComponent(root.pathname.replace(/^\/([A-Za-z]:)/, '$1'));

const pairs = [
  ['(parseFloat(val) || 0).toFixed(2)', 'formatQty(val)'],
  ['netVal.toFixed(2)', 'formatQty(netVal)'],
  ['group.gross.toFixed(2)', 'formatQty(group.gross)'],
  ['group.tare.toFixed(2)', 'formatQty(group.tare)'],
  ['group.net.toFixed(2)', 'formatQty(group.net)'],
  ['totalGross.toFixed(2)', 'formatQty(totalGross)'],
  ['totalNet.toFixed(2)', 'formatQty(totalNet)'],
  ['totalDispatchedNet.toFixed(2)', 'formatQty(totalDispatchedNet)'],
  ['parseFloat(p.qty || 0).toFixed(2)', 'formatQty(p.qty)'],
  ['form.totalWeight.toFixed(2)', 'formatQty(form.totalWeight)'],
  ["r.netVal > 0 ? r.netVal.toFixed(2) : '0.00'", "r.netVal > 0 ? formatQty(r.netVal) : '0.000'"],
  ['grandTotal.lumps.toFixed(2)', 'formatQty(grandTotal.lumps)'],
  ['grandTotal.gross.toFixed(2)', 'formatQty(grandTotal.gross)'],
  ['grandTotal.tare.toFixed(2)', 'formatQty(grandTotal.tare)'],
  ['grandTotal.net.toFixed(2)', 'formatQty(grandTotal.net)'],
  ['scopedReceivedQty.toFixed(2)', 'formatQty(scopedReceivedQty)'],
  ['mr.totalQty?.toFixed(1) || 0', 'formatQty(mr.totalQty)'],
  ['pl.totalWeight?.toFixed(1) || 0', 'formatQty(pl.totalWeight)'],
  ['Number(r.totalWeight || 0).toFixed(2)', 'formatQty(r.totalWeight)'],
  ['bpr.totalDispatchedNet?.toFixed(1) || 0', 'formatQty(bpr.totalDispatchedNet)'],
  ['pl.totalWeight?.toFixed(2)', 'formatQty(pl.totalWeight)'],
  ['Number(prodQty || 0).toFixed(2)', 'formatQty(prodQty)'],
  ['prodQty.toFixed(2)', 'formatQty(prodQty)'],
  ['productQty.toFixed(2)', 'formatQty(productQty)'],
  ['ps.qty.toFixed(2)', 'formatQty(ps.qty)'],
  ['totals.qty.toFixed(2)', 'formatQty(totals.qty)'],
  ['(formData.totalQty || 0).toFixed(2)', 'formatQty(formData.totalQty)'],
  ['Number(r.totalDispatchedNet || 0).toFixed(2)', 'formatQty(r.totalDispatchedNet)'],
  ['(bpr.totalDispatchedGross ?? sumGross(bpr.dispatchedBatches || [])).toFixed(1)', 'formatQty(bpr.totalDispatchedGross ?? sumGross(bpr.dispatchedBatches || []))'],
  ['(bpr.totalDispatchedNet ?? sumNet(bpr.dispatchedBatches || [])).toFixed(1)', 'formatQty(bpr.totalDispatchedNet ?? sumNet(bpr.dispatchedBatches || []))'],
  ['(tableKey === \'receivedBatches\' ? totalReceivedGross : totalDispatchedGross).toFixed(2)', 'formatQty(tableKey === \'receivedBatches\' ? totalReceivedGross : totalDispatchedGross)'],
  ['(tableKey === \'receivedBatches\' ? totalReceivedNet : totalDispatchedNet).toFixed(2)', 'formatQty(tableKey === \'receivedBatches\' ? totalReceivedNet : totalDispatchedNet)'],
  ['(bpr.totalReceivedNet ?? sumNet(bpr.receivedBatches || [])).toFixed(2)', 'formatQty(bpr.totalReceivedNet ?? sumNet(bpr.receivedBatches || []))'],
  ['(bpr.totalDispatchedNet ?? sumNet(bpr.dispatchedBatches || [])).toFixed(2)', 'formatQty(bpr.totalDispatchedNet ?? sumNet(bpr.dispatchedBatches || []))'],
  ["return val === '' ? '' : (typeof val === 'number' ? val.toFixed(2) : val);", "return val === '' || val == null ? '' : (formatQty(val) || String(val));"],
  ['getSubtotal().toFixed(2)', 'formatMoney(getSubtotal())'],
  ['po.total?.toFixed(2)', 'formatMoney(po.total)'],
  ['pi.total?.toFixed(2)', 'formatMoney(pi.total)'],
  ['inv.total.toFixed(2)', 'formatMoney(inv.total)'],
  ['parseFloat(note.amount || 0).toFixed(2)', 'formatMoney(note.amount || 0)'],
  ['noteTotals.grossAmt.toFixed(2)', 'formatMoney(noteTotals.grossAmt)'],
  ['noteTotals.totalAmt.toFixed(2)', 'formatMoney(noteTotals.totalAmt)'],
  ['noteTotals.totalIgst.toFixed(2)', 'formatMoney(noteTotals.totalIgst)'],
  ['noteTotals.totalCgst.toFixed(2)', 'formatMoney(noteTotals.totalCgst)'],
  ['noteTotals.totalSgst.toFixed(2)', 'formatMoney(noteTotals.totalSgst)'],
  ['noteTotals.roundOff.toFixed(2)', 'formatMoney(noteTotals.roundOff)'],
  ['noteTotals.roundedTotal.toFixed(2)', 'formatMoney(noteTotals.roundedTotal)'],
  ['(subtotal != null ? subtotal : taxableAmt + (parseFloat(discount) || 0)).toFixed(2)', 'formatMoney(subtotal != null ? subtotal : taxableAmt + (parseFloat(discount) || 0))'],
  ['taxableAmt.toFixed(2)', 'formatMoney(taxableAmt)'],
  ['igst.toFixed(2)', 'formatMoney(igst)'],
  ['cgst.toFixed(2)', 'formatMoney(cgst)'],
  ['sgst.toFixed(2)', 'formatMoney(sgst)'],
  ['grand.toFixed(2)', 'formatMoney(grand)'],
  ['n.toFixed(2)', 'formatMoney(n)'],
  ['due.toFixed(2)', 'formatMoney(due)'],
  ['(parseFloat(p.amount) || 0).toFixed(2)', 'formatMoney(p.amount || 0)'],
  ['(parseFloat(p.tds) || 0).toFixed(2)', 'formatMoney(p.tds || 0)'],
  ["r.amount ? Number(r.amount).toFixed(2) : '—'", "r.amount ? formatMoney(r.amount) : '—'"],
  ['(num(receiptForm.qty) * num(receiptForm.rate)).toFixed(2)', 'formatMoney(num(receiptForm.qty) * num(receiptForm.rate))'],
  ["Number(r.total || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })", 'formatMoney(r.total || 0, { grouped: true })'],
  ["Number(r.amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })", 'formatMoney(r.amount || 0, { grouped: true })'],
  ["Number(r.value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })", 'formatMoney(r.value || 0, { grouped: true })'],
  ["Number(row.total || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })", 'formatMoney(row.total || 0, { grouped: true })'],
  ["parseFloat(dc.value || 0).toLocaleString('en-IN')", 'formatMoney(dc.value || 0, { grouped: true })'],
  ['totalDue.toLocaleString()', 'formatMoney(totalDue, { grouped: true })'],
  ['amount.toLocaleString()', 'formatMoney(amount, { grouped: true })'],
  ["(parseFloat(pay.amount) || 0).toLocaleString()", 'formatMoney(pay.amount || 0, { grouped: true })'],
  ["(parseFloat(pay.tds) || 0).toLocaleString()", 'formatMoney(pay.tds || 0, { grouped: true })'],
  ['inv.subtotal.toLocaleString()', 'formatMoney(inv.subtotal, { grouped: true })'],
  ['inv.taxAmount.toLocaleString()', 'formatMoney(inv.taxAmount, { grouped: true })'],
  ['inv.total.toLocaleString()', 'formatMoney(inv.total, { grouped: true })'],
  ['half.toLocaleString()', 'formatMoney(half, { grouped: true })'],
  ['tax.toLocaleString()', 'formatMoney(tax, { grouped: true })'],
  ['Number(pay.amount).toLocaleString()', 'formatMoney(pay.amount, { grouped: true })'],
  ['(item.amount || 0).toLocaleString()', 'formatMoney(item.amount || 0, { grouped: true })'],
  ['calculateSubtotal().toLocaleString()', 'formatMoney(calculateSubtotal(), { grouped: true })'],
  ['formData.discount.toLocaleString()', 'formatMoney(formData.discount, { grouped: true })'],
  ['calculateTax().toLocaleString()', 'formatMoney(calculateTax(), { grouped: true })'],
  ['calculateTotal().toLocaleString()', 'formatMoney(calculateTotal(), { grouped: true })'],
  ["sumDeclaredValues(formData.productSettings).toLocaleString('en-IN', { maximumFractionDigits: 2 })", 'formatMoney(sumDeclaredValues(formData.productSettings), { grouped: true })'],
  ["amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })", 'formatMoney(amount, { grouped: true })'],
  ["Number(row.qty).toLocaleString('en-IN')", 'formatQty(row.qty)'],
  ["Number(r.qty).toLocaleString('en-IN')", 'formatQty(r.qty)'],
  ["totals.qty.toLocaleString('en-IN')", 'formatQty(totals.qty)'],
  ["Number(invoiceTotals.qty).toLocaleString('en-IN')", 'formatQty(invoiceTotals.qty)'],
  ["const showQty = (value) => (value === '' || value == null ? '' : Number(value).toFixed(2));", 'const showQty = (value) => formatQty(value);'],
  ["const showRate = (value) => (value === '' || value == null ? '' : Number(value).toFixed(2));", 'const showRate = (value) => formatMoney(value);'],
  ["const cellQty = (value) => (value === '' || value == null ? '' : money(value));", "const cellQty = (value) => (value === '' || value == null ? '' : formatQty(value));"],
  ["parseFloat(rate).toFixed(2)", 'formatMoney(rate)'],
  ["fmtQty(totalQty) || '0.00'", "fmtQty(totalQty) || '0.000'"],
  ["parseFloat(data.value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })", 'formatMoney(data.value || 0, { grouped: true })'],
  ["parseFloat(row.amountsReceivedTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })", 'formatMoney(row.amountsReceivedTotal || 0, { grouped: true })'],
  ["`₹${parseFloat(value || 0).toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`", '`₹${formatMoney(value || 0, { grouped: true })}`'],
  ["const formatInr = (value) => `₹${(parseFloat(value) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;", 'const formatInr = (value) => `₹${formatMoney(value || 0, { grouped: true })}`;'],
  ["`₹ ${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`", '`₹ ${formatMoney(n || 0, { grouped: true })}`'],
  ["`₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`", '`₹${formatMoney(n || 0, { grouped: true })}`'],
  ["(parseFloat(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })", 'formatMoney(n || 0, { grouped: true })'],
  ["? `₹ ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`", '? `₹ ${formatMoney(n, { grouped: true })}`']
];

const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(js|jsx)$/.test(entry.name) && entry.name !== 'numberFormat.js') out.push(full);
  }
  return out;
};

const ensureImport = (source, file) => {
  const usesQty = source.includes('formatQty(');
  const usesMoney = source.includes('formatMoney(');
  if (!usesQty && !usesMoney) return source;
  if (source.includes("numberFormat'")) return source;
  const rel = file.includes(`${path.sep}utils${path.sep}`) ? './numberFormat' : '../utils/numberFormat';
  const names = [usesMoney ? 'formatMoney' : null, usesQty ? 'formatQty' : null].filter(Boolean);
  return `import { ${names.join(', ')} } from '${rel}';\n${source}`;
};

let changed = 0;
for (const file of walk(rootPath)) {
  let source = fs.readFileSync(file, 'utf8');
  const original = source;
  if (file.endsWith('StockRegister.jsx')) {
    source = source.replace(
      `const formatQty = (n) => {
  const value = Number(n) || 0;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
};

const formatInr = (n) => \`₹ \${Math.round(Number(n) || 0).toLocaleString('en-IN')}/-\`;`,
      `const formatCount = (n) => String(Math.round(Number(n) || 0));
const formatInr = (n) => \`₹ \${formatMoney(Number(n) || 0, { grouped: true })}/-\`;`
    );
    source = source.replace(
      'const formatRate = (n) => (Number(n) || 0).toLocaleString(\'en-IN\', { minimumFractionDigits: 2, maximumFractionDigits: 2 });',
      'const formatRate = (n) => formatMoney(Number(n) || 0, { grouped: true });'
    );
    source = source.replaceAll('formatQty(totals.drums)', 'formatCount(totals.drums)');
    source = source.replaceAll('formatQty(totals.liners)', 'formatCount(totals.liners)');
    source = source.replaceAll('formatQty(row.rate)', 'formatRate(row.rate)');
    source = source.replace(
      "Math.round(row.value).toLocaleString('en-IN')",
      'formatMoney(row.value || 0, { grouped: true })'
    );
    source = source.replace(
      "Math.round((Number(row.qty) || 0) * (Number(row.rate) || 0)).toLocaleString('en-IN')",
      'formatMoney((Number(row.qty) || 0) * (Number(row.rate) || 0), { grouped: true })'
    );
  }
  if (file.endsWith('PayslipDocument.jsx')) {
    source = source.replace(
      `const formatCurrency = (val) => {
  const num = parseFloat(val) || 0;
  return \`₹ \${num.toLocaleString('en-IN')}\`;
};

const formatNumber = (val, decimals = 0) => {
  const num = parseFloat(val) || 0;
  if (decimals > 0) return num.toFixed(decimals);
  return num.toLocaleString('en-IN');
};`,
      `const formatCurrency = (val) => \`₹ \${formatMoney(parseFloat(val) || 0, { grouped: true })}\`;

const formatNumber = (val, decimals = 2) => {
  const num = parseFloat(val);
  return (Number.isFinite(num) ? num : 0).toFixed(decimals);
};`
    );
  }
  if (file.endsWith(`${path.sep}PurchaseManagement.jsx`)) {
    source = source.replace(
      `const money = (v) => {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return '—';
  return \`₹\${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}\`;
};`,
      `const money = (v) => {
  const text = formatMoney(v, { grouped: true });
  return text ? \`₹\${text}\` : '—';
};`
    );
  }
  for (const [from, to] of pairs) source = source.split(from).join(to);
  source = ensureImport(source, file);
  if (source !== original) {
    fs.writeFileSync(file, source);
    changed += 1;
    console.log(path.relative(rootPath, file));
  }
}
console.log('files', changed);

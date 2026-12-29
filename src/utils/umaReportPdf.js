import { mergeCompanyProfile } from './companyProfile';
import { formatPdfDateDmy } from './taxInvoiceLayout';
import {
  escHtml,
  buildPrintBrandHtml,
  renderHtmlToPdf,
  buildStatusBar
} from './printTheme';
import { applyPrintPrefsToHtml } from './printPrefs';
import { formatMoney, formatQty } from './numberFormat';
import { cellValue } from './companyWiseExcel';
import { promptPrintPrefs } from './promptPrintPrefs';

const formatCell = (row, col) => {
  const raw = cellValue(row, col);
  if (raw == null || raw === '') return '';
  if (col.type === 'money') return formatMoney(raw, { grouped: true });
  if (col.type === 'number') return formatQty(raw);
  return String(raw);
};

export const buildUmaReportTableHtml = ({
  title = 'REPORT',
  badge = 'REGISTER',
  subtitle = '',
  columns = [],
  rows = [],
  orientation = 'auto',
  profileInput,
  footerMsg = 'This is a computer-generated report.'
}) => {
  const profile = mergeCompanyProfile(profileInput);
  const companyName = profile.companyName || 'UMA MICRON';
  const isLandscape = orientation === 'landscape' || (orientation === 'auto' && columns.length > 8);
  const pageW = isLandscape ? '297mm' : '210mm';
  const todayDmy = formatPdfDateDmy(new Date().toISOString().slice(0, 10));

  const ths = columns.map((col) => `<th>${escHtml(col.label)}</th>`).join('');
  const bodyRows = rows.length
    ? rows.map((row, idx) => `
        <tr>
          <td class="c">${idx + 1}</td>
          ${columns.map((col) => {
            const val = formatCell(row, col);
            const isNum = col.type === 'money' || col.type === 'number' || col.align === 'right';
            return `<td class="${isNum ? 'num' : 'left'}">${escHtml(val)}</td>`;
          }).join('')}
        </tr>`).join('')
    : `<tr><td colspan="${columns.length + 1}" class="c" style="padding:16px;">No records found.</td></tr>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${escHtml(companyName)} - ${escHtml(title)}</title>
<style>
  :root{--purple:#3D2B7D;--purple-dark:#3D2B7D;--lav-bg:#EFEAF7;--lav-border:#CFC4EA;--green:#2fa84f;--text:#231f20;}
  *{box-sizing:border-box;margin:0;padding:0;font-family:Cambria,Georgia,serif;}
  @page{size:A4 ${isLandscape ? 'landscape' : 'portrait'};margin:0;}
  html,body{margin:0;padding:0;background:#fff;color:var(--text);}
  .page{width:${pageW};max-width:${pageW};min-height:0;height:auto;padding:0;margin:0 auto;background:#fff;display:flex;flex-direction:column;box-sizing:border-box;overflow:visible;}
  .sheet{flex:0 0 auto;border:2px solid var(--purple);padding:10px 14px 0;display:flex;flex-direction:column;box-sizing:border-box;min-height:0;height:auto;}
  .header{display:flex;justify-content:space-between;align-items:stretch;gap:12px;margin:0 0 8px;padding:0 0 6px;border-bottom:1.5px solid var(--purple);}
  .brand{display:flex;align-items:center;gap:10px;min-width:0;}
  .logo{width:66px;height:66px;flex-shrink:0;}
  .logo img,.logo svg{width:100%;height:100%;object-fit:contain;display:block;}
  .brand-lockup{width:240px;height:56px;flex-shrink:0;display:flex;align-items:center;}
  .brand-lockup img{width:100%;height:100%;object-fit:contain;object-position:left center;display:block;}
  .brand-text h1{margin:0;font-family:Georgia,'Times New Roman',serif;font-size:30px;letter-spacing:.5px;color:var(--purple);line-height:1;text-transform:uppercase;}
  .brand-text .tagline{color:var(--green);font-weight:700;font-size:12.5px;margin-top:2px;line-height:1.15;}
  .tax-invoice-box{background:var(--purple);color:#fff;text-align:center;padding:8px 14px;min-width:176px;min-height:56px;border-radius:6px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;align-items:center;}
  .tax-invoice-box .ti-title{font-size:13.5px;font-weight:800;letter-spacing:.2px;margin:0;line-height:1.15;white-space:nowrap;}
  .tax-invoice-box .ti-sub{margin-top:5px;background:#fff;color:var(--purple);font-size:10px;font-weight:700;letter-spacing:.4px;padding:2px 10px;border-radius:3px;}
  .meta-strip{display:flex;justify-content:space-between;align-items:center;background:var(--lav-bg);border:1px solid var(--lav-border);padding:5px 10px;margin-bottom:8px;font-size:11px;font-weight:700;color:var(--purple);}
  .table-wrap{flex:0 0 auto;min-height:0;margin-bottom:10px;display:block;}
  table.items{width:100%;border-collapse:collapse;font-size:10px;background:#fff;}
  table.items thead th{background:var(--purple);color:#fff;font-weight:700;padding:5px 4px;text-align:center;vertical-align:middle;border:1px solid rgba(255,255,255,.55);line-height:1.15;font-size:10px;}
  table.items tbody td{border:1px solid var(--lav-border);padding:4px 4px;text-align:center;vertical-align:middle;background:#fff;color:var(--text);font-weight:600;font-size:10px;line-height:1.2;word-break:break-word;}
  table.items tbody tr:nth-child(even) td{background:#EFEAF7;}
  table.items tbody td.left{text-align:left;}
  table.items tbody td.num{text-align:right;white-space:nowrap;}
  table.items tbody td.c{text-align:center;white-space:nowrap;}
  .sign{display:flex;justify-content:flex-end;margin:6px 0 10px;}
  .sign .line{width:220px;text-align:center;border-top:1px solid #333;padding-top:5px;font-size:11.5px;color:var(--purple);font-weight:700;}
  .sign .line span{display:block;font-weight:600;color:var(--text);margin-top:2px;font-size:10.5px;}
  .barfoot{background:var(--purple);color:#fff;margin:0 -14px 0 -14px;padding:6px 14px;display:flex;justify-content:space-between;align-items:center;font-size:11px;flex-shrink:0;}
</style>
</head>
<body>
  <div class="page report-page print-host">
    <div class="sheet">
      <div class="header">
        <div class="brand">${buildPrintBrandHtml(profile, { companyName, tagline: profile.tagline || "Micronization of API's" })}</div>
        <div class="tax-invoice-box">
          <div class="ti-title">${escHtml(String(title).toUpperCase())}</div>
          <div class="ti-sub">${escHtml(badge)}</div>
        </div>
      </div>
      <div class="meta-strip">
        <span>Document: ${escHtml(title)}${subtitle ? ` — ${escHtml(subtitle)}` : ''}</span>
        <span>Date: ${escHtml(todayDmy)}</span>
        <span>Total Records: ${rows.length}</span>
      </div>
      <div class="table-wrap">
        <table class="items">
          <thead>
            <tr>
              <th style="width:34px;">No.</th>
              ${ths}
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
      <div class="sign"><div class="line">For ${escHtml(companyName)}<span>Authorized Signatory</span></div></div>
      ${buildStatusBar('Page 1 of 1', footerMsg)}
    </div>
  </div>
</body>
</html>`;
};

export const renderUmaReportTablePdf = async ({
  title,
  badge = 'REGISTER',
  subtitle = '',
  columns = [],
  rows = [],
  filename = 'Report',
  filePrefix = 'RPT',
  orientation = 'auto',
  companyProfile,
  mode = 'save',
  footerMsg = 'This is a computer-generated report.'
}) => {
  try {
    const printPrefs = await promptPrintPrefs({ mode, docType: title || filename });
    if (!printPrefs) return null;
    const isLandscape = orientation === 'landscape' || (orientation === 'auto' && columns.length > 8);
    const html = applyPrintPrefsToHtml(
      buildUmaReportTableHtml({
        title,
        badge,
        subtitle,
        columns,
        rows,
        orientation: isLandscape ? 'landscape' : 'portrait',
        profileInput: companyProfile,
        footerMsg
      }),
      printPrefs
    );
    return await renderHtmlToPdf(html, {
      mode,
      filePrefix,
      docNo: filename || title || 'Report',
      partyName: '',
      data: { invoiceNo: filename || title || 'Report' },
      width: isLandscape ? 1123 : 794,
      fitPage: false,
      splitOverflowPages: true,
      orientation: isLandscape ? 'landscape' : 'portrait',
      pageFormat: 'a4',
      printPrefs
    });
  } catch (err) {
    console.error(`${title || 'Report'} PDF failed:`, err);
    alert(`PDF download failed: ${err?.message || err}`);
    return null;
  }
};

export const openUmaReportPrint = ({
  title,
  badge = 'REGISTER',
  subtitle = '',
  columns = [],
  rows = [],
  orientation = 'auto',
  companyProfile,
  footerMsg = 'This is a computer-generated report.'
}) => {
  const html = buildUmaReportTableHtml({
    title,
    badge,
    subtitle,
    columns,
    rows,
    orientation,
    profileInput: companyProfile,
    footerMsg
  });
  const win = window.open('', '_blank');
  if (!win) return;
  win.document.write(html);
  win.document.close();
  win.focus();
  win.print();
};

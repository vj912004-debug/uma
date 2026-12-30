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
  pageFormat = 'a4',
  profileInput,
  footerMsg = 'This is a computer-generated report.'
}) => {
  const profile = mergeCompanyProfile(profileInput);
  const companyName = profile.companyName || 'UMA MICRON';
  const is16x9 = String(pageFormat || '').toLowerCase() === '16:9';
  const isLandscape = is16x9 || orientation === 'landscape' || (orientation === 'auto' && columns.length > 8);
  const pageW = is16x9 ? '338.67mm' : (isLandscape ? '297mm' : '210mm');
  const pageSizeCss = is16x9 ? '338.67mm 190.5mm' : `A4 ${isLandscape ? 'landscape' : 'portrait'}`;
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
  @page{size:${pageSizeCss};margin:0;}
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
  pageFormat = 'a4',
  companyProfile,
  mode = 'save',
  footerMsg = 'This is a computer-generated report.'
}) => {
  try {
    const printPrefs = await promptPrintPrefs({ mode, docType: title || filename });
    if (!printPrefs) return null;
    const is16x9 = String(pageFormat || '').toLowerCase() === '16:9';
    const isLandscape = is16x9 || orientation === 'landscape' || (orientation === 'auto' && columns.length > 8);
    const html = applyPrintPrefsToHtml(
      buildUmaReportTableHtml({
        title,
        badge,
        subtitle,
        columns,
        rows,
        orientation: isLandscape ? 'landscape' : 'portrait',
        pageFormat,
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
      width: is16x9 ? 1280 : (isLandscape ? 1123 : 794),
      fitPage: false,
      splitOverflowPages: true,
      orientation: isLandscape ? 'landscape' : 'portrait',
      pageFormat: is16x9 ? '16:9' : 'a4',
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


export const buildPmAirCompressorHtml = ({
  rows = [],
  compressorLabel = '',
  profileInput
}) => {
  const profile = mergeCompanyProfile(profileInput);
  const companyName = profile.companyName || 'UMA MICRON';
  const bannerTitle = compressorLabel
    ? `PREVENTIVE MAINTENANCE RECORD OF ${String(compressorLabel).toUpperCase()}`
    : 'PREVENTIVE MAINTENANCE RECORD OF COMPA AIR COMPRESSOR';

  const minRows = Math.max(14, rows.length);
  const bodyRows = Array.from({ length: minRows }, (_, idx) => {
    const r = rows[idx];
    if (!r) {
      return `<tr>
        <td class="c">&nbsp;</td>
        <td class="c"></td>
        <td class="c"></td>
        <td class="c"></td>
        <td class="left"></td>
        <td class="left"></td>
        <td class="c"></td>
        <td class="c"></td>
        <td class="c"></td>
      </tr>`;
    }
    return `<tr>
      <td class="c">${idx + 1}</td>
      <td class="c">${escHtml(r.date ? formatPdfDateDmy(r.date) : '')}</td>
      <td class="c">${escHtml(r.totalHoursRun ?? '')}</td>
      <td class="c">${escHtml(r.totalHoursOnLoad ?? '')}</td>
      <td class="left">${escHtml(r.maintenanceDetails || '')}</td>
      <td class="left">${escHtml(r.remarks || '')}</td>
      <td class="c">${escHtml(/^\d{4}-\d{2}-\d{2}$/.test(String(r.nextDueDate || '')) ? formatPdfDateDmy(r.nextDueDate) : (r.nextDueDate || r.nextServiceDueHours || ''))}</td>
      <td class="c">${escHtml(r.doneBy || '')}</td>
      <td class="c">${escHtml(r.checkedBy || '')}</td>
    </tr>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${escHtml(companyName)} - Preventive Maintenance Record</title>
<style>
  :root{--purple:#3D2B7D;--lav-bg:#EFEAF7;--lav-border:#CFC4EA;--green:#2fa84f;--text:#231f20;}
  *{box-sizing:border-box;margin:0;padding:0;font-family:Cambria,Georgia,serif;}
  @page{size:A4 landscape;margin:0;}
  html,body{margin:0;padding:0;background:#fff;color:var(--text);}
  .page{width:297mm;max-width:297mm;min-height:210mm;height:auto;padding:0;margin:0 auto;background:#fff;display:flex;flex-direction:column;box-sizing:border-box;overflow:visible;}
  .sheet{flex:1 1 auto;border:2px solid var(--purple);padding:10px 14px 0;display:flex;flex-direction:column;box-sizing:border-box;min-height:210mm;height:auto;}
  .header{display:flex;justify-content:space-between;align-items:stretch;gap:12px;margin:0 0 6px;padding:0 0 6px;border-bottom:1.5px solid var(--purple);}
  .brand{display:flex;align-items:center;gap:10px;min-width:0;}
  .logo{width:66px;height:66px;flex-shrink:0;}
  .logo img,.logo svg{width:100%;height:100%;object-fit:contain;display:block;}
  .brand-lockup{width:240px;height:56px;flex-shrink:0;display:flex;align-items:center;}
  .brand-lockup img{width:100%;height:100%;object-fit:contain;object-position:left center;display:block;}
  .brand-text h1{margin:0;font-family:Georgia,'Times New Roman',serif;font-size:30px;letter-spacing:.5px;color:var(--purple);line-height:1;text-transform:uppercase;}
  .brand-text .tagline{color:var(--green);font-weight:700;font-size:12.5px;margin-top:2px;line-height:1.15;}
  .tax-invoice-box{background:var(--purple);color:#fff;text-align:center;padding:8px 14px;min-width:240px;min-height:56px;border-radius:6px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;align-items:center;}
  .tax-invoice-box .ti-title{font-size:12.5px;font-weight:800;letter-spacing:.2px;margin:0;line-height:1.15;}
  .tax-invoice-box .ti-sub{margin-top:5px;background:#fff;color:var(--purple);font-size:10px;font-weight:700;letter-spacing:.4px;padding:2px 10px;border-radius:3px;}
  .sop-strip{display:grid;grid-template-columns:1fr 1fr 1fr;border:1px solid var(--purple);background:var(--lav-bg);margin-bottom:8px;font-size:11px;font-weight:700;color:var(--purple);}
  .sop-strip > div{padding:4px 10px;text-align:center;border-right:1px solid var(--purple);}
  .sop-strip > div:last-child{border-right:none;}
  .table-wrap{flex:1 1 auto;min-height:0;margin-bottom:8px;display:block;}
  table.items{width:100%;border-collapse:collapse;table-layout:fixed;font-size:10.5px;background:#fff;}
  table.items thead th{background:var(--purple);color:#fff;font-weight:700;padding:6px 4px;text-align:center;vertical-align:middle;border:1px solid rgba(255,255,255,.55);line-height:1.2;font-size:10px;}
  table.items thead tr.banner th{background:var(--lav-bg);color:var(--purple);border:1px solid var(--purple);font-size:11.5px;font-weight:800;padding:5px 6px;}
  table.items tbody td{border:1px solid var(--lav-border);padding:4px 5px;text-align:center;vertical-align:middle;background:#fff;color:var(--text);height:24px;font-weight:600;font-size:10.5px;line-height:1.2;word-break:break-word;}
  table.items tbody tr:nth-child(even) td{background:#FAF7FF;}
  table.items tbody td.left{text-align:left;}
  table.items tbody td.c{text-align:center;}
  .sign{display:flex;justify-content:flex-end;margin:6px 0 8px;}
  .sign .line{width:220px;text-align:center;border-top:1px solid #333;padding-top:4px;font-size:11.5px;color:var(--purple);font-weight:700;}
  .sign .line span{display:block;font-weight:600;color:var(--text);margin-top:2px;font-size:10.5px;}
  .barfoot{background:var(--purple);color:#fff;margin:auto -14px 0 -14px;padding:6px 14px;display:flex;justify-content:space-between;align-items:center;font-size:11px;flex-shrink:0;}
</style>
</head>
<body>
  <div class="page pmac-page print-host">
    <div class="sheet">
      <div class="header">
        <div class="brand">${buildPrintBrandHtml(profile, { companyName, tagline: profile.tagline || "Micronization of API's" })}</div>
        <div class="tax-invoice-box">
          <div class="ti-title">PREVENTIVE MAINTENANCE RECORD</div>
          <div class="ti-sub">OF COMPRESSOR</div>
        </div>
      </div>
      <div class="sop-strip">
        <div>SOP No: UM/UT/O/01-01</div>
        <div>Format No: UM/UT/F/01-01</div>
        <div>Page No: 1 of 1</div>
      </div>
      <div class="table-wrap">
        <table class="items">
          <thead>
            <tr class="banner"><th colspan="9">${escHtml(bannerTitle)}</th></tr>
            <tr>
              <th style="width:5%;">SR.<br>NO</th>
              <th style="width:9%;">DATE</th>
              <th style="width:9%;">TOTAL<br>HOURS<br>RUN</th>
              <th style="width:9%;">TOTAL<br>HOURS<br>ON LOAD</th>
              <th style="width:28%;">PREVENTIVE MAINTENANCE DETAILS</th>
              <th style="width:14%;">REMARKS</th>
              <th style="width:10%;">NEXT<br>SERVICE<br>DUE HOURS</th>
              <th style="width:8%;">DONE<br>BY</th>
              <th style="width:8%;">CHECKED<br>BY</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
      <div class="sign"><div class="line">For ${escHtml(companyName)}<span>Authorized Signatory</span></div></div>
      ${buildStatusBar('Page 1 of 1', 'This is a computer-generated Preventive Maintenance Record.')}
    </div>
  </div>
</body>
</html>`;
};

export const renderPmAirCompressorPdf = async ({
  rows = [],
  compressorLabel = '',
  companyProfile,
  mode = 'save'
}) => {
  try {
    const printPrefs = await promptPrintPrefs({ mode, docType: 'PM Air Compressor' });
    if (!printPrefs) return null;
    const html = applyPrintPrefsToHtml(
      buildPmAirCompressorHtml({ rows, compressorLabel, profileInput: companyProfile }),
      printPrefs
    );
    return await renderHtmlToPdf(html, {
      mode,
      filePrefix: 'PMAC',
      docNo: compressorLabel || 'PM_Air_Compressor',
      partyName: '',
      data: { invoiceNo: compressorLabel || 'PMAC' },
      width: 1123,
      fitPage: false,
      splitOverflowPages: true,
      orientation: 'landscape',
      pageFormat: 'a4',
      printPrefs
    });
  } catch (err) {
    console.error('PM Air Compressor PDF failed:', err);
    alert(`PDF download failed: ${err?.message || err}`);
    return null;
  }
};

export const openPmAirCompressorPrint = ({
  rows = [],
  compressorLabel = '',
  companyProfile
}) => {
  const html = buildPmAirCompressorHtml({ rows, compressorLabel, profileInput: companyProfile });
  const win = window.open('', '_blank');
  if (!win) return;
  win.document.write(html);
  win.document.close();
  win.focus();
  win.print();
};


export const buildUtilityRecordHtml = ({
  rows = [],
  profileInput
}) => {
  const profile = mergeCompanyProfile(profileInput);
  const companyName = profile.companyName || 'UMA MICRON';
  const minRows = Math.max(14, rows.length);

  const bodyRows = Array.from({ length: minRows }, (_, idx) => {
    const r = rows[idx];
    if (!r) {
      return `<tr>${'<td class="c">&nbsp;</td>'.repeat(17)}</tr>`;
    }
    return `<tr>
      <td class="c">${idx + 1}</td>
      <td class="c">${escHtml(r.date ? formatPdfDateDmy(r.date) : '')}</td>
      <td class="c">${escHtml(r.time || '')}</td>
      <td class="c">${escHtml(r.voltage1 ?? '')}</td>
      <td class="c">${escHtml(r.voltage2 ?? '')}</td>
      <td class="c">${escHtml(r.voltage3 ?? '')}</td>
      <td class="c">${escHtml(r.ampere1 ?? '')}</td>
      <td class="c">${escHtml(r.ampere2 ?? '')}</td>
      <td class="c">${escHtml(r.ampere3 ?? '')}</td>
      <td class="c">${escHtml(r.dryerStart || '')}</td>
      <td class="c">${escHtml(r.moistureSeparator || '')}</td>
      <td class="c">${escHtml(r.waterPressure ?? '')}</td>
      <td class="c">${escHtml(r.tankPressure ?? '')}</td>
      <td class="c">${escHtml(r.loadingUnloadingTime ?? '')}</td>
      <td class="c">${escHtml(r.tempCompressor ?? '')}</td>
      <td class="left">${escHtml(r.remarks || '')}</td>
      <td class="c">${escHtml(r.doneBy || '')}</td>
    </tr>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${escHtml(companyName)} - Utility Record</title>
<style>
  :root{--purple:#3D2B7D;--lav-bg:#EFEAF7;--lav-border:#CFC4EA;--green:#2fa84f;--text:#231f20;}
  *{box-sizing:border-box;margin:0;padding:0;font-family:Cambria,Georgia,serif;}
  @page{size:A4 landscape;margin:0;}
  html,body{margin:0;padding:0;background:#fff;color:var(--text);}
  .page{width:297mm;max-width:297mm;min-height:210mm;height:auto;padding:0;margin:0 auto;background:#fff;display:flex;flex-direction:column;box-sizing:border-box;overflow:visible;}
  .sheet{flex:1 1 auto;border:2px solid var(--purple);padding:10px 14px 0;display:flex;flex-direction:column;box-sizing:border-box;min-height:210mm;height:auto;}
  .header{display:flex;justify-content:space-between;align-items:stretch;gap:12px;margin:0 0 6px;padding:0 0 6px;border-bottom:1.5px solid var(--purple);}
  .brand{display:flex;align-items:center;gap:10px;min-width:0;}
  .logo{width:66px;height:66px;flex-shrink:0;}
  .logo img,.logo svg{width:100%;height:100%;object-fit:contain;display:block;}
  .brand-lockup{width:240px;height:56px;flex-shrink:0;display:flex;align-items:center;}
  .brand-lockup img{width:100%;height:100%;object-fit:contain;object-position:left center;display:block;}
  .brand-text h1{margin:0;font-family:Georgia,'Times New Roman',serif;font-size:30px;letter-spacing:.5px;color:var(--purple);line-height:1;text-transform:uppercase;}
  .brand-text .tagline{color:var(--green);font-weight:700;font-size:12.5px;margin-top:2px;line-height:1.15;}
  .tax-invoice-box{background:var(--purple);color:#fff;text-align:center;padding:8px 16px;min-width:210px;min-height:56px;border-radius:6px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;align-items:center;}
  .tax-invoice-box .ti-title{font-size:14px;font-weight:800;letter-spacing:.3px;margin:0;line-height:1.15;}
  .tax-invoice-box .ti-sub{margin-top:5px;background:#fff;color:var(--purple);font-size:10px;font-weight:700;letter-spacing:.4px;padding:2px 10px;border-radius:3px;}
  .sop-strip{display:grid;grid-template-columns:1fr 1fr 1fr;border:1px solid var(--purple);background:var(--lav-bg);margin-bottom:8px;font-size:11px;font-weight:700;color:var(--purple);}
  .sop-strip > div{padding:4px 10px;text-align:center;border-right:1px solid var(--purple);}
  .sop-strip > div:last-child{border-right:none;}
  .table-wrap{flex:1 1 auto;min-height:0;margin-bottom:8px;display:block;}
  table.items{width:100%;border-collapse:collapse;table-layout:fixed;font-size:9.5px;background:#fff;}
  table.items thead th{background:var(--purple);color:#fff;font-weight:700;padding:4px 3px;text-align:center;vertical-align:middle;border:1px solid rgba(255,255,255,.55);line-height:1.15;font-size:9.5px;}
  table.items thead tr.banner th{background:var(--lav-bg);color:var(--purple);border:1px solid var(--purple);font-size:11.5px;font-weight:800;padding:5px 6px;}
  table.items tbody td{border:1px solid var(--lav-border);padding:3px 3px;text-align:center;vertical-align:middle;background:#fff;color:var(--text);height:22px;font-weight:600;font-size:9.5px;line-height:1.15;word-break:break-word;}
  table.items tbody tr:nth-child(even) td{background:#FAF7FF;}
  table.items tbody td.left{text-align:left;}
  table.items tbody td.c{text-align:center;}
  .sign{display:flex;justify-content:flex-end;margin:6px 0 8px;}
  .sign .line{width:220px;text-align:center;border-top:1px solid #333;padding-top:4px;font-size:11.5px;color:var(--purple);font-weight:700;}
  .sign .line span{display:block;font-weight:600;color:var(--text);margin-top:2px;font-size:10.5px;}
  .barfoot{background:var(--purple);color:#fff;margin:auto -14px 0 -14px;padding:6px 14px;display:flex;justify-content:space-between;align-items:center;font-size:11px;flex-shrink:0;}
</style>
</head>
<body>
  <div class="page util-page print-host">
    <div class="sheet">
      <div class="header">
        <div class="brand">${buildPrintBrandHtml(profile, { companyName, tagline: profile.tagline || "Micronization of API's" })}</div>
        <div class="tax-invoice-box">
          <div class="ti-title">UTILITY RECORD</div>
          <div class="ti-sub">LOG REGISTER</div>
        </div>
      </div>
      <div class="sop-strip">
        <div>SOP No: UM/UT/O/031-00</div>
        <div>Format No: UM/UT/F/067-00</div>
        <div>Page No: 1 of 1</div>
      </div>
      <div class="table-wrap">
        <table class="items">
          <thead>
            <tr class="banner"><th colspan="17">UTILITY RECORD</th></tr>
            <tr>
              <th rowspan="2" style="width:3.5%;">Sr.<br>No</th>
              <th rowspan="2" style="width:7%;">DATE</th>
              <th rowspan="2" style="width:5.5%;">TIME</th>
              <th colspan="3" style="width:13.5%;">VOLTAGE</th>
              <th colspan="3" style="width:13.5%;">AMPEAR</th>
              <th rowspan="2" style="width:5.5%;">Dryer<br>Start</th>
              <th rowspan="2" style="width:7.5%;">Moisture<br>Separator<br>Working</th>
              <th rowspan="2" style="width:6.5%;">Water<br>Pressure<br>in kg</th>
              <th rowspan="2" style="width:6.5%;">Tank<br>Pressure<br>in kg</th>
              <th rowspan="2" style="width:7.5%;">Loading /<br>Unloading<br>Time</th>
              <th rowspan="2" style="width:6.5%;">Temp of<br>Compressor<br>°C</th>
              <th rowspan="2" style="width:9.5%;">REMARKS</th>
              <th rowspan="2" style="width:7.5%;">Done BY<br>SIGN</th>
            </tr>
            <tr>
              <th>1</th>
              <th>2</th>
              <th>3</th>
              <th>1</th>
              <th>2</th>
              <th>3</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
      <div class="sign"><div class="line">For ${escHtml(companyName)}<span>Authorized Signatory</span></div></div>
      ${buildStatusBar('Page 1 of 1', 'This is a computer-generated Utility Record.')}
    </div>
  </div>
</body>
</html>`;
};

export const renderUtilityRecordPdf = async ({
  rows = [],
  companyProfile,
  mode = 'save'
}) => {
  try {
    const printPrefs = await promptPrintPrefs({ mode, docType: 'Utility Record' });
    if (!printPrefs) return null;
    const html = applyPrintPrefsToHtml(
      buildUtilityRecordHtml({ rows, profileInput: companyProfile }),
      printPrefs
    );
    return await renderHtmlToPdf(html, {
      mode,
      filePrefix: 'UTIL',
      docNo: 'Utility_Records',
      partyName: '',
      data: { invoiceNo: 'Utility_Records' },
      width: 1123,
      fitPage: false,
      splitOverflowPages: true,
      orientation: 'landscape',
      pageFormat: 'a4',
      printPrefs
    });
  } catch (err) {
    console.error('Utility Record PDF failed:', err);
    alert(`PDF download failed: ${err?.message || err}`);
    return null;
  }
};

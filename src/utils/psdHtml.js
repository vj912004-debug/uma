import { mergeCompanyProfile } from './companyProfile';
import { formatPdfDateDmy, partyAddressHtml, splitPartyAddressLines } from './taxInvoiceLayout';
import { normalizePsdReport, TD_COLUMNS, TD_PARAMETERS } from './psdReports';
import {
  buildPrintBrandHtml,
  buildStatusBar,
  escHtml,
  fillPrintPartyFields,
  loadUmaAppData,
  PRINT_FOOTER_MESSAGES,
  renderHtmlToPdf
} from './printTheme';

const reportsOf = (data) => {
  const source = data.reports?.length
    ? data.reports
    : [{
      batchNo: data.batchNo || '',
      method: data.method || '',
      requirement: data.requirement || '',
      result: data.result || '',
      fileName: data.fileName || '',
      tdAnalysis: data.tdAnalysis
    }];
  return source.map(normalizePsdReport);
};

const metaRow = (label, value) => `
  <div class="frow">
    <span class="flabel">${label}</span>
    <span class="fcolon">:</span>
    <span class="fval">${escHtml(value || '—')}</span>
  </div>`;

const reportBlocks = (reports) => reports.map((report, index) => {
  const tdRows = TD_PARAMETERS.map((row) => `
    <tr>
      <td class="left">${escHtml(row.label)}</td>
      ${TD_COLUMNS.map((col) => `<td class="center">${escHtml(report.tdAnalysis?.[row.key]?.[col.key] || '')}</td>`).join('')}
    </tr>`).join('');

  return `
    <div class="report-block">
      <div class="report-title">Report ${index + 1} — Batch ${escHtml(report.batchNo || '—')}</div>
      <table class="items">
        <thead>
          <tr>
            <th>Batch No</th>
            <th>Method</th>
            <th>PSD Requirement</th>
            <th>PSD Result</th>
            <th>File</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="center">${escHtml(report.batchNo || '')}</td>
            <td class="center">${escHtml(report.method || '')}</td>
            <td class="left">${escHtml(report.requirement || '')}</td>
            <td class="left">${escHtml(report.result || '')}</td>
            <td class="left">${escHtml(report.fileName || '')}</td>
          </tr>
        </tbody>
      </table>
      <div class="report-title td-title">TD Analysis Details</div>
      <table class="items td-table">
        <thead>
          <tr>
            <th>Parameter</th>
            ${TD_COLUMNS.map((col) => `<th>${escHtml(col.label)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>${tdRows}</tbody>
      </table>
    </div>`;
}).join('');

export const buildPsdHtml = (raw, profileInput, appDataInput) => {
  const appData = appDataInput || raw?.appData || loadUmaAppData();
  const data = fillPrintPartyFields(raw, appData);
  const profile = mergeCompanyProfile(profileInput || data.companyProfile);
  const reports = reportsOf(data);
  const address = partyAddressHtml(splitPartyAddressLines(data.billAddress || data.address || ''));
  const companyWebsite = String(profile.website || '').replace(/^https?:\/\//i, '');
  const notes = String(data.notes || '').trim();

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>UMA MICRON - PSD &amp; TD Report</title>
<style>
  :root{
    --purple:#3D2B7D;
    --purple-dark:#3D2B7D;
    --lav-bg:#EFEAF7;
    --lav-border:#CFC4EA;
    --green:#2fa84f;
    --text:#231f20;
  }
  *{box-sizing:border-box;margin:0;padding:0;font-family:Cambria,Georgia,serif;}
  html,body{margin:0;padding:0;background:#fff;color:var(--text);}
  .page{
    width:794px;min-height:1123px;padding:0;margin:0;background:#fff;
    display:flex;flex-direction:column;box-sizing:border-box;
  }
  .sheet{
    flex:1;border:2px solid var(--purple);padding:4px 10px 0;
    display:flex;flex-direction:column;box-sizing:border-box;min-height:0;
  }
  .header{
    display:flex;justify-content:space-between;align-items:stretch;gap:14px;
    margin:0 0 4px;padding:0 0 4px;border-bottom:1.5px solid var(--purple);
  }
  .brand{display:flex;align-items:center;gap:10px;min-width:0;}
  .logo{width:64px;height:64px;flex-shrink:0;}
  .logo img,.logo svg{width:100%;height:100%;object-fit:contain;display:block;}
  .brand-lockup{width:280px;height:70px;flex-shrink:0;display:flex;align-items:center;}
  .brand-lockup img{width:100%;height:100%;object-fit:contain;object-position:left center;display:block;}
  .brand-text h1{
    margin:0;font-family:Georgia,'Times New Roman',serif;font-size:30px;
    letter-spacing:.5px;color:var(--purple);line-height:1;text-transform:uppercase;
  }
  .brand-text .tagline{color:var(--green);font-weight:700;font-size:13px;margin-top:2px;}
  .tax-invoice-box{
    background:var(--purple);color:#fff;text-align:center;padding:6px 14px;
    min-width:200px;min-height:64px;border-radius:6px;box-sizing:border-box;
    display:flex;flex-direction:column;justify-content:center;align-items:center;
  }
  .tax-invoice-box .ti-title{
    font-size:20px;font-weight:800;letter-spacing:.4px;margin:0;line-height:1.05;white-space:nowrap;
  }
  .tax-invoice-box .ti-sub{
    margin-top:4px;background:#fff;color:var(--purple);font-size:11px;font-weight:800;
    letter-spacing:.3px;padding:2px 8px;border-radius:3px;
  }
  .info-row{
    display:flex;justify-content:space-between;gap:16px;
    padding:6px 0 8px;border-bottom:1px solid var(--lav-border);margin-bottom:8px;
    font-size:12px;line-height:1.35;
  }
  .info-row .address-col{flex:1;min-width:0;}
  .info-row .contact-col{flex:0 0 240px;text-align:right;}
  .info-row strong{color:var(--purple);}
  .parties{display:flex;align-items:stretch;gap:10px;margin-bottom:10px;}
  .party{flex:1;border:1px solid var(--lav-border);display:flex;flex-direction:column;}
  .party-head{
    background:var(--lav-bg);color:var(--purple);font-weight:800;font-size:12px;
    letter-spacing:.4px;padding:7px 12px;border-bottom:1px solid var(--lav-border);
  }
  .party-body{padding:10px 12px;font-size:12px;line-height:1.45;flex:1;}
  .party-body .cname{color:var(--purple);font-weight:800;font-size:14px;margin:0 0 4px;}
  .party-body .addr{margin:0 0 8px;}
  .party-body .frow{
    display:grid;grid-template-columns:8.2em 8px minmax(0,1fr);
    column-gap:8px;align-items:baseline;margin:0 0 4px;
  }
  .party-body .flabel{font-weight:700;white-space:nowrap;}
  .party-body .fcolon{font-weight:700;}
  .party-body .fval{min-width:0;font-weight:600;overflow-wrap:anywhere;}
  .report-block{margin:0 0 10px;}
  .report-title{
    color:var(--purple);font-weight:800;font-size:13px;margin:0 0 4px;
  }
  .td-title{margin-top:6px;}
  table.items{width:100%;border-collapse:collapse;table-layout:fixed;font-size:11px;background:#fff;}
  table.items thead th{
    background:var(--purple);color:#fff;font-weight:700;padding:6px 3px;
    text-align:center;vertical-align:middle;border:1px solid rgba(255,255,255,.55);
    line-height:1.15;font-size:11px;
  }
  table.items tbody td{
    border:1px solid var(--lav-border);padding:4px 3px;vertical-align:middle;
  }
  table.items tbody td.left{text-align:left;padding-left:6px;overflow-wrap:anywhere;}
  table.items tbody td.center{text-align:center;}
  table.items tbody tr:nth-child(even) td{background:#EFEAF7;}
  .notes{
    border:1px solid var(--lav-border);margin:0 0 8px;font-size:12px;
  }
  .notes .party-head{border-bottom:1px solid var(--lav-border);}
  .notes p{margin:0;padding:8px 12px;line-height:1.4;}
  .barfoot{
    background:var(--purple);color:#fff;margin:auto -10px 0 -10px;padding:7px 14px;
    display:flex;justify-content:space-between;align-items:center;gap:8px;
    font-size:12px;flex-shrink:0;
  }
</style>
</head>
<body>
  <div class="page psd-page pdf-page print-host">
    <div class="sheet">
      <div class="header">
        <div class="brand">
          ${buildPrintBrandHtml(profile, {
            companyName: profile.companyName || 'UMA MICRON',
            tagline: profile.tagline || "Micronization of API's"
          })}
        </div>
        <div class="tax-invoice-box">
          <div class="ti-title">PSD &amp; TD REPORT</div>
          <div class="ti-sub">${escHtml(data.psdNo || '')}</div>
        </div>
      </div>

      <div class="info-row">
        <div class="address-col">
          <strong>${escHtml(profile.companyName || 'UMA MICRON')}</strong><br>
          ${escHtml([profile.addressLine1, profile.addressLine2, profile.city, profile.state, profile.pincode].filter(Boolean).join(', '))}
        </div>
        <div class="contact-col">
          ${profile.phone ? `<div>Tel: ${escHtml(profile.phone)}</div>` : ''}
          ${profile.email ? `<div>Email: ${escHtml(profile.email)}</div>` : ''}
          ${companyWebsite ? `<div>${escHtml(companyWebsite)}</div>` : ''}
          ${profile.gstNumber ? `<div><strong>GSTIN:</strong> ${escHtml(profile.gstNumber)}</div>` : ''}
        </div>
      </div>

      <div class="parties">
        <div class="party">
          <div class="party-head">CUSTOMER</div>
          <div class="party-body">
            <div class="cname">${escHtml(data.partyName || '')}</div>
            <div class="addr">${address}</div>
            ${(data.gstinBill || data.gstin) ? metaRow('GSTIN', data.gstinBill || data.gstin) : ''}
          </div>
        </div>
        <div class="party">
          <div class="party-head">DOCUMENT DETAILS</div>
          <div class="party-body">
            ${metaRow('PSD No', data.psdNo || '')}
            ${metaRow('Date', formatPdfDateDmy(data.date) || data.date || '')}
            ${metaRow('Product', data.productName || '')}
            ${metaRow('Reports', String(reports.length))}
          </div>
        </div>
      </div>

      ${reportBlocks(reports)}

      ${notes ? `<div class="notes"><div class="party-head">NOTES</div><p>${escHtml(notes)}</p></div>` : ''}

      ${buildStatusBar('Page 1 of 1', PRINT_FOOTER_MESSAGES.PSD)}
    </div>
  </div>
</body>
</html>`;
};

export const renderPsdPdf = async (data, { mode = 'save', printPrefs, output } = {}) => {
  const appData = data.appData || loadUmaAppData();
  const html = buildPsdHtml(data, data.companyProfile, appData);
  return renderHtmlToPdf(html, {
    mode,
    filePrefix: 'PSD',
    docNo: data.psdNo || 'N/A',
    partyName: data.partyName || '',
    data,
    width: 794,
    fitPage: true,
    splitOverflowPages: true,
    printPrefs,
    output
  });
};

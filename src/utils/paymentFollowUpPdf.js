import { mergeCompanyProfile } from './companyProfile';
import { formatPdfDateDmy } from './taxInvoiceLayout';
import {
  escHtml,
  buildPrintBrandHtml,
  renderHtmlToPdf,
  buildStatusBar,
  PRINT_FOOTER_MESSAGES
} from './printTheme';
import { applyPrintPrefsToHtml } from './printPrefs';
import { money } from './paymentFollowUpData';

export const buildPaymentFollowUpStatementHtml = ({
  customer,
  invoices,
  asOnDate,
  profileInput
}) => {
  const profile = mergeCompanyProfile(profileInput);
  const list = invoices || [];
  const asOn = formatPdfDateDmy(asOnDate) || asOnDate || '';
  const companyName = profile.companyName || 'UMA MICRON';

  const rows = list.map((inv, i) => `
    <tr>
      <td class="c">${i + 1}</td>
      <td class="left">${escHtml(inv.invoiceNo)}</td>
      <td class="c">${escHtml(formatPdfDateDmy(inv.invoiceDate) || '')}</td>
      <td class="num">${money(inv.invoiceAmount)}</td>
      <td class="num">${money(inv.paidAmount)}</td>
      <td class="num"><strong>${money(inv.outstanding)}</strong></td>
      <td class="c">${inv.ageDays ?? ''}</td>
    </tr>`).join('');

  const totalOutstanding = list.reduce((s, i) => s + (parseFloat(i.outstanding) || 0), 0);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>UMA MICRON - Payment Follow-Up Statement</title>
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
  @page{size:A4 portrait;margin:0;}
  html,body{margin:0;padding:0;background:#fff;color:var(--text);}
  .page{
    width:210mm;max-width:210mm;min-height:0;height:auto;padding:0;margin:0 auto;background:#fff;
    display:flex;flex-direction:column;box-sizing:border-box;overflow:visible;
  }
  .sheet{
    flex:0 0 auto;border:2px solid var(--purple);padding:10px 16px 0;
    display:flex;flex-direction:column;box-sizing:border-box;min-height:0;height:auto;
  }

  .header{
    display:flex;justify-content:space-between;align-items:stretch;gap:12px;
    margin:0 0 4px;padding:0 0 4px;
    border-bottom:1.5px solid var(--purple);
  }
  .brand{display:flex;align-items:center;gap:10px;min-width:0;}
  .logo{width:72px;height:72px;flex-shrink:0;}
  .logo img,.logo svg{width:100%;height:100%;object-fit:contain;display:block;}
  .brand-lockup{width:250px;height:60px;flex-shrink:0;display:flex;align-items:center;}
  .brand-lockup img{width:100%;height:100%;object-fit:contain;object-position:left center;display:block;}
  .brand-text h1{
    margin:0;font-family:Georgia,'Times New Roman',serif;font-size:34px;
    letter-spacing:.5px;color:var(--purple);line-height:1;text-transform:uppercase;
  }
  .brand-text .tagline{
    color:var(--green);font-weight:700;font-size:14px;margin-top:2px;line-height:1.15;
  }
  .tax-invoice-box{
    background:var(--purple);color:#fff;text-align:center;padding:10px 14px;
    min-width:168px;min-height:60px;border-radius:6px;box-sizing:border-box;
    display:flex;flex-direction:column;justify-content:center;align-items:center;
  }
  .tax-invoice-box .ti-title{
    font-size:14px;font-weight:800;letter-spacing:.2px;margin:0;line-height:1.15;white-space:nowrap;
  }
  .tax-invoice-box .ti-sub{
    margin-top:6px;background:#fff;color:var(--purple);font-size:11px;font-weight:700;
    letter-spacing:.4px;padding:3px 10px;border-radius:3px;
  }

  .parties{display:flex;align-items:stretch;gap:12px;margin-bottom:12px;}
  .party{flex:1;border:1px solid var(--lav-border);display:flex;flex-direction:column;}
  .party-head{
    background:var(--lav-bg);color:var(--purple);font-weight:800;font-size:13px;
    letter-spacing:.4px;padding:8px 14px;border-bottom:1px solid var(--lav-border);
  }
  .party-body{
    padding:12px 14px;font-size:13px;line-height:1.45;flex:1;
  }
  .party-body .cname{color:var(--purple);font-weight:800;font-size:16px;margin:0 0 4px;}
  .party-body .addr{margin:0 0 8px;white-space:normal;}
  .party-body .frow{
    display:grid;grid-template-columns:7.4em 8px minmax(0,1fr);
    column-gap:8px;align-items:baseline;margin:0 0 4px;padding:0;
  }
  .party-body .frow:last-child{margin-bottom:0;}
  .party-body .flabel{
    font-weight:700;color:var(--text);white-space:nowrap;
  }
  .party-body .fcolon{font-weight:700;text-align:left;}
  .party-body .fval{
    min-width:0;white-space:nowrap;overflow:visible;font-weight:600;text-align:left;
  }

  .table-wrap{flex:0 0 auto;min-height:0;margin-bottom:10px;display:block;}
  table.items{
    width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px;background:#fff;
    flex:0 0 auto;height:auto;
  }
  table.items thead th{
    background:var(--purple);color:#fff;font-weight:700;padding:7px 6px;
    text-align:center;vertical-align:middle;border:1px solid rgba(255,255,255,.55);
    line-height:1.2;font-size:12px;
  }
  table.items tbody td{
    border:1px solid var(--lav-border);padding:4px 6px;text-align:center;
    vertical-align:middle;background:#fff;color:var(--text);
    height:26px;min-height:26px;font-weight:600;font-size:12px;line-height:1.2;
  }
  table.items tbody td.left{text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  table.items tbody td.num{text-align:right;}
  table.items tbody td.c{text-align:center;}
  table.items tbody tr.filler-row{height:26px;}
  table.items tbody tr.filler-row td{height:26px;min-height:26px;padding:4px 6px;}
  table.items tfoot td{
    border:1px solid var(--purple);background:var(--lav-bg);font-weight:800;
    padding:6px;color:var(--purple-dark);height:28px;font-size:12px;
  }
  table.items tfoot td.num{text-align:right;}
  table.items tfoot td.c{text-align:center;}

  .note{margin:0 0 14px;font-size:13px;color:var(--text);line-height:1.5;}
  .sign{display:flex;justify-content:flex-end;margin:8px 0 14px;}
  .sign .line{
    width:240px;text-align:center;border-top:1px solid #333;padding-top:6px;
    font-size:13px;color:var(--purple);font-weight:700;
  }
  .sign .line span{display:block;font-weight:600;color:var(--text);margin-top:2px;}

  .barfoot{
    background:var(--purple);color:#fff;margin:0 -16px 0 -16px;padding:8px 16px;
    display:flex;justify-content:space-between;align-items:center;
    font-size:12px;flex-shrink:0;
  }

  table.items tbody tr:nth-child(even):not(.filler-row) td{background:#EFEAF7;}
</style>
</head>
<body>
  <div class="page pfu-page print-host">
    <div class="sheet">
      <div class="header">
        <div class="brand">
          ${buildPrintBrandHtml(profile, {
            companyName,
            tagline: profile.tagline || "Micronization of API's"
          })}
        </div>
        <div class="tax-invoice-box">
          <div class="ti-title">PAYMENT FOLLOW-UP</div>
          <div class="ti-sub">STATEMENT</div>
        </div>
      </div>

      <div class="parties">
        <div class="party">
          <div class="party-head">CUSTOMER</div>
          <div class="party-body">
            <div class="cname">${escHtml(customer?.partyName || '')}</div>
            <div class="addr">${escHtml(customer?.address || '')}</div>
            ${customer?.gstin ? `<div class="frow"><span class="flabel">GSTIN</span><span class="fcolon">:</span><span class="fval">${escHtml(customer.gstin)}</span></div>` : ''}
          </div>
        </div>
        <div class="party">
          <div class="party-head">STATEMENT DETAILS</div>
          <div class="party-body">
            <div class="frow"><span class="flabel">As On</span><span class="fcolon">:</span><span class="fval">${escHtml(asOn)}</span></div>
            <div class="frow"><span class="flabel">Phone</span><span class="fcolon">:</span><span class="fval">${escHtml(customer?.phone || '—')}</span></div>
            <div class="frow"><span class="flabel">Email</span><span class="fcolon">:</span><span class="fval">${escHtml(customer?.email || '—')}</span></div>
            <div class="frow"><span class="flabel">Invoices</span><span class="fcolon">:</span><span class="fval">${list.length}</span></div>
            <div class="frow"><span class="flabel">Outstanding</span><span class="fcolon">:</span><span class="fval">₹ ${money(totalOutstanding)}</span></div>
          </div>
        </div>
      </div>

      <div class="table-wrap">
        <table class="items">
          <thead>
            <tr>
              <th style="width:7%">No.</th>
              <th style="width:21%">Invoice No.</th>
              <th style="width:13%">Date</th>
              <th style="width:15%">Amount</th>
              <th style="width:14%">Paid</th>
              <th style="width:18%">Outstanding</th>
              <th style="width:12%">Days</th>
            </tr>
          </thead>
          <tbody>
            ${rows || `<tr><td colspan="7" class="c">No outstanding invoices</td></tr>`}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="5" class="num">GRAND TOTAL OUTSTANDING</td>
              <td class="num">₹ ${money(totalOutstanding)}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>

      <p class="note">
        Kindly arrange payment of the outstanding amount at the earliest. For any discrepancy,
        please contact us within 7 days of receipt of this statement.
      </p>

      <div class="sign">
        <div class="line">For ${escHtml(companyName)}<span>Authorized Signatory</span></div>
      </div>

      ${buildStatusBar('Page 1 of 1', PRINT_FOOTER_MESSAGES.PFU)}
    </div>
  </div>
</body>
</html>`;
};

export const renderPaymentFollowUpStatementPdf = async ({
  customer,
  invoices,
  asOnDate,
  companyProfile,
  mode = 'save',
  printPrefs,
  output
}) => {
  const html = applyPrintPrefsToHtml(
    buildPaymentFollowUpStatementHtml({
      customer,
      invoices,
      asOnDate,
      profileInput: companyProfile
    }),
    printPrefs
  );
  return renderHtmlToPdf(html, {
    mode,
    output,
    filePrefix: 'PFU',
    docNo: customer?.partyName || 'Statement',
    partyName: customer?.partyName || customer?.name || '',
    data: { partyName: customer?.partyName || customer?.name || '', invoiceNo: '01' },
    width: 794,
    fitPage: false,
    splitOverflowPages: true,
    pageFormat: 'a4',
    printPrefs
  });
};

export const buildPaymentFollowUpTableHtml = ({
  title = 'PAYMENT FOLLOW-UP',
  badge = 'SUMMARY REPORT',
  asOnDate,
  summaryCards = [],
  columns = [],
  rows = [],
  totalRow = null,
  profileInput
}) => {
  const profile = mergeCompanyProfile(profileInput);
  const companyName = profile.companyName || 'UMA MICRON';
  const asOn = formatPdfDateDmy(asOnDate) || asOnDate || '';

  const kpiHtml = summaryCards.length
    ? `<div style="display:grid;grid-template-columns:repeat(${Math.min(4, summaryCards.length)},minmax(0,1fr));gap:8px;margin-bottom:10px;">
        ${summaryCards.map((c) => `
          <div style="border:1px solid var(--lav-border);border-radius:5px;overflow:hidden;background:#fff;">
            <div style="background:var(--lav-bg);color:var(--purple);font-size:10.5px;font-weight:800;padding:4px 8px;text-align:center;border-bottom:1px solid var(--lav-border);">${escHtml(c.label)}</div>
            <div style="padding:6px 8px;font-size:13px;font-weight:800;text-align:center;color:${escHtml(c.color || 'var(--purple)')};">${escHtml(c.value)}</div>
          </div>`).join('')}
      </div>`
    : '';

  const headHtml = columns.map((col) =>
    `<th style="${col.width ? `width:${col.width};` : ''}">${escHtml(col.label)}</th>`
  ).join('');

  const bodyHtml = rows.length
    ? rows.map((r, idx) => `
        <tr>
          <td class="c">${idx + 1}</td>
          ${columns.slice(1).map((col) => {
            const cls = col.align === 'right' ? 'num' : col.align === 'left' ? 'left' : 'c';
            return `<td class="${cls}">${escHtml(r[col.key] ?? '')}</td>`;
          }).join('')}
        </tr>`).join('')
    : `<tr><td colspan="${columns.length}" class="c" style="padding:14px;">No records found.</td></tr>`;

  const footHtml = totalRow
    ? `<tfoot><tr>${columns.map((col) => {
        const cls = col.align === 'right' ? 'num' : col.align === 'left' ? 'left' : 'c';
        return `<td class="${cls}">${escHtml(totalRow[col.key] ?? '')}</td>`;
      }).join('')}</tr></tfoot>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${escHtml(companyName)} - ${escHtml(title)}</title>
<style>
  :root{--purple:#3D2B7D;--purple-dark:#3D2B7D;--lav-bg:#EFEAF7;--lav-border:#CFC4EA;--green:#2fa84f;--text:#231f20;}
  *{box-sizing:border-box;margin:0;padding:0;font-family:Cambria,Georgia,serif;}
  @page{size:A4 portrait;margin:0;}
  html,body{margin:0;padding:0;background:#fff;color:var(--text);}
  .page{width:210mm;max-width:210mm;min-height:0;height:auto;padding:0;margin:0 auto;background:#fff;display:flex;flex-direction:column;box-sizing:border-box;overflow:visible;}
  .sheet{flex:0 0 auto;border:2px solid var(--purple);padding:10px 16px 0;display:flex;flex-direction:column;box-sizing:border-box;min-height:0;height:auto;}
  .header{display:flex;justify-content:space-between;align-items:stretch;gap:12px;margin:0 0 8px;padding:0 0 6px;border-bottom:1.5px solid var(--purple);}
  .brand{display:flex;align-items:center;gap:10px;min-width:0;}
  .logo{width:72px;height:72px;flex-shrink:0;}
  .logo img,.logo svg{width:100%;height:100%;object-fit:contain;display:block;}
  .brand-lockup{width:250px;height:60px;flex-shrink:0;display:flex;align-items:center;}
  .brand-lockup img{width:100%;height:100%;object-fit:contain;object-position:left center;display:block;}
  .brand-text h1{margin:0;font-family:Georgia,'Times New Roman',serif;font-size:32px;letter-spacing:.5px;color:var(--purple);line-height:1;text-transform:uppercase;}
  .brand-text .tagline{color:var(--green);font-weight:700;font-size:13px;margin-top:2px;line-height:1.15;}
  .tax-invoice-box{background:var(--purple);color:#fff;text-align:center;padding:10px 14px;min-width:176px;min-height:60px;border-radius:6px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;align-items:center;}
  .tax-invoice-box .ti-title{font-size:13.5px;font-weight:800;letter-spacing:.2px;margin:0;line-height:1.15;white-space:nowrap;}
  .tax-invoice-box .ti-sub{margin-top:5px;background:#fff;color:var(--purple);font-size:10.5px;font-weight:700;letter-spacing:.4px;padding:2px 10px;border-radius:3px;}
  .meta-strip{display:flex;justify-content:space-between;align-items:center;background:var(--lav-bg);border:1px solid var(--lav-border);padding:6px 12px;margin-bottom:10px;font-size:11.5px;font-weight:700;color:var(--purple);}
  .table-wrap{flex:0 0 auto;min-height:0;margin-bottom:10px;display:block;}
  table.items{width:100%;border-collapse:collapse;table-layout:fixed;font-size:11px;background:#fff;}
  table.items thead th{background:var(--purple);color:#fff;font-weight:700;padding:6px 5px;text-align:center;vertical-align:middle;border:1px solid rgba(255,255,255,.55);line-height:1.2;font-size:11px;}
  table.items tbody td{border:1px solid var(--lav-border);padding:4px 5px;text-align:center;vertical-align:middle;background:#fff;color:var(--text);height:24px;font-weight:600;font-size:11px;line-height:1.2;}
  table.items tbody tr:nth-child(even) td{background:#EFEAF7;}
  table.items tbody td.left{text-align:left;word-break:break-word;}
  table.items tbody td.num{text-align:right;white-space:nowrap;}
  table.items tbody td.c{text-align:center;}
  table.items tfoot td{border:1px solid var(--purple);background:var(--lav-bg);font-weight:800;padding:6px 5px;color:var(--purple-dark);height:26px;font-size:11.5px;}
  table.items tfoot td.num{text-align:right;white-space:nowrap;}
  .sign{display:flex;justify-content:flex-end;margin:8px 0 12px;}
  .sign .line{width:220px;text-align:center;border-top:1px solid #333;padding-top:5px;font-size:12px;color:var(--purple);font-weight:700;}
  .sign .line span{display:block;font-weight:600;color:var(--text);margin-top:2px;font-size:11px;}
  .barfoot{background:var(--purple);color:#fff;margin:0 -16px 0 -16px;padding:7px 16px;display:flex;justify-content:space-between;align-items:center;font-size:11.5px;flex-shrink:0;}
</style>
</head>
<body>
  <div class="page pfu-page print-host">
    <div class="sheet">
      <div class="header">
        <div class="brand">${buildPrintBrandHtml(profile, { companyName, tagline: profile.tagline || "Micronization of API's" })}</div>
        <div class="tax-invoice-box">
          <div class="ti-title">${escHtml(title)}</div>
          <div class="ti-sub">${escHtml(badge)}</div>
        </div>
      </div>
      <div class="meta-strip">
        <span>Report: ${escHtml(title)}</span>
        <span>As On: ${escHtml(asOn || '—')}</span>
        <span>Total Records: ${rows.length}</span>
      </div>
      ${kpiHtml}
      <div class="table-wrap">
        <table class="items">
          <thead><tr>${headHtml}</tr></thead>
          <tbody>${bodyHtml}</tbody>
          ${footHtml}
        </table>
      </div>
      <div class="sign"><div class="line">For ${escHtml(companyName)}<span>Authorized Signatory</span></div></div>
      ${buildStatusBar('Page 1 of 1', PRINT_FOOTER_MESSAGES.PFU)}
    </div>
  </div>
</body>
</html>`;
};

export const renderPaymentFollowUpTablePdf = async ({
  title,
  badge = 'SUMMARY REPORT',
  asOnDate,
  summaryCards = [],
  columns = [],
  rows = [],
  totalRow = null,
  filePrefix = 'PFU',
  docNo = 'Report',
  companyProfile,
  mode = 'save',
  printPrefs
}) => {
  const html = applyPrintPrefsToHtml(
    buildPaymentFollowUpTableHtml({
      title,
      badge,
      asOnDate,
      summaryCards,
      columns,
      rows,
      totalRow,
      profileInput: companyProfile
    }),
    printPrefs
  );
  return renderHtmlToPdf(html, {
    mode,
    filePrefix,
    docNo,
    partyName: '',
    data: { invoiceNo: docNo },
    width: 794,
    fitPage: false,
    splitOverflowPages: true,
    pageFormat: 'a4',
    printPrefs
  });
};


export const renderPaymentFollowUpMultiStatementPdf = async ({
  customers = [],
  asOnDate,
  companyProfile,
  mode = 'save',
  printPrefs,
  docNo = 'Payment_Follow_Up'
}) => {
  const list = (customers || []).filter(Boolean);
  if (list.length <= 1) {
    const single = list[0] || { partyName: 'Statement', invoices: [] };
    return renderPaymentFollowUpStatementPdf({
      customer: single,
      invoices: single.invoices || [],
      asOnDate,
      companyProfile,
      mode,
      printPrefs
    });
  }
  const firstHtml = buildPaymentFollowUpStatementHtml({
    customer: list[0],
    invoices: list[0].invoices || [],
    asOnDate,
    profileInput: companyProfile
  });
  const headMatch = firstHtml.match(/<head>[\s\S]*?<\/head>/i);
  const headHtml = headMatch ? headMatch[0] : '<head><meta charset="UTF-8"></head>';
  const pagesHtml = list.map((c, idx) => {
    const h = buildPaymentFollowUpStatementHtml({
      customer: c,
      invoices: c.invoices || [],
      asOnDate,
      profileInput: companyProfile
    });
    const bodyMatch = h.match(/<body>([\s\S]*?)<\/body>/i);
    let body = bodyMatch ? bodyMatch[1] : '';
    body = body.replace('Page 1 of 1', `Page ${idx + 1} of ${list.length}`);
    return body;
  }).join('\n');
  const combinedHtml = applyPrintPrefsToHtml(
    `<!DOCTYPE html><html lang="en">${headHtml}<body>${pagesHtml}</body></html>`,
    printPrefs
  );
  return renderHtmlToPdf(combinedHtml, {
    mode,
    filePrefix: 'PFU',
    docNo,
    partyName: '',
    data: { invoiceNo: docNo },
    width: 794,
    fitPage: false,
    splitOverflowPages: true,
    pageFormat: 'a4',
    printPrefs
  });
};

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
import { formatMoney } from './numberFormat';

const money = (v) => formatMoney(Math.abs(parseFloat(v) || 0), { grouped: true });

const fmtBal = (val) => {
  const n = parseFloat(val) || 0;
  if (Math.abs(n) < 0.01) return '0.00';
  return `${money(n)} ${n >= 0 ? 'Cr' : 'Dr'}`;
};

export const buildSupplierLedgerHtml = ({
  supplier,
  fyLabel,
  fromDate,
  toDate,
  txTypeLabel,
  ledger,
  txSummary,
  ageing,
  profileInput
}) => {
  const profile = mergeCompanyProfile(profileInput);
  const companyName = profile.companyName || 'UMA MICRON';
  const fromDmy = formatPdfDateDmy(fromDate) || fromDate || '';
  const toDmy = formatPdfDateDmy(toDate) || toDate || '';
  const entries = ledger?.entries || [];

  const rowsHtml = entries.map((row, idx) => `
    <tr>
      <td class="c">${idx + 1}</td>
      <td class="c" style="white-space:nowrap;">${escHtml(formatPdfDateDmy(row.date) || '—')}</td>
      <td class="left" style="color:var(--purple);font-weight:700;">${escHtml(row.docNo || '—')}</td>
      <td class="left">${escHtml(row.particulars || '')}</td>
      <td class="c">${escHtml(row.docType || '')}</td>
      <td class="num">${row.debit > 0 ? money(row.debit) : '—'}</td>
      <td class="num">${row.credit > 0 ? money(row.credit) : '—'}</td>
      <td class="num"><strong>${escHtml(fmtBal(row.balance))}</strong></td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${escHtml(companyName)} - Supplier Ledger</title>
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
    width:210mm;max-width:210mm;min-height:297mm;height:auto;padding:0;margin:0 auto;background:#fff;
    display:flex;flex-direction:column;box-sizing:border-box;overflow:visible;
  }
  .sheet{
    flex:1 1 auto;border:2px solid var(--purple);padding:10px 16px 0;
    display:flex;flex-direction:column;box-sizing:border-box;min-height:297mm;height:auto;
  }

  .header{
    display:flex;justify-content:space-between;align-items:stretch;gap:12px;
    margin:0 0 8px;padding:0 0 6px;
    border-bottom:1.5px solid var(--purple);
  }
  .brand{display:flex;align-items:center;gap:10px;min-width:0;}
  .logo{width:72px;height:72px;flex-shrink:0;}
  .logo img,.logo svg{width:100%;height:100%;object-fit:contain;display:block;}
  .brand-lockup{width:250px;height:60px;flex-shrink:0;display:flex;align-items:center;}
  .brand-lockup img{width:100%;height:100%;object-fit:contain;object-position:left center;display:block;}
  .brand-text h1{
    margin:0;font-family:Georgia,'Times New Roman',serif;font-size:32px;
    letter-spacing:.5px;color:var(--purple);line-height:1;text-transform:uppercase;
  }
  .brand-text .tagline{color:var(--green);font-weight:700;font-size:13px;margin-top:2px;line-height:1.15;}
  .tax-invoice-box{
    background:var(--purple);color:#fff;text-align:center;padding:10px 16px;
    min-width:176px;min-height:60px;border-radius:6px;box-sizing:border-box;
    display:flex;flex-direction:column;justify-content:center;align-items:center;
  }
  .tax-invoice-box .ti-title{font-size:15px;font-weight:800;letter-spacing:.3px;margin:0;line-height:1.15;white-space:nowrap;}
  .tax-invoice-box .ti-sub{
    margin-top:5px;background:#fff;color:var(--purple);font-size:10.5px;font-weight:700;
    letter-spacing:.4px;padding:2px 10px;border-radius:3px;
  }

  .parties{display:flex;align-items:stretch;gap:10px;margin-bottom:10px;}
  .party{flex:1;border:1px solid var(--lav-border);display:flex;flex-direction:column;}
  .party-head{
    background:var(--lav-bg);color:var(--purple);font-weight:800;font-size:11.5px;
    letter-spacing:.4px;padding:6px 12px;border-bottom:1px solid var(--lav-border);
  }
  .party-body{padding:8px 12px;font-size:11.5px;line-height:1.4;flex:1;}
  .party-body .frow{
    display:grid;grid-template-columns:7.8em 8px minmax(0,1fr);
    column-gap:6px;align-items:baseline;margin:0 0 3px;
  }
  .party-body .frow:last-child{margin-bottom:0;}
  .party-body .flabel{font-weight:700;color:var(--text);white-space:nowrap;}
  .party-body .fcolon{font-weight:700;text-align:left;}
  .party-body .fval{min-width:0;font-weight:600;text-align:left;}

  .kpi-row{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-bottom:10px;}
  .kpi-box{border:1px solid var(--lav-border);border-radius:5px;overflow:hidden;background:#fff;}
  .kpi-head{padding:5px 8px;font-size:11px;font-weight:800;text-align:center;border-bottom:1px solid var(--lav-border);}
  .kpi-head.purple{background:var(--purple);color:#fff;}
  .kpi-head.green{background:#e7f6ec;color:#15803d;}
  .kpi-head.red{background:#fdecec;color:#b91c1c;}
  .kpi-head.blue{background:var(--purple);color:#fff;}
  .kpi-val{padding:7px 8px;font-size:13.5px;font-weight:800;text-align:center;color:var(--purple);}
  .kpi-val.green{color:#15803d;}
  .kpi-val.red{color:#b91c1c;}

  .table-wrap{flex:1 1 auto;min-height:0;margin-bottom:10px;display:block;}
  table.items{
    width:100%;border-collapse:collapse;table-layout:fixed;font-size:11px;background:#fff;
  }
  table.items thead th{
    background:var(--purple);color:#fff;font-weight:700;padding:6px 5px;
    text-align:center;vertical-align:middle;border:1px solid rgba(255,255,255,.55);
    line-height:1.2;font-size:11px;
  }
  table.items tbody td{
    border:1px solid var(--lav-border);padding:4px 5px;text-align:center;
    vertical-align:middle;background:#fff;color:var(--text);
    height:24px;font-weight:600;font-size:11px;line-height:1.2;
  }
  table.items tbody tr.open-row td{background:#fffbeb;color:#92400e;font-weight:700;}
  table.items tbody tr:nth-child(even):not(.open-row) td{background:#EFEAF7;}
  table.items tbody td.left{text-align:left;word-break:break-word;}
  table.items tbody td.num{text-align:right;white-space:nowrap;}
  table.items tbody td.c{text-align:center;}
  table.items tfoot td{
    border:1px solid var(--purple);background:var(--lav-bg);font-weight:800;
    padding:6px 5px;color:var(--purple-dark);height:26px;font-size:11.5px;
  }
  table.items tfoot td.num{text-align:right;white-space:nowrap;}

  .bottom-grid{display:grid;grid-template-columns:1fr 1.65fr;gap:10px;margin-bottom:10px;}
  .summary-box{border:1px solid var(--lav-border);display:flex;flex-direction:column;}
  .summary-head{
    background:var(--purple);color:#fff;font-weight:800;font-size:11px;
    padding:5px 10px;letter-spacing:.3px;
  }
  .summary-body{padding:8px 10px;font-size:11px;line-height:1.45;}
  .summary-row{display:flex;justify-content:space-between;padding:2px 0;border-bottom:1px dashed #e2e8f0;}
  .summary-row:last-child{border-bottom:none;}

  table.ageing{width:100%;border-collapse:collapse;font-size:10.5px;}
  table.ageing th{
    background:var(--lav-bg);color:var(--purple);font-weight:700;padding:5px 4px;
    border:1px solid var(--lav-border);text-align:center;line-height:1.2;
  }
  table.ageing th.tot{background:var(--purple);color:#fff;}
  table.ageing td{
    padding:7px 4px;border:1px solid var(--lav-border);text-align:center;font-weight:700;
  }
  table.ageing td.tot{background:var(--lav-bg);color:var(--purple);font-weight:800;}

  .sign{display:flex;justify-content:flex-end;margin:6px 0 10px;}
  .sign .line{
    width:220px;text-align:center;border-top:1px solid #333;padding-top:5px;
    font-size:12px;color:var(--purple);font-weight:700;
  }
  .sign .line span{display:block;font-weight:600;color:var(--text);margin-top:2px;font-size:11px;}

  .barfoot{
    background:var(--purple);color:#fff;margin:auto -16px 0 -16px;padding:7px 16px;
    display:flex;justify-content:space-between;align-items:center;
    font-size:11.5px;flex-shrink:0;
  }
</style>
</head>
<body>
  <div class="page sl-page pdf-page print-host">
    <div class="sheet">
      <div class="header">
        <div class="brand">
          ${buildPrintBrandHtml(profile, {
            companyName,
            tagline: profile.tagline || "Micronization of API's"
          })}
        </div>
        <div class="tax-invoice-box">
          <div class="ti-title">SUPPLIER LEDGER</div>
          <div class="ti-sub">FY ${escHtml(fyLabel || '')}</div>
        </div>
      </div>

      <div class="parties">
        <div class="party">
          <div class="party-head">SUPPLIER / PARTY DETAILS</div>
          <div class="party-body">
            <div class="frow"><span class="flabel">Supplier / Party</span><span class="fcolon">:</span><span class="fval" style="color:var(--purple);font-weight:800;">${escHtml(supplier?.name || '—')}</span></div>
            <div class="frow"><span class="flabel">GSTIN</span><span class="fcolon">:</span><span class="fval">${escHtml(supplier?.gstin || '—')}</span></div>
            <div class="frow"><span class="flabel">Location</span><span class="fcolon">:</span><span class="fval">${escHtml(supplier?.location || '—')}</span></div>
          </div>
        </div>
        <div class="party">
          <div class="party-head">LEDGER PERIOD &amp; FILTER</div>
          <div class="party-body">
            <div class="frow"><span class="flabel">Financial Year</span><span class="fcolon">:</span><span class="fval">${escHtml(fyLabel || '—')}</span></div>
            <div class="frow"><span class="flabel">Period</span><span class="fcolon">:</span><span class="fval">${escHtml(`${fromDmy} to ${toDmy}`)}</span></div>
            <div class="frow"><span class="flabel">Transaction Type</span><span class="fcolon">:</span><span class="fval">${escHtml(txTypeLabel || 'All Transactions')}</span></div>
          </div>
        </div>
      </div>

      <div class="kpi-row">
        <div class="kpi-box">
          <div class="kpi-head purple">Opening Balance</div>
          <div class="kpi-val">₹ ${escHtml(fmtBal(ledger?.opening || 0))}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-head green">Total Debit</div>
          <div class="kpi-val green">₹ ${money(ledger?.totalDebit || 0)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-head red">Total Credit</div>
          <div class="kpi-val red">₹ ${money(ledger?.totalCredit || 0)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-head blue">Closing Balance</div>
          <div class="kpi-val">₹ ${escHtml(fmtBal(ledger?.closing || 0))}</div>
        </div>
      </div>

      <div class="table-wrap">
        <table class="items">
          <thead>
            <tr>
              <th style="width:6%">Sr. No.</th>
              <th style="width:11%">Date</th>
              <th style="width:16%">Document No.</th>
              <th style="width:27%">Particulars</th>
              <th style="width:7%">Doc Type</th>
              <th style="width:11%">Debit (₹)</th>
              <th style="width:11%">Credit (₹)</th>
              <th style="width:11%">Balance (₹)</th>
            </tr>
          </thead>
          <tbody>
            <tr class="open-row">
              <td class="c"></td>
              <td class="c">${escHtml(fromDmy)}</td>
              <td class="left"></td>
              <td class="left">Opening Balance (Brought Forward)</td>
              <td class="c"></td>
              <td class="num">${(ledger?.opening || 0) < 0 ? money(ledger.opening) : '—'}</td>
              <td class="num">${(ledger?.opening || 0) > 0 ? money(ledger.opening) : '—'}</td>
              <td class="num">${escHtml(fmtBal(ledger?.opening || 0))}</td>
            </tr>
            ${rowsHtml || `<tr><td colspan="8" class="c" style="padding:14px;">No ledger transactions found in the selected period.</td></tr>`}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="5" style="text-align:center;">Total</td>
              <td class="num">${money(ledger?.totalDebit || 0)}</td>
              <td class="num">${money(ledger?.totalCredit || 0)}</td>
              <td class="num">${escHtml(fmtBal(ledger?.closing || 0))}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div class="bottom-grid">
        <div class="summary-box">
          <div class="summary-head">Transaction Summary (FY ${escHtml(fyLabel || '')})</div>
          <div class="summary-body">
            <div class="summary-row"><span>No. of Purchase Bills (PB)</span><strong>${txSummary?.bills || 0}</strong></div>
            <div class="summary-row"><span>No. of Purchase Orders (PO)</span><strong>${txSummary?.pos || 0}</strong></div>
            <div class="summary-row"><span>No. of Payments (PAY)</span><strong>${txSummary?.payments || 0}</strong></div>
            <div class="summary-row"><span>No. of TDS Entries (TDS)</span><strong>${txSummary?.tds || 0}</strong></div>
            <div class="summary-row"><span>No. of Debit / Credit Notes</span><strong>${txSummary?.notes || 0}</strong></div>
          </div>
        </div>
        <div class="summary-box">
          <div class="summary-head">Ageing of Outstanding (as on ${escHtml(toDmy)})</div>
          <table class="ageing">
            <thead>
              <tr>
                <th>Current<br>(0 – 30 Days)</th>
                <th>31 – 60<br>Days</th>
                <th>61 – 90<br>Days</th>
                <th>91 – 180<br>Days</th>
                <th>&gt; 180<br>Days</th>
                <th class="tot">Total<br>Outstanding</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>₹ ${money(ageing?.b0 || 0)}</td>
                <td>₹ ${money(ageing?.b31 || 0)}</td>
                <td>₹ ${money(ageing?.b61 || 0)}</td>
                <td>₹ ${money(ageing?.b91 || 0)}</td>
                <td>₹ ${money(ageing?.b180 || 0)}</td>
                <td class="tot">₹ ${escHtml(fmtBal(ageing?.total ?? ledger?.closing ?? 0))}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="sign">
        <div class="line">For ${escHtml(companyName)}<span>Authorized Signatory</span></div>
      </div>

      ${buildStatusBar('Page 1 of 1', PRINT_FOOTER_MESSAGES.SL)}
    </div>
  </div>
</body>
</html>`;
};

export const renderSupplierLedgerPdf = async ({
  supplier,
  fyLabel,
  fromDate,
  toDate,
  txTypeLabel,
  ledger,
  txSummary,
  ageing,
  companyProfile,
  mode = 'save',
  printPrefs,
  output
}) => {
  const html = applyPrintPrefsToHtml(
    buildSupplierLedgerHtml({
      supplier,
      fyLabel,
      fromDate,
      toDate,
      txTypeLabel,
      ledger,
      txSummary,
      ageing,
      profileInput: companyProfile
    }),
    printPrefs
  );
  return renderHtmlToPdf(html, {
    mode,
    output,
    filePrefix: 'SL',
    docNo: supplier?.name || 'Supplier_Ledger',
    partyName: supplier?.name || '',
    data: { partyName: supplier?.name || '', invoiceNo: fyLabel || 'SL' },
    width: 794,
    fitPage: false,
    splitOverflowPages: true,
    pageFormat: 'a4',
    printPrefs
  });
};

export const TD_PARAMETERS = [
  { key: 'volBeforeTap', label: 'Vol Before Tap' },
  { key: 'volAfterTap', label: 'Vol After Tap' },
  { key: 'bd', label: 'B.D.' },
  { key: 'td', label: 'T.D.' },
  { key: 'micron', label: 'Micron' }
];

export const TD_COLUMNS = [
  { key: 'asSuch', label: 'As Such' },
  { key: 'finalPass', label: 'Final Pass' },
  { key: 'ap', label: 'A.P.' },
  { key: 'fp', label: 'F.P.' },
  { key: 'fr', label: 'F.R.' },
  { key: 'clearance', label: 'Clearance' },
  { key: 'totalPassNeeded', label: 'Total Pass Needed' }
];

export const emptyTdAnalysis = () => {
  const table = {};
  TD_PARAMETERS.forEach((row) => {
    table[row.key] = {};
    TD_COLUMNS.forEach((col) => {
      table[row.key][col.key] = '';
    });
  });
  return table;
};

export const normalizeTdAnalysis = (saved) => {
  const base = emptyTdAnalysis();
  if (!saved || typeof saved !== 'object') return base;
  TD_PARAMETERS.forEach((row) => {
    const source = saved[row.key];
    if (!source || typeof source !== 'object') return;
    TD_COLUMNS.forEach((col) => {
      if (source[col.key] != null) base[row.key][col.key] = String(source[col.key]);
    });
  });
  return base;
};

export const normalizePsdReport = (report = {}) => ({
  batchNo: report.batchNo || '',
  method: report.method || 'Dry',
  requirement: report.requirement || '90% < 10M',
  result: report.result || '',
  fileName: report.fileName || '',
  fileSize: report.fileSize || '',
  ...(report.fileData ? { fileData: report.fileData } : {}),
  tdAnalysis: normalizeTdAnalysis(report.tdAnalysis)
});

export const tdAnalysisRows = (td) => {
  const table = normalizeTdAnalysis(td);
  return TD_PARAMETERS.map((row) => {
    const out = { Parameter: row.label };
    TD_COLUMNS.forEach((col) => {
      out[col.label] = table[row.key][col.key] || '';
    });
    return out;
  });
};

export const formatTdSummary = (td) => tdAnalysisRows(td)
  .map((row) => {
    const values = TD_COLUMNS
      .map((col) => (row[col.label] ? `${col.label} ${row[col.label]}` : ''))
      .filter(Boolean)
      .join(', ');
    return values ? `${row.Parameter}: ${values}` : '';
  })
  .filter(Boolean)
  .join(' | ');

export const psdDocumentSheets = (data) => {
  const details = [
    { Field: 'PSD Document No', Value: data?.psdNo || '' },
    { Field: 'PSD Date', Value: data?.date || '' },
    { Field: 'Customer / Party', Value: data?.partyName || '' },
    { Field: 'Product Name', Value: data?.productName || '' },
    { Field: 'Notes', Value: data?.notes || '' }
  ];
  const sheets = [{ name: 'PSD Details', rows: details }];
  const reports = data?.reports?.length ? data.reports : [normalizePsdReport()];
  reports.forEach((report, index) => {
    const normalized = normalizePsdReport(report);
    const label = `Report ${index + 1}`;
    sheets.push({
      name: `${label} — Batch ${normalized.batchNo || '—'}`,
      rows: [{
        Report: label,
        'Batch No': normalized.batchNo,
        Method: normalized.method,
        'PSD Requirement': normalized.requirement,
        'PSD Result': normalized.result,
        'PDF File': normalized.fileName
      }]
    });
    sheets.push({
      name: `${label} — TD Analysis Details`,
      rows: tdAnalysisRows(normalized.tdAnalysis)
    });
  });
  return sheets;
};

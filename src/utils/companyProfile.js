import { DEFAULT_PRINT_LOGO_SRC } from './defaultPrintLogo';
import { DEFAULT_PRINT_STAMP_SRC } from './defaultPrintStamp';

export const DEFAULT_COMPANY_PROFILE = {
  companyName: 'UMA MICRON',
  logo: '',
  stamp: DEFAULT_PRINT_STAMP_SRC,
  digitalSignature: '',
  tagline: 'ERP & Process Tracking',
  industryType: 'Micronization / Manufacturing',
  phone: '+91 97120 00297',
  email: 'umamicron@gmail.com',
  website: '',
  gstNumber: '24AAGBPR8564D1ZE',
  panNumber: '',
  addressLine1: 'PLOT NO 11 & G.I.D.C. RAMOLI, N.H.NO. 8,',
  addressLine2: '',
  city: 'VADODARA',
  state: 'GUJARAT',
  country: 'INDIA',
  pincode: '391350',
  establishedYear: '',
  ownerName: '',
  description: '',
  bankName: 'AXIS BANK LTD',
  accountName: 'UMA MICRON',
  accountNumber: '916020061629671',
  ifscCode: 'UTIB0000383',
  branch: 'Nizampura, Vadodara - 390002',
  updatedAt: null
};

export const getBankDetailRows = (profile) => {
  const p = mergeCompanyProfile(profile);
  return [
    ['Bank Name', p.bankName],
    ['A/c Name', p.accountName || p.companyName],
    ['Current A/c No.', p.accountNumber],
    ['IFS CODE', p.ifscCode],
    ['Branch', p.branch]
  ].filter(([, v]) => String(v ?? '').trim());
};

export const formatBankDetailsText = (profile) =>
  getBankDetailRows(profile).map(([label, value]) => `${label} : ${value}`).join('\n');

export const mergeCompanyProfile = (profile) => {
  const cleaned = {};
  Object.entries(profile || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      cleaned[k] = v;
    }
  });
  const merged = {
    ...DEFAULT_COMPANY_PROFILE,
    ...cleaned
  };
  if (!merged.stamp) {
    merged.stamp = DEFAULT_PRINT_STAMP_SRC;
  }
  return merged;
};

export const getPrintStampSrc = (profile) => {
  const p = mergeCompanyProfile(profile);
  return p.stamp || DEFAULT_PRINT_STAMP_SRC;
};

export const getPrintSignatureSrc = (profile) => {
  const p = mergeCompanyProfile(profile);
  return p.digitalSignature || '';
};

export const getStoredCompanyProfile = () => {
  try {
    const raw = localStorage.getItem('uma_erp_data');
    if (!raw) return { ...DEFAULT_COMPANY_PROFILE };
    const parsed = JSON.parse(raw);
    return mergeCompanyProfile(parsed.companyProfile);
  } catch {
    return { ...DEFAULT_COMPANY_PROFILE };
  }
};

export const formatCompanyAddressLines = (profile) => {
  const p = mergeCompanyProfile(profile);
  const cityLine = [p.city, p.state, p.pincode].filter(Boolean).join(' - ');
  const lines = [p.addressLine1, p.addressLine2, cityLine, p.country].filter(Boolean);
  return lines.length ? lines : [DEFAULT_COMPANY_PROFILE.addressLine1];
};

export const formatCompanyAddressSingle = (profile) =>
  formatCompanyAddressLines(profile).join(', ');

export const getContactLine = (profile) => {
  const p = mergeCompanyProfile(profile);
  const parts = [];
  if (p.phone) parts.push(`Tel: ${p.phone}`);
  if (p.email) parts.push(`Email: ${p.email}`);
  if (p.website) parts.push(p.website);
  return parts.join(' | ');
};

/** Two-line address for Tax Invoice boxed header (matches printed TI format). */
export const formatTiHeaderAddressLines = (profile) => {
  const p = mergeCompanyProfile(profile);
  const line1 = (p.addressLine1 || '').replace(/,\s*$/, '');
  const country = (p.country || 'India').toUpperCase();
  const line2 = [p.city, p.pincode].filter(Boolean).join(' - ') +
    (p.state ? `, ${p.state}` : '') +
    (country ? ` ${country}` : '');
  return [line1, line2].filter(Boolean);
};

/** Contact line for Tax Invoice header: "Tel: ..., Email : ..." */
export const getTiContactLine = (profile) => {
  const p = mergeCompanyProfile(profile);
  const parts = [];
  if (p.phone) parts.push(`Tel: ${p.phone}`);
  if (p.email) parts.push(`Email : ${p.email}`);
  return parts.join(', ');
};

/** Contact line for PO header: "Tel: ..., Email: ..." */
export const getPoContactLine = (profile) => {
  const p = mergeCompanyProfile(profile);
  const parts = [];
  if (p.phone) parts.push(`Tel: ${p.phone}`);
  if (p.email) parts.push(`Email: ${p.email}`);
  return parts.join(', ');
};

export const validateCompanyProfile = (profile) => {
  const errors = {};
  if (!profile.companyName?.trim()) errors.companyName = 'Company name is required.';
  if (!profile.phone?.trim()) errors.phone = 'Phone is required.';
  if (!profile.addressLine1?.trim()) errors.addressLine1 = 'Address line 1 is required.';
  return errors;
};

const drawFallbackLogo = (doc, x, y) => {
  doc.setDrawColor(0, 150, 0);
  doc.setLineWidth(0.8);
  doc.ellipse(x + 10, y + 10, 8, 12);
  doc.setDrawColor(150, 0, 0);
  doc.ellipse(x + 14, y + 10, 8, 12);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(150, 0, 0);
  doc.text('U', x + 5, y + 15);
  doc.setTextColor(0, 150, 0);
  doc.text('M', x + 12, y + 15);
  doc.setTextColor(0, 0, 0);
};

export const drawCompanyLogo = (doc, x, y, profile, size = {}) => {
  const p = mergeCompanyProfile(profile);
  const custom = p.logo && p.logo.startsWith('data:image') ? p.logo : '';
  const src = custom || DEFAULT_PRINT_LOGO_SRC;
  // Full brand lockup is wide; keep icon-ish box only for custom square logos
  const w = size.width ?? (custom ? 28 : 52);
  const h = size.height ?? (custom ? 28 : 14);
  try {
    const format = src.includes('image/jpeg') || src.startsWith('data:image/jpg') ? 'JPEG' : 'PNG';
    doc.addImage(src, format, x, y, w, h);
  } catch {
    drawFallbackLogo(doc, x, y);
  }
};

/**
 * Draw company header on a jsPDF document.
 * Returns the Y position after the header block.
 */
export const drawPdfCompanyHeader = (doc, options = {}) => {
  const profile = mergeCompanyProfile(options.profile || getStoredCompanyProfile());
  const pageWidth = doc.internal.pageSize.getWidth();
  const centered = options.centered !== false;
  const logoX = options.logoX ?? (centered ? 15 : 15);
  const logoY = options.logoY ?? 10;
  let y = options.startY ?? 10;

  drawCompanyLogo(doc, logoX, logoY, profile);

  doc.setTextColor(0, 0, 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(options.titleSize ?? 18);
  const nameX = centered ? pageWidth / 2 : 50;
  const nameAlign = centered ? 'center' : 'left';
  doc.text(profile.companyName || DEFAULT_COMPANY_PROFILE.companyName, nameX, y + 6, { align: nameAlign });

  doc.setFontSize(9);
  const addressLines = formatCompanyAddressLines(profile);
  addressLines.forEach((line, i) => {
    doc.setFont('helvetica', 'bold');
    doc.text(line, nameX, y + 12 + i * 5, { align: nameAlign });
  });

  const contactY = y + 12 + addressLines.length * 5;
  doc.setFont('helvetica', 'normal');
  const contact = getContactLine(profile);
  if (contact) doc.text(contact, nameX, contactY, { align: nameAlign });

  if (profile.gstNumber) {
    doc.setFont('helvetica', 'bold');
    doc.text(`GSTIN: ${profile.gstNumber}`, nameX, contactY + 5, { align: nameAlign });
  }
  if (profile.tagline) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(profile.tagline, nameX, contactY + (profile.gstNumber ? 10 : 5), { align: nameAlign });
  }

  doc.setTextColor(0, 0, 0);
  return contactY + (profile.gstNumber ? 14 : 8);
};

export const drawPdfCompanyHeaderBoxed = (doc, options = {}) => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const profile = mergeCompanyProfile(options.profile || getStoredCompanyProfile());
  const isTi = options.variant === 'ti';
  const isPo = options.variant === 'po';
  const boxTop = options.boxTop ?? 15;
  const boxHeight = options.boxHeight ?? (isTi ? 32 : 30);
  const logoW = isTi ? 38 : 28;
  const logoH = isTi ? 30 : 28;

  doc.setLineWidth(0.5);
  doc.setDrawColor(0, 0, 0);
  doc.rect(14, boxTop, pageWidth - 28, boxHeight);
  drawCompanyLogo(doc, 18, boxTop + 2, profile, { width: logoW, height: logoH });

  doc.setTextColor(0, 0, 0);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(profile.companyName, pageWidth / 2, boxTop + 6, { align: 'center' });

  const addressLines = (isTi || isPo) ? formatTiHeaderAddressLines(profile) : formatCompanyAddressLines(profile);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  addressLines.slice(0, 2).forEach((line, i) => {
    doc.text(line, pageWidth / 2, boxTop + 11 + i * 5, { align: 'center' });
  });

  doc.setFont('helvetica', 'normal');
  const contact = isTi ? getTiContactLine(profile) : (isPo ? getPoContactLine(profile) : getContactLine(profile));
  if (contact) doc.text(contact, pageWidth / 2, boxTop + 21, { align: 'center' });
  if (profile.gstNumber) {
    doc.setFont('helvetica', 'bold');
    doc.text(`GSTIN: ${profile.gstNumber}`, pageWidth / 2, boxTop + 26, { align: 'center' });
  }
  return boxTop + boxHeight;
};

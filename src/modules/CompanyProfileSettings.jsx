import { useState, useEffect } from 'react';
import { useAppContext } from '../context/AppContext';
import { Building2, Save, Upload, X, Type } from 'lucide-react';
import RichTextEditor from '../components/RichTextEditor';
import {
  mergeCompanyProfile,
  validateCompanyProfile,
  formatCompanyAddressSingle
} from '../utils/companyProfile';
import {
  PRINT_FONTS,
  PRINT_FONT_SIZES,
  PRINT_SHRINK_OPTIONS,
  getStoredPrintPrefs,
  setStoredPrintPrefs
} from '../utils/printPrefs';
import SearchableSelect from '../components/SearchableSelect';
import ExportButton from '../components/ExportButton';
import { formatDateTime } from '../utils/dateUtils';

const Section = ({ title, children }) => (
  <div className="erp-section-card">
    <div className="erp-section-header">
      <span className="erp-section-pill">{title}</span>
    </div>
    {children}
  </div>
);

const CompanyProfileSettings = () => {
  const { data, upsertCompanyProfile } = useAppContext();
  const [form, setForm] = useState(() => mergeCompanyProfile(data.companyProfile));
  const [errors, setErrors] = useState({});
  const [saved, setSaved] = useState(false);
  const [printPrefs, setPrintPrefs] = useState(() => getStoredPrintPrefs());
  const [printSaved, setPrintSaved] = useState(false);

  useEffect(() => {
    setForm(mergeCompanyProfile(data.companyProfile));
  }, [data.companyProfile]);

  const setField = (key, value) => {
    setForm(prev => ({ ...prev, [key]: value }));
    setErrors(prev => ({ ...prev, [key]: undefined }));
    setSaved(false);
  };

  const handleImageUpload = (field, label) => (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      alert('Please upload an image file (PNG, JPG, etc.).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      alert(`${label} must be under 2 MB.`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setField(field, reader.result);
    reader.readAsDataURL(file);
  };

  const handleLogoChange = handleImageUpload('logo', 'Logo');
  const handleStampChange = handleImageUpload('stamp', 'Stamp image');
  const handleSignatureChange = handleImageUpload('digitalSignature', 'Digital signature');

  const handleSubmit = (e) => {
    e.preventDefault();
    const validationErrors = validateCompanyProfile(form);
    if (Object.keys(validationErrors).length) {
      setErrors(validationErrors);
      return;
    }
    upsertCompanyProfile(form);
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  };

  const handleSavePrintPrefs = () => {
    setStoredPrintPrefs(printPrefs);
    setPrintSaved(true);
    setTimeout(() => setPrintSaved(false), 3000);
  };

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Building2 size={24} style={{ color: '#5b1c85' }} />
            Company Profile Settings
          </h1>
          <p className="eway-header-sub">
            Manage your company details shown on invoices, delivery challans, and PDF documents.
          </p>
        </div>
        <div className="eway-header-actions">
          <ExportButton
            data={[{
              companyName: form.companyName,
              address: formatCompanyAddressSingle(form),
              phone: form.phone,
              email: form.email,
              gstNumber: form.gstNumber
            }]}
            columns={[
              { label: 'Company Name', key: 'companyName' },
              { label: 'Address', key: 'address' },
              { label: 'Phone', key: 'phone' },
              { label: 'Email', key: 'email' },
              { label: 'GSTIN', key: 'gstNumber' }
            ]}
            filename="Company_Profile"
            title="Company Profile"
          />
        </div>
      </header>

      <form onSubmit={handleSubmit}>
        <Section title="Print Format Defaults">
          <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginTop: 0, marginBottom: '1rem' }}>
            Default font and size for Tax Invoice, Proforma Invoice, Purchase Order, Delivery Challan, Quotation, Debit/Credit Note, Packing List, BPR, and Payment Follow-Up.
            You can still change them each time you preview or download.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', alignItems: 'end' }}>
            <div className="form-group" style={{ margin: 0 }}>
              <label>Default Font</label>
              <SearchableSelect
                className="input-field"
                value={printPrefs.fontFamily}
                onChange={(e) => setPrintPrefs((p) => ({ ...p, fontFamily: e.target.value }))}
                style={{ fontFamily: printPrefs.fontFamily }}
              >
                {PRINT_FONTS.map((f) => (
                  <option key={f.value} value={f.value}>{f.label}</option>
                ))}
              </SearchableSelect>
            </div>
            <div className="form-group" style={{ margin: 0 }}>
              <label>Default Font Size</label>
              <SearchableSelect
                className="input-field"
                value={printPrefs.fontSize}
                onChange={(e) => setPrintPrefs((p) => ({ ...p, fontSize: Number(e.target.value) }))}
              >
                {PRINT_FONT_SIZES.map((s) => (
                  <option key={s} value={s}>{s} px</option>
                ))}
              </SearchableSelect>
            </div>
            <div className="form-group" style={{ margin: 0 }}>
              <label>Default Shrink</label>
              <SearchableSelect
                className="input-field"
                value={printPrefs.shrink || 'auto'}
                onChange={(e) => setPrintPrefs((p) => ({ ...p, shrink: e.target.value }))}
              >
                {PRINT_SHRINK_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </SearchableSelect>
            </div>
          </div>
          <div
            style={{
              marginTop: '1rem',
              padding: '0.85rem 1rem',
              border: '1px solid var(--border-color)',
              borderRadius: 8,
              fontFamily: printPrefs.fontFamily,
              fontSize: printPrefs.fontSize
            }}
          >
            Sample text — UMA MICRON invoice at {printPrefs.fontSize}px
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1rem', alignItems: 'center' }}>
            {printSaved && (
              <span style={{ color: 'var(--accent-primary)', fontSize: '0.85rem', fontWeight: 600 }}>Print defaults saved!</span>
            )}
            <button type="button" className="btn btn-primary" onClick={handleSavePrintPrefs}>
              <Type size={16} /> Save Print Defaults
            </button>
          </div>
        </Section>

        <Section title="Basic Info">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
            <div className="form-group">
              <label>Company Name *</label>
              <input className="input-field" value={form.companyName} onChange={e => setField('companyName', e.target.value)} />
              {errors.companyName && <p style={{ color: '#f87171', fontSize: '0.75rem', marginTop: '0.25rem' }}>{errors.companyName}</p>}
            </div>
            <div className="form-group">
              <label>Tagline</label>
              <input className="input-field" value={form.tagline} onChange={e => setField('tagline', e.target.value)} placeholder="e.g. Quality Micronization Services" />
            </div>
            <div className="form-group">
              <label>Industry Type</label>
              <input className="input-field" value={form.industryType} onChange={e => setField('industryType', e.target.value)} />
            </div>
            <div className="form-group">
              <label>Established Year</label>
              <input type="number" className="input-field" value={form.establishedYear} onChange={e => setField('establishedYear', e.target.value)} placeholder="e.g. 2010" />
            </div>
            <div className="form-group">
              <label>Company Logo</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                {form.logo ? (
                  <div style={{ position: 'relative' }}>
                    <img src={form.logo} alt="Logo preview" style={{ width: '80px', height: '80px', objectFit: 'contain', borderRadius: '8px', border: '1px solid var(--border-color)', background: '#fff' }} />
                    <button type="button" onClick={() => setField('logo', '')} style={{ position: 'absolute', top: -6, right: -6, background: '#ef4444', border: 'none', borderRadius: '50%', color: '#fff', cursor: 'pointer', padding: '2px' }}>
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <div style={{ width: '80px', height: '80px', borderRadius: '8px', border: '1px dashed var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: '0.7rem' }}>No logo</div>
                )}
                <label className="btn" style={{ cursor: 'pointer' }}>
                  <Upload size={16} /> Upload Logo
                  <input type="file" accept="image/*" hidden onChange={handleLogoChange} />
                </label>
              </div>
            </div>
            <div className="form-group">
              <label>Company Stamp / Seal</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                {form.stamp ? (
                  <div style={{ position: 'relative' }}>
                    <img src={form.stamp} alt="Stamp preview" style={{ width: '80px', height: '80px', objectFit: 'contain', borderRadius: '8px', border: '1px solid var(--border-color)', background: '#fff', mixBlendMode: 'multiply' }} />
                    <button type="button" onClick={() => setField('stamp', '')} style={{ position: 'absolute', top: -6, right: -6, background: '#ef4444', border: 'none', borderRadius: '50%', color: '#fff', cursor: 'pointer', padding: '2px' }} title="Remove / Reset to Default Stamp">
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <div style={{ width: '80px', height: '80px', borderRadius: '8px', border: '1px dashed var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: '0.7rem' }}>No stamp</div>
                )}
                <label className="btn" style={{ cursor: 'pointer' }}>
                  <Upload size={16} /> Upload Custom Stamp
                  <input type="file" accept="image/*" hidden onChange={handleStampChange} />
                </label>
              </div>
            </div>
            <div className="form-group">
              <label>Digital Signature</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                {form.digitalSignature ? (
                  <div style={{ position: 'relative' }}>
                    <img src={form.digitalSignature} alt="Digital signature preview" style={{ width: '140px', height: '80px', objectFit: 'contain', borderRadius: '8px', border: '1px solid var(--border-color)', background: '#fff', mixBlendMode: 'multiply' }} />
                    <button type="button" onClick={() => setField('digitalSignature', '')} style={{ position: 'absolute', top: -6, right: -6, background: '#ef4444', border: 'none', borderRadius: '50%', color: '#fff', cursor: 'pointer', padding: '2px' }} title="Remove Digital Signature">
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <div style={{ width: '140px', height: '80px', borderRadius: '8px', border: '1px dashed var(--border-color)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: '0.7rem' }}>No signature</div>
                )}
                <label className="btn" style={{ cursor: 'pointer' }}>
                  <Upload size={16} /> Upload Signature
                  <input type="file" accept="image/*" hidden onChange={handleSignatureChange} />
                </label>
              </div>
            </div>
          </div>
        </Section>

        <Section title="Contact">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem' }}>
            <div className="form-group">
              <label>Phone *</label>
              <input className="input-field" value={form.phone} onChange={e => setField('phone', e.target.value)} />
              {errors.phone && <p style={{ color: '#f87171', fontSize: '0.75rem', marginTop: '0.25rem' }}>{errors.phone}</p>}
            </div>
            <div className="form-group">
              <label>Email</label>
              <input type="email" className="input-field" value={form.email} onChange={e => setField('email', e.target.value)} />
            </div>
            <div className="form-group">
              <label>Website</label>
              <input className="input-field" value={form.website} onChange={e => setField('website', e.target.value)} placeholder="https://..." />
            </div>
          </div>
        </Section>

        <Section title="Address">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
            <div className="form-group" style={{ gridColumn: 'span 2' }}>
              <label>Address Line 1 *</label>
              <input className="input-field" value={form.addressLine1} onChange={e => setField('addressLine1', e.target.value)} />
              {errors.addressLine1 && <p style={{ color: '#f87171', fontSize: '0.75rem', marginTop: '0.25rem' }}>{errors.addressLine1}</p>}
            </div>
            <div className="form-group" style={{ gridColumn: 'span 2' }}>
              <label>Address Line 2</label>
              <input className="input-field" value={form.addressLine2} onChange={e => setField('addressLine2', e.target.value)} />
            </div>
            <div className="form-group">
              <label>City</label>
              <input className="input-field" value={form.city} onChange={e => setField('city', e.target.value)} />
            </div>
            <div className="form-group">
              <label>State</label>
              <input className="input-field" value={form.state} onChange={e => setField('state', e.target.value)} />
            </div>
            <div className="form-group">
              <label>Country</label>
              <input className="input-field" value={form.country} onChange={e => setField('country', e.target.value)} />
            </div>
            <div className="form-group">
              <label>Pincode</label>
              <input className="input-field" value={form.pincode} onChange={e => setField('pincode', e.target.value)} />
            </div>
          </div>
        </Section>

        <Section title="Business Info">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
            <div className="form-group">
              <label>GST Number</label>
              <input className="input-field" value={form.gstNumber} onChange={e => setField('gstNumber', e.target.value)} />
            </div>
            <div className="form-group">
              <label>PAN Number</label>
              <input className="input-field" value={form.panNumber} onChange={e => setField('panNumber', e.target.value)} />
            </div>
            <div className="form-group" style={{ gridColumn: 'span 2' }}>
              <label>Owner / Director Name</label>
              <input className="input-field" value={form.ownerName} onChange={e => setField('ownerName', e.target.value)} />
            </div>
            <div className="form-group" style={{ gridColumn: 'span 2' }}>
              <label>Description</label>
              <RichTextEditor value={form.description} onChange={(val) => setField('description', val)} />
            </div>
          </div>
        </Section>

        <Section title="Bank Details">
          <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginTop: 0, marginBottom: '1rem' }}>
            Printed on Tax Invoice, Proforma Invoice, Purchase Order, and Debit Note.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
            <div className="form-group">
              <label>Bank Name</label>
              <input className="input-field" value={form.bankName || ''} onChange={e => setField('bankName', e.target.value)} placeholder="e.g. AXIS BANK LTD" />
            </div>
            <div className="form-group">
              <label>Account Name</label>
              <input className="input-field" value={form.accountName || ''} onChange={e => setField('accountName', e.target.value)} placeholder="e.g. UMA MICRON" />
            </div>
            <div className="form-group">
              <label>Current A/c No.</label>
              <input className="input-field" value={form.accountNumber || ''} onChange={e => setField('accountNumber', e.target.value)} />
            </div>
            <div className="form-group">
              <label>IFS Code</label>
              <input className="input-field" value={form.ifscCode || ''} onChange={e => setField('ifscCode', e.target.value)} placeholder="e.g. UTIB0000383" />
            </div>
            <div className="form-group" style={{ gridColumn: 'span 2' }}>
              <label>Branch</label>
              <input className="input-field" value={form.branch || ''} onChange={e => setField('branch', e.target.value)} placeholder="e.g. Nizampura, Vadodara - 390002" />
            </div>
          </div>
        </Section>

        <div className="premium-card" style={{ marginBottom: '1.5rem' }}>
          <h3 style={{ fontSize: '0.95rem', fontWeight: 700, marginBottom: '0.75rem' }}>Document Preview</h3>
          <div style={{ padding: '1rem', background: 'var(--input-bg)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '0.5rem' }}>
                  {form.logo && <img src={form.logo} alt="" style={{ width: '40px', height: '40px', objectFit: 'contain' }} />}
                  <div>
                    <p style={{ fontWeight: 800, fontSize: '1.1rem', margin: 0 }}>{form.companyName || 'Company Name'}</p>
                    {form.tagline && <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: 0 }}>{form.tagline}</p>}
                  </div>
                </div>
                <p style={{ fontSize: '0.85rem', margin: '0.25rem 0' }}>{formatCompanyAddressSingle(form)}</p>
                <p style={{ fontSize: '0.85rem', margin: '0.25rem 0' }}>{form.phone}{form.email ? ` | ${form.email}` : ''}</p>
                {form.gstNumber && <p style={{ fontSize: '0.85rem', fontWeight: 600, margin: '0.25rem 0' }}>GSTIN: {form.gstNumber}</p>}
                {(form.bankName || form.accountNumber) && (
                  <p style={{ fontSize: '0.85rem', margin: '0.5rem 0 0', color: 'var(--text-muted)' }}>
                    Bank: {[form.bankName, form.accountName, form.accountNumber, form.ifscCode].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
              {form.stamp && (
                <div style={{ textAlign: 'center', padding: '0.5rem 0.75rem', border: '1px dashed var(--border-color)', borderRadius: '6px', background: '#fff' }}>
                  <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', margin: '0 0 0.25rem 0', fontWeight: 600 }}>Company Stamp</p>
                  <img src={form.stamp} alt="Stamp Preview" style={{ width: '60px', height: '60px', objectFit: 'contain', mixBlendMode: 'multiply' }} />
                </div>
              )}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', alignItems: 'center' }}>
          {form.updatedAt && (
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              Last updated: {formatDateTime(form.updatedAt)}
            </span>
          )}
          {saved && <span style={{ color: 'var(--accent-primary)', fontSize: '0.85rem', fontWeight: 600 }}>Saved successfully!</span>}
          <button type="submit" className="btn btn-primary">
            <Save size={18} /> Save Company Profile
          </button>
        </div>
      </form>
    </div>
  );
};

export default CompanyProfileSettings;

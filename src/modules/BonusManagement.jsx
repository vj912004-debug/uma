import React, { useMemo, useState } from 'react';
import {
  Gift,
  Calculator,
  Lock,
  Unlock,
  CheckCircle2,
  Banknote,
  Save,
  X,
  IndianRupee,
  Users
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import DateField from '../components/DateField';
import ExportButton from '../components/ExportButton';
import { renderUmaReportTablePdf } from '../utils/umaReportPdf';
import { formatDate } from '../utils/dateUtils';
import { formatMoney } from '../utils/numberFormat';
import { uniqueSortedOptions } from '../components/ListFilterBar';

const BONUS_YEARS = ['Diwali 2026', 'Diwali 2025', 'Diwali 2024', 'Annual 2026', 'Annual 2025'];

const CALC_METHODS = [
  { id: 'manual', label: 'Manual Management Decision', hint: 'Custom amount per employee' },
  { id: 'fixed', label: 'Fixed Bonus', hint: 'Same fixed amount (e.g. ₹ 20,000)' },
  { id: 'percent', label: 'Salary Percentage', hint: '% of yearly eligible salary (e.g. 8.33% or 10%)' },
  { id: 'days', label: 'Salary Days Based', hint: 'N days × daily wage (e.g. 30 days)' },
  { id: 'performance', label: 'Performance-Based Incentive', hint: 'Scaled by Performance Review rating (★)' },
  { id: 'appreciation', label: 'Additional Appreciation Bonus', hint: 'Add flat appreciation amount on top' }
];

const BonusManagement = () => {
  const { data, updateData, updateItem } = useAppContext();
  const { isAdmin } = useAuth();

  const [bonusYear, setBonusYear] = useState('Diwali 2026');
  const [deptFilter, setDeptFilter] = useState('');
  const [calcMethod, setCalcMethod] = useState('manual');
  const [calcParam, setCalcParam] = useState('10');
  const [proposedMap, setProposedMap] = useState({});
  const [remarksMap, setRemarksMap] = useState({});
  const [payModalRow, setPayModalRow] = useState(null);
  const [payForm, setPayForm] = useState({
    paymentDate: new Date().toISOString().split('T')[0],
    paymentMode: 'Bank Transfer',
    referenceNo: '',
    paidAmount: '',
    remarks: ''
  });

  const yearNum = useMemo(() => {
    const m = String(bonusYear).match(/(\d{4})/);
    return m ? m[1] : String(new Date().getFullYear());
  }, [bonusYear]);

  const prevYearLabel = useMemo(() => {
    const y = Number(yearNum) - 1;
    return bonusYear.replace(yearNum, String(y));
  }, [bonusYear, yearNum]);

  const employees = useMemo(() => {
    const list = (data.employees || []).filter((e) => !e.isDeleted && e.status !== 'Inactive');
    if (list.length) return list;
    return (data.users || []).filter((u) => u.active !== false).map((u) => ({
      id: u.id,
      empId: u.code || u.username,
      name: u.name || u.username,
      department: u.role || 'Staff',
      basicSalary: u.basicSalary || 0
    }));
  }, [data.employees, data.users]);

  const departments = useMemo(
    () => uniqueSortedOptions(employees.map((e) => e.department)),
    [employees]
  );

  const savedBonusRecords = useMemo(
    () => (data.bonusRecords || []).filter((r) => !r.isDeleted),
    [data.bonusRecords]
  );

  const employeeRows = useMemo(() => {
    const yearAtt = (data.attendance || []).filter((a) => !a.isDeleted && String(a.date || '').startsWith(`${yearNum}-`));
    const reviews = (data.employeePerformanceReviews || []).filter((r) => !r.isDeleted);
    const salaryRecs = [
      ...(data.salaryRecords || []),
      ...(data.payrollRecords || []),
      ...(data.salarySlips || [])
    ].filter((s) => !s.isDeleted && String(s.month || s.date || s.year || '').startsWith(yearNum));

    return employees
      .filter((e) => !deptFilter || e.department === deptFilter)
      .map((emp) => {
        const eid = String(emp.id || emp.name);
        const empNameLower = String(emp.name || '').trim().toLowerCase();

        // 1. Present Days from Attendance
        let presentDays = 0;
        yearAtt.forEach((a) => {
          const match = String(a.userId || a.employeeId || '') === eid
            || String(a.username || a.employeeName || a.name || '').trim().toLowerCase() === empNameLower;
          if (!match) return;
          const sc = String(a.statusCode || '').toUpperCase();
          const st = String(a.status || '').toUpperCase();
          if (sc === 'HD' || st.includes('HALF')) presentDays += 0.5;
          else if (sc === 'P' || st.includes('PRESENT') || sc === 'L' || st.includes('LATE')) presentDays += 1;
        });

        // 2. Rating from Performance Review
        const empRev = reviews
          .filter((r) => String(r.employeeId) === eid || String(r.employeeName || '').trim().toLowerCase() === empNameLower)
          .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))[0];
        const rating = empRev?.ratingOutOf5 ?? (empRev?.score ? Number(((empRev.score / 100) * 5).toFixed(1)) : 4.0);

        // 3. Yearly Salary from Salary Register or Employee Master
        const empSal = salaryRecs.filter((s) =>
          String(s.employeeId || s.userId || '') === eid
          || String(s.employeeName || s.name || '').trim().toLowerCase() === empNameLower
        );
        let yearlySalary = empSal.reduce((s, r) => s + (parseFloat(r.netSalary ?? r.grossSalary ?? r.totalSalary ?? r.amount) || 0), 0);
        if (yearlySalary === 0) {
          const monthly = parseFloat(emp.basicSalary || emp.salary || 0) || 0;
          yearlySalary = monthly * 12;
        }

        // 4. Previous Bonus from Bonus History
        const prevRec = savedBonusRecords.find((r) =>
          String(r.employeeId) === eid && (r.bonusYear === prevYearLabel || r.fy === prevYearLabel)
        );
        const lastBonus = parseFloat(prevRec?.paidAmount ?? prevRec?.bonusAmount ?? 0) || 0;

        // 5. Current Bonus Record
        const currentRec = savedBonusRecords.find((r) =>
          String(r.employeeId) === eid && (r.bonusYear === bonusYear || r.fy === bonusYear)
        );
        const savedProposed = currentRec ? (parseFloat(currentRec.bonusAmount) || 0) : null;
        const localVal = proposedMap[eid];
        const proposedBonus = localVal !== undefined
          ? (parseFloat(localVal) || 0)
          : (savedProposed !== null ? savedProposed : Math.round(yearlySalary * 0.0833));

        return {
          id: eid,
          empCode: emp.empId || emp.code || '—',
          name: emp.name || '—',
          department: emp.department || '—',
          presentDays,
          rating,
          yearlySalary,
          lastBonus,
          proposedBonus,
          proposedInput: localVal !== undefined ? localVal : String(proposedBonus || ''),
          status: currentRec?.status || 'Draft',
          locked: Boolean(currentRec?.locked),
          paymentDate: currentRec?.paymentDate || '',
          paymentMode: currentRec?.paymentMode || '',
          referenceNo: currentRec?.referenceNo || '',
          remarks: remarksMap[eid] !== undefined ? remarksMap[eid] : (currentRec?.remarks || ''),
          recordId: currentRec?.id || null
        };
      });
  }, [employees, deptFilter, data.attendance, data.employeePerformanceReviews, data.salaryRecords, data.payrollRecords, data.salarySlips, savedBonusRecords, yearNum, bonusYear, prevYearLabel, proposedMap, remarksMap]);

  const totalPrevBonus = employeeRows.reduce((s, r) => s + r.lastBonus, 0);
  const totalProposedBonus = employeeRows.reduce((s, r) => s + r.proposedBonus, 0);

  const applyCalculationMethod = () => {
    const val = parseFloat(calcParam) || 0;
    const nextMap = { ...proposedMap };
    employeeRows.forEach((r) => {
      if (r.locked) return;
      if (calcMethod === 'fixed') nextMap[r.id] = String(Math.round(val));
      else if (calcMethod === 'percent') nextMap[r.id] = String(Math.round((r.yearlySalary * val) / 100));
      else if (calcMethod === 'days') {
        const daily = r.yearlySalary > 0 ? r.yearlySalary / 312 : 0;
        nextMap[r.id] = String(Math.round(daily * val));
      } else if (calcMethod === 'performance') {
        const base = r.yearlySalary * 0.0833;
        nextMap[r.id] = String(Math.round(base * (r.rating / 4)));
      } else if (calcMethod === 'appreciation') {
        nextMap[r.id] = String(Math.round(r.proposedBonus + val));
      }
    });
    setProposedMap(nextMap);
  };

  const upsertBonusRow = (row, extra = {}) => {
    const payload = {
      bonusYear,
      fy: bonusYear,
      employeeId: row.id,
      empCode: row.empCode,
      employeeName: row.name,
      department: row.department,
      presentDays: row.presentDays,
      rating: row.rating,
      yearlySalary: row.yearlySalary,
      lastBonus: row.lastBonus,
      bonusAmount: row.proposedBonus,
      status: extra.status || row.status || 'Draft',
      locked: extra.locked !== undefined ? extra.locked : row.locked,
      remarks: row.remarks || '',
      ...extra
    };
    if (row.recordId) {
      updateItem('bonusRecords', row.recordId, payload);
    } else {
      updateData('bonusRecords', {
        ...payload,
        id: `${Date.now()}-${row.id}`,
        createdAt: new Date().toISOString()
      });
    }
  };

  const saveAllProposed = () => {
    employeeRows.forEach((row) => {
      if (!row.locked) upsertBonusRow(row, { status: row.status === 'Paid' ? 'Paid' : 'Draft' });
    });
    alert(`Saved proposed bonus for ${employeeRows.length} employee(s) under ${bonusYear}.`);
  };

  const approveAndLock = (row) => {
    upsertBonusRow(row, { status: 'Approved', locked: true });
  };

  const reopenRow = (row) => {
    if (!isAdmin) {
      alert('Only Admin / authorised management can reopen a locked bonus.');
      return;
    }
    upsertBonusRow(row, { status: 'Draft', locked: false });
  };

  const openPayModal = (row) => {
    setPayModalRow(row);
    setPayForm({
      paymentDate: new Date().toISOString().split('T')[0],
      paymentMode: 'Bank Transfer',
      referenceNo: '',
      paidAmount: String(row.proposedBonus || ''),
      remarks: row.remarks || ''
    });
  };

  const saveBonusPayment = (e) => {
    e.preventDefault();
    if (!payModalRow) return;
    upsertBonusRow(payModalRow, {
      status: 'Paid',
      locked: true,
      paymentDate: payForm.paymentDate,
      paymentMode: payForm.paymentMode,
      referenceNo: payForm.referenceNo,
      paidAmount: parseFloat(payForm.paidAmount) || payModalRow.proposedBonus,
      remarks: payForm.remarks
    });
    setPayModalRow(null);
  };

  const exportCols = [
    { label: 'Emp Code', key: 'empCode' },
    { label: 'Employee', key: 'name' },
    { label: 'Department', key: 'department' },
    { label: 'Present Days', key: 'presentDays' },
    { label: 'Rating', key: 'rating' },
    { label: 'Yearly Salary (₹)', key: 'yearlySalary', type: 'money' },
    { label: 'Last Bonus (₹)', key: 'lastBonus', type: 'money' },
    { label: 'Proposed Bonus (₹)', key: 'proposedBonus', type: 'money' },
    { label: 'Status', key: 'status' },
    { label: 'Payment Ref', key: 'referenceNo' }
  ];

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Bonus Management</h1>
          <p className="eway-header-sub">
            Fetches data from Employee Master, Attendance Reports, Salary Register &amp; Performance Review.
          </p>
        </div>
        <div className="eway-header-actions" style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <ExportButton
            data={employeeRows}
            columns={exportCols}
            filename={`Bonus_Management_${bonusYear.replace(/\s+/g, '_')}`}
            title={`Bonus Management — ${bonusYear}`}
            layout="table"
            orientation="landscape"
            onPdf={() => renderUmaReportTablePdf({
              title: 'Diwali Bonus Management',
              badge: bonusYear,
              columns: exportCols,
              rows: employeeRows,
              filename: `Bonus_Management_${bonusYear.replace(/\s+/g, '_')}`,
              filePrefix: 'BONUS',
              orientation: 'landscape',
              companyProfile: data.companyProfile
            })}
          />
          <button type="button" className="btn btn-primary" onClick={saveAllProposed}>
            <Save size={15} /> Save All to History
          </button>
        </div>
      </header>

      {/* Main Diwali Bonus Management Card */}
      <div className="premium-card" style={{ padding: '1rem 1.15rem', marginBottom: '1rem' }}>
        <div className="erp-section-header" style={{ marginBottom: '0.85rem' }}>
          <span className="erp-section-pill" style={{ width: '100%', padding: '0.55rem 0.95rem', fontSize: '0.9rem' }}>
            <Gift size={16} /> Diwali Bonus Management
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.1fr 0.7fr auto', gap: '0.75rem', alignItems: 'end', marginBottom: '0.9rem' }}>
          <div className="erp-field">
            <label>Bonus Year</label>
            <select className="input-field" value={bonusYear} onChange={(e) => { setBonusYear(e.target.value); setProposedMap({}); }}>
              {BONUS_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div className="erp-field">
            <label>Department</label>
            <select className="input-field" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
              <option value="">All Departments</option>
              {departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          <div className="erp-field">
            <label>Calculation Method</label>
            <select className="input-field" value={calcMethod} onChange={(e) => setCalcMethod(e.target.value)}>
              {CALC_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </div>
          <div className="erp-field">
            <label>{calcMethod === 'percent' ? 'Percent (%)' : calcMethod === 'days' ? 'Days' : 'Amount (₹)'}</label>
            <input
              type="number"
              step="any"
              className="input-field"
              disabled={calcMethod === 'manual' || calcMethod === 'performance'}
              value={calcParam}
              onChange={(e) => setCalcParam(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={applyCalculationMethod}
            disabled={calcMethod === 'manual'}
            style={{ height: 38, display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            <Calculator size={14} /> Calculate
          </button>
        </div>

        {/* 3 KPI Boxes */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.75rem', marginBottom: '0.9rem' }}>
          <div style={{ border: '1px solid var(--border-color-subtle)', borderRadius: 8, padding: '0.75rem 0.9rem', background: '#fff' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 5 }}><Users size={14} /> Total Employees</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, marginTop: 4 }}>{employeeRows.length}</div>
          </div>
          <div style={{ border: '1px solid var(--border-color-subtle)', borderRadius: 8, padding: '0.75rem 0.9rem', background: '#fff' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 5 }}><IndianRupee size={14} /> Previous Bonus</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, marginTop: 4 }}>₹ {formatMoney(totalPrevBonus, { grouped: true })}</div>
          </div>
          <div style={{ border: '1px solid var(--border-color-subtle)', borderRadius: 8, padding: '0.75rem 0.9rem', background: 'var(--brand-purple-light)' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--brand-purple)', fontWeight: 700 }}>Proposed Bonus</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--brand-purple)', marginTop: 4 }}>₹ {formatMoney(totalProposedBonus, { grouped: true })}</div>
          </div>
        </div>

        {/* Employee Bonus Table */}
        <div className="pp-table-wrap">
          <table className="pp-table">
            <thead>
              <tr>
                <th>Employee</th>
                <th style={{ textAlign: 'right' }}>Present Days</th>
                <th style={{ textAlign: 'center' }}>Rating</th>
                <th style={{ textAlign: 'right' }}>Yearly Salary</th>
                <th style={{ textAlign: 'right' }}>Last Bonus</th>
                <th style={{ width: 165 }}>Proposed Bonus (₹)</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {employeeRows.length === 0 ? (
                <tr><td colSpan={8} style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>No employees found.</td></tr>
              ) : employeeRows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div style={{ fontWeight: 700 }}>{row.name}</div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{row.empCode} · {row.department}</div>
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>{row.presentDays}</td>
                  <td style={{ textAlign: 'center', fontWeight: 700, color: 'var(--brand-purple)' }}>{row.rating} ★</td>
                  <td style={{ textAlign: 'right' }}>₹ {formatMoney(row.yearlySalary, { grouped: true })}</td>
                  <td style={{ textAlign: 'right' }}>₹ {formatMoney(row.lastBonus, { grouped: true })}</td>
                  <td>
                    <input
                      type="number"
                      step="1"
                      className="input-field"
                      disabled={row.locked}
                      value={row.proposedInput}
                      onChange={(e) => setProposedMap((prev) => ({ ...prev, [row.id]: e.target.value }))}
                      style={{ textAlign: 'right', fontWeight: 700 }}
                    />
                  </td>
                  <td>
                    <span className={`pp-badge ${row.status === 'Paid' ? 'st-completed' : row.locked ? 'st-planning' : 'st-pending'}`}>
                      {row.status}
                    </span>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                      {!row.locked && (
                        <button type="button" className="btn" onClick={() => approveAndLock(row)} title="Approve & Lock" style={{ padding: '0.25rem 0.5rem', fontSize: '0.74rem', color: 'var(--brand-purple)' }}>
                          <Lock size={13} /> Approve
                        </button>
                      )}
                      {row.status !== 'Paid' && (
                        <button type="button" className="btn" onClick={() => openPayModal(row)} title="Record Payment" style={{ padding: '0.25rem 0.5rem', fontSize: '0.74rem', color: '#15803d' }}>
                          <Banknote size={13} /> Pay
                        </button>
                      )}
                      {row.locked && isAdmin && (
                        <button type="button" className="btn" onClick={() => reopenRow(row)} title="Reopen" style={{ padding: '0.25rem 0.5rem', fontSize: '0.74rem' }}>
                          <Unlock size={13} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              <tr style={{ background: 'var(--brand-purple-light)', fontWeight: 800 }}>
                <td colSpan={4}>Total Bonus</td>
                <td style={{ textAlign: 'right' }}>₹ {formatMoney(totalPrevBonus, { grouped: true })}</td>
                <td style={{ textAlign: 'right', color: 'var(--brand-purple)' }}>₹ {formatMoney(totalProposedBonus, { grouped: true })}</td>
                <td colSpan={2} />
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {payModalRow && (
        <div className="page-form-overlay" onClick={() => setPayModalRow(null)}>
          <div className="premium-card" style={{ width: 480, maxWidth: '95%' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <h2 style={{ margin: 0, color: 'var(--brand-purple)', fontSize: '1rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <CheckCircle2 size={17} /> Record Bonus Payment — {payModalRow.name}
              </h2>
              <button type="button" className="btn" onClick={() => setPayModalRow(null)}><X size={15} /></button>
            </div>
            <form onSubmit={saveBonusPayment} style={{ display: 'grid', gap: '0.7rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                <div className="erp-field">
                  <label>Payment Date *</label>
                  <DateField className="input-field" value={payForm.paymentDate} onChange={(e) => setPayForm((p) => ({ ...p, paymentDate: e.target.value }))} />
                </div>
                <div className="erp-field">
                  <label>Payment Mode</label>
                  <select className="input-field" value={payForm.paymentMode} onChange={(e) => setPayForm((p) => ({ ...p, paymentMode: e.target.value }))}>
                    <option>Bank Transfer</option>
                    <option>UPI</option>
                    <option>Cheque</option>
                    <option>Cash</option>
                  </select>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                <div className="erp-field">
                  <label>Paid Amount (₹) *</label>
                  <input type="number" step="any" required className="input-field" value={payForm.paidAmount} onChange={(e) => setPayForm((p) => ({ ...p, paidAmount: e.target.value }))} />
                </div>
                <div className="erp-field">
                  <label>Reference / UTR No.</label>
                  <input type="text" className="input-field" value={payForm.referenceNo} onChange={(e) => setPayForm((p) => ({ ...p, referenceNo: e.target.value }))} placeholder="e.g. UTR123456" />
                </div>
              </div>
              <div className="erp-field">
                <label>Management Remarks</label>
                <textarea className="input-field" rows={2} value={payForm.remarks} onChange={(e) => setPayForm((p) => ({ ...p, remarks: e.target.value }))} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setPayModalRow(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Record Payment</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default BonusManagement;

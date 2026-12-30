import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ClipboardCheck,
  Star,
  Plus,
  Trash2,
  Save,
  Users,
  Award,
  MessageSquarePlus,
  FileText
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import SearchableSelect from '../components/SearchableSelect';
import DateField from '../components/DateField';
import ExportButton from '../components/ExportButton';
import { renderUmaReportTablePdf } from '../utils/umaReportPdf';
import { formatDate, newestFirst } from '../utils/dateUtils';
import { uniqueSortedOptions } from '../components/ListFilterBar';

const DEFAULT_CRITERIA = [
  { key: 'punctuality', label: 'Punctuality & Attendance', weight: 10 },
  { key: 'quality', label: 'Work Quality & Accuracy', weight: 20 },
  { key: 'productivity', label: 'Productivity & Efficiency', weight: 15 },
  { key: 'discipline', label: 'Discipline & Behaviour', weight: 15 },
  { key: 'responsibility', label: 'Responsibility & Reliability', weight: 15 },
  { key: 'teamwork', label: 'Teamwork & Cooperation', weight: 10 },
  { key: 'sopSafety', label: 'SOP, Hygiene & Safety Compliance', weight: 15 }
];

const NOTE_CATEGORIES = [
  { label: 'General Observation', bg: '#ede9fe', color: '#5b1c85' },
  { label: 'Appreciation', bg: '#dcfce7', color: '#15803d' },
  { label: 'Work Quality', bg: '#f1f5f9', color: '#334155' },
  { label: 'Warning', bg: '#ffedd5', color: '#c2410c' },
  { label: 'Training', bg: '#dbeafe', color: '#1d4ed8' }
];

const PERIOD_TYPES = ['Monthly', 'Quarterly', 'Half-Yearly', 'Annual / Diwali', 'Any Time'];

const ratingLabelFromScore = (score) => {
  if (score >= 90) return { label: 'Excellent', color: '#15803d', bg: '#dcfce7' };
  if (score >= 75) return { label: 'Very Good', color: '#5b1c85', bg: '#ede9fe' };
  if (score >= 60) return { label: 'Good', color: '#1d4ed8', bg: '#dbeafe' };
  if (score >= 45) return { label: 'Average', color: '#b45309', bg: '#fef3c7' };
  return { label: 'Needs Improvement', color: '#b91c1c', bg: '#fee2e2' };
};

const defaultRatingsObj = () =>
  DEFAULT_CRITERIA.reduce((acc, c) => ({ ...acc, [c.key]: 4 }), {});

const EmployeePerformance = () => {
  const { data, updateData, updateItem, deleteItemSoftly } = useAppContext();
  const { currentUser } = useAuth();

  const employees = useMemo(() => {
    const list = (data.employees || []).filter((e) => !e.isDeleted && e.status !== 'Inactive');
    if (list.length) return list;
    return (data.users || []).filter((u) => u.active !== false).map((u) => ({
      id: u.id,
      empId: u.code || u.username,
      name: u.name || u.username,
      department: u.role || 'Staff',
      designation: u.role || 'Staff'
    }));
  }, [data.employees, data.users]);

  const [selectedEmpId, setSelectedEmpId] = useState(() => String(employees[0]?.id || employees[0]?.name || ''));
  const [periodType, setPeriodType] = useState('Monthly');
  const [reviewPeriod, setReviewPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [deptFilter, setDeptFilter] = useState('');
  const [viewMode, setViewMode] = useState('review'); // 'review' | 'summary'

  const activeEmp = useMemo(
    () => employees.find((e) => String(e.id || e.name) === String(selectedEmpId)) || employees[0] || null,
    [employees, selectedEmpId]
  );

  const [ratings, setRatings] = useState(defaultRatingsObj);
  const [weights, setWeights] = useState(() =>
    DEFAULT_CRITERIA.reduce((acc, c) => ({ ...acc, [c.key]: c.weight }), {})
  );
  const [managementRemarks, setManagementRemarks] = useState('');
  const [improvementAreas, setImprovementAreas] = useState('');

  const [noteForm, setNoteForm] = useState({
    category: 'General Observation',
    date: new Date().toISOString().split('T')[0],
    remarks: ''
  });

  const savedReviews = useMemo(
    () => (data.employeePerformanceReviews || []).filter((r) => !r.isDeleted),
    [data.employeePerformanceReviews]
  );

  const currentReview = useMemo(() => {
    if (!activeEmp) return null;
    return savedReviews.find(
      (r) => String(r.employeeId) === String(activeEmp.id || activeEmp.name) && r.reviewPeriod === reviewPeriod
    ) || null;
  }, [savedReviews, activeEmp, reviewPeriod]);

  const lastLoadedRef = useRef('');
  useEffect(() => {
    const loadKey = `${activeEmp?.id || activeEmp?.name || ''}||${reviewPeriod}||${currentReview?.id || ''}`;
    if (lastLoadedRef.current === loadKey) return;
    lastLoadedRef.current = loadKey;
    if (currentReview) {
      setRatings({ ...defaultRatingsObj(), ...(currentReview.criteriaRatings || {}) });
      if (currentReview.criteriaWeights) setWeights(currentReview.criteriaWeights);
      setManagementRemarks(currentReview.remarks || '');
      setImprovementAreas(currentReview.improvementAreas || '');
    } else {
      setRatings(defaultRatingsObj());
      setManagementRemarks('');
      setImprovementAreas('');
    }
  }, [currentReview, activeEmp, reviewPeriod]);

  const totalWeight = useMemo(
    () => DEFAULT_CRITERIA.reduce((s, c) => s + (parseFloat(weights[c.key]) || 0), 0) || 100,
    [weights]
  );

  const overallScore = useMemo(() => {
    const weighted = DEFAULT_CRITERIA.reduce((s, c) => {
      const w = parseFloat(weights[c.key]) || 0;
      const r = parseFloat(ratings[c.key]) || 0;
      return s + (r / 5) * w;
    }, 0);
    return Math.round((weighted / totalWeight) * 100);
  }, [ratings, weights, totalWeight]);

  const outOfFive = ((overallScore / 100) * 5).toFixed(2);
  const grade = ratingLabelFromScore(overallScore);

  const handleSaveReview = (e) => {
    e?.preventDefault?.();
    if (!activeEmp) {
      alert('Please select an employee first.');
      return;
    }
    const empId = String(activeEmp.id || activeEmp.name);
    const payload = {
      employeeId: empId,
      empCode: activeEmp.empId || activeEmp.code || '—',
      employeeName: activeEmp.name,
      department: activeEmp.department || '—',
      periodType,
      reviewPeriod,
      criteriaRatings: ratings,
      criteriaWeights: weights,
      score: overallScore,
      ratingOutOf5: Number(outOfFive),
      gradeLabel: grade.label,
      remarks: managementRemarks,
      improvementAreas,
      reviewedBy: currentUser?.name || currentUser?.username || 'Administrator',
      updatedAt: new Date().toISOString()
    };
    if (currentReview) {
      updateItem('employeePerformanceReviews', currentReview.id, { ...currentReview, ...payload });
    } else {
      updateData('employeePerformanceReviews', {
        ...payload,
        id: Date.now().toString(),
        createdAt: new Date().toISOString()
      });
    }
    alert('Performance review saved.');
  };

  const empNotes = useMemo(() => {
    if (!activeEmp) return [];
    const eid = String(activeEmp.id || activeEmp.name);
    return newestFirst(
      (data.employeeNotes || []).filter((n) => !n.isDeleted && String(n.employeeId) === eid)
    );
  }, [data.employeeNotes, activeEmp]);

  const handleSaveNote = (e) => {
    e?.preventDefault?.();
    if (!activeEmp) {
      alert('Please select an employee first.');
      return;
    }
    if (!noteForm.remarks.trim()) {
      alert('Please enter observation remarks before saving.');
      return;
    }
    updateData('employeeNotes', {
      id: Date.now().toString(),
      employeeId: String(activeEmp.id || activeEmp.name),
      empCode: activeEmp.empId || activeEmp.code || '—',
      employeeName: activeEmp.name,
      category: noteForm.category,
      date: noteForm.date,
      remarks: noteForm.remarks.trim(),
      recordedBy: currentUser?.name || currentUser?.username || 'Administrator',
      createdAt: new Date().toISOString()
    });
    setNoteForm((prev) => ({ ...prev, remarks: '' }));
  };

  const departments = useMemo(
    () => uniqueSortedOptions(employees.map((e) => e.department)),
    [employees]
  );

  const summaryRows = useMemo(() => employees
    .filter((e) => !deptFilter || e.department === deptFilter)
    .map((emp) => {
      const eid = String(emp.id || emp.name);
      const rev = savedReviews.find((r) => String(r.employeeId) === eid && r.reviewPeriod === reviewPeriod)
        || newestFirst(savedReviews.filter((r) => String(r.employeeId) === eid))[0];
      const noteCount = (data.employeeNotes || []).filter((n) => !n.isDeleted && String(n.employeeId) === eid).length;
      const sc = rev ? rev.score : 80;
      const gr = ratingLabelFromScore(sc);
      return {
        id: eid,
        empCode: emp.empId || emp.code || '—',
        name: emp.name,
        department: emp.department || '—',
        reviewPeriod: rev?.reviewPeriod || reviewPeriod,
        score: sc,
        outOf5: ((sc / 100) * 5).toFixed(2),
        grade: gr,
        notes: noteCount,
        remarks: rev?.remarks || '—'
      };
    }), [employees, deptFilter, savedReviews, reviewPeriod, data.employeeNotes]);

  const exportCols = [
    { label: 'Emp Code', key: 'empCode' },
    { label: 'Employee Name', key: 'name' },
    { label: 'Department', key: 'department' },
    { label: 'Review Period', key: 'reviewPeriod' },
    { label: 'Score / 100', key: 'score' },
    { label: 'Rating / 5', key: 'outOf5' },
    { label: 'Performance', key: 'gradeLabel' },
    { label: 'Notes', key: 'notes' },
    { label: 'Remarks', key: 'remarks' }
  ];

  const exportRows = summaryRows.map((r) => ({ ...r, gradeLabel: r.grade.label }));

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Employee Performance View</h1>
          <p className="eway-header-sub">Weighted performance reviews, star ratings, and year-round observation notes.</p>
        </div>
        <div className="eway-header-actions" style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn ${viewMode === 'review' ? 'btn-primary' : ''}`}
            onClick={() => setViewMode('review')}
          >
            <ClipboardCheck size={15} /> Performance Review
          </button>
          <button
            type="button"
            className={`btn ${viewMode === 'summary' ? 'btn-primary' : ''}`}
            onClick={() => setViewMode('summary')}
          >
            <Users size={15} /> All Employees ({summaryRows.length})
          </button>
          <ExportButton
            data={exportRows}
            columns={exportCols}
            filename={`Employee_Performance_${reviewPeriod}`}
            title="Employee Performance View"
            layout="table"
            orientation="landscape"
            onPdf={() => renderUmaReportTablePdf({
              title: 'Employee Performance Review',
              badge: reviewPeriod,
              columns: exportCols,
              rows: exportRows,
              filename: `Employee_Performance_${reviewPeriod}`,
              filePrefix: 'EMP_PERF',
              orientation: 'landscape',
              companyProfile: data.companyProfile
            })}
          />
        </div>
      </header>

      <div className="pfd-filter-bar" style={{ gridTemplateColumns: '1.3fr 0.9fr 1fr 1fr' }}>
        <div className="pp-filter-field">
          <label>Select Employee</label>
          <SearchableSelect
            className="input-field"
            value={String(activeEmp?.id || activeEmp?.name || '')}
            onChange={(e) => { setSelectedEmpId(e.target.value); setViewMode('review'); }}
          >
            {employees.map((e) => (
              <option key={e.id || e.name} value={String(e.id || e.name)}>
                {e.name} ({e.empId || e.code || 'Staff'})
              </option>
            ))}
          </SearchableSelect>
        </div>
        <div className="pp-filter-field">
          <label>Review Cycle</label>
          <select className="input-field" value={periodType} onChange={(e) => setPeriodType(e.target.value)}>
            {PERIOD_TYPES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <div className="pp-filter-field">
          <label>Review Period</label>
          <input
            type="text"
            className="input-field"
            value={reviewPeriod}
            onChange={(e) => setReviewPeriod(e.target.value)}
            placeholder="e.g. Diwali 2025–2026 or 2026-12"
          />
        </div>
        <div className="pp-filter-field">
          <label>Department</label>
          <select className="input-field" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
            <option value="">All Departments</option>
            {departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
      </div>

      {viewMode === 'review' && activeEmp ? (
        <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: '1rem', alignItems: 'start' }}>
          {/* Left: Employee Performance Review Card */}
          <div className="premium-card" style={{ padding: '1rem 1.15rem' }}>
            <div className="erp-section-header" style={{ marginBottom: '0.85rem' }}>
              <span className="erp-section-pill" style={{ width: '100%', padding: '0.5rem 0.9rem', fontSize: '0.88rem' }}>
                <ClipboardCheck size={16} /> Employee Performance Review
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem 1.25rem', paddingBottom: '0.85rem', borderBottom: '1px solid var(--border-color-subtle)', marginBottom: '0.85rem' }}>
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Employee Name</div>
                <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{activeEmp.name}</div>
              </div>
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Employee Code</div>
                <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{activeEmp.empId || activeEmp.code || '—'}</div>
              </div>
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Department</div>
                <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{activeEmp.department || '—'}</div>
              </div>
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Review Period</div>
                <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{reviewPeriod} ({periodType})</div>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 74px 140px', gap: '0.5rem', fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)', paddingBottom: '0.45rem', borderBottom: '1px solid var(--border-color-subtle)' }}>
              <span>Performance Criteria</span>
              <span style={{ textAlign: 'center' }}>Weight</span>
              <span style={{ textAlign: 'right' }}>Rating</span>
            </div>

            <div style={{ display: 'grid', gap: '0.2rem', marginBottom: '1rem' }}>
              {DEFAULT_CRITERIA.map((c) => {
                const val = Number(ratings[c.key]) || 0;
                return (
                  <div key={c.key} style={{ display: 'grid', gridTemplateColumns: '1fr 74px 140px', gap: '0.5rem', alignItems: 'center', padding: '0.48rem 0', borderBottom: '1px solid #f1f5f9' }}>
                    <span style={{ fontSize: '0.84rem', fontWeight: 500 }}>{c.label}</span>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 2 }}>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        className="input-field"
                        value={weights[c.key]}
                        onChange={(e) => setWeights((prev) => ({ ...prev, [c.key]: Number(e.target.value) || 0 }))}
                        style={{ width: 50, padding: '0.15rem 0.3rem', textAlign: 'center', fontSize: '0.78rem' }}
                      />
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>%</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 3 }}>
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRatings((prev) => ({ ...prev, [c.key]: star }));
                          }}
                          style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '0 2px', lineHeight: 1, position: 'relative', zIndex: 2, fontSize: '20px', color: star <= val ? '#7e22ce' : '#cbd5e1' }}
                          title={`${star} / 5`}
                          aria-label={`Rate ${c.label} ${star} out of 5`}
                        >
                          {star <= val ? '★' : '☆'}
                        </button>
                      ))}
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--brand-purple)', minWidth: 24, textAlign: 'right' }}>
                        {val}/5
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Overall Score Banner */}
            <div style={{ background: 'var(--brand-purple-light)', border: '1px solid var(--border-color-subtle)', borderRadius: 10, padding: '0.85rem 1rem', marginBottom: '0.9rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem' }}>
                <div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>Overall Performance Score</div>
                  <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--brand-purple)' }}>{overallScore} / 100</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>Overall Rating</div>
                  <div style={{ fontWeight: 800, fontSize: '0.95rem', color: grade.color }}>{grade.label}</div>
                  <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--brand-purple)' }}>{outOfFive} / 5</div>
                </div>
              </div>
              <div style={{ height: 8, background: '#e9d5ff', borderRadius: 999, overflow: 'hidden' }}>
                <div style={{ width: `${overallScore}%`, height: '100%', background: 'var(--brand-purple)', borderRadius: 999, transition: 'width 0.2s' }} />
              </div>
            </div>

            <div className="erp-field" style={{ marginBottom: '0.75rem' }}>
              <label>Management Review / Remarks</label>
              <textarea className="input-field" rows={2} value={managementRemarks} onChange={(e) => setManagementRemarks(e.target.value)} placeholder="Reliable employee with good work quality..." />
            </div>

            <div className="erp-field" style={{ marginBottom: '0.85rem' }}>
              <label>Areas for Improvement</label>
              <textarea className="input-field" rows={2} value={improvementAreas} onChange={(e) => setImprovementAreas(e.target.value)} placeholder="Enter areas where improvement is required..." />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
              <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                Total Weight: <strong>{totalWeight}%</strong>
              </span>
              <button type="button" onClick={handleSaveReview} className="btn btn-primary" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Save size={15} /> Save Performance Review
              </button>
            </div>

            {/* Rating System Legend */}
            <div style={{ marginTop: '1rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-color-subtle)' }}>
              <div style={{ fontWeight: 700, fontSize: '0.82rem', color: 'var(--brand-purple)', marginBottom: '0.4rem' }}>Rating System</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '0.35rem', fontSize: '0.73rem' }}>
                {[
                  [5, '★★★★★', 'Excellent'],
                  [4, '★★★★☆', 'Very Good'],
                  [3, '★★★☆☆', 'Good'],
                  [2, '★★☆☆☆', 'Average'],
                  [1, '★☆☆☆☆', 'Needs Improvement']
                ].map(([scoreVal, stars, lbl]) => (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => setRatings(DEFAULT_CRITERIA.reduce((acc, c) => ({ ...acc, [c.key]: scoreVal }), {}))}
                    style={{ background: '#faf7ff', border: '1px solid #ede9fe', borderRadius: 6, padding: '0.35rem 0.45rem', textAlign: 'center', cursor: 'pointer' }}
                    title={`Set all criteria to ${scoreVal} stars`}
                  >
                    <div style={{ color: 'var(--brand-purple)' }}>{stars}</div>
                    <div style={{ fontWeight: 600 }}>{lbl}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right: Employee Notes & Observation History */}
          <div className="premium-card" style={{ padding: '1rem 1.15rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--brand-purple)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <FileText size={16} /> Employee Notes &amp; Observations
                </h3>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                  {activeEmp.empId || activeEmp.code || 'EMP'} — {activeEmp.name}
                </div>
              </div>
              <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '0.2rem 0.55rem', borderRadius: 999, background: '#f1f5f9', color: '#475569' }}>
                Confidential
              </span>
            </div>

            <div style={{ maxHeight: 340, overflowY: 'auto', display: 'grid', gap: '0.6rem', marginBottom: '1rem' }}>
              {empNotes.length === 0 ? (
                <div style={{ padding: '1rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.82rem', background: '#faf7ff', borderRadius: 8 }}>
                  No observations recorded yet for {activeEmp.name}.
                </div>
              ) : empNotes.map((n) => {
                const cat = NOTE_CATEGORIES.find((c) => c.label === n.category) || NOTE_CATEGORIES[0];
                return (
                  <div key={n.id} style={{ borderBottom: '1px solid #f1f5f9', paddingBottom: '0.55rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 3 }}>
                      <strong style={{ fontSize: '0.8rem' }}>{n.date ? formatDate(n.date) : '—'}</strong>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '0.15rem 0.5rem', borderRadius: 999, background: cat.bg, color: cat.color }}>
                          {n.category}
                        </span>
                        <button type="button" onClick={() => deleteItemSoftly('employeeNotes', n.id)} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: 2 }} title="Delete Note">
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: '#1e293b', marginBottom: 2 }}>{n.remarks}</div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Recorded by: {n.recordedBy || 'Administrator'}</div>
                  </div>
                );
              })}
            </div>

            <div style={{ border: '1px solid var(--border-color-subtle)', borderRadius: 10, padding: '0.85rem', background: '#faf7ff', display: 'grid', gap: '0.65rem' }}>
              <div style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--brand-purple)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <MessageSquarePlus size={15} /> + Add Employee Note
              </div>
              <div className="erp-field">
                <label>Note Category</label>
                <select className="input-field" value={noteForm.category} onChange={(e) => setNoteForm((p) => ({ ...p, category: e.target.value }))}>
                  {NOTE_CATEGORIES.map((c) => <option key={c.label} value={c.label}>{c.label}</option>)}
                </select>
              </div>
              <div className="erp-field">
                <label>Observation Date</label>
                <DateField className="input-field" value={noteForm.date} onChange={(e) => setNoteForm((p) => ({ ...p, date: e.target.value }))} />
              </div>
              <div className="erp-field">
                <label>Remarks *</label>
                <textarea className="input-field" rows={2} required value={noteForm.remarks} onChange={(e) => setNoteForm((p) => ({ ...p, remarks: e.target.value }))} placeholder="Enter employee observation..." />
              </div>
              <button type="button" onClick={handleSaveNote} className="btn btn-primary" style={{ justifySelf: 'end', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Plus size={14} /> Save Note
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="pp-table-card">
          <div className="pp-table-wrap">
            <table className="pp-table">
              <thead>
                <tr>
                  <th>Sr. No.</th>
                  <th>Emp Code</th>
                  <th>Employee Name</th>
                  <th>Department</th>
                  <th>Review Period</th>
                  <th>Score</th>
                  <th>Rating / 5</th>
                  <th>Performance</th>
                  <th>Notes</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {summaryRows.map((r, idx) => (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 700 }}>{idx + 1}</td>
                    <td style={{ fontWeight: 600, color: 'var(--brand-purple)' }}>{r.empCode}</td>
                    <td style={{ fontWeight: 700 }}>{r.name}</td>
                    <td>{r.department}</td>
                    <td>{r.reviewPeriod}</td>
                    <td style={{ fontWeight: 800, color: 'var(--brand-purple)' }}>{r.score} / 100</td>
                    <td>{r.outOf5} / 5</td>
                    <td>
                      <span style={{ padding: '0.2rem 0.55rem', borderRadius: 999, fontSize: '0.73rem', fontWeight: 700, background: r.grade.bg, color: r.grade.color }}>
                        {r.grade.label}
                      </span>
                    </td>
                    <td>{r.notes}</td>
                    <td>
                      <button type="button" className="btn" onClick={() => { setSelectedEmpId(r.id); setViewMode('review'); }} style={{ padding: '0.25rem 0.55rem', fontSize: '0.76rem' }}>
                        <Award size={13} /> Open Review
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default EmployeePerformance;

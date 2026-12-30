import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CalendarDays,
  Clock,
  Users,
  CheckCircle2,
  Hourglass,
  CalendarX,
  Layers,
  Search,
  Eye,
  AlertTriangle,
  History,
  ClipboardList
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import SearchableSelect from '../components/SearchableSelect';
import DateField from '../components/DateField';
import ExportButton from '../components/ExportButton';
import { renderUmaReportTablePdf } from '../utils/umaReportPdf';
import { formatDate } from '../utils/dateUtils';
import { STATUS_CODES, isAttendanceDayApproved } from '../utils/payroll';
import { DEPARTMENTS } from './EmployeeManagement';

const pad2 = (n) => String(n).padStart(2, '0');

const localIso = (date = new Date()) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

const monthStartIso = (date = new Date()) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-01`;

const formatHourClock = (hrs) => {
  const totalMins = Math.max(0, Math.round((Number(hrs) || 0) * 60));
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${h}:${pad2(m)}`;
};

const formatHourFixed = (hrs) => (Number(hrs) || 0).toFixed(2);

const getEmployeeCategory = (user) => {
  if (user?.employeeType === 'Factory' || user?.category === 'Factory') return 'Factory';
  if (user?.employeeType === 'Office' || user?.category === 'Office') return 'Office';
  const dept = String(user?.department || '').toLowerCase();
  if (['factory', 'production', 'quality', 'packing', 'maintenance', 'store', 'engineering', 'tool room'].some((d) => dept.includes(d))) {
    return 'Factory';
  }
  if (['admin', 'accounts', 'hr', 'management', 'personal', 'office'].some((d) => dept.includes(d))) {
    return 'Office';
  }
  return user?.esslId ? 'Factory' : 'Office';
};

const eachDate = (from, to) => {
  const dates = [];
  if (!from || !to || from > to) return dates;
  const cursor = new Date(`${from}T12:00:00`);
  const end = new Date(`${to}T12:00:00`);
  while (cursor <= end) {
    dates.push(localIso(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
};

const weekdayCode = (iso) => {
  const day = new Date(`${iso}T12:00:00`).getDay();
  return day === 0 ? 'WO' : '';
};

const registerMark = (record, iso) => {
  if (record) {
    const code = record.statusCode || (record.status === 'Absent' ? 'A' : 'P');
    if (code === 'P') {
      const hours = Number(record.totalHours);
      return Number.isFinite(hours) && hours > 0 ? String(Math.round(hours)) : 'P';
    }
    if (code === 'HD') return 'H';
    return code;
  }
  return weekdayCode(iso) || '—';
};

const markClass = (mark) => {
  if (mark === 'A') return 'is-absent';
  if (mark === 'H' || mark === 'HD') return 'is-half';
  if (mark === 'WO' || mark === 'PH') return 'is-off';
  if (['CL', 'SL', 'PL', 'LWP'].includes(mark)) return 'is-leave';
  if (mark === '—') return 'is-empty';
  const hours = Number(mark);
  if (Number.isFinite(hours) && hours >= 24) return 'is-half';
  return 'is-present';
};

const defaultFilters = () => ({
  fromDate: monthStartIso(),
  toDate: localIso(),
  employeeType: '',
  department: '',
  shift: '',
  employeeId: ''
});

const AttendanceReport = () => {
  const { data } = useAppContext();
  const navigate = useNavigate();
  const [draftFilters, setDraftFilters] = useState(defaultFilters);
  const [filters, setFilters] = useState(defaultFilters);
  const [tab, setTab] = useState('summary');
  const [viewEmployee, setViewEmployee] = useState(null);

  const users = useMemo(
    () => (data.users || []).filter((u) => !u.isDeleted && u.active !== false),
    [data.users]
  );
  const attendance = useMemo(
    () => (data.attendance || []).filter((row) => !row.isDeleted),
    [data.attendance]
  );

  const departmentOptions = useMemo(
    () => [...new Set([...DEPARTMENTS, ...users.map((u) => u.department).filter(Boolean)])],
    [users]
  );

  const filteredUsers = useMemo(() => users.filter((user) => {
    if (filters.employeeType && getEmployeeCategory(user) !== filters.employeeType) return false;
    if (filters.department && (user.department || '') !== filters.department) return false;
    if (filters.shift && (user.shiftType || '9hr') !== filters.shift) return false;
    if (filters.employeeId && String(user.id) !== String(filters.employeeId)) return false;
    return true;
  }), [users, filters]);

  const rangeDates = useMemo(() => eachDate(filters.fromDate, filters.toDate), [filters.fromDate, filters.toDate]);

  const rangeAttendance = useMemo(() => attendance.filter((row) => {
    if (filters.fromDate && row.date < filters.fromDate) return false;
    if (filters.toDate && row.date > filters.toDate) return false;
    return filteredUsers.some((user) => String(user.id) === String(row.userId) || user.username === row.username || user.name === row.username);
  }), [attendance, filters.fromDate, filters.toDate, filteredUsers]);

  const employeeRows = useMemo(() => filteredUsers.map((user) => {
    const rows = rangeDates.map((date) => rangeAttendance.find((row) =>
      row.date === date && (String(row.userId) === String(user.id) || row.username === user.username || row.username === user.name)
    )).filter(Boolean);
    const present = rows.reduce((sum, row) => {
      if (row.statusCode === 'P') return sum + 1;
      if (row.statusCode === 'HD' || row.isHalfDay) return sum + 0.5;
      return sum;
    }, 0);
    const absent = rows.filter((row) => row.statusCode === 'A' || row.statusCode === 'LWP' || row.status === 'Absent').length;
    const workHours = rows.reduce((sum, row) => sum + (parseFloat(row.totalHours) || 0), 0);
    const otHours = rows.reduce((sum, row) => sum + (parseFloat(row.otHours) || 0), 0);
    const pending = rows.some((row) => row.approvalStatus === 'Pending');
    const approved = rows.length > 0 && rows.every((row) => row.approvalStatus === 'Approved' || row.approvalStatus === 'Not Applicable');
    return {
      id: user.id,
      empCode: user.employeeId || `EMP${String(user.id).slice(-3)}`,
      name: user.name || user.username || '—',
      department: user.department || 'General',
      shift: user.shiftType || '9hr',
      category: getEmployeeCategory(user),
      present,
      absent,
      workHours,
      otHours,
      status: pending ? 'Pending' : approved ? 'Approved' : (rows.length ? 'Pending' : 'No Records'),
      records: rows
    };
  }), [filteredUsers, rangeDates, rangeAttendance]);

  const pendingRecords = useMemo(
    () => rangeAttendance.filter((row) => row.approvalStatus === 'Pending').length,
    [rangeAttendance]
  );

  const kpis = useMemo(() => {
    const approved = employeeRows.filter((row) => row.status === 'Approved').length;
    const pending = employeeRows.filter((row) => row.status === 'Pending').length;
    const absentDays = rangeAttendance.filter((row) => row.statusCode === 'A' || row.status === 'Absent').length;
    const workHours = rangeAttendance.reduce((sum, row) => sum + (parseFloat(row.totalHours) || 0), 0);
    const otHours = rangeAttendance.reduce((sum, row) => sum + (parseFloat(row.otHours) || 0), 0);
    return {
      employees: filteredUsers.length,
      approved,
      pending,
      absentDays,
      workHours,
      otHours
    };
  }, [employeeRows, filteredUsers.length, rangeAttendance]);

  const otByDepartment = useMemo(() => {
    const map = new Map();
    employeeRows.forEach((row) => {
      map.set(row.department, (map.get(row.department) || 0) + row.otHours);
    });
    const list = [...map.entries()]
      .map(([department, hours]) => ({ department, hours }))
      .sort((a, b) => b.hours - a.hours);
    const max = Math.max(1, ...list.map((row) => row.hours));
    return list.map((row) => ({ ...row, pct: Math.round((row.hours / max) * 100) }));
  }, [employeeRows]);

  const verification = useMemo(() => {
    const missingPunch = rangeAttendance.filter((row) => (row.statusCode === 'P' || row.statusCode === 'HD') && (!row.inTime || !row.outTime));
    const duplicates = [];
    const seen = new Set();
    rangeAttendance.forEach((row) => {
      const key = `${row.userId || row.username}|${row.date}`;
      if (seen.has(key)) duplicates.push(row);
      seen.add(key);
    });
    const pendingDays = rangeDates.filter((date) => !isAttendanceDayApproved(data, date) && rangeAttendance.some((row) => row.date === date && row.approvalStatus === 'Pending'));
    const items = [
      { label: 'Employee attendance records available', ok: rangeAttendance.length > 0, detail: rangeAttendance.length ? 'Verified' : 'No Records' },
      { label: 'Factory attendance approved', ok: pendingRecords === 0 && rangeAttendance.length > 0, detail: pendingRecords ? `${pendingRecords} Pending` : (rangeAttendance.length ? 'Verified' : 'No Records') },
      { label: 'Missing IN / OUT punches resolved', ok: rangeAttendance.length > 0 && missingPunch.length === 0, detail: missingPunch.length ? `${missingPunch.length} Pending` : (rangeAttendance.length ? 'Verified' : 'No Records') },
      { label: 'Overtime verified', ok: rangeAttendance.length > 0 && pendingRecords === 0, detail: pendingRecords ? 'Pending' : (rangeAttendance.length ? 'Verified' : 'No Records') },
      { label: 'Duplicate attendance check', ok: duplicates.length === 0, detail: duplicates.length ? `${duplicates.length} Found` : 'Verified' }
    ];
    const ready = items.every((item) => item.ok) && pendingDays.length === 0;
    return { items, ready };
  }, [rangeAttendance, rangeDates, pendingRecords, data]);

  const dailyRows = useMemo(() => rangeAttendance
    .slice()
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(a.username || '').localeCompare(String(b.username || '')))
    .map((row) => {
      const user = users.find((u) => String(u.id) === String(row.userId) || u.username === row.username || u.name === row.username);
      return {
        ...row,
        empCode: user?.employeeId || row.employeeId || '—',
        name: user?.name || row.username || '—',
        department: user?.department || row.department || '—',
        statusLabel: STATUS_CODES[row.statusCode] || row.status || '—'
      };
    }), [rangeAttendance, users]);

  const exceptionRows = useMemo(() => dailyRows.filter((row) =>
    row.isLate
    || row.statusCode === 'A'
    || ((row.statusCode === 'P' || row.statusCode === 'HD') && (!row.inTime || !row.outTime))
    || Number(row.otHours) >= 4
  ), [dailyRows]);

  const overtimeRows = useMemo(
    () => dailyRows.filter((row) => Number(row.otHours) > 0),
    [dailyRows]
  );

  const extendedRows = useMemo(
    () => employeeRows.filter((row) => row.shift === '12hr' || row.workHours >= 12),
    [employeeRows]
  );

  const approvalRows = useMemo(
    () => dailyRows.filter((row) => row.approvalStatus && row.approvalStatus !== 'Not Applicable'),
    [dailyRows]
  );

  const registerMonth = (filters.toDate || filters.fromDate || localIso()).slice(0, 7);
  const registerDays = useMemo(() => {
    const [year, month] = registerMonth.split('-').map(Number);
    const last = new Date(year, month, 0).getDate();
    return Array.from({ length: last }, (_, idx) => `${registerMonth}-${pad2(idx + 1)}`);
  }, [registerMonth]);

  const monthAttendance = useMemo(
    () => attendance.filter((row) => String(row.date || '').startsWith(registerMonth)
      && filteredUsers.some((user) => String(user.id) === String(row.userId) || user.username === row.username || user.name === row.username)),
    [attendance, registerMonth, filteredUsers]
  );

  const recordForMonth = (user, date) => monthAttendance.find((row) =>
    row.date === date && (String(row.userId) === String(user.id) || row.username === user.username || row.username === user.name)
  );

  const exportRows = employeeRows.map((row) => ({
    empCode: row.empCode,
    name: row.name,
    department: row.department,
    present: row.present,
    absent: row.absent,
    workHours: formatHourFixed(row.workHours),
    otHours: formatHourFixed(row.otHours),
    status: row.status
  }));

  const applyFilters = () => setFilters({ ...draftFilters });
  const monthLabel = (() => {
    const [year, month] = registerMonth.split('-');
    const date = new Date(Number(year), Number(month) - 1, 1);
    return date.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  })();

  const [selectedYear, setSelectedYear] = useState(() => String(new Date().getFullYear()));

  const tabs = [
    { id: 'summary', label: 'Employee Summary', icon: Users },
    { id: 'daily', label: 'Daily Register', icon: CalendarDays },
    { id: 'monthly', label: 'Monthly Register', icon: CalendarDays },
    { id: 'yearly', label: 'Yearly Attendance Summary', icon: CalendarDays },
    { id: 'ot', label: 'Overtime Report', icon: Clock },
    { id: 'extended', label: 'Extended Shift (24/36 Hrs)', icon: Layers },
    { id: 'exceptions', label: 'Exceptions', icon: AlertTriangle },
    { id: 'approval', label: 'Approval & Correction History', icon: History }
  ];

  const YEAR_MONTHS = [
    { idx: '01', label: 'Jan' },
    { idx: '02', label: 'Feb' },
    { idx: '03', label: 'Mar' },
    { idx: '04', label: 'Apr' },
    { idx: '05', label: 'May' },
    { idx: '06', label: 'Jun' },
    { idx: '07', label: 'Jul' },
    { idx: '08', label: 'Aug' },
    { idx: '09', label: 'Sep' },
    { idx: '10', label: 'Oct' },
    { idx: '11', label: 'Nov' },
    { idx: '12', label: 'Dec' }
  ];

  const calcServicePeriod = (joiningStr) => {
    if (!joiningStr) return '—';
    const d = new Date(joiningStr);
    if (Number.isNaN(d.getTime())) return '—';
    const now = new Date();
    let months = (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
    if (now.getDate() < d.getDate()) months -= 1;
    if (months < 0) return '0 mos';
    const yrs = Math.floor(months / 12);
    const rem = months % 12;
    if (yrs > 0 && rem > 0) return `${yrs} yr${yrs > 1 ? 's' : ''} ${rem} mo${rem > 1 ? 's' : ''}`;
    if (yrs > 0) return `${yrs} yr${yrs > 1 ? 's' : ''}`;
    return `${rem} mo${rem !== 1 ? 's' : ''}`;
  };

  const countSundaysInYear = (yr) => {
    const y = Number(yr) || new Date().getFullYear();
    const d = new Date(y, 0, 1);
    let sundays = 0;
    while (d.getFullYear() === y) {
      if (d.getDay() === 0) sundays += 1;
      d.setDate(d.getDate() + 1);
    }
    return sundays;
  };

  const yearlyRows = useMemo(() => {
    const yearNum = Number(selectedYear) || new Date().getFullYear();
    const isLeap = (yearNum % 4 === 0 && yearNum % 100 !== 0) || yearNum % 400 === 0;
    const daysInYear = isLeap ? 366 : 365;
    const defaultSundays = countSundaysInYear(yearNum);
    const yearHolidays = (data.holidays || []).filter((h) => String(h.date || '').startsWith(`${selectedYear}-`)).length;
    const yearAtt = attendance.filter((row) => String(row.date || '').startsWith(`${selectedYear}-`));
    const empMaster = (data.employees || []).filter((e) => !e.isDeleted);
    const salaryRecs = [
      ...(data.salaryRecords || []),
      ...(data.payrollRecords || []),
      ...(data.salarySlips || [])
    ].filter((s) => !s.isDeleted && String(s.month || s.date || s.year || '').startsWith(String(selectedYear)));

    return filteredUsers.map((user) => {
      const userAtt = yearAtt.filter((row) =>
        String(row.userId) === String(user.id) || row.username === user.username || row.name === user.name
      );
      const empInfo = empMaster.find((e) =>
        String(e.id) === String(user.id)
        || (user.employeeId && String(e.empId || '').toLowerCase() === String(user.employeeId).toLowerCase())
        || String(e.name || '').trim().toLowerCase() === String(user.name || '').trim().toLowerCase()
      );
      let totalPresent = 0;
      let totalAbsent = 0;
      let leaves = 0;
      let woHolidaysAtt = 0;
      let totalWorkHours = 0;
      let totalOtHours = 0;
      let duties24h = 0;
      let duties36h = 0;
      let lateArrivals = 0;

      userAtt.forEach((r) => {
        const sc = String(r.statusCode || '').toUpperCase();
        const st = String(r.status || '').toUpperCase();
        const hrs = parseFloat(r.totalHours) || 0;
        const ot = parseFloat(r.otHours) || 0;

        if (sc === 'A' || st === 'ABSENT') {
          totalAbsent += 1;
        } else if (sc === 'HD' || st.includes('HALF')) {
          totalPresent += 0.5;
        } else if (['PL', 'CL', 'SL', 'L', 'UL', 'EL'].includes(sc) && sc !== 'L' || st.includes('LEAVE')) {
          leaves += 1;
        } else if (sc === 'WO' || sc === 'H' || st.includes('WEEKLY') || st.includes('HOLIDAY')) {
          woHolidaysAtt += 1;
        } else if (sc === 'P' || st.includes('PRESENT') || sc === 'L' || st.includes('LATE')) {
          totalPresent += 1;
        }

        if (sc === 'L' || st.includes('LATE') || r.isLate) {
          lateArrivals += 1;
        }
        if (hrs >= 36 || r.shift === '36hr') {
          duties36h += 1;
        } else if (hrs >= 24 || r.shift === '24hr') {
          duties24h += 1;
        }

        totalWorkHours += hrs;
        if (r.approvalStatus === 'Approved' || !r.approvalStatus) {
          totalOtHours += ot;
        }
      });

      const weeklyOffsHolidays = woHolidaysAtt > 0 ? woHolidaysAtt : (defaultSundays + yearHolidays);
      const scheduledDays = Math.max(0, daysInYear - weeklyOffsHolidays);

      const joiningDate = empInfo?.joiningDate || user.joiningDate || user.joinDate || '';
      const servicePeriod = calcServicePeriod(joiningDate);

      const empSalaryRecs = salaryRecs.filter((s) =>
        String(s.employeeId || s.userId || '') === String(user.id)
        || String(s.employeeName || s.name || '').trim().toLowerCase() === String(user.name || '').trim().toLowerCase()
      );
      let salaryEarned = empSalaryRecs.reduce((sum, s) => sum + (parseFloat(s.netSalary ?? s.grossSalary ?? s.totalSalary ?? s.amount) || 0), 0);
      if (salaryEarned === 0 && totalPresent > 0) {
        const monthly = parseFloat(empInfo?.basicSalary || empInfo?.salary || user.basicSalary || user.salary || 0) || 0;
        if (monthly > 0) salaryEarned = Math.round((monthly / 26) * totalPresent);
      }

      return {
        id: user.id || user.username,
        empCode: empInfo?.empId || user.employeeId || user.code || '—',
        name: user.name || user.username || '—',
        department: empInfo?.department || user.department || '—',
        scheduledDays,
        totalPresent,
        totalAbsent,
        leaves,
        weeklyOffsHolidays,
        totalWorkHours: formatHourFixed(totalWorkHours),
        totalOtHours: formatHourFixed(totalOtHours),
        duties24h,
        duties36h,
        lateArrivals,
        joiningDateLabel: joiningDate ? formatDate(joiningDate) : '—',
        servicePeriod,
        salaryEarned: Number(salaryEarned.toFixed(2))
      };
    });
  }, [attendance, filteredUsers, selectedYear, data.employees, data.holidays, data.salaryRecords, data.payrollRecords, data.salarySlips]);

  const yearlyExportCols = [
    { label: 'Emp Code', key: 'empCode' },
    { label: 'Employee Name', key: 'name' },
    { label: 'Total Scheduled Working Days', key: 'scheduledDays' },
    { label: 'Present Days', key: 'totalPresent' },
    { label: 'Absent Days', key: 'totalAbsent' },
    { label: 'Paid & Unpaid Leaves', key: 'leaves' },
    { label: 'Weekly Offs & Holidays', key: 'weeklyOffsHolidays' },
    { label: 'Total Working Hours', key: 'totalWorkHours' },
    { label: 'Total Overtime Hours', key: 'totalOtHours' },
    { label: '24-Hr Extended Duties', key: 'duties24h' },
    { label: '36-Hr Extended Duties', key: 'duties36h' },
    { label: 'Late Arrivals', key: 'lateArrivals' },
    { label: 'Joining Date', key: 'joiningDateLabel' },
    { label: 'Total Service Period', key: 'servicePeriod' },
    { label: 'Total Salary Earned (₹)', key: 'salaryEarned', type: 'money' }
  ];

  const renderSummaryTable = () => (
    <div className="ar-card">
      <div className="ar-card-head">
        <h3>Employee-wise Attendance Summary <span>({formatDate(filters.fromDate)} To {formatDate(filters.toDate)})</span></h3>
      </div>
      <div className="eway-table-wrap">
        <table className="eway-table ar-table ar-summary-table">
          <thead>
            <tr>
              <th>Sr. No.</th>
              <th>Emp Code</th>
              <th>Employee Name</th>
              <th>Department</th>
              <th>Present</th>
              <th>Absent</th>
              <th>Work Hours</th>
              <th>OT Hours</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {employeeRows.length === 0 ? (
              <tr><td colSpan={10} className="ar-empty">No employees match these filters.</td></tr>
            ) : employeeRows.map((row, idx) => (
              <tr key={row.id}>
                <td>{idx + 1}</td>
                <td>{row.empCode}</td>
                <td>
                  <span className="ar-emp">
                    <i>{String(row.name || '?').split(' ').map((part) => part[0]).join('').slice(0, 2).toUpperCase()}</i>
                    {row.name}
                  </span>
                </td>
                <td>{row.department}</td>
                <td>{row.present}</td>
                <td>{row.absent}</td>
                <td>{formatHourFixed(row.workHours)}</td>
                <td>{formatHourFixed(row.otHours)}</td>
                <td><span className={`ar-status ${row.status === 'Approved' ? 'is-ok' : row.status === 'Pending' ? 'is-pending' : 'is-muted'}`}>{row.status}</span></td>
                <td>
                  <button type="button" className="ar-icon-btn" title="View" onClick={() => setViewEmployee(row)}>
                    <Eye size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          {employeeRows.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={4}>Total</td>
                <td>{employeeRows.reduce((sum, row) => sum + row.present, 0)}</td>
                <td>{employeeRows.reduce((sum, row) => sum + row.absent, 0)}</td>
                <td>{formatHourFixed(employeeRows.reduce((sum, row) => sum + row.workHours, 0))}</td>
                <td>{formatHourFixed(employeeRows.reduce((sum, row) => sum + row.otHours, 0))}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );

  const renderDailyTable = (rows, emptyText) => (
    <div className="ar-card">
      <div className="eway-table-wrap">
        <table className="eway-table ar-table">
          <thead>
            <tr>
              <th>Sr. No.</th>
              <th>Date</th>
              <th>Emp Code</th>
              <th>Employee</th>
              <th>Department</th>
              <th>In</th>
              <th>Out</th>
              <th>Hours</th>
              <th>OT</th>
              <th>Status</th>
              <th>Approval</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={11} className="ar-empty">{emptyText}</td></tr>
            ) : rows.map((row, idx) => (
              <tr key={row.id || `${row.userId}-${row.date}-${idx}`}>
                <td>{idx + 1}</td>
                <td>{formatDate(row.date)}</td>
                <td>{row.empCode}</td>
                <td>{row.name}</td>
                <td>{row.department}</td>
                <td>{row.inTime || '—'}</td>
                <td>{row.outTime || '—'}</td>
                <td>{formatHourFixed(row.totalHours)}</td>
                <td>{formatHourFixed(row.otHours)}</td>
                <td>{row.statusLabel}</td>
                <td>{row.approvalStatus || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderRegister = () => (
    <div className="ar-card">
      <div className="ar-card-head">
        <h3>Monthly Attendance Register – {monthLabel}</h3>
        <div className="ar-legend">
          <span><i className="is-present" /> H Working</span>
          <span><i className="is-half" /> E Extended</span>
          <span><i className="is-absent" /> A Absent</span>
          <span><i className="is-off" /> WO Weekly Off</span>
        </div>
      </div>
      <div className="eway-table-wrap">
        <table className="eway-table ar-table ar-register">
          <thead>
            <tr>
              <th>Emp Code</th>
              <th>Employee Name</th>
              {registerDays.map((date) => <th key={date}>{date.slice(-2)}</th>)}
              <th>Hours</th>
            </tr>
          </thead>
          <tbody>
            {employeeRows.length === 0 ? (
              <tr><td colSpan={registerDays.length + 3} className="ar-empty">No employees to show in the register.</td></tr>
            ) : employeeRows.map((emp) => {
              const user = users.find((u) => String(u.id) === String(emp.id));
              return (
                <tr key={emp.id}>
                  <td>{emp.empCode}</td>
                  <td>{emp.name}</td>
                  {registerDays.map((date) => {
                    const mark = registerMark(user ? recordForMonth(user, date) : null, date);
                    return <td key={date}><span className={`ar-mark ${markClass(mark)}`}>{mark}</span></td>;
                  })}
                  <td>{formatHourClock(emp.workHours)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className="eway-page ar-page">
      <header className="purple-banner-header ar-banner">
        <div className="ar-banner-title">
          <CalendarDays size={21} />
          <h1>Attendance Report</h1>
        </div>
        <div className="mr-banner-actions">
          <button type="button" className="mr-banner-btn" onClick={() => setTab('monthly')}><CalendarDays size={15} /> Monthly Register</button>
          <button type="button" className="mr-banner-btn" onClick={() => setTab('ot')}><Clock size={15} /> Overtime Report</button>
          <button type="button" className="mr-banner-btn" onClick={() => setTab('exceptions')}><AlertTriangle size={15} /> Exceptions</button>
          <button type="button" className="mr-banner-btn" onClick={() => setTab('approval')}><History size={15} /> Approval History</button>
          <div className="ar-banner-export">
            <ExportButton
              data={exportRows}
              columns={[
                { label: 'Emp Code', key: 'empCode' },
                { label: 'Employee Name', key: 'name' },
                { label: 'Department', key: 'department' },
                { label: 'Present', key: 'present' },
                { label: 'Absent', key: 'absent' },
                { label: 'Work Hours', key: 'workHours' },
                { label: 'OT Hours', key: 'otHours' },
                { label: 'Status', key: 'status' }
              ]}
              filename={`Attendance_Report_${filters.fromDate}_${filters.toDate}`}
              title="Attendance Report"
            />
          </div>
        </div>
      </header>

      <div className="ar-title-row">
        <div>
          <h2>Attendance Report</h2>
          <p>Monitor employee attendance, working hours, overtime and approval status.</p>
        </div>
      </div>

      <form
        className="ar-filter-bar"
        onSubmit={(e) => {
          e.preventDefault();
          applyFilters();
        }}
      >
        <div className="ar-filter-field">
          <label>From Date</label>
          <DateField className="input-field" value={draftFilters.fromDate} onChange={(e) => setDraftFilters((f) => ({ ...f, fromDate: e.target.value }))} />
        </div>
        <div className="ar-filter-field">
          <label>To Date</label>
          <DateField className="input-field" value={draftFilters.toDate} onChange={(e) => setDraftFilters((f) => ({ ...f, toDate: e.target.value }))} />
        </div>
        <div className="ar-filter-field">
          <label>Employee Type</label>
          <SearchableSelect className="input-field" value={draftFilters.employeeType} onChange={(e) => setDraftFilters((f) => ({ ...f, employeeType: e.target.value }))}>
            <option value="">All Employees</option>
            <option value="Factory">Factory</option>
            <option value="Office">Office</option>
          </SearchableSelect>
        </div>
        <div className="ar-filter-field">
          <label>Department</label>
          <SearchableSelect className="input-field" value={draftFilters.department} onChange={(e) => setDraftFilters((f) => ({ ...f, department: e.target.value }))}>
            <option value="">All Departments</option>
            {departmentOptions.map((dept) => <option key={dept} value={dept}>{dept}</option>)}
          </SearchableSelect>
        </div>
        <div className="ar-filter-field">
          <label>Shift</label>
          <SearchableSelect className="input-field" value={draftFilters.shift} onChange={(e) => setDraftFilters((f) => ({ ...f, shift: e.target.value }))}>
            <option value="">All Shifts</option>
            <option value="9hr">9hr</option>
            <option value="12hr">12hr</option>
          </SearchableSelect>
        </div>
        <div className="ar-filter-field">
          <label>Employee</label>
          <SearchableSelect className="input-field" value={draftFilters.employeeId} onChange={(e) => setDraftFilters((f) => ({ ...f, employeeId: e.target.value }))}>
            <option value="">All Employees</option>
            {users.map((user) => (
              <option key={user.id} value={user.id}>{user.employeeId ? `${user.employeeId} - ` : ''}{user.name || user.username}</option>
            ))}
          </SearchableSelect>
        </div>
        <button type="submit" className="btn btn-primary ar-generate-btn"><Search size={15} /> Generate</button>
      </form>

      <div className="ar-kpi-row">
        <div className="ar-kpi"><span className="ar-kpi-icon tone-emp"><Users size={18} /></span><div><em>Total Employees</em><strong>{kpis.employees}</strong></div></div>
        <div className="ar-kpi"><span className="ar-kpi-icon tone-ok"><CheckCircle2 size={18} /></span><div><em>Approved</em><strong>{kpis.approved}</strong></div></div>
        <div className="ar-kpi"><span className="ar-kpi-icon tone-pending"><Hourglass size={18} /></span><div><em>Pending Approval</em><strong>{kpis.pending}</strong></div></div>
        <div className="ar-kpi"><span className="ar-kpi-icon tone-absent"><CalendarX size={18} /></span><div><em>Absent Days</em><strong>{kpis.absentDays}</strong></div></div>
        <div className="ar-kpi"><span className="ar-kpi-icon tone-hours"><Clock size={18} /></span><div><em>Total Work Hours</em><strong>{formatHourClock(kpis.workHours)}</strong></div></div>
        <div className="ar-kpi"><span className="ar-kpi-icon tone-ot"><Layers size={18} /></span><div><em>Total OT Hours</em><strong>{formatHourFixed(kpis.otHours)}</strong></div></div>
      </div>

      <div className="ar-tab-row">
        {tabs.map((item) => {
          const Icon = item.icon;
          return (
            <button key={item.id} type="button" className={`ar-tab-btn${tab === item.id ? ' is-active' : ''}`} onClick={() => setTab(item.id)}>
              <Icon size={14} /> {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'summary' && (
        <>
          <div className="ar-main-grid">
            {renderSummaryTable()}
            <div className="ar-side-stack">
              <div className="ar-card">
                <div className="ar-card-head"><h3><Clock size={15} /> Overtime Analysis</h3></div>
                {otByDepartment.length === 0 ? (
                  <p className="ar-empty">No overtime in this period.</p>
                ) : otByDepartment.map((row) => (
                  <div key={row.department} className="ar-ot-row">
                    <span>{row.department}</span>
                    <div className="ar-ot-bar"><i style={{ width: `${row.pct}%` }} /></div>
                    <strong>{formatHourFixed(row.hours)}</strong>
                  </div>
                ))}
              </div>
              <div className="ar-card">
                <div className="ar-card-head"><h3><ClipboardList size={15} /> Attendance Verification ({monthLabel})</h3></div>
                {verification.items.map((item) => (
                  <div key={item.label} className="ar-verify-row">
                    <span className={item.ok ? 'is-ok' : 'is-pending'}>{item.ok ? '✓' : '!'}</span>
                    <em>{item.label}</em>
                    <strong className={item.ok ? 'is-ok' : 'is-pending'}>{item.detail}</strong>
                  </div>
                ))}
                <div className="ar-salary-ready">
                  <span>Salary Readiness</span>
                  <strong className={verification.ready ? 'is-ok' : 'is-pending'}>{verification.ready ? 'Ready' : 'Verification Pending'}</strong>
                </div>
              </div>
            </div>
          </div>
          {renderRegister()}
        </>
      )}

      {tab === 'daily' && renderDailyTable(dailyRows, 'No daily attendance records in this period.')}
      {tab === 'monthly' && renderRegister()}
      {tab === 'yearly' && (
        <div className="ar-card">
          <div className="ar-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.65rem' }}>
            <h3 style={{ margin: 0 }}>Yearly Attendance Summary <span>({selectedYear})</span></h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
              <select
                className="input-field"
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                style={{ width: 110, height: 34 }}
              >
                {['2024', '2025', '2026', '2027', '2028'].map((yr) => (
                  <option key={yr} value={yr}>{yr}</option>
                ))}
              </select>
              <ExportButton
                data={yearlyRows}
                columns={yearlyExportCols}
                filename={`Yearly_Attendance_Summary_${selectedYear}`}
                title={`Yearly Attendance Summary (${selectedYear})`}
                layout="table"
                orientation="landscape"
                onPdf={() => renderUmaReportTablePdf({
                  title: `Yearly Attendance Summary (${selectedYear})`,
                  badge: selectedYear,
                  columns: yearlyExportCols,
                  rows: yearlyRows,
                  filename: `Yearly_Attendance_Summary_${selectedYear}`,
                  filePrefix: 'YATT',
                  orientation: 'landscape',
                  companyProfile: data.companyProfile
                })}
              />
            </div>
          </div>
          <div className="eway-table-wrap">
            <table className="eway-table ar-table">
              <thead>
                <tr>
                  <th>Sr. No.</th>
                  <th>Emp Code</th>
                  <th>Employee Name</th>
                  <th>Scheduled Working Days</th>
                  <th>Present Days</th>
                  <th>Absent Days</th>
                  <th>Paid &amp; Unpaid Leaves</th>
                  <th>Weekly Offs &amp; Holidays</th>
                  <th>Total Working Hours</th>
                  <th>Total OT Hours</th>
                  <th>24-Hr Duties</th>
                  <th>36-Hr Duties</th>
                  <th>Late Arrivals</th>
                  <th>Joining Date</th>
                  <th>Service Period</th>
                  <th>Total Salary Earned (₹)</th>
                </tr>
              </thead>
              <tbody>
                {yearlyRows.length === 0 ? (
                  <tr><td colSpan={16} className="ar-empty">No employees match these filters.</td></tr>
                ) : yearlyRows.map((row, idx) => (
                  <tr key={row.id}>
                    <td>{idx + 1}</td>
                    <td>{row.empCode}</td>
                    <td style={{ fontWeight: 700 }}>{row.name}</td>
                    <td>{row.scheduledDays}</td>
                    <td style={{ fontWeight: 700, color: '#15803d' }}>{row.totalPresent}</td>
                    <td style={{ fontWeight: 700, color: '#dc2626' }}>{row.totalAbsent}</td>
                    <td>{row.leaves}</td>
                    <td>{row.weeklyOffsHolidays}</td>
                    <td>{row.totalWorkHours}</td>
                    <td>{row.totalOtHours}</td>
                    <td>{row.duties24h}</td>
                    <td>{row.duties36h}</td>
                    <td>{row.lateArrivals}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{row.joiningDateLabel}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{row.servicePeriod}</td>
                    <td style={{ fontWeight: 700, color: 'var(--brand-purple)', textAlign: 'right' }}>₹ {Number(row.salaryEarned || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {tab === 'ot' && renderDailyTable(overtimeRows, 'No overtime records in this period.')}
      {tab === 'extended' && (
        <div className="ar-card">
          <div className="eway-table-wrap">
            <table className="eway-table ar-table">
              <thead>
                <tr>
                  <th>Sr. No.</th>
                  <th>Emp Code</th>
                  <th>Employee</th>
                  <th>Department</th>
                  <th>Shift</th>
                  <th>Work Hours</th>
                  <th>OT Hours</th>
                </tr>
              </thead>
              <tbody>
                {extendedRows.length === 0 ? (
                  <tr><td colSpan={7} className="ar-empty">No extended-shift employees in this period.</td></tr>
                ) : extendedRows.map((row, idx) => (
                  <tr key={row.id}>
                    <td>{idx + 1}</td>
                    <td>{row.empCode}</td>
                    <td>{row.name}</td>
                    <td>{row.department}</td>
                    <td>{row.shift}</td>
                    <td>{formatHourFixed(row.workHours)}</td>
                    <td>{formatHourFixed(row.otHours)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {tab === 'exceptions' && renderDailyTable(exceptionRows, 'No attendance exceptions in this period.')}
      {tab === 'approval' && renderDailyTable(approvalRows, 'No approval history in this period.')}

      {viewEmployee && (
        <div className="page-form-overlay" onClick={() => setViewEmployee(null)}>
          <div className="premium-card" style={{ width: 640, maxWidth: '95%', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginTop: 0 }}>{viewEmployee.name} — {viewEmployee.empCode}</h2>
            <p style={{ color: 'var(--text-muted)', marginTop: 0 }}>{viewEmployee.department} · {viewEmployee.shift} · {viewEmployee.status}</p>
            <div className="eway-table-wrap">
              <table className="eway-table ar-table">
                <thead>
                  <tr><th>Date</th><th>In</th><th>Out</th><th>Hours</th><th>OT</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {viewEmployee.records.length === 0 ? (
                    <tr><td colSpan={6} className="ar-empty">No attendance records in this period.</td></tr>
                  ) : viewEmployee.records.map((row) => (
                    <tr key={row.id || row.date}>
                      <td>{formatDate(row.date)}</td>
                      <td>{row.inTime || '—'}</td>
                      <td>{row.outTime || '—'}</td>
                      <td>{formatHourFixed(row.totalHours)}</td>
                      <td>{formatHourFixed(row.otHours)}</td>
                      <td>{STATUS_CODES[row.statusCode] || row.status || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', marginTop: '1rem' }}>
              <button type="button" className="btn" onClick={() => setViewEmployee(null)}>Close</button>
              <button type="button" className="btn btn-primary" onClick={() => navigate('/attendance')}>Open Daily Attendance</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AttendanceReport;

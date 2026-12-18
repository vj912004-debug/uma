import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
  Calendar,
  Users,
  CheckCircle2,
  Clock,
  XCircle,
  Search,
  Briefcase,
  Shield,
  Download,
  RefreshCw,
  Eye,
  ChevronLeft,
  ChevronRight,
  Info,
  Fingerprint,
  Check,
  X,
  FileText,
  UserCheck,
  UserX,
  Plus,
  Edit2
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { useAuth } from '../context/AuthContext';
import DateField from '../components/DateField';
import TimeField from '../components/TimeField';
import SearchableSelect from '../components/SearchableSelect';
import ExportButton from '../components/ExportButton';
import { formatDate, formatTime, formatDateTime } from '../utils/dateUtils';
import {
  getBiometricDevices,
  applyEsslSyncToState,
  calculateTimes,
  punchesForAttendanceRow,
  getRawPunches,
  money,
  SHIFTS,
  SHIFT_TYPES,
  STATUS_CODES,
  getShiftStdHours,
  attendanceDayLock,
  isAttendanceDayApproved
} from '../utils/payroll';
import { DEPARTMENTS } from './EmployeeManagement';

const todayIso = () => new Date().toISOString().slice(0, 10);


const formatTotalHours = (hrs) => {
  if (!hrs || isNaN(hrs) || Number(hrs) <= 0) return '0h 00m';
  const totalMins = Math.round(Number(hrs) * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
};

const formatHourClock = (hrs) => {
  const totalMins = Math.max(0, Math.round((Number(hrs) || 0) * 60));
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

const approvalDateLabel = (iso) => {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(d.getDate()).padStart(2, '0')}-${months[d.getMonth()]}-${d.getFullYear()}`;
};

const punchSlots = (row, punches, date) => {
  const list = (punches || [])
    .filter((p) => p.punchDate === date && (
      (row.esslId && String(p.deviceUserId) === String(row.esslId))
      || (row.empId && String(p.employeeId) === String(row.empId))
    ))
    .sort((a, b) => String(a.punchTime || '').localeCompare(String(b.punchTime || '')));
  const slots = ['', '', '', ''];
  const ins = list.filter((p) => String(p.punchType || '').toUpperCase() === 'IN');
  const outs = list.filter((p) => String(p.punchType || '').toUpperCase() === 'OUT');
  if (ins.length || outs.length) {
    slots[0] = ins[0]?.punchTime || '';
    slots[1] = outs[0]?.punchTime || '';
    slots[2] = ins[1]?.punchTime || '';
    slots[3] = outs[1]?.punchTime || '';
  } else if (list.length) {
    list.slice(0, 4).forEach((p, idx) => { slots[idx] = p.punchTime || ''; });
  } else {
    slots[0] = row.inTime || '';
    slots[1] = row.outTime || '';
  }
  return slots;
};

// Determine if employee is Factory or Office
const getEmployeeCategory = (u) => {
  if (u.employeeType === 'Factory' || u.category === 'Factory') return 'Factory';
  if (u.employeeType === 'Office' || u.category === 'Office') return 'Office';
  const dept = String(u.department || '').toLowerCase();
  if (['factory', 'production', 'quality', 'packing', 'maintenance', 'store', 'engineering', 'tool room'].some(d => dept.includes(d))) {
    return 'Factory';
  }
  if (['admin', 'accounts', 'hr', 'management', 'personal', 'office'].some(d => dept.includes(d))) {
    return 'Office';
  }
  // Default: if has esslId -> Factory, else Office
  return u.esslId ? 'Factory' : 'Office';
};

const DailyAttendance = () => {
  const { data, setData, deleteDraft } = useAppContext();
  const { guardEdit, ensureEditGrant, consumeEditGrant } = useEditApproval();
  const { currentUser, isAdmin } = useAuth();

  const [searchParams] = useSearchParams();
  const location = useLocation();
  const approvalView = location.hash === '#approval';
  const [selectedDate, setSelectedDate] = useState(() => searchParams.get('date') || todayIso());
  const [approvalTab, setApprovalTab] = useState('pending');
  const [workerFilter, setWorkerFilter] = useState('');
  const [bulkRemark, setBulkRemark] = useState('');
  const [remarkDraft, setRemarkDraft] = useState({});

  useEffect(() => {
    const fromQuery = searchParams.get('date');
    if (fromQuery && /^\d{4}-\d{2}-\d{2}$/.test(fromQuery)) setSelectedDate(fromQuery);
  }, [searchParams]);
  const [deptFilter, setDeptFilter] = useState('');
  const [shiftFilter, setShiftFilter] = useState('');
  const [empTypeFilter, setEmpTypeFilter] = useState('All'); // 'All' | 'Factory' | 'Office'
  const [search, setSearch] = useState('');
  const [mainTab, setMainTab] = useState('factory'); // 'factory' | 'office'

  const [selectedIds, setSelectedIds] = useState([]);
  const [syncBusy, setSyncBusy] = useState(false);
  const [viewingRow, setViewingRow] = useState(null);
  const [attModal, setAttModal] = useState(false);
  const [attEditingId, setAttEditingId] = useState(null);
  const [attDraftId, setAttDraftId] = useState(null);
  const [attForm, setAttForm] = useState({
    userId: '',
    date: todayIso(),
    shift: 'Day',
    inTime: '09:00',
    outTime: '18:30',
    statusCode: 'P',
    remark: ''
  });
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const users = useMemo(
    () => (data.users || []).filter((u) => !u.isDeleted && u.active !== false),
    [data.users]
  );

  const rawPunches = useMemo(() => getRawPunches(data), [data]);
  const devices = useMemo(() => getBiometricDevices(data), [data]);

  // Navigate date by offset
  const shiftDate = (offsetDays) => {
    const [year, month, day] = String(selectedDate).split('-').map(Number);
    const next = new Date(year, (month || 1) - 1, (day || 1) + offsetDays);
    const iso = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
    setSelectedDate(iso);
    setPage(1);
    setSelectedIds([]);
  };

  const replaceAttendance = (nextList) => {
    setData((prev) => {
      if (isAttendanceDayApproved(prev, selectedDate)) return prev;
      return { ...prev, attendance: nextList };
    });
  };

  const dayLock = useMemo(() => attendanceDayLock(data, selectedDate), [data, selectedDate]);
  const dayApproved = Boolean(dayLock);

  const assertDayEditable = (date = selectedDate, action = 'edit attendance') => {
    if (!isAttendanceDayApproved(data, date)) return true;
    alert(`Attendance for ${formatDate(date)} is approved and locked. Unlock the day before you ${action}.`);
    return false;
  };

  const upsertAttendanceRecord = (record) => {
    setData((prev) => {
      if (isAttendanceDayApproved(prev, record.date)) return prev;
      const list = [...(prev.attendance || [])];
      const idx = list.findIndex(
        (a) => !a.isDeleted && (
          (record.id && String(a.id) === String(record.id))
          || (String(a.userId) === String(record.userId) && a.date === record.date)
        )
      );
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...record, id: list[idx].id };
      } else {
        list.push(record);
      }
      return { ...prev, attendance: list };
    });
  };

  const openManualCreate = (e) => {
    if (!assertDayEditable(selectedDate, 'add a manual entry')) return;
    setAttDraftId(null);
    e?.preventDefault?.();
    e?.stopPropagation?.();
    const first = users[0];
    const cfg = SHIFT_TYPES[first?.shiftType === '12hr' ? '12hr' : '9hr'] || SHIFT_TYPES['9hr'];
    setAttEditingId(null);
    setAttForm({
      userId: String(first?.id || ''),
      date: selectedDate,
      shift: 'Day',
      inTime: cfg.start,
      outTime: cfg.end,
      statusCode: 'P',
      remark: ''
    });
    setAttModal(true);
  };

  const openManualEdit = (row) => {
    if (!assertDayEditable(selectedDate, 'edit this entry')) return;
    const existing = row.rawRecord;
    if (existing?.id && !guardEdit({
      moduleKey: 'attendance',
      moduleLabel: 'Attendance',
      record: existing,
      label: `${row.username || row.employeeId || 'Attendance'} ${selectedDate}`,
      path: '/attendance'
    })) return;
    setAttDraftId(null);
    setAttEditingId(existing?.id || null);
    setAttForm({
      userId: String(row.userId),
      date: selectedDate,
      shift: row.shift === 'Night' ? 'Night' : 'Day',
      inTime: row.inTime || '09:00',
      outTime: row.outTime || '18:30',
      statusCode: row.statusCode || (row.status === 'Absent' ? 'A' : 'P'),
      remark: row.remark || ''
    });
    setAttModal(true);
  };

  const submitManualAtt = (e) => {
    e.preventDefault();
    if (!assertDayEditable(attForm.date, 'save this entry')) return;
    const user = users.find((u) => String(u.id) === String(attForm.userId));
    if (!user) {
      alert('Please select an employee.');
      return;
    }
    let calc = { totalHours: 0, otHours: 0, isLate: false, isEarlyLeave: false };
    if (attForm.statusCode === 'P' || attForm.statusCode === 'HD') {
      calc = calculateTimes(attForm.inTime, attForm.outTime, attForm.shift, getShiftStdHours(user));
    }
    const category = getEmployeeCategory(user);
    const existing = (data.attendance || []).find(
      (a) => !a.isDeleted && (
        (attEditingId && String(a.id) === String(attEditingId))
        || (String(a.userId) === String(attForm.userId) && a.date === attForm.date)
      )
    );
    if (existing?.id && !ensureEditGrant('attendance', existing.id, {
      moduleLabel: 'Attendance',
      label: `${user.name || user.username} ${attForm.date}`,
      path: '/attendance'
    })) return;
    const record = {
      ...(existing || {}),
      id: existing?.id || attEditingId || `att-${attForm.userId}-${attForm.date}`,
      userId: user.id,
      date: attForm.date,
      username: user.name || user.username,
      employeeId: user.employeeId || '',
      department: user.department || 'General',
      shift: attForm.shift,
      inTime: attForm.inTime || '',
      outTime: attForm.outTime || '',
      statusCode: attForm.statusCode,
      status: STATUS_CODES[attForm.statusCode] || attForm.statusCode,
      totalHours: calc.totalHours,
      otHours: calc.otHours,
      isLate: calc.isLate,
      isEarlyLeave: calc.isEarlyLeave,
      remark: attForm.remark || '',
      source: 'manual',
      approvalStatus: category === 'Factory' ? (existing?.approvalStatus || 'Pending') : 'Not Applicable',
      updatedAt: new Date().toISOString(),
      createdAt: existing?.createdAt || new Date().toISOString()
    };
    upsertAttendanceRecord(record);
    if (existing?.id) consumeEditGrant('attendance', existing.id);
    if (attDraftId) deleteDraft(attDraftId);
    setAttDraftId(null);
    if (attForm.date !== selectedDate) setSelectedDate(attForm.date);
    setAttModal(false);
    setAttEditingId(null);
  };

  // Synchronize biometric devices
  const handleSyncBiometric = async () => {
    setSyncBusy(true);
    await new Promise((r) => setTimeout(r, 600));
    const { result, next } = applyEsslSyncToState(data, new Date());
    setData(next);
    setSyncBusy(false);
    alert(result.imported || result.added || result.updated
      ? `Biometric Sync Complete!\n${result.imported} raw punches fetched → ${result.added} attendance created, ${result.updated} updated.`
      : `Biometric Sync Complete!\nAlready up to date for ${selectedDate}.`
    );
  };

  // Build daily attendance rows dynamically for selectedDate
  const dailyRows = useMemo(() => {
    const existingAttendance = (data.attendance || []).filter((a) => a.date === selectedDate && !a.isDeleted);
    const attMap = new Map(existingAttendance.map((a) => [String(a.userId), a]));

    return users.map((u) => {
      const category = getEmployeeCategory(u);
      const attRecord = attMap.get(String(u.id));

      let inTime = attRecord?.inTime || '';
      let outTime = attRecord?.outTime || '';
      let statusCode = attRecord?.statusCode || (attRecord?.status === 'Absent' ? 'A' : 'P');
      let status = attRecord?.status || (statusCode === 'A' ? 'Absent' : statusCode === 'HD' ? 'Half Day' : statusCode === 'CL' || statusCode === 'SL' || statusCode === 'PL' ? 'On Leave' : 'Present');
      let approvalStatus = attRecord?.approvalStatus || (category === 'Factory' ? 'Pending' : 'Not Applicable');
      let remark = attRecord?.remark || '';
      let source = attRecord?.source || (u.esslId ? 'essl' : 'manual');

      // Check raw punches for this user on selectedDate if no custom times
      if (!inTime && u.esslId) {
        const userPunches = rawPunches
          .filter((p) => String(p.deviceUserId) === String(u.esslId) && p.punchDate === selectedDate)
          .sort((a, b) => String(a.punchTime).localeCompare(String(b.punchTime)));
        
        if (userPunches.length > 0) {
          inTime = userPunches[0].punchTime.slice(0, 5);
          if (userPunches.length > 1) {
            outTime = userPunches[userPunches.length - 1].punchTime.slice(0, 5);
          }
          status = 'Present';
          statusCode = 'P';
        }
      }

      // Default demo times if completely empty for present status
      if (status === 'Present' && !inTime) {
        inTime = category === 'Factory' ? '09:00' : '09:30';
        outTime = category === 'Factory' ? '18:30' : '18:00';
      }

      const shiftType = u.shiftType || '9hr';
      const calc = calculateTimes(inTime, outTime, 'Day', shiftType === '12hr' ? 12 : 9);
      const totalHours = attRecord?.totalHours != null ? Number(attRecord.totalHours) : calc.totalHours;

      if (!remark && calc.isLate) {
        remark = 'Late by 15 min';
      } else if (!remark && !inTime && status === 'Absent') {
        remark = 'No punch';
      }

      return {
        id: attRecord?.id || `daily-${u.id}-${selectedDate}`,
        userId: u.id,
        empId: u.employeeId || `EMP${String(u.id).slice(-3)}`,
        name: u.name || u.username || '',
        department: u.department || 'General',
        shift: shiftType === '12hr' ? 'Night' : 'Day',
        inTime,
        outTime,
        totalHours,
        status, // 'Present' | 'Absent' | 'Half Day' | 'On Leave'
        statusCode,
        approvalStatus, // 'Approved' | 'Pending' | 'Rejected' | 'Not Applicable'
        remark,
        category, // 'Factory' | 'Office'
        esslId: u.esslId || '',
        source,
        rawRecord: attRecord
      };
    });
  }, [users, selectedDate, data.attendance, rawPunches]);

  // Filtered rows for main display
  const filteredRows = useMemo(() => {
    return dailyRows.filter((r) => {
      // Category / Tab filter
      if (mainTab === 'factory' && r.category !== 'Factory') return false;
      if (mainTab === 'office' && r.category !== 'Office') return false;

      if (deptFilter && r.department !== deptFilter) return false;
      if (shiftFilter && r.shift !== shiftFilter) return false;
      if (empTypeFilter !== 'All' && r.category !== empTypeFilter) return false;

      const q = search.trim().toLowerCase();
      if (!q) return true;
      return [r.empId, r.name, r.department, r.shift, r.status, r.approvalStatus, r.remark]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [dailyRows, mainTab, deptFilter, shiftFilter, empTypeFilter, search]);

  // Factory employees rows
  const factoryRows = useMemo(() => dailyRows.filter((r) => r.category === 'Factory'), [dailyRows]);
  // Office employees rows
  const officeRows = useMemo(() => dailyRows.filter((r) => r.category === 'Office'), [dailyRows]);

  // Dynamic Statistics
  const stats = useMemo(() => {
    const list = mainTab === 'factory' ? factoryRows : dailyRows;
    return {
      total: list.length,
      approved: list.filter((r) => r.approvalStatus === 'Approved').length,
      pending: list.filter((r) => r.approvalStatus === 'Pending').length,
      absent: list.filter((r) => r.status === 'Absent').length,
      present: list.filter((r) => r.status === 'Present').length,
      onLeave: list.filter((r) => r.status === 'On Leave').length,
      halfDay: list.filter((r) => r.status === 'Half Day').length
    };
  }, [mainTab, factoryRows, dailyRows]);

  // Pagination for main table
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const pageRows = useMemo(
    () => filteredRows.slice((page - 1) * pageSize, page * pageSize),
    [filteredRows, page, pageSize]
  );

  // Bulk Selection Handlers
  const handleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedIds(pageRows.map((r) => r.id));
    } else {
      setSelectedIds([]);
    }
  };

  const handleToggleRow = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  };

  // Bulk Approval Actions
  const handleApproveSelected = (remarkText = '') => {
    if (!assertDayEditable(selectedDate, 'change approval')) return;
    if (!selectedIds.length) {
      alert('Select at least one employee row to approve.');
      return;
    }
    const currentAtt = [...(data.attendance || [])];
    const sharedRemark = String(remarkText || '').trim();
    selectedIds.forEach((rowId) => {
      const target = dailyRows.find((r) => r.id === rowId);
      if (!target) return;
      const idx = currentAtt.findIndex((a) => a.id === rowId || (a.userId === target.userId && a.date === selectedDate));
      const updatedItem = {
        ...(target.rawRecord || {}),
        id: target.id,
        userId: target.userId,
        date: selectedDate,
        approvalStatus: 'Approved',
        approvedAt: new Date().toISOString(),
        approvedBy: currentUser?.name || currentUser?.username || 'Admin',
        remark: sharedRemark || remarkDraft[rowId] || target.remark || '',
        updatedAt: new Date().toISOString()
      };
      if (idx >= 0) {
        currentAtt[idx] = { ...currentAtt[idx], ...updatedItem };
      } else {
        currentAtt.push(updatedItem);
      }
    });

    replaceAttendance(currentAtt);
    setSelectedIds([]);
    setBulkRemark('');
    setRemarkDraft({});
    alert(`Approved attendance for ${selectedIds.length} employee(s).`);
  };

  const saveApprovalRemark = (row, remark) => {
    if (!assertDayEditable(selectedDate, 'edit this remark')) return;
    upsertAttendanceRecord({
      ...(row.rawRecord || {}),
      id: row.rawRecord?.id || row.id,
      userId: row.userId,
      date: selectedDate,
      username: row.name,
      employeeId: row.empId,
      department: row.department,
      shift: row.shift,
      inTime: row.inTime,
      outTime: row.outTime,
      statusCode: row.statusCode,
      status: row.status,
      totalHours: row.totalHours,
      approvalStatus: row.approvalStatus === 'Not Applicable' ? 'Not Applicable' : (row.approvalStatus || 'Pending'),
      remark,
      source: row.source,
      updatedAt: new Date().toISOString()
    });
  };

  const handleRejectSelected = () => {
    if (!assertDayEditable(selectedDate, 'change approval')) return;
    if (!selectedIds.length) {
      alert('Select at least one employee row to reject/reset.');
      return;
    }
    const currentAtt = [...(data.attendance || [])];
    selectedIds.forEach((rowId) => {
      const target = dailyRows.find((r) => r.id === rowId);
      if (!target) return;
      const idx = currentAtt.findIndex((a) => a.id === rowId || (a.userId === target.userId && a.date === selectedDate));
      const updatedItem = {
        ...(target.rawRecord || {}),
        id: target.id,
        userId: target.userId,
        date: selectedDate,
        approvalStatus: 'Pending',
        updatedAt: new Date().toISOString()
      };
      if (idx >= 0) {
        currentAtt[idx] = { ...currentAtt[idx], ...updatedItem };
      } else {
        currentAtt.push(updatedItem);
      }
    });

    replaceAttendance(currentAtt);
    setSelectedIds([]);
    alert(`Reset status to Pending for ${selectedIds.length} employee(s).`);
  };

  const handleApproveDay = () => {
    if (!isAdmin) {
      alert('Only an administrator can approve the full day.');
      return;
    }
    if (dayApproved) {
      alert(`Attendance for ${formatDate(selectedDate)} is already approved.`);
      return;
    }
    if (!window.confirm(`Approve attendance for ${formatDate(selectedDate)}?\nAfter approval, no one can edit, add, or change entries for this day.`)) {
      return;
    }
    const stamp = new Date().toISOString();
    const approver = currentUser?.name || currentUser?.username || 'Admin';
    setData((prev) => {
      const attendance = (prev.attendance || []).map((row) => {
        if (row.isDeleted || row.date !== selectedDate) return row;
        return {
          ...row,
          approvalStatus: row.approvalStatus === 'Not Applicable' ? row.approvalStatus : 'Approved',
          approvedAt: stamp,
          approvedBy: approver,
          updatedAt: stamp
        };
      });
      return {
        ...prev,
        attendance,
        attendanceDayApprovals: {
          ...(prev.attendanceDayApprovals || {}),
          [selectedDate]: {
            date: selectedDate,
            approvedAt: stamp,
            approvedBy: approver
          }
        }
      };
    });
    setSelectedIds([]);
    alert(`Attendance for ${formatDate(selectedDate)} is approved and locked.`);
  };

  const handleUnlockDay = () => {
    if (!isAdmin) {
      alert('Only an administrator can unlock an approved day.');
      return;
    }
    if (!dayApproved) return;
    if (!window.confirm(`Unlock attendance for ${formatDate(selectedDate)}?\nEditing will be allowed again until the day is re-approved.`)) {
      return;
    }
    setData((prev) => {
      const next = { ...(prev.attendanceDayApprovals || {}) };
      delete next[selectedDate];
      return { ...prev, attendanceDayApprovals: next };
    });
  };

  // Export rows formatting
  const exportRows = filteredRows.map((r) => ({
    empId: r.empId,
    name: r.name,
    department: r.department,
    shift: r.shift,
    punchIn: formatTime(r.inTime),
    punchOut: formatTime(r.outTime),
    totalHours: formatTotalHours(r.totalHours),
    attendance: r.status,
    approval: r.approvalStatus,
    remark: r.remark || '-'
  }));

  const departmentOptions = [...new Set([...DEPARTMENTS, ...users.map((u) => u.department).filter(Boolean)])];
  const approvalDepartments = [...new Set(dailyRows.filter((row) => row.approvalStatus !== 'Not Applicable').map((row) => row.department).filter(Boolean))];

  const approvalRows = useMemo(() => dailyRows.filter((row) => {
    if (row.approvalStatus === 'Not Applicable') return false;
    if (deptFilter && row.department !== deptFilter) return false;
    if (shiftFilter && row.shift !== shiftFilter) return false;
    if (workerFilter && String(row.userId) !== String(workerFilter)) return false;
    return true;
  }).map((row) => {
    const user = users.find((u) => String(u.id) === String(row.userId));
    const shiftName = row.shift === 'Night' ? 'Night' : 'Day';
    const stdHours = getShiftStdHours(user);
    const calc = calculateTimes(row.inTime, row.outTime, shiftName, stdHours);
    const slots = punchSlots(row, rawPunches, selectedDate);
    const pairs = [[slots[0], slots[1]], [slots[2], slots[3]]].filter(([inn, out]) => inn && out);
    const punchedHours = pairs.length > 1
      ? pairs.reduce((sum, [inn, out]) => sum + calculateTimes(inn, out, shiftName, stdHours).totalHours, 0)
      : null;
    const totalHours = punchedHours != null ? Number(punchedHours.toFixed(2)) : Number(row.totalHours) || 0;
    const otHours = punchedHours != null
      ? Number(Math.max(0, totalHours - stdHours).toFixed(2))
      : (row.rawRecord?.otHours != null ? Number(row.rawRecord.otHours) : calc.otHours);
    const shiftType = user?.shiftType === '12hr' ? '12h' : '9h';
    return {
      ...row,
      totalHours,
      otHours,
      slots,
      shiftLabel: `${row.shift} (${shiftType})`
    };
  }), [dailyRows, deptFilter, shiftFilter, workerFilter, users, rawPunches, selectedDate]);

  const pendingApprovalRows = approvalRows.filter((row) => row.approvalStatus === 'Pending');
  const approvedApprovalRows = approvalRows.filter((row) => row.approvalStatus === 'Approved');
  const approvalTableRows = approvalTab === 'approved' ? approvedApprovalRows : pendingApprovalRows;
  const approvalStats = {
    total: approvalRows.length,
    approved: approvalRows.filter((row) => row.approvalStatus === 'Approved').length,
    pending: pendingApprovalRows.length,
    otWorkers: approvalRows.filter((row) => Number(row.otHours) > 0).length,
    otHours: approvalRows.reduce((sum, row) => sum + (Number(row.otHours) || 0), 0),
    maxHours: approvalRows.reduce((max, row) => Math.max(max, Number(row.totalHours) || 0), 0)
  };
  const selectedApprovalRows = approvalTableRows.filter((row) => selectedIds.includes(row.id));
  const selectedHours = selectedApprovalRows.reduce((sum, row) => sum + (Number(row.totalHours) || 0), 0);
  const selectedOtHours = selectedApprovalRows.reduce((sum, row) => sum + (Number(row.otHours) || 0), 0);

  return (
    <div className="pm-page" style={{ paddingBottom: '2.5rem' }}>
      {approvalView && (
        <div className="da-page">
          <header className="da-header">
            <div>
              <h1>Daily Attendance Approval</h1>
              <p>Review, finalise and approve today&apos;s punches, work hours and overtime. Once approved, the attendance will be locked.</p>
            </div>
            <div className="da-workflow">
              <strong>Approval Workflow (Daily)</strong>
              <div>
                <span className="is-done"><CheckCircle2 size={14} /> 1. Review Punches</span>
                <i>→</i>
                <span className="is-current"><Clock size={14} /> 2. Adjust / Add OT</span>
                <i>→</i>
                <span className="is-done"><CheckCircle2 size={14} /> 3. Approve &amp; Lock</span>
              </div>
            </div>
          </header>

          <div className="da-filters">
            <button type="button" className="da-nav" onClick={() => shiftDate(-1)} aria-label="Previous day"><ChevronLeft size={16} /></button>
            <div className="da-date">
              <DateField className="input-field" value={selectedDate} onChange={(e) => { setSelectedDate(e.target.value); setPage(1); setSelectedIds([]); }} />
              <span>{approvalDateLabel(selectedDate)}</span>
            </div>
            <button type="button" className="da-nav" onClick={() => shiftDate(1)} aria-label="Next day"><ChevronRight size={16} /></button>
            <SearchableSelect className="input-field" allowCustom={false} remember={false} value={shiftFilter} onChange={(e) => { setShiftFilter(e.target.value); setSelectedIds([]); }}>
              <option value="">Shift : All Shifts</option>
              <option value="Day">Day (9h)</option>
              <option value="Night">Night (12h)</option>
            </SearchableSelect>
            <SearchableSelect className="input-field" allowCustom={false} remember={false} value={deptFilter} onChange={(e) => { setDeptFilter(e.target.value); setSelectedIds([]); }}>
              <option value="">Department : All</option>
              {approvalDepartments.map((dept) => <option key={dept} value={dept}>{dept}</option>)}
            </SearchableSelect>
            <SearchableSelect className="input-field" allowCustom={false} remember={false} value={workerFilter} onChange={(e) => { setWorkerFilter(e.target.value); setSelectedIds([]); }}>
              <option value="">Worker : All</option>
              {users.map((u) => <option key={u.id} value={String(u.id)}>{[u.employeeId, u.name || u.username].filter(Boolean).join(' - ')}</option>)}
            </SearchableSelect>
            <button type="button" className="btn btn-primary da-refresh" onClick={handleSyncBiometric} disabled={syncBusy}>
              <RefreshCw size={15} className={syncBusy ? 'esm-spin' : ''} /> {syncBusy ? 'Refreshing...' : 'Refresh'}
            </button>
            {isAdmin && (
              dayApproved ? (
                <button type="button" className="btn" onClick={handleUnlockDay}>Unlock Day</button>
              ) : (
                <button type="button" className="btn" onClick={handleApproveDay}>Approve &amp; Lock</button>
              )
            )}
          </div>

          <div className="da-kpis">
            <div className="da-kpi"><span><Users size={16} /></span><em>Total Workers</em><strong>{approvalStats.total}</strong></div>
            <div className="da-kpi is-approved"><span><CheckCircle2 size={16} /></span><em>Approved</em><strong>{approvalStats.approved}</strong></div>
            <div className="da-kpi is-pending"><span><Clock size={16} /></span><em>Pending</em><strong>{approvalStats.pending}</strong></div>
            <div className="da-kpi is-ot"><span><Clock size={16} /></span><em>OT Workers</em><strong>{approvalStats.otWorkers}</strong></div>
            <div className="da-kpi is-hours"><span><FileText size={16} /></span><em>OT Hours (Total)</em><strong>{formatHourClock(approvalStats.otHours)}</strong></div>
            <div className="da-kpi is-max"><span><Calendar size={16} /></span><em>Max Continuous Hours</em><strong>{formatHourClock(approvalStats.maxHours)}</strong></div>
          </div>

          <div className="da-note">
            <Info size={15} />
            <span>Note: Employees may work beyond 12 hours (e.g., 24/36 hours). Attendance is captured in 12-hour punches (IN/OUT), and total work hours are calculated from all punches within the shift period.</span>
          </div>

          {dayApproved && (
            <div className="da-locked">This day is approved and locked. Unlock it before changing attendance.</div>
          )}

          <div className="da-tabs">
            <button type="button" className={approvalTab === 'pending' ? 'is-active' : ''} onClick={() => { setApprovalTab('pending'); setSelectedIds([]); }}>Pending Approval ({pendingApprovalRows.length})</button>
            <button type="button" className={approvalTab === 'approved' ? 'is-active' : ''} onClick={() => { setApprovalTab('approved'); setSelectedIds([]); }}>Approved ({approvedApprovalRows.length})</button>
          </div>

          <div className="da-table-card">
            <div className="pm-table-wrap">
              <table className="pm-table da-table">
                <thead>
                  <tr>
                    <th rowSpan={2}>
                      <input
                        type="checkbox"
                        checked={approvalTableRows.length > 0 && approvalTableRows.every((row) => selectedIds.includes(row.id))}
                        onChange={(e) => setSelectedIds(e.target.checked ? approvalTableRows.map((row) => row.id) : [])}
                      />
                    </th>
                    <th rowSpan={2}>Sr. No.</th>
                    <th rowSpan={2}>Emp ID</th>
                    <th rowSpan={2}>Employee Name</th>
                    <th rowSpan={2}>Department</th>
                    <th rowSpan={2}>Shift</th>
                    <th colSpan={4}>Punches (12-Hour)</th>
                    <th rowSpan={2}>Total Hours</th>
                    <th rowSpan={2}>OT Hours</th>
                    <th rowSpan={2}>Attendance Type</th>
                    <th rowSpan={2}>Remarks (Supervisor)</th>
                    <th rowSpan={2}>Action</th>
                  </tr>
                  <tr>
                    <th>IN-1</th>
                    <th>OUT-1</th>
                    <th>IN-2</th>
                    <th>OUT-2</th>
                  </tr>
                </thead>
                <tbody>
                  {approvalTableRows.length === 0 ? (
                    <tr><td colSpan={15} className="pm-empty">No {approvalTab === 'approved' ? 'approved' : 'pending'} attendance for this filter.</td></tr>
                  ) : approvalTableRows.map((row, idx) => (
                    <tr key={row.id} className={selectedIds.includes(row.id) ? 'is-selected' : ''}>
                      <td><input type="checkbox" checked={selectedIds.includes(row.id)} disabled={dayApproved} onChange={() => handleToggleRow(row.id)} /></td>
                      <td>{idx + 1}</td>
                      <td>{row.empId}</td>
                      <td className="da-name">{row.name}</td>
                      <td>{row.department}</td>
                      <td><span className="da-shift">{row.shiftLabel}</span></td>
                      {row.slots.map((slot, slotIdx) => <td key={slotIdx}>{slot ? formatTime(slot) : '—'}</td>)}
                      <td>{formatHourClock(row.totalHours)}</td>
                      <td className={Number(row.otHours) > 0 ? 'da-ot' : ''}>{formatHourClock(row.otHours)}</td>
                      <td><span className={`da-type ${row.status === 'Present' ? 'is-present' : ''}`}>{row.status}</span></td>
                      <td>
                        <input
                          className="input-field da-remark"
                          value={remarkDraft[row.id] ?? (row.remark || '')}
                          placeholder="—"
                          disabled={dayApproved || row.approvalStatus !== 'Pending'}
                          onChange={(e) => setRemarkDraft((prev) => ({ ...prev, [row.id]: e.target.value }))}
                          onBlur={(e) => {
                            const next = e.target.value;
                            if (next !== (row.remark || '')) saveApprovalRemark(row, next);
                          }}
                        />
                      </td>
                      <td>
                        <button type="button" className="da-edit" title="Adjust punches" disabled={dayApproved} onClick={() => openManualEdit(row)}>
                          <Edit2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="da-footer">
              <div className="da-footer-stats">
                <span>Selected: {selectedApprovalRows.length}</span>
                <span>Total Workers: {selectedApprovalRows.length}</span>
                <span>Total Hours: {formatHourClock(selectedHours)}</span>
                <span>Total OT Hours: {formatHourClock(selectedOtHours)}</span>
                <label>
                  Bulk Remark:
                  <input className="input-field" value={bulkRemark} disabled={dayApproved} onChange={(e) => setBulkRemark(e.target.value)} placeholder="Add remark for selected employees..." />
                </label>
              </div>
              <div className="da-footer-actions">
                <button type="button" className="btn da-approve" disabled={dayApproved || approvalTab !== 'pending' || selectedApprovalRows.length === 0} onClick={() => handleApproveSelected(bulkRemark)}>
                  <Check size={15} /> Approve Selected ({selectedApprovalRows.length})
                </button>
                <button type="button" className="btn" onClick={() => { setSelectedIds([]); setBulkRemark(''); }}>
                  <X size={15} /> Cancel
                </button>
              </div>
            </div>
          </div>

          <div className="da-after">
            <Shield size={15} />
            <span><strong>After Approval :</strong> The attendance for the selected employees will be locked. The supervisor will not be able to edit it. Any changes can only be made by an authorised HR/Admin user.</span>
          </div>
        </div>
      )}

      {!approvalView && (
      <>
      
      {/* HEADER BAR */}
      <header style={{
        marginBottom: '1.5rem',
        display: 'flex',
        justify: 'space-between',
        alignItems: 'center',
        background: 'var(--bg-card)',
        padding: '1.25rem 1.5rem',
        borderRadius: '12px',
        border: '1px solid var(--border-color)',
        flexWrap: 'wrap',
        gap: '1rem'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
          <div style={{
            background: 'rgba(155, 98, 196, 0.1)',
            color: 'var(--accent-primary)',
            width: 44,
            height: 44,
            borderRadius: '10px',
            display: 'flex',
            alignItems: 'center',
            justify: 'center'
          }}>
            <Calendar size={24} />
          </div>
          <div>
            <h1 style={{ fontSize: '1.75rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
              Daily Attendance Approval
            </h1>
            <p style={{ color: 'var(--text-muted)', margin: '0.15rem 0 0', fontSize: '0.88rem' }}>
              Review the day, approve it once, then attendance stays locked.
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          {isAdmin && (
            dayApproved ? (
              <button
                type="button"
                className="btn"
                onClick={handleUnlockDay}
                style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', padding: '0.65rem 1.25rem', border: '1px solid #f59e0b', color: '#b45309', background: '#fffbeb' }}
              >
                <Shield size={16} /> Unlock Day
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleApproveDay}
                style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', padding: '0.65rem 1.25rem', background: '#047857' }}
              >
                <CheckCircle2 size={16} /> Approve Day
              </button>
            )
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={openManualCreate}
            disabled={dayApproved}
            title={dayApproved ? 'This day is approved and locked' : 'Add manual attendance'}
            style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', padding: '0.65rem 1.25rem', background: '#5b1c85', opacity: dayApproved ? 0.55 : 1 }}
          >
            <Plus size={16} /> Manual Entry
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleSyncBiometric}
            disabled={syncBusy}
            style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', padding: '0.65rem 1.25rem', background: '#9b62c4' }}
          >
            <RefreshCw size={16} className={syncBusy ? 'esm-spin' : ''} />
            {syncBusy ? 'Syncing...' : 'Sync from Biometric'}
          </button>
          
          <ExportButton
            data={exportRows}
            columns={[
              { label: 'Emp ID', key: 'empId' },
              { label: 'Name', key: 'name' },
              { label: 'Department', key: 'department' },
              { label: 'Shift', key: 'shift' },
              { label: 'Punch In', key: 'punchIn' },
              { label: 'Punch Out', key: 'punchOut' },
              { label: 'Total Hours', key: 'totalHours' },
              { label: 'Attendance Status', key: 'attendance' },
              { label: 'Approval Status', key: 'approval' },
              { label: 'Remarks', key: 'remark' }
            ]}
            filename={`Daily_Attendance_${selectedDate}`}
            title="Daily Attendance Report"
          />
        </div>
      </header>
      <DraftTray module="attendance" onOpen={(draft) => {
        const draftDate = draft.payload?.date || selectedDate;
        if (!assertDayEditable(draftDate, 'open this draft')) return;
        setAttForm((prev) => ({ ...prev, ...(draft.payload || {}) }));
        setAttEditingId(draft.sourceId || null);
        setAttDraftId(draft.id);
        setAttModal(true);
      }} />

      {dayApproved && (
        <div style={{
          marginBottom: '1rem',
          padding: '0.85rem 1.1rem',
          borderRadius: '10px',
          border: '1px solid #a7f3d0',
          background: '#ecfdf5',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          flexWrap: 'wrap'
        }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.55rem' }}>
            <CheckCircle2 size={18} color="#047857" style={{ marginTop: 2, flexShrink: 0 }} />
            <div>
              <strong style={{ display: 'block', color: '#047857', fontSize: '0.9rem' }}>
                {formatDate(selectedDate)} is approved
              </strong>
              <span style={{ fontSize: '0.8rem', color: '#065f46' }}>
                Approved by {dayLock.approvedBy || 'Admin'}
                {dayLock.approvedAt ? ` · ${formatDateTime(dayLock.approvedAt)}` : ''}.
                Entries for this day cannot be edited.
              </span>
            </div>
          </div>
        </div>
      )}

      {/* FILTER & CONTROL BAR (ROW 1) */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
        gap: '0.85rem',
        marginBottom: '1.25rem',
        alignItems: 'center',
        flexWrap: 'wrap'
      }}>
        {/* Date Selector with prev/next arrows */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '0 0.5rem'
        }}>
          <button
            type="button"
            onClick={() => shiftDate(-1)}
            style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '0.5rem', color: 'var(--text-muted)' }}
            title="Previous Day"
          >
            <ChevronLeft size={16} />
          </button>
          
          <DateField
            className="input-field"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            style={{ border: 'none', background: 'transparent', width: '135px', textAlign: 'center', fontWeight: 700, fontSize: '0.9rem' }}
          />

          <button
            type="button"
            onClick={() => shiftDate(1)}
            style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '0.5rem', color: 'var(--text-muted)' }}
            title="Next Day"
          >
            <ChevronRight size={16} />
          </button>
        </div>

        {/* Department Filter */}
        <div style={{ display: 'flex', alignItems: 'center', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0 0.85rem', minWidth: '170px' }}>
          <Briefcase size={16} color="#9b62c4" />
          <SearchableSelect
            className="input-field"
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            placeholder="All Departments"
            style={{ border: 'none', background: 'transparent', padding: '0.75rem 0.5rem', width: '100%', outline: 'none', fontSize: '0.85rem' }}
          >
            <option value="">All Departments</option>
            {departmentOptions.map((d) => <option key={d} value={d}>{d}</option>)}
          </SearchableSelect>
        </div>

        {/* Shift Filter */}
        <div style={{ display: 'flex', alignItems: 'center', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0 0.85rem', minWidth: '140px' }}>
          <Clock size={16} color="#9b62c4" />
          <SearchableSelect
            className="input-field"
            allowCustom={false}
            value={shiftFilter}
            onChange={(e) => setShiftFilter(e.target.value)}
            style={{ border: 'none', background: 'transparent', padding: '0.75rem 0.5rem', width: '100%', outline: 'none', fontSize: '0.85rem' }}
          >
            <option value="">All Shifts</option>
            <option value="Day">Day Shift</option>
            <option value="Night">Night Shift</option>
          </SearchableSelect>
        </div>

        {/* Employee Type Filter */}
        <div style={{ display: 'flex', alignItems: 'center', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0 0.85rem', minWidth: '170px' }}>
          <Users size={16} color="#9b62c4" />
          <SearchableSelect
            className="input-field"
            allowCustom={false}
            value={empTypeFilter}
            onChange={(e) => setEmpTypeFilter(e.target.value)}
            style={{ border: 'none', background: 'transparent', padding: '0.75rem 0.5rem', width: '100%', outline: 'none', fontSize: '0.85rem' }}
          >
            <option value="All">All Employees</option>
            <option value="Factory">Factory Employees</option>
            <option value="Office">Office Employees</option>
          </SearchableSelect>
        </div>

        {/* Search Input */}
        <div style={{ display: 'flex', alignItems: 'center', background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0 0.85rem' }}>
          <Search size={16} color="#94a3b8" />
          <input
            type="text"
            placeholder="Search by Name / Emp ID..."
            style={{ border: 'none', background: 'transparent', padding: '0.75rem 0.5rem', width: '100%', outline: 'none', fontSize: '0.85rem' }}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {/* STATS / KPI SUMMARY CARDS (ROW 2) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
        {/* Total Factory Employees Card */}
        <div style={{ background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: '12px', padding: '1rem 1.25rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ background: 'rgba(155, 98, 196, 0.15)', color: '#9b62c4', width: 42, height: 42, borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Users size={20} />
          </div>
          <div>
            <span style={{ fontSize: '0.78rem', color: '#6d28d9', fontWeight: 600, display: 'block' }}>
              {mainTab === 'factory' ? 'Factory Employees' : 'Total Employees'}
            </span>
            <strong style={{ fontSize: '1.6rem', fontWeight: 800, color: '#4c1d95' }}>{stats.total}</strong>
          </div>
        </div>

        {/* Approved Card */}
        <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '12px', padding: '1rem 1.25rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ background: '#d1fae5', color: '#047857', width: 42, height: 42, borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <CheckCircle2 size={20} />
          </div>
          <div>
            <span style={{ fontSize: '0.78rem', color: '#047857', fontWeight: 600, display: 'block' }}>Approved</span>
            <strong style={{ fontSize: '1.6rem', fontWeight: 800, color: '#065f46' }}>{stats.approved}</strong>
          </div>
        </div>

        {/* Pending Card */}
        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '12px', padding: '1rem 1.25rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ background: '#fef3c7', color: '#d97706', width: 42, height: 42, borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Clock size={20} />
          </div>
          <div>
            <span style={{ fontSize: '0.78rem', color: '#b45309', fontWeight: 600, display: 'block' }}>Pending</span>
            <strong style={{ fontSize: '1.6rem', fontWeight: 800, color: '#92400e' }}>{stats.pending}</strong>
          </div>
        </div>

        {/* Absent Card */}
        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '12px', padding: '1rem 1.25rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ background: '#fee2e2', color: '#dc2626', width: 42, height: 42, borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <XCircle size={20} />
          </div>
          <div>
            <span style={{ fontSize: '0.78rem', color: '#dc2626', fontWeight: 600, display: 'block' }}>Absent</span>
            <strong style={{ fontSize: '1.6rem', fontWeight: 800, color: '#991b1b' }}>{stats.absent}</strong>
          </div>
        </div>
      </div>

      {/* 2-COLUMN MAIN CONTENT LAYOUT */}
      <div className="att-main-grid" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 300px', gap: '1.5rem', alignItems: 'start' }}>
        
        {/* LEFT COLUMN: MAIN TABLE VIEW */}
        <div style={{ background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-color)', padding: '1.25rem', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.02)' }}>
          
          {/* Main Table View Switcher Bar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.85rem' }}>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button
                type="button"
                onClick={() => { setMainTab('factory'); setPage(1); }}
                style={{
                  padding: '6px 14px',
                  borderRadius: '6px',
                  border: 'none',
                  fontSize: '0.82rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: mainTab === 'factory' ? '#9b62c4' : '#f1f5f9',
                  color: mainTab === 'factory' ? '#fff' : 'var(--text-muted)'
                }}
              >
                Factory Employees ({factoryRows.length})
              </button>
              <button
                type="button"
                onClick={() => { setMainTab('office'); setPage(1); }}
                style={{
                  padding: '6px 14px',
                  borderRadius: '6px',
                  border: 'none',
                  fontSize: '0.82rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: mainTab === 'office' ? '#9b62c4' : '#f1f5f9',
                  color: mainTab === 'office' ? '#fff' : 'var(--text-muted)'
                }}
              >
                Office Employees ({officeRows.length})
              </button>
            </div>

            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              Showing {filteredRows.length} record(s)
            </span>
          </div>

          {/* TABLE CONTAINER */}
          <div className="pm-table-wrap" style={{ overflowX: 'auto' }}>
            <table className="pm-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid var(--border-color)', textAlign: 'left' }}>
                  <th style={{ padding: '10px 8px', width: '36px' }}>
                    <input
                      type="checkbox"
                      onChange={handleSelectAll}
                      checked={pageRows.length > 0 && pageRows.every((r) => selectedIds.includes(r.id))}
                    />
                  </th>
                  <th style={{ padding: '10px 8px' }}>Sr. No</th>
                  <th style={{ padding: '10px 8px' }}>Emp ID</th>
                  <th style={{ padding: '10px 8px' }}>Name</th>
                  <th style={{ padding: '10px 8px' }}>Department</th>
                  <th style={{ padding: '10px 8px' }}>Shift</th>
                  <th style={{ padding: '10px 8px' }}>Punch In <br/><span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 400 }}>(From Machine)</span></th>
                  <th style={{ padding: '10px 8px' }}>Punch Out <br/><span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 400 }}>(From Machine)</span></th>
                  <th style={{ padding: '10px 8px' }}>Total Hours</th>
                  <th style={{ padding: '10px 8px' }}>Attendance</th>
                  <th style={{ padding: '10px 8px' }}>Approval <br/><span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 400 }}>(Factory Only)</span></th>
                  <th style={{ padding: '10px 8px' }}>Remarks</th>
                  <th style={{ padding: '10px 8px', textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="pm-empty" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>
                      No attendance records found matching filters for {formatDate(selectedDate)}.
                    </td>
                  </tr>
                ) : (
                  pageRows.map((r, idx) => {
                    const isSelected = selectedIds.includes(r.id);
                    return (
                      <tr key={r.id} style={{ borderBottom: '1px solid var(--border-color)', background: isSelected ? 'rgba(155, 98, 196, 0.04)' : 'transparent' }}>
                        <td style={{ padding: '10px 8px' }}>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => handleToggleRow(r.id)}
                          />
                        </td>
                        <td style={{ padding: '10px 8px' }}>{(page - 1) * pageSize + idx + 1}</td>
                        <td style={{ padding: '10px 8px', fontWeight: 700, color: 'var(--text-main)' }}>
                          {r.empId}
                        </td>
                        <td style={{ padding: '10px 8px', fontWeight: 600 }}>
                          {r.name}
                        </td>
                        <td style={{ padding: '10px 8px', color: 'var(--text-muted)' }}>
                          {r.department}
                        </td>
                        <td style={{ padding: '10px 8px' }}>
                          <span className="esm-chip">{r.shift}</span>
                        </td>
                        <td style={{ padding: '10px 8px', fontWeight: 600, color: r.inTime ? '#047857' : 'var(--text-muted)' }}>
                          {formatTime(r.inTime)}
                        </td>
                        <td style={{ padding: '10px 8px', fontWeight: 600, color: r.outTime ? '#047857' : 'var(--text-muted)' }}>
                          {formatTime(r.outTime)}
                        </td>
                        <td style={{ padding: '10px 8px', fontWeight: 700 }}>
                          {formatTotalHours(r.totalHours)}
                        </td>
                        
                        {/* ATTENDANCE BADGE */}
                        <td style={{ padding: '10px 8px' }}>
                          <span style={{
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            padding: '3px 9px',
                            borderRadius: '10px',
                            background: r.status === 'Present' ? '#ecfdf5' : r.status === 'Absent' ? '#fef2f2' : r.status === 'On Leave' ? '#f3e8ff' : '#fffbeb',
                            color: r.status === 'Present' ? '#047857' : r.status === 'Absent' ? '#dc2626' : r.status === 'On Leave' ? '#7e22ce' : '#d97706',
                            border: `1px solid ${r.status === 'Present' ? '#a7f3d0' : r.status === 'Absent' ? '#fecaca' : r.status === 'On Leave' ? '#e9d5ff' : '#fde68a'}`,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px'
                          }}>
                            {r.status}
                          </span>
                        </td>

                        {/* APPROVAL BADGE */}
                        <td style={{ padding: '10px 8px' }}>
                          <span style={{
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            padding: '3px 9px',
                            borderRadius: '10px',
                            background: r.approvalStatus === 'Approved' ? '#ecfdf5' : r.approvalStatus === 'Pending' ? '#fffbeb' : '#f1f5f9',
                            color: r.approvalStatus === 'Approved' ? '#047857' : r.approvalStatus === 'Pending' ? '#d97706' : '#64748b',
                            border: `1px solid ${r.approvalStatus === 'Approved' ? '#a7f3d0' : r.approvalStatus === 'Pending' ? '#fde68a' : '#cbd5e1'}`,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px'
                          }}>
                            {r.approvalStatus}
                          </span>
                        </td>

                        <td style={{ padding: '10px 8px', color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                          {r.remark || '-'}
                        </td>

                        <td style={{ padding: '10px 8px', textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: '0.35rem', justifyContent: 'flex-end' }}>
                            {!dayApproved && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => openManualEdit(r)}
                                title="Manual entry / edit"
                                style={{ padding: '4px 10px', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '4px', border: '1px solid var(--border-color)' }}
                              >
                                <Edit2 size={13} /> {r.category === 'Office' || r.source === 'manual' ? 'Manual' : 'Edit'}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setViewingRow(r)}
                              style={{ padding: '4px 10px', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '4px', border: '1px solid var(--border-color)' }}
                            >
                              <Eye size={13} /> View
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* OFFICE EMPLOYEES BANNER SECTION (When in Factory view) */}
          {mainTab === 'factory' && officeRows.length > 0 && (
            <div style={{ marginTop: '1.5rem', border: '1px solid #e2e8f0', borderRadius: '8px', overflow: 'hidden' }}>
              <div style={{ background: '#f8fafc', padding: '0.65rem 1rem', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600, borderBottom: '1px solid #e2e8f0' }}>
                <Info size={15} color="#9b62c4" />
                <span>Office Employees (Manual Entry – Not Visible for Factory Approval)</span>
              </div>
              <div style={{ padding: '0.5rem 1rem', background: '#fafafa', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                {officeRows.slice(0, 3).map((off) => (
                  <div key={off.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px border-dash #e2e8f0' }}>
                    <span><strong>{off.empId}</strong> {off.name} ({off.department})</span>
                    <span>In: {formatTime(off.inTime)} | Out: {formatTime(off.outTime)} | {off.status}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* PAGINATION FOOTER */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid var(--border-color)', fontSize: '0.82rem' }}>
            <span style={{ color: 'var(--text-muted)' }}>
              Showing {pageRows.length ? (page - 1) * pageSize + 1 : 0} to {Math.min(page * pageSize, filteredRows.length)} of {filteredRows.length} {mainTab} employees
            </span>

            {totalPages > 1 && (
              <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                  style={{ padding: '4px 8px' }}
                >
                  <ChevronLeft size={14} />
                </button>
                {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPage(p)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '4px',
                      border: '1px solid var(--border-color)',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      background: page === p ? '#9b62c4' : '#fff',
                      color: page === p ? '#fff' : 'var(--text-main)'
                    }}
                  >
                    {p}
                  </button>
                ))}
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage(page + 1)}
                  style={{ padding: '4px 8px' }}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
          </div>

        </div>

        {/* RIGHT COLUMN: SIDEBAR CARDS */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

          {/* SIDEBAR TABS SWITCHER */}
          <div style={{ display: 'flex', background: '#f1f5f9', padding: '4px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
            <button
              type="button"
              onClick={() => { setMainTab('factory'); setPage(1); }}
              style={{
                flex: 1,
                padding: '6px 8px',
                borderRadius: '6px',
                border: 'none',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer',
                background: mainTab === 'factory' ? '#fff' : 'transparent',
                color: mainTab === 'factory' ? '#9b62c4' : 'var(--text-muted)',
                boxShadow: mainTab === 'factory' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
              }}
            >
              Factory (Biometric)
            </button>
            <button
              type="button"
              onClick={() => { setMainTab('office'); setPage(1); }}
              style={{
                flex: 1,
                padding: '6px 8px',
                borderRadius: '6px',
                border: 'none',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer',
                background: mainTab === 'office' ? '#fff' : 'transparent',
                color: mainTab === 'office' ? '#9b62c4' : 'var(--text-muted)',
                boxShadow: mainTab === 'office' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
              }}
            >
              Office (Manual)
            </button>
          </div>

          {/* CARD 1: APPROVAL ACTIONS */}
          <div style={{ background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-color)', padding: '1.25rem', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.02)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
              <Shield size={18} color="#9b62c4" />
              <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 800, color: 'var(--text-main)' }}>
                Approval Actions
              </h3>
            </div>
            <p style={{ margin: '0 0 1rem 0', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              {dayApproved
                ? 'This day is locked. Unlock it before changing any attendance.'
                : 'Approve selected rows, or approve the full day to lock editing.'}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
              {isAdmin && (
                dayApproved ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={handleUnlockDay}
                    style={{ width: '100%', padding: '0.65rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', border: '1px solid #f59e0b', color: '#b45309', background: '#fffbeb' }}
                  >
                    <Shield size={16} /> Unlock Day
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleApproveDay}
                    style={{ width: '100%', background: '#047857', padding: '0.65rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}
                  >
                    <CheckCircle2 size={16} /> Approve Day
                  </button>
                )
              )}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleApproveSelected()}
                disabled={dayApproved}
                style={{ width: '100%', background: '#9b62c4', padding: '0.65rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', opacity: dayApproved ? 0.55 : 1 }}
              >
                <Check size={16} /> Approve Selected ({selectedIds.length})
              </button>
              <button
                type="button"
                className="btn pm-btn-outline danger"
                onClick={handleRejectSelected}
                disabled={dayApproved}
                style={{ width: '100%', padding: '0.65rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', opacity: dayApproved ? 0.55 : 1 }}
              >
                <X size={16} /> Reject Selected ({selectedIds.length})
              </button>
            </div>
          </div>

          {/* CARD 2: ATTENDANCE SUMMARY */}
          <div style={{ background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-color)', padding: '1.25rem', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.02)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.85rem' }}>
              <Calendar size={18} color="#9b62c4" />
              <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 800, color: 'var(--text-main)' }}>
                Attendance Summary
              </h3>
            </div>
            
            <div style={{ marginBottom: '1rem' }}>
              <DateField
                className="input-field"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                style={{ width: '100%', fontSize: '0.82rem', fontWeight: 600 }}
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', fontSize: '0.82rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-main)' }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#047857' }}></span> Present
                </span>
                <strong style={{ color: '#047857', fontWeight: 800 }}>{stats.present}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-main)' }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#dc2626' }}></span> Absent
                </span>
                <strong style={{ color: '#dc2626', fontWeight: 800 }}>{stats.absent}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-main)' }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#7e22ce' }}></span> On Leave
                </span>
                <strong style={{ color: '#7e22ce', fontWeight: 800 }}>{stats.onLeave}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-main)' }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#d97706' }}></span> Half Day
                </span>
                <strong style={{ color: '#d97706', fontWeight: 800 }}>{stats.halfDay}</strong>
              </div>
            </div>
          </div>

          {/* CARD 3: BIOMETRIC SOURCE */}
          <div style={{ background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--border-color)', padding: '1.25rem', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.02)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
              <Fingerprint size={18} color="#9b62c4" />
              <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 800, color: 'var(--text-main)' }}>
                Biometric Source
              </h3>
            </div>
            <p style={{ margin: '0 0 0.4rem 0', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Last Sync
            </p>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-main)' }}>
                {formatDate(selectedDate)} 09:15 AM
              </span>
              <span style={{ fontSize: '0.75rem', fontWeight: 700, padding: '2px 8px', borderRadius: '10px', background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0' }}>
                Synced
              </span>
            </div>
          </div>

          {/* CARD 4: INFORMATION NOTE */}
          <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: '12px', padding: '1.15rem' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem' }}>
              <Info size={18} color="#0284c7" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                <strong style={{ fontSize: '0.82rem', color: '#0369a1', display: 'block', marginBottom: '0.25rem' }}>
                  Note:
                </strong>
                <p style={{ margin: 0, fontSize: '0.78rem', color: '#0c4a6e', lineHeight: 1.45 }}>
                  Factory punches come from the biometric machine; office attendance is entered manually. After <strong>Approve Day</strong>, that date is locked and cannot be edited until an admin unlocks it.
                </p>
              </div>
            </div>
          </div>

        </div>

      </div>
      </>
      )}

      {/* DETAIL / EDIT PUNCH MODAL */}
      {viewingRow && (
        <div className="page-form-overlay" onClick={() => setViewingRow(null)}>
          <div className="modal-content" style={{ width: '520px', maxWidth: '95vw' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.85rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Calendar size={18} color="#9b62c4" />
                <h2 style={{ fontSize: '1.15rem', fontWeight: 800, margin: 0 }}>
                  Attendance Detail - {viewingRow.name}
                </h2>
              </div>
              <button type="button" className="btn" onClick={() => setViewingRow(null)} style={{ padding: '4px 8px' }}>
                <X size={16} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', fontSize: '0.85rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Employee ID:</span>
                <strong>{viewingRow.empId}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Department:</span>
                <strong>{viewingRow.department}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Shift:</span>
                <strong>{viewingRow.shift}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Punch In Time:</span>
                <strong>{formatTime(viewingRow.inTime)}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Punch Out Time:</span>
                <strong>{formatTime(viewingRow.outTime)}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Total Calculated Hours:</span>
                <strong>{formatTotalHours(viewingRow.totalHours)}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Current Status:</span>
                <strong>{viewingRow.status}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Approval Status:</span>
                <strong>{viewingRow.approvalStatus}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Remarks:</span>
                <span>{viewingRow.remark || 'None'}</span>
              </div>
            </div>

            <div style={{ marginTop: '1.5rem', display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
              {!dayApproved && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    if (!assertDayEditable(selectedDate, 'approve this entry')) return;
                    const currentAtt = [...(data.attendance || [])];
                    const idx = currentAtt.findIndex((a) => a.id === viewingRow.id || (a.userId === viewingRow.userId && a.date === selectedDate));
                    const updatedItem = {
                      ...(viewingRow.rawRecord || {}),
                      id: viewingRow.id,
                      userId: viewingRow.userId,
                      date: selectedDate,
                      approvalStatus: 'Approved',
                      approvedAt: new Date().toISOString(),
                      approvedBy: currentUser?.name || 'Admin',
                      updatedAt: new Date().toISOString()
                    };
                    if (idx >= 0) currentAtt[idx] = { ...currentAtt[idx], ...updatedItem };
                    else currentAtt.push(updatedItem);

                    replaceAttendance(currentAtt);
                    setViewingRow(null);
                  }}
                >
                  <CheckCircle2 size={16} /> Approve Entry
                </button>
              )}
              <button type="button" className="btn pm-btn-outline" onClick={() => setViewingRow(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {attModal && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 5000,
            background: 'rgba(31, 11, 56, 0.45)',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'center',
            padding: '4.5rem 1rem 2rem',
            overflowY: 'auto'
          }}
        >
          <div className="premium-card" style={{ maxWidth: 720, width: '100%', margin: '0 auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem' }}>
              <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800 }}>
                {attEditingId ? 'Edit Manual Attendance' : 'Manual Attendance Entry'}
              </h2>
              <button type="button" className="btn" onClick={() => setAttModal(false)}><X size={16} /></button>
            </div>
            <form onSubmit={submitManualAtt}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                <div className="form-group pm-field">
                  <label style={{ fontSize: '0.82rem', fontWeight: 600 }}>Date *</label>
                  <DateField className="input-field" required value={attForm.date} onChange={(e) => setAttForm({ ...attForm, date: e.target.value })} />
                </div>
                <div className="form-group pm-field">
                  <label style={{ fontSize: '0.82rem', fontWeight: 600 }}>Employee *</label>
                  <SearchableSelect className="input-field" required value={attForm.userId} onChange={(e) => setAttForm({ ...attForm, userId: e.target.value })}>
                    <option value="">Select employee</option>
                    {users.map((u) => (
                      <option key={u.id} value={String(u.id)}>
                        {u.employeeId ? `${u.employeeId} - ` : ''}{u.name || u.username}
                      </option>
                    ))}
                  </SearchableSelect>
                </div>
                <div className="form-group pm-field">
                  <label style={{ fontSize: '0.82rem', fontWeight: 600 }}>Status *</label>
                  <SearchableSelect className="input-field" value={attForm.statusCode} onChange={(e) => setAttForm({ ...attForm, statusCode: e.target.value })}>
                    {Object.entries(STATUS_CODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </SearchableSelect>
                </div>
                <div className="form-group pm-field">
                  <label style={{ fontSize: '0.82rem', fontWeight: 600 }}>Shift Band</label>
                  <SearchableSelect
                    className="input-field"
                    value={attForm.shift}
                    onChange={(e) => {
                      const shift = e.target.value;
                      const cfg = SHIFTS[shift] || SHIFTS.Day;
                      setAttForm({ ...attForm, shift, inTime: cfg.start, outTime: cfg.end });
                    }}
                  >
                    {Object.entries(SHIFTS).map(([k, v]) => (
                      <option key={k} value={k}>{k} ({v.start} – {v.end})</option>
                    ))}
                  </SearchableSelect>
                </div>
                {['P', 'HD'].includes(attForm.statusCode) && (
                  <>
                    <div className="form-group pm-field">
                      <label style={{ fontSize: '0.82rem', fontWeight: 600 }}>In Time</label>
                      <TimeField className="input-field" required value={attForm.inTime} onChange={(e) => setAttForm({ ...attForm, inTime: e.target.value })} />
                    </div>
                    <div className="form-group pm-field">
                      <label style={{ fontSize: '0.82rem', fontWeight: 600 }}>Out Time</label>
                      <TimeField className="input-field" required value={attForm.outTime} onChange={(e) => setAttForm({ ...attForm, outTime: e.target.value })} />
                    </div>
                  </>
                )}
                <div className="form-group pm-field" style={{ gridColumn: '1 / -1' }}>
                  <label style={{ fontSize: '0.82rem', fontWeight: 600 }}>Remark</label>
                  <input className="input-field" value={attForm.remark} onChange={(e) => setAttForm({ ...attForm, remark: e.target.value })} placeholder="Optional note" />
                </div>
              </div>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: '0.75rem 0 0' }}>
                Manual entries are saved for office staff and for any employee when biometric data is missing. Factory rows stay pending until approved.
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.25rem' }}>
                <button type="button" className="btn" onClick={() => { setAttDraftId(null); setAttModal(false); }}>Cancel</button>
                <SaveDraftButton
                  module="attendance"
                  title={attForm.date || 'Attendance'}
                  payload={attForm}
                  draftId={attDraftId}
                  sourceId={attEditingId || ''}
                  onSaved={() => { setAttDraftId(null); setAttModal(false); }}
                />
                <button type="submit" className="btn btn-primary">Save Entry</button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

    </div>
  );
};

export default DailyAttendance;

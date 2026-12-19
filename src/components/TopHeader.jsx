import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Bell, Calendar, Menu } from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { useNavigate } from 'react-router-dom';
import DateField from './DateField';
import { formatTime } from '../utils/dateUtils';
import { playNotificationTone, unlockNotificationAudio } from '../utils/notificationTone';

const TopHeader = ({ navOpen = false, onMenuClick }) => {
  const { data } = useAppContext();
  const { isAdmin } = useAuth();
  const { pendingEditRequests, myEditRequests, approveEditRequest, rejectEditRequest } = useEditApproval();
  const navigate = useNavigate();
  const headerRef = useRef(null);
  const seenAlertIds = useRef(null);
  const firedAlarmKeys = useRef(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [openPanel, setOpenPanel] = useState(null);
  const [pickedDate, setPickedDate] = useState(() => new Date().toISOString().slice(0, 10));

  const formattedDate = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });

  const alerts = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const tasks = (data?.tasks || [])
      .filter((task) => !task.isDeleted && task.status !== 'Completed')
      .map((task) => ({
        id: `task-${task.id}`,
        title: task.title || 'Task',
        detail: task.date ? `Due ${task.date}${task.time ? ` ${formatTime(task.time)}` : ''}` : 'Pending task',
        path: '/tasks'
      }));
    const pendingStaff = (data?.users || [])
      .filter((user) => !user.isDeleted && user.approvalStatus === 'Pending')
      .map((user) => ({
        id: `user-${user.id}`,
        title: user.name || user.employeeId || 'New employee',
        detail: 'Waiting for approval',
        path: '/employee-master'
      }));
    const pendingAttendance = (data?.attendance || [])
      .filter((row) => !row.isDeleted && row.date === today && row.approvalStatus === 'Pending')
      .slice(0, 8)
      .map((row) => ({
        id: `att-${row.id}`,
        title: row.username || row.employeeId || 'Attendance',
        detail: 'Attendance waiting for approval',
        path: `/attendance?date=${today}`
      }));
    const editAlerts = (isAdmin ? pendingEditRequests : myEditRequests.filter((r) => r.status === 'Pending' || r.status === 'Approved'))
      .map((request) => ({
        id: `edit-${request.id}`,
        requestId: request.id,
        title: isAdmin ? `${request.requestedByName} wants to edit` : `Edit ${request.status.toLowerCase()}`,
        detail: `${request.moduleLabel}: ${request.label}`,
        path: request.path || '/',
        kind: 'edit',
        status: request.status
      }));
    return [...editAlerts, ...tasks, ...pendingStaff, ...pendingAttendance].slice(0, 12);
  }, [data, isAdmin, myEditRequests, pendingEditRequests]);

  useEffect(() => {
    const unlock = () => unlockNotificationAudio();
    document.addEventListener('pointerdown', unlock, { once: true });
    document.addEventListener('keydown', unlock, { once: true });
    return () => {
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    const ids = alerts.map((alert) => alert.id);
    if (seenAlertIds.current == null) {
      seenAlertIds.current = new Set(ids);
      return;
    }
    const hasNew = ids.some((id) => !seenAlertIds.current.has(id));
    if (hasNew) playNotificationTone('notify');
    seenAlertIds.current = new Set(ids);
  }, [alerts]);

  useEffect(() => {
    const checkAlarms = () => {
      const now = new Date();
      const date = now.toISOString().slice(0, 10);
      const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      (data?.tasks || []).forEach((task) => {
        if (task.isDeleted || task.status === 'Completed' || !task.alarmEnabled) return;
        if (task.date !== date || task.time !== time) return;
        const key = `${task.id}|${task.date}|${task.time}`;
        if (firedAlarmKeys.current.has(key)) return;
        firedAlarmKeys.current.add(key);
        playNotificationTone('alarm');
      });
    };
    checkAlarms();
    const timer = setInterval(checkAlarms, 15000);
    return () => clearInterval(timer);
  }, [data?.tasks]);

  useEffect(() => {
    const close = (event) => {
      if (!headerRef.current?.contains(event.target)) setOpenPanel(null);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const handleSearchKeyDown = (e) => {
    if (e.key === 'Enter' && searchQuery.trim()) {
      navigate(`/under-process?search=${encodeURIComponent(searchQuery.trim())}`);
    }
  };

  const openDate = (value) => {
    setOpenPanel(null);
    navigate(`/attendance?date=${value}`);
  };

  return (
    <header className="top-header" ref={headerRef}>
      <button
        type="button"
        className="sidebar-menu-btn"
        aria-label={navOpen ? 'Close menu' : 'Open menu'}
        aria-expanded={navOpen}
        onClick={onMenuClick}
      >
        <Menu size={18} />
      </button>
      {/* Global Search Bar */}
      <div className="top-search-wrap">
        <Search size={17} className="top-search-icon" />
        <input
          type="text"
          className="top-search-input"
          placeholder="Search batches, parties, invoices, etc..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={handleSearchKeyDown}
        />
      </div>

      {/* Right Header Actions */}
      <div className="top-header-actions">
        {/* Notification Bell */}
        <div className="top-header-pop">
          <button
            type="button"
            className="top-header-btn top-bell-btn"
            title="Notifications"
            aria-expanded={openPanel === 'alerts'}
            onClick={() => setOpenPanel((panel) => (panel === 'alerts' ? null : 'alerts'))}
          >
            <Bell size={18} />
            {alerts.length > 0 && <span className="bell-badge">{alerts.length > 9 ? '9+' : alerts.length}</span>}
          </button>
          {openPanel === 'alerts' && (
            <div className="top-pop-panel" role="menu">
              <div className="top-pop-title">Notifications</div>
              {alerts.length === 0 ? (
                <p className="top-pop-empty">No pending alerts.</p>
              ) : alerts.map((alert) => (
                <div key={alert.id} className="top-pop-item" style={{ display: 'block' }}>
                  <button
                    type="button"
                    onClick={() => { setOpenPanel(null); navigate(alert.path); }}
                    style={{ background: 'transparent', border: 'none', padding: 0, textAlign: 'left', width: '100%', cursor: 'pointer', color: 'inherit' }}
                  >
                    <strong>{alert.title}</strong>
                    <span style={{ display: 'block' }}>{alert.detail}</span>
                  </button>
                  {isAdmin && alert.kind === 'edit' && alert.status === 'Pending' && (
                    <span style={{ display: 'flex', gap: '0.4rem', marginTop: '0.4rem' }}>
                      <button type="button" className="btn btn-primary" style={{ padding: '0.15rem 0.5rem', fontSize: '0.75rem' }} onClick={() => approveEditRequest(alert.requestId)}>Approve</button>
                      <button type="button" className="btn" style={{ padding: '0.15rem 0.5rem', fontSize: '0.75rem' }} onClick={() => rejectEditRequest(alert.requestId)}>Reject</button>
                    </span>
                  )}
                </div>
              ))}
              <button type="button" className="top-pop-all" onClick={() => { setOpenPanel(null); navigate('/tasks'); }}>
                Open Tasks & Alerts
              </button>
            </div>
          )}
        </div>

        <div className="top-header-pop">
          <button
            type="button"
            className="top-header-pill top-date-pill"
            title="Open attendance for a date"
            aria-expanded={openPanel === 'date'}
            onClick={() => setOpenPanel((panel) => (panel === 'date' ? null : 'date'))}
          >
            <Calendar size={15} />
            <span>{formattedDate}</span>
          </button>
          {openPanel === 'date' && (
            <div className="top-pop-panel top-date-panel">
              <div className="top-pop-title">Open attendance</div>
              <DateField
                className="input-field"
                value={pickedDate}
                onChange={(e) => setPickedDate(e.target.value)}
              />
              <button type="button" className="btn btn-primary" style={{ marginTop: '0.65rem', width: '100%' }} onClick={() => openDate(pickedDate)}>
                Open this date
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};

export default TopHeader;

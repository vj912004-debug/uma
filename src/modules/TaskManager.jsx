import { formatDate, formatTime, newestFirst } from '../utils/dateUtils';
import React, { useState, useEffect, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { ArrowLeft, Plus, Bell, Calendar, Clock, RotateCw, CheckCircle, Trash2, Pencil, Search, CheckCircle2, Hourglass } from 'lucide-react';
import SearchableSelect from '../components/SearchableSelect';
import ListFilterBar from '../components/ListFilterBar';
import DateField from '../components/DateField';
import TimeField from '../components/TimeField';
import ExportButton from '../components/ExportButton';
import { playNotificationTone } from '../utils/notificationTone';

const TaskManager = () => {
  const { data, updateData, updateItem, deleteItemSoftly, deleteDraft } = useAppContext();
  const { guardEdit, saveLockedEdit } = useEditApproval();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');

  const [form, setForm] = useState({
    title: '',
    date: new Date().toISOString().split('T')[0],
    time: '12:00',
    repeat: 'None', // 'None' | 'Daily' | 'Weekly' | 'Monthly' | 'Yearly'
    alarmEnabled: true,
    notes: '',
    status: 'Pending'
  });

  // ----------------------------------------------------
  // Live Alarm Checker
  // ----------------------------------------------------
  useEffect(() => {
    const checkAlarms = setInterval(() => {
      const now = new Date();
      const currentLocalDate = now.toISOString().split('T')[0];
      
      const hours = now.getHours().toString().padStart(2, '0');
      const minutes = now.getMinutes().toString().padStart(2, '0');
      const currentLocalTime = `${hours}:${minutes}`;

      const pendingTasks = (data.tasks || []).filter(t => t.status === 'Pending');

      pendingTasks.forEach(task => {
        if (task.date === currentLocalDate && task.time === currentLocalTime) {
          // Trigger alarm!
          if (task.alarmEnabled) {
            playNotificationTone('alarm');
            alert(`ALARM REMINDER: "${task.title}" is due now!\nNotes: ${task.notes || 'None'}`);
          }

          // Handle repeat logic! If repeated, shift date; otherwise, mark done!
          if (task.repeat === 'None') {
            updateItem('tasks', task.id, { ...task, status: 'Completed' });
          } else {
            let nextDate = new Date(task.date);
            if (task.repeat === 'Daily') {
              nextDate.setDate(nextDate.getDate() + 1);
            } else if (task.repeat === 'Weekly') {
              nextDate.setDate(nextDate.getDate() + 7);
            } else if (task.repeat === 'Monthly') {
              nextDate.setMonth(nextDate.getMonth() + 1);
            } else if (task.repeat === 'Yearly') {
              nextDate.setFullYear(nextDate.getFullYear() + 1);
            }
            const nextDateStr = nextDate.toISOString().split('T')[0];
            updateItem('tasks', task.id, { ...task, date: nextDateStr });
          }
        }
      });
    }, 30000); // Check every 30 seconds

    return () => clearInterval(checkAlarms);
  }, [data.tasks]);

  const handleEdit = (task) => {
    if (!guardEdit({ moduleKey: 'tasks', moduleLabel: 'Task', record: task, label: task?.title, path: '/tasks' })) return;
    setDraftId(null);
    setForm(task);
    setIsEditing(task.id);
    setIsModalOpen(true);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.title) return;

    if (isEditing) {
      if (!saveLockedEdit('tasks', isEditing, { ...form }, { moduleLabel: 'Task', label: form.title, path: '/tasks' })) return;
    } else {
      const newTask = {
        ...form,
        id: Date.now().toString(),
        createdAt: new Date().toISOString()
      };
      updateData('tasks', newTask);
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setIsEditing(null);
    setIsModalOpen(false);
    setForm({
      title: '',
      date: new Date().toISOString().split('T')[0],
      time: '12:00',
      repeat: 'None',
      alarmEnabled: true,
      notes: '',
      status: 'Pending'
    });
  };

  const toggleTaskStatus = (task) => {
    const nextStatus = task.status === 'Pending' ? 'Completed' : 'Pending';
    updateItem('tasks', task.id, { ...task, status: nextStatus });
  };

  const deleteTask = (id) => {
    if (window.confirm("Delete this task?")) {
      deleteItemSoftly('tasks', id);
    }
  };

  const statusOptions = useMemo(() => ['Pending', 'Completed'], []);
  const repeatOptions = useMemo(() => ['None', 'Daily', 'Weekly', 'Monthly', 'Yearly'], []);
  const filteredTasks = newestFirst((data.tasks || []).filter((t) => {
    if (partyFilter && (t.status || '') !== partyFilter) return false;
    if (productFilter && (t.repeat || '') !== productFilter) return false;
    if (!searchTerm) return true;
    const q = searchTerm.toLowerCase();
    return (
      (t.title || '').toLowerCase().includes(q) ||
      (t.notes || '').toLowerCase().includes(q)
    );
  }));

  const pendingTasks = filteredTasks.filter(t => t.status === 'Pending');
  const completedTasks = filteredTasks.filter(t => t.status === 'Completed');

  return (
    <div className="eway-page">
      <header className="eway-header">
        <div>
          <h1 className="eway-header-title">Task Reminders &amp; Alarms</h1>
          <p className="eway-header-sub">Configure calendar notifications, repeat schedules, and live alarm alerts.</p>
        </div>
        <div className="eway-header-actions">
          <ExportButton
            data={filteredTasks}
            columns={[
              { label: 'Title', key: 'title' },
              { label: 'Date', key: 'date' },
              { label: 'Time', key: 'time' },
              { label: 'Repeat', key: 'repeat' },
              { label: 'Status', key: 'status' },
              { label: 'Notes', key: 'notes' }
            ]}
            filename="Tasks"
            title="Task Reminders"
          />
          <button type="button" className="btn bpr-create-pill-btn" onClick={() => { setDraftId(null); setIsModalOpen(true); }}>
            <Plus size={15} /> Schedule Task
          </button>
        </div>
      </header>
      <DraftTray module="tasks" onOpen={(draft) => {
        const payload = draft.payload || {};
        const source = draft.sourceId
          ? (data.tasks || []).find((row) => String(row.id) === String(draft.sourceId) && !row.isDeleted)
          : null;
        setForm((prev) => ({ ...prev, ...payload }));
        setIsEditing(source ? source.id : null);
        setDraftId(draft.id);
        setIsModalOpen(true);
      }} />

      <div className="eway-kpi-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <div className="eway-kpi-card tone-total" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><Bell size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Total Reminders</span>
            <span className="eway-kpi-value">{filteredTasks.length}</span>
          </span>
        </div>
        <div className="eway-kpi-card tone-pending" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><Hourglass size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Active Pending</span>
            <span className="eway-kpi-value">{pendingTasks.length}</span>
          </span>
        </div>
        <div className="eway-kpi-card tone-generated" style={{ cursor: 'default' }}>
          <span className="eway-kpi-icon"><CheckCircle2 size={20} /></span>
          <span className="eway-kpi-body">
            <span className="eway-kpi-label">Completed</span>
            <span className="eway-kpi-value">{completedTasks.length}</span>
          </span>
        </div>
      </div>

      <div className="eway-filter-bar">
        <div className="eway-search-input-wrap">
          <Search size={16} className="eway-search-icon" />
          <input
            type="text"
            className="input-field eway-search-input"
            placeholder="Search task title or notes..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <div className="eway-filter-select">
          <SearchableSelect className="input-field" value={partyFilter} onChange={(e) => setPartyFilter(e.target.value)} placeholder="All Status" remember={false}>
            <option value="">All Status</option>
            {statusOptions.map((s) => <option key={s} value={s}>{s}</option>)}
          </SearchableSelect>
        </div>
        <div className="eway-filter-select">
          <SearchableSelect className="input-field" value={productFilter} onChange={(e) => setProductFilter(e.target.value)} placeholder="All Repeat" remember={false}>
            <option value="">All Repeat</option>
            {repeatOptions.map((r) => <option key={r} value={r}>{r}</option>)}
          </SearchableSelect>
        </div>
        <div className="eway-filter-actions">
          <button type="button" className="eway-reset-btn" title="Reset filters" onClick={() => { setSearchTerm(''); setPartyFilter(''); setProductFilter(''); }}>
            <RotateCw size={15} />
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.15rem' }}>
        <div className="eway-table-card">
          <h3 className="eway-table-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Bell size={17} style={{ color: '#5b1c85' }} />
            Active Reminders ({pendingTasks.length})
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {pendingTasks.length === 0 ? (
              <p style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2rem', fontSize: '0.85rem' }}>No active reminders scheduled.</p>
            ) : (
              pendingTasks.map(task => (
                <div key={task.id} style={{ padding: '0.85rem 1rem', borderRadius: '10px', border: '1px solid #e9d5ff', background: '#faf7ff', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
                  <div>
                    <h4 style={{ margin: '0 0 0.4rem 0', fontSize: '0.92rem', color: '#111827' }}>{task.title}</h4>
                    <div style={{ display: 'flex', gap: '0.85rem', fontSize: '0.75rem', color: '#4b5563', marginBottom: '0.35rem', flexWrap: 'wrap' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}><Calendar size={12} /> {formatDate(task.date)}</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}><Clock size={12} /> {formatTime(task.time) || task.time}</span>
                      {task.repeat !== 'None' && (
                        <span style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', color: '#5b1c85', fontWeight: 600 }}><RotateCw size={12} /> {task.repeat}</span>
                      )}
                    </div>
                    {task.notes && <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)' }}>{task.notes}</p>}
                  </div>
                  <div className="eway-row-actions">
                    <button type="button" className="eway-icon-btn" title="Edit Task" onClick={() => handleEdit(task)}>
                      <Pencil size={14} />
                    </button>
                    <button type="button" className="eway-icon-btn" style={{ color: '#16a34a' }} title="Complete Task" onClick={() => toggleTaskStatus(task)}>
                      <CheckCircle size={15} />
                    </button>
                    <button type="button" className="eway-icon-btn is-danger" title="Delete Task" onClick={() => deleteTask(task.id)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="eway-table-card">
          <h3 className="eway-table-title">History Logs ({completedTasks.length})</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {completedTasks.length === 0 ? (
              <p style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2rem', fontSize: '0.85rem' }}>No tasks completed yet.</p>
            ) : (
              completedTasks.map(task => (
                <div key={task.id} style={{ padding: '0.85rem 1rem', borderRadius: '10px', border: '1px solid #e5e7eb', background: '#f9fafb', opacity: 0.78, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <h4 style={{ margin: '0 0 0.2rem 0', fontSize: '0.88rem', color: 'var(--text-muted)', textDecoration: 'line-through' }}>{task.title}</h4>
                    <p style={{ margin: 0, fontSize: '0.72rem', color: 'var(--text-muted)' }}>Completed on {formatDate(task.date)} at {formatTime(task.time) || task.time}</p>
                  </div>
                  <button type="button" className="eway-icon-btn is-danger" onClick={() => deleteTask(task.id)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {isModalOpen && (
        <div className="page-form-overlay">
          <div className="erp-form-shell">
            <div className="erp-form-topbar">
              <div className="erp-form-topbar-left">
                <button type="button" className="erp-back-btn" onClick={() => { setDraftId(null); setIsModalOpen(false); }}>
                  <ArrowLeft size={14} /> Back
                </button>
                <h2 className="erp-form-title">{isEditing ? 'Edit Task Reminder' : 'Schedule Task Reminder'}</h2>
              </div>
            </div>

            <form onSubmit={handleSubmit}>
              <div className="erp-section-card">
                <div className="erp-section-header">
                  <span className="erp-section-pill">
                    <Bell size={14} /> 1. Task Schedule &amp; Alarm Details
                  </span>
                </div>
                <div className="erp-grid-4">
                  <div className="erp-field" style={{ gridColumn: 'span 2' }}>
                    <label>Reminder Title *</label>
                    <input type="text" className="input-field" required placeholder="e.g. Call customer for pending balance reconciliation" value={form.title} onChange={e => setForm({...form, title: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Due Date *</label>
                    <DateField className="input-field" required value={form.date} onChange={e => setForm({...form, date: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Due Time *</label>
                    <TimeField className="input-field" required value={form.time} onChange={e => setForm({...form, time: e.target.value})} />
                  </div>
                  <div className="erp-field">
                    <label>Repeat Alarm</label>
                    <SearchableSelect className="input-field" value={form.repeat} onChange={e => setForm({...form, repeat: e.target.value})}>
                      <option value="None">Once Only (None)</option>
                      <option value="Daily">Daily</option>
                      <option value="Weekly">Weekly</option>
                      <option value="Monthly">Monthly</option>
                      <option value="Yearly">Yearly</option>
                    </SearchableSelect>
                  </div>
                  <div className="erp-field" style={{ display: 'flex', alignItems: 'center', height: '100%', paddingTop: '1.1rem' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', margin: 0 }}>
                      <input type="checkbox" checked={form.alarmEnabled} onChange={e => setForm({...form, alarmEnabled: e.target.checked})} />
                      Enable Live Alarm Trigger
                    </label>
                  </div>
                  <div className="erp-field" style={{ gridColumn: 'span 2' }}>
                    <label>Work Instructions / Task Description</label>
                    <textarea className="input-field" rows="2" placeholder="Enter instructions, numbers, email contents..." value={form.notes} onChange={e => setForm({...form, notes: e.target.value})} />
                  </div>
                </div>
              </div>

              <div className="erp-form-actions">
                <button type="button" className="btn" onClick={() => { setDraftId(null); setIsModalOpen(false); }}>Cancel</button>
                <SaveDraftButton
                  module="tasks"
                  title={form.title || 'Task'}
                  payload={form}
                  draftId={draftId}
                  sourceId={isEditing || ''}
                  onSaved={() => { setDraftId(null); setIsModalOpen(false); }}
                />
                <button type="submit" className="btn erp-primary-btn">{isEditing ? 'Update Reminder' : 'Save & Schedule'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default TaskManager;

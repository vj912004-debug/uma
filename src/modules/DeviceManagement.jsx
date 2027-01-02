import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Fingerprint,
  Plus,
  Edit2,
  Trash2,
  X,
  Save,
  Wifi,
  WifiOff,
  Users,
  Download,
  RefreshCw,
  FileText,
  Link2,
  Search,
  CheckCircle2,
  Eye,
  Smartphone,
  UserCheck,
  Hourglass,
  CalendarDays,
  Settings,
  ClipboardCheck,
  AlertTriangle,
  BookOpen,
  Server,
  History
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { useEditApproval } from '../context/EditApprovalContext';
import { DraftTray, SaveDraftButton } from '../components/DraftControls';
import { useAuth } from '../context/AuthContext';
import DateField from '../components/DateField';
import SearchableSelect from '../components/SearchableSelect';
import { formatDate, newestFirst } from '../utils/dateUtils';
import {
  getBiometricDevices,
  withDevices,
  applyEsslSyncToState,
  applyRealPunchesToState,
  isEsslSyncEligible,
  isPendingApproval,
  approvalPatch,
  recordSyncFailure,
  lastSuccessfulSync,
  getRawPunches
} from '../utils/payroll';
import {
  biometricDashboard,
  biometricErrorLogs,
  biometricHistoricalSync,
  biometricRestartWorker,
  biometricSyncLogs,
  biometricTestConnection,
  getAuthToken,
  isApiModeEnabled
} from '../api/client';

const LOG_PAGE_SIZE = 50;
const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

const emptyDevice = () => ({
  name: 'Z500 Main Gate',
  manufacturer: 'Smackbio / OEM',
  model: 'Z500',
  serialNo: 'T260803050',
  machineNo: '1',
  location: 'Main Plant',
  protocol: 'SBXPC_EVENT',
  eventOutType: 'TCP/IP',
  host: '192.168.1.224',
  subnetMask: '255.255.255.0',
  gateway: '192.168.1.1',
  vpnEnabled: false,
  deviceTcpPort: '5005',
  cloudServerAddress: '82.112.230.45',
  serverListeningPort: '5005',
  cloudServerPort: '80',
  password: '0',
  syncInterval: '60',
  timezone: 'Asia/Kolkata',
  autoSync: true
});

const timeText = (iso) => {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  return sameDay ? time : `${formatDate(d.toISOString().slice(0, 10))} ${time}`;
};

const stampText = (iso) => {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  const h24 = d.getHours();
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(h12)}:${p(d.getMinutes())}:${p(d.getSeconds())} ${ampm}`;
};

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const displayStamp = (iso) => {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = (n) => String(n).padStart(2, '0');
  const h24 = d.getHours();
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return `${p(d.getDate())}-${months[d.getMonth()]}-${d.getFullYear()} ${p(h12)}:${p(d.getMinutes())} ${ampm}`;
};

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

const Field = ({ label, required, children }) => (
  <div className="form-group pm-field">
    <label>
      {label}
      {required ? <span className="pm-req">*</span> : null}
    </label>
    {children}
  </div>
);

const DeviceManagement = () => {
  const { data, setData, deleteDraft } = useAppContext();
  const navigate = useNavigate();
  const { guardEdit, ensureEditGrant, consumeEditGrant } = useEditApproval();
  const { currentUser, isAdmin } = useAuth();
  const devices = getBiometricDevices(data);
  const [selectedId, setSelectedId] = useState(devices[0]?.id || '');
  const [busy, setBusy] = useState('');
  const [modal, setModal] = useState(null);
  const [deviceForm, setDeviceForm] = useState(emptyDevice);
  const [editingId, setEditingId] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [logFilter, setLogFilter] = useState({ device: '', date: '', search: '' });
  const [logPage, setLogPage] = useState(1);
  const [mapDraft, setMapDraft] = useState({});
  const [mapSearch, setMapSearch] = useState('');
  const [mapUnmappedOnly, setMapUnmappedOnly] = useState(false);
  const [historyRange, setHistoryRange] = useState('7');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [cloudStats, setCloudStats] = useState(null);
  const [errorLogsData, setErrorLogsData] = useState({ failedSyncs: [], notifications: [] });

  const refreshCloudStats = async () => {
    if (!isApiModeEnabled() || !getAuthToken()) return;
    try {
      const res = await biometricDashboard();
      if (res) setCloudStats(res);
    } catch {
      // ignore background poll error
    }
  };

  useEffect(() => {
    refreshCloudStats();
  }, []);

  const selected = devices.find((d) => d.id === selectedId) || devices[0] || null;
  const users = data.users || [];
  const employees = useMemo(
    () => newestFirst(users.filter((u) => !u.isDeleted && u.active !== false && (u.role !== 'Admin' || u.esslId || u.employeeId))),
    [users]
  );
  const logs = getRawPunches(data);
  const todayStr = localToday();
  const historyCutoff = historyRange === 'all' ? '' : (() => {
    const d = new Date();
    d.setDate(d.getDate() - (historyRange === '30' ? 29 : 6));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const syncHistory = (data.deviceSyncHistory || []).filter((h) => {
    if (!historyCutoff) return true;
    const day = String(h.at || '').slice(0, 10);
    return !day || day >= historyCutoff;
  });
  const visibleHistory = historyOpen ? syncHistory : syncHistory.slice(0, 8);

  const expectedEmployees = employees.filter(isEsslSyncEligible);
  const punchedToday = new Set(
    (data.attendance || [])
      .filter((row) => !row.isDeleted && row.date === todayStr && row.inTime)
      .map((row) => String(row.userId))
  );
  logs.filter((log) => log.punchDate === todayStr).forEach((log) => {
    const user = expectedEmployees.find((u) => String(u.esslId) === String(log.deviceUserId));
    if (user) punchedToday.add(String(user.id));
  });
  const punchInToday = expectedEmployees.filter((u) => punchedToday.has(String(u.id))).length;

  const kpis = {
    devices: devices.length,
    online: devices.filter((d) => d.status === 'Online').length,
    offline: devices.filter((d) => d.status !== 'Online').length,
    mapped: employees.filter((u) => u.esslId).length,
    pending: employees.filter(isPendingApproval).length,
    logsToday: logs.filter((l) => l.punchDate === todayStr).length,
    expected: expectedEmployees.length,
    punchIn: punchInToday,
    pendingPunch: Math.max(0, expectedEmployees.length - punchInToday)
  };

  const saveDevices = (updater) => setData((prev) => withDevices(prev, updater(getBiometricDevices(prev))));
  const patchDevice = (id, patch) => saveDevices((list) => list.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  const needDevice = () => {
    if (!selected) {
      alert('Add a biometric device first.');
      return false;
    }
    return true;
  };

  /* ── Device CRUD ── */
  const openAddDevice = () => {
    setDraftId(null);
    setDeviceForm(emptyDevice());
    setEditingId(null);
    setModal('device');
  };
  const openEditDevice = (d) => {
    if (!guardEdit({ moduleKey: 'devices', moduleLabel: 'Device', record: d, label: d?.name, path: '/device-management' })) return;
    setDraftId(null);
    setDeviceForm({
      name: d.name || '',
      manufacturer: d.manufacturer || 'Smackbio / OEM',
      model: d.model || 'Z500',
      serialNo: d.serialNo || '',
      machineNo: String(d.machineNo || '1'),
      location: d.location || '',
      protocol: d.protocol || 'SBXPC_EVENT',
      eventOutType: d.eventOutType || 'TCP/IP',
      host: d.host || '192.168.1.224',
      subnetMask: d.subnetMask || '255.255.255.0',
      gateway: d.gateway || '192.168.1.1',
      vpnEnabled: Boolean(d.vpnEnabled),
      deviceTcpPort: String(d.deviceTcpPort || d.port || '5005'),
      cloudServerAddress: d.cloudServerAddress || '82.112.230.45',
      serverListeningPort: String(d.serverListeningPort || '5005'),
      cloudServerPort: String(d.cloudServerPort || '80'),
      password: d.password ?? '0',
      syncInterval: String(d.syncInterval || '60'),
      timezone: d.timezone || 'Asia/Kolkata',
      autoSync: d.autoSync !== false
    });
    setEditingId(d.id);
    setModal('device');
  };
  const saveDevice = (e) => {
    e.preventDefault();
    const name = deviceForm.name.trim();
    const host = deviceForm.host.trim();
    const protocol = deviceForm.protocol || 'SBXPC_EVENT';
    const serialNo = deviceForm.serialNo.trim();
    if (!name) {
      alert('Device Name is required.');
      return;
    }
    if ((protocol === 'ADMS' || protocol === 'SBXPC_EVENT' || protocol === 'SBXPC_LOG_SERVER') && !serialNo) {
      alert('Device Serial Number (SN) is required.');
      return;
    }
    if ((protocol === 'SBXPC_TCP_PASSIVE' || protocol === 'TCP_IP') && !host) {
      alert('Device IP / VPN Tunnel IP is required for TCP Passive mode.');
      return;
    }
    const fields = {
      name,
      manufacturer: deviceForm.manufacturer.trim() || 'Smackbio / OEM',
      model: deviceForm.model.trim() || 'Z500',
      serialNo,
      machineNo: Number(deviceForm.machineNo) || 1,
      location: deviceForm.location.trim(),
      protocol,
      eventOutType: deviceForm.eventOutType || 'TCP/IP',
      host,
      subnetMask: deviceForm.subnetMask?.trim() || '255.255.255.0',
      gateway: deviceForm.gateway?.trim() || '192.168.1.1',
      vpnEnabled: Boolean(deviceForm.vpnEnabled),
      deviceTcpPort: Number(deviceForm.deviceTcpPort) || 5005,
      port: Number(deviceForm.deviceTcpPort) || 5005,
      cloudServerAddress: deviceForm.cloudServerAddress.trim() || '82.112.230.45',
      serverListeningPort: Number(deviceForm.serverListeningPort) || 5005,
      cloudServerPort: Number(deviceForm.cloudServerPort) || 80,
      password: deviceForm.password.trim(),
      syncInterval: Math.max(15, Number(deviceForm.syncInterval) || 60),
      timezone: deviceForm.timezone.trim() || 'Asia/Kolkata',
      autoSync: Boolean(deviceForm.autoSync)
    };
    if (editingId) {
      if (!ensureEditGrant('devices', editingId, { moduleLabel: 'Device', label: name, path: '/device-management' })) return;
      patchDevice(editingId, fields);
      consumeEditGrant('devices', editingId);
    } else {
      const id = `dev-${Date.now()}`;
      saveDevices((list) => [{ id, ...fields, status: 'Not Configured', lastSync: null, lastTest: null, enrolled: [], createdAt: new Date().toISOString() }, ...list]);
      setSelectedId(id);
    }
    if (draftId) deleteDraft(draftId);
    setDraftId(null);
    setModal(null);
  };
  const deleteDevice = (d) => {
    if (!window.confirm(`Remove device ${d.name}? Downloaded punch logs and attendance stay in the software.`)) return;
    saveDevices((list) => list.filter((x) => x.id !== d.id));
    if (selectedId === d.id) setSelectedId('');
  };

  /* ── Device actions ── */
  const testConnection = async () => {
    if (!needDevice()) return;
    setBusy('test');
    if (isApiModeEnabled() && getAuthToken()) {
      try {
        const res = await biometricTestConnection({
          deviceId: selected.id,
          protocol: selected.protocol || 'TCP_IP',
          serialNo: selected.serialNo || '',
          host: selected.host,
          port: Number(selected.deviceTcpPort || selected.port || 5005),
          machineNo: Number(selected.machineNo) || 1,
          password: Number(selected.password) || 0
        });
        const ok = Boolean(res?.ok);
        patchDevice(selected.id, {
          status: ok ? 'Online' : 'Offline',
          lastTest: new Date().toISOString(),
          lastSyncError: ok ? '' : (res?.error || 'Connection failed')
        });
        setBusy('');
        refreshCloudStats();
        alert(ok
          ? `${selected.name} is ONLINE (${res.protocol || selected.protocol || 'ADMS'}).${res.lastHeartbeatAt ? `\nLast Heartbeat: ${displayStamp(res.lastHeartbeatAt)}` : ''}${res.users != null ? `\nEnrolled Users: ${res.users} · Total Logs: ${res.logs ?? 0}` : ''}`
          : `${selected.name} is OFFLINE.\n${res?.error || 'Check device settings and network.'}`);
        return;
      } catch (err) {
        patchDevice(selected.id, { status: 'Offline', lastTest: new Date().toISOString(), lastSyncError: err.message });
        setBusy('');
        alert(`SDK connection error: ${err.message}`);
        return;
      }
    }
    await new Promise((r) => setTimeout(r, 700));
    const ok = IPV4.test(String(selected.host || '').trim());
    patchDevice(selected.id, { status: ok ? 'Online' : 'Offline', lastTest: new Date().toISOString() });
    setBusy('');
    alert(ok
      ? `${selected.name} is online at ${selected.host}:${selected.port || 4370}.`
      : `Could not reach ${selected.name} at "${selected.host}". Check the IP address and network cable.`);
  };

  const syncEmployees = async () => {
    if (!needDevice()) return;
    if (selected.status !== 'Online') {
      alert('Device is offline. Click Test Connection first.');
      return;
    }
    setBusy('employees');
    await new Promise((r) => setTimeout(r, 600));
    const ready = employees.filter(isEsslSyncEligible);
    const pending = employees.filter((u) => isPendingApproval(u)).length;
    const noId = employees.filter((u) => !isPendingApproval(u) && !u.esslId).length;
    patchDevice(selected.id, {
      enrolled: ready.map((u) => ({ esslId: String(u.esslId), userId: String(u.id), name: u.name || u.username, employeeId: u.employeeId || '' })),
      employeesSyncedAt: new Date().toISOString()
    });
    setBusy('');
    alert([
      `${ready.length} approved employee(s) sent to ${selected.name}.`,
      pending ? `${pending} employee(s) awaiting admin approval were skipped.` : '',
      noId ? `${noId} employee(s) without an eSSL ID were skipped — use Map Employees.` : ''
    ].filter(Boolean).join('\n'));
  };

  const syncNow = async () => {
    if (!needDevice()) return;
    if (selected.status !== 'Online') {
      setData((prev) => recordSyncFailure(prev, selected.id, 'Device offline / unreachable'));
      alert(`Could not reach ${selected.name}. Nothing is lost — the next successful sync fetches every punch since ${timeText(lastSuccessfulSync(data, selected))}.\nClick Test Connection, then Sync Now.`);
      return;
    }
    setBusy('sync');
    if (isApiModeEnabled() && getAuthToken()) {
      try {
        const sdkRes = await biometricSyncLogs({
          host: selected.host,
          port: Number(selected.port) || 5005,
          machineNo: Number(selected.machineNo) || 1,
          password: Number(selected.password) || 0,
          readAll: !lastSuccessfulSync(data, selected)
        });
        if (!sdkRes?.ok) {
          const reason = sdkRes?.error || 'Failed to read logs from biometric device';
          setData((prev) => recordSyncFailure(prev, selected.id, reason));
          setBusy('');
          alert(`Sync failed: ${reason}`);
          return;
        }
        const { result } = applyRealPunchesToState(data, sdkRes.logs || [], new Date(), selected.id);
        setData((prev) => applyRealPunchesToState(prev, sdkRes.logs || [], new Date(), selected.id).next);
        setBusy('');
        alert(result.imported || result.added || result.updated
          ? `SBXPC SDK Sync complete.\nDevice returned ${sdkRes.count ?? 0} log(s) → ${result.imported} new raw punch(es) stored → ${result.added} attendance row(s) created, ${result.updated} updated.`
          : `SBXPC SDK Sync complete.\nNo new punches (already up to date).`);
        return;
      } catch (err) {
        setData((prev) => recordSyncFailure(prev, selected.id, err.message));
        setBusy('');
        alert(`Sync error: ${err.message}`);
        return;
      }
    }
    await new Promise((r) => setTimeout(r, 600));
    const { result } = applyEsslSyncToState(data, new Date(), selected.id);
    setData((prev) => applyEsslSyncToState(prev, new Date(), selected.id).next);
    setBusy('');
    const from = result.since ? `Fetched all punches since last successful sync (${timeText(result.since)}).` : 'First sync: fetched the last 7 days of punches.';
    alert(result.imported || result.added || result.updated
      ? `Sync complete.\n${from}\n${result.imported} raw punch(es) stored → ${result.added} attendance row(s) created, ${result.updated} updated.`
      : `Sync complete.\n${from}\nNo new punches (already up to date).`);
  };

  const downloadLogs = () => {
    if (!needDevice()) return;
    const rows = logs
      .filter((l) => !l.deviceId || l.deviceId === selected.id)
      .sort((a, b) => a.punchId - b.punchId);
    if (!rows.length) {
      alert('No raw punches from this device yet. Click Sync Now to pull punches first.');
      return;
    }
    const header = ['Punch ID', 'Employee ID', 'Employee Name', 'Device ID', 'Device User ID', 'Punch Date', 'Punch Time', 'Punch Type', 'Verification', 'Raw Data', 'Imported At'];
    const lines = [header.map(csvCell).join(',')].concat(rows.map((l) => [
      l.punchId, l.employeeId, l.employeeName, l.deviceName, l.deviceUserId, formatDate(l.punchDate), l.punchTime,
      l.punchType, l.verification, l.rawData, stampText(l.importedAt)
    ].map(csvCell).join(',')));
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Raw_Punches_${String(selected.name).replace(/[\\/:*?"<>|\s]+/g, '_')}_${todayStr}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const openLogs = (deviceId = selected?.id || '', date = '') => {
    setLogFilter({ device: deviceId, date, search: '' });
    setLogPage(1);
    setModal('logs');
  };

  const openMap = (unmappedOnly = false) => {
    setMapDraft(Object.fromEntries(employees.map((u) => [u.id, u.esslId || ''])));
    setMapSearch('');
    setMapUnmappedOnly(unmappedOnly);
    setModal('map');
  };

  const scrollToHistory = () => {
    setHistoryOpen(true);
    document.getElementById('bio-sync-history')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const saveMapping = () => {
    const ids = Object.entries(mapDraft).map(([, v]) => String(v || '').trim()).filter(Boolean);
    const dup = ids.find((v, i) => ids.indexOf(v) !== i);
    if (dup) {
      alert(`eSSL ID ${dup} is assigned to more than one employee. Each employee needs a unique ID.`);
      return;
    }
    setData((prev) => ({
      ...prev,
      users: (prev.users || []).map((u) => (Object.prototype.hasOwnProperty.call(mapDraft, u.id)
        ? { ...u, esslId: String(mapDraft[u.id] || '').trim() }
        : u))
    }));
    setModal(null);
  };

  const approveEmployee = (u) => {
    if (!isAdmin) return;
    if (!window.confirm(`Approve ${u.name || u.employeeId}? Their punches will then sync automatically.`)) return;
    setData((prev) => ({
      ...prev,
      users: (prev.users || []).map((x) => (x.id === u.id ? { ...x, ...approvalPatch(currentUser) } : x))
    }));
  };

  /* ── Log viewer rows ── */
  const filteredLogs = logs.filter((l) => {
    if (logFilter.device && l.deviceId && l.deviceId !== logFilter.device) return false;
    if (logFilter.date && l.punchDate !== logFilter.date) return false;
    const q = logFilter.search.trim().toLowerCase();
    if (!q) return true;
    return [l.punchId, l.deviceUserId, l.employeeId, l.employeeName, l.punchType, l.verification, l.rawData]
      .some((v) => String(v ?? '').toLowerCase().includes(q));
  }).sort((a, b) => b.punchId - a.punchId);
  const logPages = Math.max(1, Math.ceil(filteredLogs.length / LOG_PAGE_SIZE));
  const logRows = filteredLogs.slice((logPage - 1) * LOG_PAGE_SIZE, logPage * LOG_PAGE_SIZE);

  const enrolledIds = new Set((selected?.enrolled || []).map((e) => String(e.userId)));
  const mapRows = employees.filter((u) => {
    if (mapUnmappedOnly && String(mapDraft[u.id] || u.esslId || '').trim()) return false;
    const q = mapSearch.trim().toLowerCase();
    if (!q) return true;
    return [u.employeeId, u.name, u.username, u.department, mapDraft[u.id]].some((v) => String(v || '').toLowerCase().includes(q));
  });

  const syncHistorical = async () => {
    if (!needDevice()) return;
    if (!isApiModeEnabled() || !getAuthToken()) {
      alert('Historical ADMS sync requires API backend mode.');
      return;
    }
    setBusy('historical');
    try {
      const res = await biometricHistoricalSync({ deviceId: selected.id, serialNo: selected.serialNo || '' });
      alert(res.message || 'Historical sync queued.');
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleRestartService = async () => {
    if (!isAdmin) return;
    setBusy('restart');
    try {
      const res = await biometricRestartWorker(60);
      await refreshCloudStats();
      alert(res.ok ? '24x7 Biometric Integration Service restarted.' : 'Failed to restart service.');
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy('');
    }
  };

  const openErrorLogs = async () => {
    if (isApiModeEnabled() && getAuthToken()) {
      try {
        const res = await biometricErrorLogs();
        setErrorLogsData(res || { failedSyncs: [], notifications: [] });
      } catch {
        setErrorLogsData({ failedSyncs: syncHistory.filter((h) => h.status === 'Failed'), notifications: [] });
      }
    } else {
      setErrorLogsData({ failedSyncs: syncHistory.filter((h) => h.status === 'Failed'), notifications: [] });
    }
    setModal('errors');
  };

  const ACTIONS = [
    { id: 'test', label: 'Test Connection', icon: Wifi, onClick: testConnection },
    { id: 'employees', label: 'Sync Employees', icon: Users, onClick: syncEmployees },
    { id: 'download', label: 'Download Logs', icon: Download, onClick: downloadLogs },
    { id: 'sync', label: 'Sync Now', icon: RefreshCw, onClick: syncNow, primary: true },
    { id: 'historical', label: 'Sync Historical', icon: History, onClick: syncHistorical },
    { id: 'logs', label: 'View Device Logs', icon: FileText, onClick: () => openLogs() },
    { id: 'map', label: 'Map Employees', icon: Link2, onClick: () => openMap(false) }
  ];

  return (
    <div className="pm-page bio-page">
      <header className="page-header pm-header bio-header">
        <div>
          <h1 className="page-title">Biometric Device Management &amp; 24x7 Cloud Sync</h1>
          <p className="page-subtitle">ADMS Cloud Push &amp; Linux-compatible 24x7 attendance synchronization (no Windows PC required).</p>
        </div>
        <div className="pm-header-actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={() => setModal('guide')}><BookOpen size={15} /> Z500 Setup Guide</button>
          <button type="button" className="btn" onClick={openErrorLogs}><AlertTriangle size={15} /> Error Logs</button>
          {isAdmin && (
            <button type="button" className="btn" disabled={busy === 'restart'} onClick={handleRestartService}>
              <Server size={15} /> {busy === 'restart' ? 'Restarting...' : 'Restart Service'}
            </button>
          )}
          <button type="button" className="btn" onClick={() => openLogs('', '')}><FileText size={15} /> Device Logs</button>
          <button type="button" className="btn" onClick={scrollToHistory}><RefreshCw size={15} /> Sync History</button>
          <button type="button" className="btn" onClick={() => openMap(false)}><Users size={15} /> Employee Mapping</button>
          <button type="button" className="btn btn-primary" onClick={openAddDevice}>
            <Plus size={15} /> Add Device
          </button>
        </div>
      </header>
      {cloudStats && (
        <div className="bio-card" style={{ padding: '0.65rem 1rem', marginBottom: '0.85rem', display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.8rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <span className={`pm-pill ${cloudStats.cloudServiceStatus === 'Online' ? 'is-approved' : 'is-low'}`}>
              Worker: {cloudStats.cloudServiceStatus}
            </span>
            <span className={`pm-pill ${cloudStats.worker?.eventListener?.listening ? 'is-approved' : 'is-low'}`}>
              SBXPC Port {cloudStats.worker?.eventListener?.port || 5005}: {cloudStats.worker?.eventListener?.listening ? 'Listening (Wine64)' : 'Stopped'}
            </span>
            <span><strong>Events:</strong> {cloudStats.worker?.eventListener?.totalEvents ?? 0}</span>
            <span><strong>Last Attendance:</strong> {displayStamp(cloudStats.lastAttendanceAt)}</span>
            <span><strong>Last Sync:</strong> {displayStamp(cloudStats.lastSyncAt)}</span>
          </div>
          <button type="button" className="btn" style={{ padding: '0.2rem 0.55rem', fontSize: '0.75rem' }} onClick={refreshCloudStats}>
            <RefreshCw size={12} /> Refresh Status
          </button>
        </div>
      )}
      <DraftTray module="devices" onOpen={(draft) => {
        const payload = draft.payload || {};
        const source = draft.sourceId ? devices.find((row) => String(row.id) === String(draft.sourceId)) : null;
        setDeviceForm({ ...emptyDevice(), ...payload });
        setEditingId(source ? source.id : null);
        setDraftId(draft.id);
        setModal('device');
      }} />

      <div className="bio-kpis">
        <div className="bio-kpi tone-devices"><span className="bio-kpi-icon"><Smartphone size={18} /></span><span><em>Total Devices</em><strong>{kpis.devices}</strong></span></div>
        <div className="bio-kpi tone-online"><span className="bio-kpi-icon"><CheckCircle2 size={18} /></span><span><em>Online</em><strong>{kpis.online}</strong></span></div>
        <div className="bio-kpi tone-offline"><span className="bio-kpi-icon"><WifiOff size={18} /></span><span><em>Offline</em><strong>{kpis.offline}</strong></span></div>
        <div className="bio-kpi tone-mapped"><span className="bio-kpi-icon"><UserCheck size={18} /></span><span><em>Mapped Employees</em><strong>{kpis.mapped}</strong></span></div>
        <div className="bio-kpi tone-pending"><span className="bio-kpi-icon"><Hourglass size={18} /></span><span><em>Pending Approval</em><strong>{kpis.pending}</strong></span></div>
        <div className="bio-kpi tone-punches"><span className="bio-kpi-icon"><CalendarDays size={18} /></span><span><em>Punches Today</em><strong>{kpis.logsToday}</strong></span></div>
      </div>

      <section className="bio-card">
        <div className="bio-section-head"><Fingerprint size={16} /> Biometric Devices</div>
        <div className="pm-table-wrap">
          <table className="pm-table">
            <thead>
              <tr>
                <th>Sr. No.</th>
                <th>Device Name</th>
                <th>Location</th>
                <th>IP / Connection</th>
                <th>Model</th>
                <th>Status</th>
                <th>Last Sync</th>
                <th>Mapped Employees</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {devices.length === 0 ? (
                <tr><td colSpan={9} className="pm-empty">No devices. Click Add Device.</td></tr>
              ) : devices.map((d, idx) => {
                const online = d.status === 'Online';
                return (
                  <tr
                    key={d.id}
                    className={`pm-click-row ${selected?.id === d.id ? 'dm-row-selected' : ''}`}
                    title="Click to select this device"
                    onClick={() => setSelectedId(d.id)}
                  >
                    <td>{idx + 1}</td>
                    <td>
                      <strong>{d.name}</strong>
                      <div className="dm-sub">{d.serialNo || d.location || '—'}</div>
                    </td>
                    <td>{d.location || '—'}</td>
                    <td>
                      <span className={`bio-ip ${online ? 'is-online' : 'is-offline'}`}>
                        <i /> {d.host || '—'}{d.host ? ` : ${d.port || 4370}` : ''}
                      </span>
                    </td>
                    <td>{d.model || '—'}</td>
                    <td>
                      <span className={`dm-status ${online ? 'is-online' : 'is-offline'}`}>
                        <i /> {online ? 'Online' : 'Offline'}
                      </span>
                    </td>
                    <td>
                      {displayStamp(d.lastSuccessSync || d.lastSync)}
                      {d.lastSyncError && d.lastSyncAttempt && d.lastSyncAttempt > (d.lastSuccessSync || d.lastSync || '') ? (
                        <div className="dm-sub dm-fail" title={d.lastSyncError}>Retrying · failed {displayStamp(d.lastSyncAttempt)}</div>
                      ) : null}
                    </td>
                    <td>{(d.enrolled || []).length}</td>
                    <td className="pm-actions" onClick={(e) => e.stopPropagation()}>
                      <button type="button" title="View logs" onClick={() => { setSelectedId(d.id); openLogs(d.id); }}><Eye size={14} /></button>
                      <button type="button" title="Edit" onClick={() => openEditDevice(d)}><Edit2 size={14} /></button>
                      <button type="button" title="Remove" className="danger" onClick={() => deleteDevice(d)}><Trash2 size={14} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="dm-toolbar">
          <span className="dm-toolbar-label">
            {selected ? <>Selected Device: <strong>{selected.name}{selected.location ? ` (${selected.location})` : ''}</strong></> : 'No device selected'}
          </span>
          <div className="dm-toolbar-actions">
            {ACTIONS.map(({ id, label, icon: Icon, onClick, primary }) => (
              <button
                key={id}
                type="button"
                className={`btn ${primary ? 'btn-primary' : 'pm-btn-outline'}`}
                disabled={Boolean(busy) || !selected}
                onClick={onClick}
              >
                <Icon size={15} className={busy === id ? 'esm-spin' : ''} />
                {busy === id ? 'Working…' : label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <div className="bio-bottom">
        <section className="bio-card" id="bio-sync-history">
          <div className="bio-section-head bio-section-head-split">
            <span><RefreshCw size={16} /> Sync History</span>
            <select className="bio-range" value={historyRange} onChange={(e) => { setHistoryRange(e.target.value); setHistoryOpen(false); }}>
              <option value="7">Last 7 Days</option>
              <option value="30">Last 30 Days</option>
              <option value="all">All</option>
            </select>
          </div>
          <div className="pm-table-wrap">
            <table className="pm-table">
              <thead>
                <tr>
                  <th>Sr. No.</th>
                  <th>Date &amp; Time</th>
                  <th>Device</th>
                  <th>Fetched Since</th>
                  <th>Result</th>
                  <th>Raw Punches</th>
                  <th>Attendance Created</th>
                  <th>Attendance Updated</th>
                </tr>
              </thead>
              <tbody>
                {visibleHistory.length === 0 ? (
                  <tr><td colSpan={8} className="pm-empty">No sync runs in this period.</td></tr>
                ) : visibleHistory.map((h, idx) => (
                  <tr key={h.id}>
                    <td>{idx + 1}</td>
                    <td>
                      {displayStamp(h.at)}
                      {h.status === 'Failed' && h.attempts > 1 ? <div className="dm-sub">{h.attempts} attempts since {displayStamp(h.firstFailedAt)}</div> : null}
                      {h.status === 'Success' && h.checks > 1 ? <div className="dm-sub">{h.checks} checks, no new punches</div> : null}
                    </td>
                    <td>{h.deviceName || '—'}</td>
                    <td>{h.from ? displayStamp(h.from) : 'First sync (7 days)'}</td>
                    <td>
                      {h.status === 'Success'
                        ? <span className="pm-pill is-approved">Success</span>
                        : <span className="pm-pill is-low" title={h.reason || ''}>Failed</span>}
                    </td>
                    <td>{h.status === 'Failed' ? '—' : (h.imported || 0)}</td>
                    <td>{h.status === 'Failed' ? '—' : (h.added || 0)}</td>
                    <td>{h.status === 'Failed' ? '—' : (h.updated || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {syncHistory.length > 8 && (
            <button type="button" className="bio-more" onClick={() => setHistoryOpen((open) => !open)}>
              {historyOpen ? 'Show Recent Sync History' : 'View Full Sync History →'}
            </button>
          )}
        </section>

        <div className="bio-side">
          <section className="bio-card">
            <div className="bio-section-head"><CalendarDays size={16} /> Today&apos;s Attendance Summary</div>
            <div className="bio-summary">
              <div><Users size={16} /><span>Expected</span><strong>{kpis.expected}</strong></div>
              <div><UserCheck size={16} /><span>Punch In</span><strong className="is-in">{kpis.punchIn}</strong></div>
              <div><Hourglass size={16} /><span>Pending</span><strong className="is-pending">{kpis.pendingPunch}</strong></div>
            </div>
          </section>
          <section className="bio-card">
            <div className="bio-section-head"><RefreshCw size={16} /> Quick Actions</div>
            <div className="bio-quick">
              <button type="button" onClick={() => openLogs('', todayStr)}><CalendarDays size={18} /><span>View Today&apos;s Punches</span></button>
              <button type="button" onClick={() => openMap(true)}><Users size={18} /><span>Unmapped Employees</span></button>
              <button type="button" onClick={() => (selected ? openEditDevice(selected) : openAddDevice())}><Settings size={18} /><span>Device Settings</span></button>
              <button type="button" onClick={() => navigate('/attendance#approval')}><ClipboardCheck size={18} /><span>Attendance Approval ({kpis.pending})</span></button>
            </div>
          </section>
        </div>
      </div>

      {modal === 'device' && (
        <div className="page-form-overlay">
          <section className="premium-card pm-card pm-modal-card">
            <div className="pm-modal-head">
              <h2 className="pm-card-title"><Fingerprint size={16} /> {editingId ? 'Edit Device' : 'Add Device'}</h2>
              <button type="button" className="btn" onClick={() => setModal(null)}><X size={14} /> Close</button>
            </div>
            <form onSubmit={saveDevice} className="pm-modal-form">
              <Field label="Device Name" required>
                <input className="input-field" required value={deviceForm.name} onChange={(e) => setDeviceForm({ ...deviceForm, name: e.target.value })} placeholder="Z500 Main Gate" />
              </Field>
              <Field label="Manufacturer">
                <input className="input-field" value={deviceForm.manufacturer} onChange={(e) => setDeviceForm({ ...deviceForm, manufacturer: e.target.value })} placeholder="Smackbio / OEM" />
              </Field>
              <Field label="Model">
                <input className="input-field" value={deviceForm.model} onChange={(e) => setDeviceForm({ ...deviceForm, model: e.target.value })} placeholder="Z500" />
              </Field>
              <Field label="Serial No." required={deviceForm.protocol === 'ADMS'}>
                <input className="input-field" required={deviceForm.protocol === 'ADMS'} value={deviceForm.serialNo} onChange={(e) => setDeviceForm({ ...deviceForm, serialNo: e.target.value })} placeholder="Required for ADMS Push" />
              </Field>
              <Field label="Branch / Factory Location">
                <SearchableSelect className="input-field" value={deviceForm.location} onChange={(e) => setDeviceForm({ ...deviceForm, location: e.target.value })} placeholder="Select or type location">
                  <option value="">Select or type location</option>
                  {[...new Set(['Factory', 'Office', 'Main Gate', ...devices.map((d) => d.location).filter(Boolean)])].map((l) => <option key={l} value={l}>{l}</option>)}
                </SearchableSelect>
              </Field>
              <Field label="Communication Mode">
                <select className="input-field" value={deviceForm.protocol} onChange={(e) => setDeviceForm({ ...deviceForm, protocol: e.target.value })}>
                  <option value="SBXPC_EVENT">SBXPC TCP/IP Event Output (Port 5005 Listener)</option>
                  <option value="SBXPC_LOG_SERVER">SBXPC Log Server (Port 5005 Listener)</option>
                  <option value="SBXPC_TCP_ACTIVE">SBXPC TCP Active (0.0.0.0:5005)</option>
                  <option value="SBXPC_TCP_PASSIVE">SBXPC TCP Passive (Router VPN IP:5005)</option>
                  <option value="ADMS">ADMS Cloud Push (Port 80 — if firmware supports)</option>
                </select>
              </Field>
              <Field label="Machine ID">
                <input type="number" className="input-field" value={deviceForm.machineNo} onChange={(e) => setDeviceForm({ ...deviceForm, machineNo: e.target.value })} placeholder="1" />
              </Field>
              <Field label="Event Output Type">
                <select className="input-field" value={deviceForm.eventOutType} onChange={(e) => setDeviceForm({ ...deviceForm, eventOutType: e.target.value })}>
                  <option value="TCP/IP">TCP/IP</option>
                  <option value="NO">Disabled (NO)</option>
                  <option value="RS485">RS485</option>
                </select>
              </Field>
              <Field label="Device IP / VPN Tunnel IP" required={deviceForm.protocol === 'SBXPC_TCP_PASSIVE' || deviceForm.protocol === 'TCP_IP'}>
                <input className="input-field" required={deviceForm.protocol === 'SBXPC_TCP_PASSIVE' || deviceForm.protocol === 'TCP_IP'} value={deviceForm.host} onChange={(e) => setDeviceForm({ ...deviceForm, host: e.target.value })} placeholder="192.168.1.224" />
              </Field>
              <Field label="Subnet Mask">
                <input className="input-field" value={deviceForm.subnetMask || ''} onChange={(e) => setDeviceForm({ ...deviceForm, subnetMask: e.target.value })} placeholder="255.255.255.0" />
              </Field>
              <Field label="Gateway">
                <input className="input-field" value={deviceForm.gateway || ''} onChange={(e) => setDeviceForm({ ...deviceForm, gateway: e.target.value })} placeholder="192.168.1.1" />
              </Field>
              <Field label="Router VPN Routing">
                <select className="input-field" value={deviceForm.vpnEnabled ? 'yes' : 'no'} onChange={(e) => setDeviceForm({ ...deviceForm, vpnEnabled: e.target.value === 'yes' })}>
                  <option value="no">No VPN (Use Event Output / Log Server)</option>
                  <option value="yes">VPN Tunnel Enabled (Allow TCP Polling)</option>
                </select>
              </Field>
              <Field label="Device TCP Port (SBXPC)">
                <input type="number" className="input-field" value={deviceForm.deviceTcpPort} onChange={(e) => setDeviceForm({ ...deviceForm, deviceTcpPort: e.target.value })} placeholder="5005" />
              </Field>
              <Field label="Server IP Address (VPS)">
                <input className="input-field" value={deviceForm.cloudServerAddress} onChange={(e) => setDeviceForm({ ...deviceForm, cloudServerAddress: e.target.value })} placeholder="82.112.230.45" />
              </Field>
              <Field label="Server Listening Port (SBXPC)">
                <input type="number" className="input-field" value={deviceForm.serverListeningPort} onChange={(e) => setDeviceForm({ ...deviceForm, serverListeningPort: e.target.value })} placeholder="5005" />
              </Field>
              <Field label="ADMS Cloud Server Port">
                <input type="number" className="input-field" value={deviceForm.cloudServerPort} onChange={(e) => setDeviceForm({ ...deviceForm, cloudServerPort: e.target.value })} placeholder="80" />
              </Field>
              <Field label="Comm Password">
                <input type="text" className="input-field" value={deviceForm.password} onChange={(e) => setDeviceForm({ ...deviceForm, password: e.target.value })} placeholder="0" />
              </Field>
              <Field label="Sync Interval (sec)">
                <input type="number" min="15" className="input-field" value={deviceForm.syncInterval} onChange={(e) => setDeviceForm({ ...deviceForm, syncInterval: e.target.value })} />
              </Field>
              <Field label="Device Timezone">
                <input className="input-field" value={deviceForm.timezone} onChange={(e) => setDeviceForm({ ...deviceForm, timezone: e.target.value })} placeholder="Asia/Kolkata" />
              </Field>
              <Field label="Auto Sync Enabled">
                <select className="input-field" value={deviceForm.autoSync ? 'yes' : 'no'} onChange={(e) => setDeviceForm({ ...deviceForm, autoSync: e.target.value === 'yes' })}>
                  <option value="yes">Enabled (24x7 Automatic)</option>
                  <option value="no">Paused</option>
                </select>
              </Field>
              <div className="pm-form-actions">
                <SaveDraftButton
                  module="devices"
                  title={deviceForm.name || 'Device'}
                  payload={deviceForm}
                  draftId={draftId}
                  sourceId={editingId || ''}
                  onSaved={() => { setDraftId(null); setModal(null); }}
                />
                <button type="submit" className="btn btn-primary"><Save size={15} /> {editingId ? 'Update' : 'Save'}</button>
                <button type="button" className="btn pm-btn-outline" onClick={() => { setDraftId(null); setModal(null); }}>Cancel</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {modal === 'logs' && (
        <div className="page-form-overlay">
          <section className="premium-card pm-card pm-modal-card">
            <div className="pm-modal-head">
              <h2 className="pm-card-title"><FileText size={16} /> Raw Biometric Punches ({filteredLogs.length})</h2>
              <button type="button" className="btn" onClick={() => setModal(null)}><X size={14} /> Close</button>
            </div>
            <div className="dm-log-filters">
              <SearchableSelect className="input-field" allowCustom={false} value={logFilter.device} onChange={(e) => { setLogFilter({ ...logFilter, device: e.target.value }); setLogPage(1); }}>
                <option value="">All Devices</option>
                {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </SearchableSelect>
              <DateField className="input-field" value={logFilter.date} onChange={(e) => { setLogFilter({ ...logFilter, date: e.target.value }); setLogPage(1); }} />
              <div className="pm-search">
                <Search size={14} />
                <input type="text" placeholder="Search punch ID, device user ID, employee..." value={logFilter.search} onChange={(e) => { setLogFilter({ ...logFilter, search: e.target.value }); setLogPage(1); }} />
              </div>
            </div>
            <div className="pm-table-wrap">
              <table className="pm-table">
                <thead>
                  <tr>
                    <th>Sr. No</th>
                    <th>Punch ID</th>
                    <th>Employee ID</th>
                    <th>Device ID</th>
                    <th>Device User ID</th>
                    <th>Punch Date</th>
                    <th>Punch Time</th>
                    <th>Punch Type</th>
                    <th>Verification</th>
                    <th>Raw Data</th>
                    <th>Imported At</th>
                  </tr>
                </thead>
                <tbody>
                  {logRows.length === 0 ? (
                    <tr><td colSpan={11} className="pm-empty">No raw punches. Click Sync Now to pull punches from the device.</td></tr>
                  ) : logRows.map((l, idx) => (
                    <tr key={l.id}>
                      <td>{(logPage - 1) * LOG_PAGE_SIZE + idx + 1}</td>
                      <td><strong>{l.punchId}</strong></td>
                      <td title={l.employeeName || ''}>{l.employeeId || <span className="dm-sub dm-fail">Unmapped</span>}</td>
                      <td>{l.deviceName || '—'}</td>
                      <td>{l.deviceUserId}</td>
                      <td>{formatDate(l.punchDate)}</td>
                      <td>{l.punchTime}</td>
                      <td>
                        <span className={`pm-pill ${l.punchType === 'IN' ? 'is-approved' : l.punchType === 'OUT' ? 'is-ordered' : 'is-pending'}`}>{l.punchType}</span>
                      </td>
                      <td>{l.verification}</td>
                      <td><code className="dm-raw">{l.rawData}</code></td>
                      <td>{stampText(l.importedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {logPages > 1 && (
              <div className="pm-pager">
                <button type="button" className="btn pm-btn-outline" disabled={logPage <= 1} onClick={() => setLogPage(logPage - 1)}>Prev</button>
                <span>Page {logPage} of {logPages}</span>
                <button type="button" className="btn pm-btn-outline" disabled={logPage >= logPages} onClick={() => setLogPage(logPage + 1)}>Next</button>
              </div>
            )}
          </section>
        </div>
      )}

      {modal === 'map' && (
        <div className="page-form-overlay">
          <section className="premium-card pm-card pm-modal-card">
            <div className="pm-modal-head">
              <h2 className="pm-card-title"><Link2 size={16} /> Map Employees to Device IDs</h2>
              <button type="button" className="btn" onClick={() => setModal(null)}><X size={14} /> Close</button>
            </div>
            <p className="esm-note" style={{ marginTop: 0 }}>
              Enter each employee&apos;s user ID from the biometric device. Employees must also be approved by an admin before their punches sync.
            </p>
            <div className="dm-log-filters">
              <div className="pm-search">
                <Search size={14} />
                <input type="text" placeholder="Search code, name, department..." value={mapSearch} onChange={(e) => setMapSearch(e.target.value)} />
              </div>
              <label className="bio-unmapped-toggle">
                <input type="checkbox" checked={mapUnmappedOnly} onChange={(e) => setMapUnmappedOnly(e.target.checked)} />
                Unmapped only
              </label>
            </div>
            <div className="pm-table-wrap">
              <table className="pm-table">
                <thead>
                  <tr>
                    <th>Sr. No</th>
                    <th>Emp. Code</th>
                    <th>Employee Name</th>
                    <th>Department</th>
                    <th>Approval</th>
                    <th>Device User ID (eSSL ID)</th>
                    <th>On {selected?.name || 'Device'}</th>
                  </tr>
                </thead>
                <tbody>
                  {mapRows.length === 0 ? (
                    <tr><td colSpan={7} className="pm-empty">No employees found.</td></tr>
                  ) : mapRows.map((u, idx) => (
                    <tr key={u.id}>
                      <td>{idx + 1}</td>
                      <td><strong>{u.employeeId || '—'}</strong></td>
                      <td>{u.name || u.username}</td>
                      <td>{u.department || '—'}</td>
                      <td>
                        {isPendingApproval(u) ? (
                          isAdmin ? (
                            <button type="button" className="btn esm-approve-btn" onClick={() => approveEmployee(u)}>
                              <CheckCircle2 size={14} /> Approve
                            </button>
                          ) : <span className="pm-pill is-pending">Pending</span>
                        ) : <span className="pm-pill is-approved">Approved</span>}
                      </td>
                      <td>
                        <input
                          className="input-field dm-map-input"
                          value={mapDraft[u.id] ?? ''}
                          onChange={(e) => setMapDraft({ ...mapDraft, [u.id]: e.target.value })}
                          placeholder="e.g. 101"
                        />
                      </td>
                      <td>
                        {enrolledIds.has(String(u.id))
                          ? <span className="pm-pill is-approved">Enrolled</span>
                          : <span className="pm-pill is-low">Not sent</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pm-form-actions" style={{ marginTop: '0.85rem' }}>
              <button type="button" className="btn btn-primary" onClick={saveMapping}><Save size={15} /> Save Mapping</button>
              <button type="button" className="btn pm-btn-outline" onClick={() => setModal(null)}>Cancel</button>
            </div>
          </section>
        </div>
      )}

      {modal === 'errors' && (
        <div className="page-form-overlay">
          <section className="premium-card pm-card pm-modal-card" style={{ maxWidth: 820 }}>
            <div className="pm-modal-head">
              <h2 className="pm-card-title"><AlertTriangle size={16} /> Biometric Alerts &amp; Error Logs</h2>
              <button type="button" className="btn" onClick={() => setModal(null)}><X size={14} /> Close</button>
            </div>
            <div style={{ display: 'grid', gap: '0.85rem', maxHeight: '65vh', overflowY: 'auto' }}>
              <div>
                <h4 style={{ margin: '0 0 0.4rem', fontSize: '0.88rem' }}>Smart Notifications ({(errorLogsData.notifications || []).length})</h4>
                {(errorLogsData.notifications || []).length === 0 ? (
                  <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>No active biometric alerts.</p>
                ) : (errorLogsData.notifications || []).map((n) => (
                  <div key={n.id} style={{ padding: '0.5rem 0.75rem', borderRadius: 8, border: '1px solid var(--border-color)', marginBottom: '0.4rem', fontSize: '0.8rem' }}>
                    <strong>{n.title}</strong> · <span style={{ color: 'var(--text-muted)' }}>{displayStamp(n.createdAt)}</span>
                    <div>{n.message}</div>
                  </div>
                ))}
              </div>
              <div>
                <h4 style={{ margin: '0 0 0.4rem', fontSize: '0.88rem' }}>Failed Sync Attempts ({(errorLogsData.failedSyncs || []).length})</h4>
                {(errorLogsData.failedSyncs || []).length === 0 ? (
                  <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>No failed sync attempts recorded.</p>
                ) : (errorLogsData.failedSyncs || []).map((f, idx) => (
                  <div key={f.id || idx} style={{ padding: '0.5rem 0.75rem', borderRadius: 8, border: '1px solid rgba(220,38,38,0.25)', background: 'rgba(220,38,38,0.04)', marginBottom: '0.4rem', fontSize: '0.8rem' }}>
                    <strong>{f.deviceName || 'Device'}</strong> · {displayStamp(f.at)}
                    <div style={{ color: '#b91c1c' }}>{f.reason || 'Sync failed'}</div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}

      {modal === 'guide' && (
        <div className="page-form-overlay">
          <section className="premium-card pm-card pm-modal-card" style={{ maxWidth: 780 }}>
            <div className="pm-modal-head">
              <h2 className="pm-card-title"><BookOpen size={16} /> Z500 24x7 Cloud Biometric Configuration Guide</h2>
              <button type="button" className="btn" onClick={() => setModal(null)}><X size={14} /> Close</button>
            </div>
            <div style={{ fontSize: '0.85rem', lineHeight: 1.55, display: 'grid', gap: '0.75rem', maxHeight: '70vh', overflowY: 'auto' }}>
              <div>
                <strong>1. Network &amp; Internet Setup on Z500 (SN: T260803050)</strong>
                <ul style={{ margin: '0.25rem 0 0 1.2rem' }}>
                  <li>Device IP: <code>192.168.1.224</code> · Subnet Mask: <code>255.255.255.0</code> · Gateway: <code>192.168.1.1</code> · TCP Port: <code>5005</code>.</li>
                  <li>Ensure your office router at <code>192.168.1.1</code> has active internet access. Never port-forward port <code>5005</code> to the public internet.</li>
                </ul>
              </div>
              <div>
                <strong>2. Primary Mode — SBXPC TCP/IP Event Output / Log Server (Port 5005, 24x7 Cloud Push)</strong>
                <ul style={{ margin: '0.25rem 0 0 1.2rem' }}>
                  <li>The Linux VPS Wine64 SBXPC Worker listens 24x7 on <code>82.112.230.45:5005</code>.</li>
                  <li>On the Z500 (or via SDK <code>SetCommParam</code> / <code>SetLogServerSetting</code>): set <strong>EventOutType</strong> = <code>TCP/IP</code>, <strong>ServerIP / ManagerPCDomainName</strong> = <code>82.112.230.45</code>, and <strong>ServerPort / ManagerPCPort</strong> = <code>5005</code>.</li>
                  <li>In ERP <strong>Add Device</strong>, select <strong>SBXPC TCP/IP Event Output (Port 5005 Listener)</strong> with Serial Number <code>T260803050</code>.</li>
                </ul>
              </div>
              <div>
                <strong>3. Alternative Mode — SBXPC TCP Passive via Router VPN (WireGuard / OpenVPN)</strong>
                <ul style={{ margin: '0.25rem 0 0 1.2rem' }}>
                  <li>If the Z500 does not push events outbound, connect your office router (<code>192.168.1.1</code>) to the VPS via a site-to-site VPN so the VPS can securely reach <code>192.168.1.224:5005</code>.</li>
                  <li>Enable <strong>Router VPN Routing = VPN Tunnel Enabled</strong> in Device Settings to allow 60-second automatic polling.</li>
                </ul>
              </div>
              <div>
                <strong>4. Employee Mapping &amp; Verification</strong>
                <ul style={{ margin: '0.25rem 0 0 1.2rem' }}>
                  <li>Click <strong>Map Employees</strong> and set each employee&apos;s <strong>Device User ID</strong> to match their User ID on the Z500.</li>
                  <li>Punch a finger/face on the Z500 and check <strong>Device Logs</strong> or click <strong>Test Connection</strong>.</li>
                </ul>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

export default DeviceManagement;

import { execFile } from 'child_process';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { pool } from '../db/pool.js';
import { applyRealPunchesToState, recordSyncFailure } from '../../../src/utils/payroll.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SDK_DIR = path.resolve(__dirname, '../../biometric-sdk');
const BRIDGE_EXE = path.join(SDK_DIR, 'SbxpcBridge.exe');

// In-memory ADMS command queue & worker runtime telemetry
const admsCommandQueue = new Map(); // serialNo -> string[]
let workerTimer = null;
const workerState = {
  running: false,
  startedAt: null,
  lastRunAt: null,
  intervalSeconds: 60,
  totalRuns: 0,
  lastError: ''
};

export function getBiometricSdkStatus() {
  const files = ['SbxpcBridge.exe', 'SBXPCDLL64.dll', 'SBPCCOMM64.dll', 'GEN_FONT64.dll'];
  const present = files.filter((f) => fs.existsSync(path.join(SDK_DIR, f)));
  const missing = files.filter((f) => !fs.existsSync(path.join(SDK_DIR, f)));
  return {
    installed: missing.length === 0 && process.platform === 'win32',
    admsSupported: true,
    platform: process.platform,
    sdkName: process.platform === 'win32' ? 'SBXPC + ADMS Cloud Push' : 'ADMS Cloud Push + Linux TCP/IP',
    sdkDir: SDK_DIR,
    present,
    missing,
    worker: { ...workerState }
  };
}

function probeTcpSocket(host, port, timeoutMs = 3500) {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok, error = '') => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch { /* ignore */ }
      resolve({ ok, latencyMs: Date.now() - start, error });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, `TCP connection to ${host}:${port} timed out after ${timeoutMs}ms`));
    socket.once('error', (err) => finish(false, err.message || `Cannot reach ${host}:${port}`));
    try {
      socket.connect(Number(port) || 5005, String(host).trim());
    } catch (err) {
      finish(false, err.message);
    }
  });
}

function runBridge(args = [], timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      const err = new Error('Windows SBXPC DLL bridge is not available on Linux. Use ADMS Cloud Push (/iclock/cdata) or a Linux-accessible TCP/IP connection.');
      err.statusCode = 501;
      return reject(err);
    }
    if (!fs.existsSync(BRIDGE_EXE)) {
      const err = new Error('SbxpcBridge.exe is not compiled/installed in server/biometric-sdk.');
      err.statusCode = 500;
      return reject(err);
    }
    execFile(BRIDGE_EXE, args, { cwd: SDK_DIR, timeout: timeoutMs, windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      const raw = String(stdout || '').trim();
      if (raw) {
        try {
          return resolve(JSON.parse(raw));
        } catch {
          // fall through
        }
      }
      if (error) {
        const msg = stderr?.trim() || error.message || 'Biometric bridge execution failed.';
        const err = new Error(msg);
        err.statusCode = 502;
        return reject(err);
      }
      resolve({ ok: false, error: 'Empty response from biometric SDK bridge.' });
    });
  });
}

function appendBiometricNotification(state, { eventKey, type, severity = 'warning', title, message, deviceId = '' }) {
  const existing = Array.isArray(state.biometricNotifications) ? state.biometricNotifications : [];
  if (eventKey && existing.some((n) => n.eventKey === eventKey && !n.resolved)) {
    return existing;
  }
  const entry = {
    id: `bion-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    eventKey,
    type,
    severity,
    title,
    message,
    deviceId,
    resolved: false,
    isRead: false,
    createdAt: new Date().toISOString()
  };
  return [entry, ...existing].slice(0, 200);
}

function resolveBiometricNotification(state, eventKeyPrefix) {
  const existing = Array.isArray(state.biometricNotifications) ? state.biometricNotifications : [];
  return existing.map((n) => (n.eventKey && n.eventKey.startsWith(eventKeyPrefix) ? { ...n, resolved: true } : n));
}

function findMatchingDevice(devices = [], { deviceId, serialNo, host }) {
  const sn = String(serialNo || '').trim().toLowerCase();
  return (devices || []).find((d) =>
    (deviceId && d.id === deviceId)
    || (sn && String(d.serialNo || '').trim().toLowerCase() === sn)
    || (host && d.host && String(d.host).trim() === String(host).trim())
  );
}

export async function handleAdmsHandshake({ serialNo, ip = '' }) {
  const nowIso = new Date().toISOString();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT data FROM erp_state WHERE id = 1 FOR UPDATE');
    const state = rows[0]?.data || {};
    const devices = Array.isArray(state.biometricDevices) ? state.biometricDevices : [];
    const match = findMatchingDevice(devices, { serialNo });
    let nextDevices;
    let deviceId = match?.id || '';

    if (match) {
      nextDevices = devices.map((d) => (d.id === match.id ? {
        ...d,
        serialNo: d.serialNo || serialNo,
        protocol: d.protocol || 'ADMS',
        status: 'Online',
        lastHeartbeatAt: nowIso,
        lastSeenIp: ip || d.lastSeenIp || '',
        lastSyncError: ''
      } : d));
    } else {
      deviceId = `dev-adms-${Date.now()}`;
      nextDevices = [...devices, {
        id: deviceId,
        name: `Z500 (${serialNo})`,
        manufacturer: 'Smackbio / OEM',
        model: 'Z500',
        serialNo,
        location: 'Main Plant',
        protocol: 'ADMS',
        host: ip || '',
        port: 80,
        cloudServerAddress: '82.112.230.45',
        cloudServerPort: 80,
        syncInterval: 60,
        timezone: 'Asia/Kolkata',
        autoSync: true,
        status: 'Online',
        lastHeartbeatAt: nowIso,
        lastSeenIp: ip || '',
        createdAt: nowIso
      }];
    }

    let nextState = {
      ...state,
      biometricDevices: nextDevices,
      biometricNotifications: resolveBiometricNotification(state, `offline:${deviceId}`)
    };
    if (match && match.status === 'Offline') {
      nextState.biometricNotifications = appendBiometricNotification(nextState, {
        eventKey: `reconnected:${deviceId}:${nowIso.slice(0, 16)}`,
        type: 'DEVICE_RECONNECTED',
        severity: 'info',
        title: 'Biometric Device Reconnected',
        message: `${match.name || serialNo} reconnected via ADMS Cloud Push.`,
        deviceId
      });
    }

    await client.query(
      `INSERT INTO erp_state (id, data, updated_at) VALUES (1, $1, NOW())
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      [JSON.stringify(nextState)]
    );
    await client.query('COMMIT');
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }

  return [
    `GET OPTION FROM: ${serialNo}`,
    'ATTLOGStamp=0',
    'OPERLOGStamp=0',
    'ATTPHOTOStamp=0',
    'ErrorDelay=30',
    'Delay=10',
    'TransTimes=00:00;14:05',
    'TransInterval=1',
    'TransFlag=TransData AttLog\tOpLog\tEnrollUser\tChgUser\tEnrollFP\tChgFP\tFACE',
    'TimeZone=330',
    'Realtime=1',
    'Encrypt=0'
  ].join('\n') + '\n';
}

export async function handleAdmsHeartbeat({ serialNo, ip = '' }) {
  if (!serialNo) return;
  const nowIso = new Date().toISOString();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT data FROM erp_state WHERE id = 1 FOR UPDATE');
    const state = rows[0]?.data || {};
    const devices = Array.isArray(state.biometricDevices) ? state.biometricDevices : [];
    const match = findMatchingDevice(devices, { serialNo });
    if (match) {
      const wasOffline = match.status === 'Offline';
      const nextDevices = devices.map((d) => (d.id === match.id ? {
        ...d,
        status: 'Online',
        lastHeartbeatAt: nowIso,
        lastSeenIp: ip || d.lastSeenIp || '',
        lastSyncError: ''
      } : d));
      let nextNotifications = resolveBiometricNotification(state, `offline:${match.id}`);
      if (wasOffline) {
        nextNotifications = appendBiometricNotification({ ...state, biometricNotifications: nextNotifications }, {
          eventKey: `reconnected:${match.id}:${nowIso.slice(0, 16)}`,
          type: 'DEVICE_RECONNECTED',
          severity: 'info',
          title: 'Biometric Device Reconnected',
          message: `${match.name || serialNo} is back online.`,
          deviceId: match.id
        });
      }
      await client.query('UPDATE erp_state SET data = $1, updated_at = NOW() WHERE id = 1', [
        JSON.stringify({ ...state, biometricDevices: nextDevices, biometricNotifications: nextNotifications })
      ]);
    }
    await client.query('COMMIT');
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
  } finally {
    client.release();
  }
}

export function queueAdmsCommand(serialNo, cmd) {
  const sn = String(serialNo || '').trim();
  if (!sn || !cmd) return false;
  const list = admsCommandQueue.get(sn) || [];
  list.push(cmd);
  admsCommandQueue.set(sn, list);
  return true;
}

export function dequeueAdmsCommand(serialNo) {
  const sn = String(serialNo || '').trim();
  const list = admsCommandQueue.get(sn);
  if (!list || !list.length) return null;
  const next = list.shift();
  if (!list.length) admsCommandQueue.delete(sn);
  return next;
}

export function acknowledgeAdmsCommand(_serialNo, _body) {
  return true;
}

export async function testBiometricDevice({ deviceId = '', host = '', port = 5005, machineNo = 1, password = 0, protocol = '', serialNo = '' }) {
  const { rows } = await pool.query('SELECT data FROM erp_state WHERE id = 1');
  const state = rows[0]?.data || {};
  const devices = Array.isArray(state.biometricDevices) ? state.biometricDevices : [];
  const dev = findMatchingDevice(devices, { deviceId, serialNo, host });
  const effectiveProto = String(protocol || dev?.protocol || 'ADMS').toUpperCase();
  const effectiveHost = String(host || dev?.host || '').trim();
  const effectivePort = Number(port || dev?.port || (effectiveProto === 'ADMS' ? 80 : 5005));
  const effectiveSn = String(serialNo || dev?.serialNo || '').trim();

  if (effectiveProto === 'ADMS') {
    const hbMs = dev?.lastHeartbeatAt ? Date.parse(dev.lastHeartbeatAt) : NaN;
    const ageSec = Number.isFinite(hbMs) ? Math.round((Date.now() - hbMs) / 1000) : null;
    const timeoutSec = Math.max(180, (Number(dev?.syncInterval) || 60) * 3);
    const isOnline = ageSec != null && ageSec <= timeoutSec;
    return {
      ok: isOnline,
      protocol: 'ADMS',
      serialNo: effectiveSn,
      admsPort: Number(dev?.cloudServerPort) || 80,
      lastHeartbeatAt: dev?.lastHeartbeatAt || null,
      ageSeconds: ageSec,
      cloudEndpoint: 'http://82.112.230.45/iclock/cdata',
      error: isOnline
        ? ''
        : (effectiveSn
          ? `No ADMS heartbeat received on port ${Number(dev?.cloudServerPort) || 80} from SN "${effectiveSn}". Note: If your Z500 uses TCP port 5005 (Smackbio SBXPC) and has no ADMS/Cloud Server menu, switch Protocol to "TCP/IP (SBXPC Port 5005)" with a router VPN.`
          : 'Enter the Z500 Serial Number and configure ADMS Cloud Server = 82.112.230.45, Port = 80 on the device.')
    };
  }

  // Method B / TCP_IP (Port 5005)
  const tcpPort = Number(port || dev?.deviceTcpPort || dev?.port || 5005);
  if (process.platform === 'win32' && fs.existsSync(BRIDGE_EXE)) {
    if (!effectiveHost) {
      const err = new Error('Device IP address (host) is required.');
      err.statusCode = 400;
      throw err;
    }
    return runBridge([
      'test',
      '--ip', effectiveHost,
      '--port', String(tcpPort),
      '--machine', String(Number(machineNo) || 1),
      '--password', String(Number(password) || 0)
    ]);
  }

  if (!effectiveHost) {
    return { ok: false, protocol: effectiveProto, error: 'Device IP address (or VPN tunnel IP) is required for TCP/IP port 5005 test.' };
  }

  // Step 1: Real Linux TCP socket connectivity test
  const probe = await probeTcpSocket(effectiveHost, tcpPort, 3500);
  if (!probe.ok) {
    const isPrivateIp = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(effectiveHost);
    return {
      ok: false,
      protocol: effectiveProto,
      host: effectiveHost,
      port: tcpPort,
      tcpReachable: false,
      protocolVerified: false,
      error: isPrivateIp
        ? `${probe.error}. "${effectiveHost}" is a private LAN IP — the cloud VPS cannot reach it directly without a router-to-VPS VPN (WireGuard/OpenVPN).`
        : `${probe.error}. Ensure the Z500 is powered on, reachable via VPN on port ${tcpPort}, and not blocked by firewall.`
    };
  }

  // Step 2: Protocol-level check for Smackbio SBXPC (port 5005) on Linux
  return {
    ok: false,
    protocol: effectiveProto,
    host: effectiveHost,
    port: tcpPort,
    tcpReachable: true,
    latencyMs: probe.latencyMs,
    protocolVerified: false,
    error: `TCP port ${tcpPort} is reachable (${probe.latencyMs}ms), but Smackbio's proprietary SBXPC binary protocol (SBPCCOMM64.dll) has no official Linux native library. Install a Linux Wine64/Mono runtime or verify if Z500 firmware supports ADMS Push.`
  };
}

export async function fetchBiometricDeviceLogs({ host, port = 5005, machineNo = 1, password = 0, readAll = false }) {
  if (!host) {
    const err = new Error('Device IP address (host) is required.');
    err.statusCode = 400;
    throw err;
  }
  const args = [
    'logs',
    '--ip', String(host).trim(),
    '--port', String(Number(port) || 5005),
    '--machine', String(Number(machineNo) || 1),
    '--password', String(Number(password) || 0)
  ];
  if (readAll) args.push('--all');
  return runBridge(args, 45000);
}

export async function fetchBiometricDeviceUsers({ host, port = 5005, machineNo = 1, password = 0 }) {
  if (!host) {
    const err = new Error('Device IP address (host) is required.');
    err.statusCode = 400;
    throw err;
  }
  return runBridge([
    'users',
    '--ip', String(host).trim(),
    '--port', String(Number(port) || 5005),
    '--machine', String(Number(machineNo) || 1),
    '--password', String(Number(password) || 0)
  ], 30000);
}

/**
 * Persist biometric punches (from ADMS Cloud Push or Sync Agent) into erp_state
 * and automatically recalculate attendance rows.
 */
export async function pushBiometricLogsToVps({ deviceId = null, deviceName = '', serialNo = '', host = '', port = 80, protocol = 'ADMS', logs = [] }) {
  if (!Array.isArray(logs)) {
    const err = new Error('logs array is required.');
    err.statusCode = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT data FROM erp_state WHERE id = 1 FOR UPDATE');
    const state = rows[0]?.data || {};
    const devices = Array.isArray(state.biometricDevices) ? state.biometricDevices : [];
    const match = findMatchingDevice(devices, { deviceId, serialNo, host });

    let workingState = state;
    let resolvedDeviceId = match?.id || deviceId || '';

    if (!match && (host || serialNo)) {
      const newDev = {
        id: resolvedDeviceId || `dev-${Date.now()}`,
        name: deviceName || (serialNo ? `Z500 (${serialNo})` : `Biometric (${host})`),
        manufacturer: 'Smackbio / OEM',
        model: 'Z500',
        serialNo: serialNo || '',
        location: 'Main Plant',
        protocol,
        host: host || '',
        port: Number(port) || 80,
        cloudServerAddress: '82.112.230.45',
        cloudServerPort: 80,
        syncInterval: 60,
        timezone: 'Asia/Kolkata',
        autoSync: true,
        status: 'Online',
        lastHeartbeatAt: nowIso,
        createdAt: nowIso
      };
      resolvedDeviceId = newDev.id;
      workingState = {
        ...state,
        biometricDevices: [...devices, newDev]
      };
    } else if (match) {
      workingState = {
        ...state,
        biometricDevices: devices.map((d) => (d.id === match.id ? {
          ...d,
          status: 'Online',
          lastHeartbeatAt: nowIso,
          lastSeenIp: host || d.lastSeenIp || '',
          lastSyncError: ''
        } : d))
      };
    }

    const { result, next } = applyRealPunchesToState(workingState, logs, new Date(), resolvedDeviceId);

    // Detect unknown biometric employee IDs
    const knownPins = new Set((next.users || []).map((u) => String(u.esslId || '').trim()).filter(Boolean));
    let notifications = resolveBiometricNotification(next, `offline:${resolvedDeviceId}`);
    for (const l of logs) {
      const pin = String(l.enrollNumber || '').trim();
      if (pin && !knownPins.has(pin)) {
        notifications = appendBiometricNotification({ biometricNotifications: notifications }, {
          eventKey: `unknown-pin:${pin}`,
          type: 'UNKNOWN_BIOMETRIC_ID',
          severity: 'warning',
          title: 'Unknown Biometric Employee ID',
          message: `Device punched biometric ID "${pin}" which is not mapped to any approved employee in Employee Master.`,
          deviceId: resolvedDeviceId
        });
      }
    }

    const finalState = { ...next, biometricNotifications: notifications };

    await client.query(
      `INSERT INTO erp_state (id, data, updated_at)
       VALUES (1, $1, NOW())
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      [JSON.stringify(finalState)]
    );
    await client.query('COMMIT');
    return {
      ok: true,
      imported: result.imported,
      added: result.added,
      updated: result.updated,
      deviceId: resolvedDeviceId
    };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }
}

export async function getBiometricDashboardStats() {
  const { rows } = await pool.query('SELECT data FROM erp_state WHERE id = 1');
  const state = rows[0]?.data || {};
  const devices = Array.isArray(state.biometricDevices) ? state.biometricDevices : [];
  const rawPunches = Array.isArray(state.rawPunches) ? state.rawPunches : [];
  const syncHistory = Array.isArray(state.deviceSyncHistory) ? state.deviceSyncHistory : [];
  const notifications = Array.isArray(state.biometricNotifications) ? state.biometricNotifications : [];

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const todayPunches = rawPunches.filter((p) => p.punchDate === today).length;
  const syncedRecords = syncHistory.reduce((sum, h) => sum + (h.status === 'Success' ? (Number(h.imported) || 0) : 0), 0);
  const failedRecords = syncHistory.filter((h) => h.status === 'Failed').length;
  const lastSuccess = syncHistory.find((h) => h.status === 'Success')?.at || null;

  return {
    totalDevices: devices.length,
    onlineDevices: devices.filter((d) => d.status === 'Online').length,
    offlineDevices: devices.filter((d) => d.status === 'Offline').length,
    syncingDevices: devices.filter((d) => d.status === 'Syncing').length,
    notConfiguredDevices: devices.filter((d) => !d.status || d.status === 'Not Configured').length,
    todayPunches,
    syncedRecords,
    failedRecords,
    lastSyncAt: lastSuccess,
    cloudServiceStatus: workerState.running ? 'Online' : 'Stopped',
    admsEndpoint: 'http://82.112.230.45/iclock/cdata',
    worker: { ...workerState },
    notifications: notifications.slice(0, 30)
  };
}

export async function getBiometricErrorLogs() {
  const { rows } = await pool.query('SELECT data FROM erp_state WHERE id = 1');
  const state = rows[0]?.data || {};
  const syncHistory = Array.isArray(state.deviceSyncHistory) ? state.deviceSyncHistory : [];
  const notifications = Array.isArray(state.biometricNotifications) ? state.biometricNotifications : [];
  return {
    failedSyncs: syncHistory.filter((h) => h.status === 'Failed').slice(0, 100),
    notifications: notifications.slice(0, 100)
  };
}

export async function queueHistoricalSync({ deviceId = '', serialNo = '' }) {
  const { rows } = await pool.query('SELECT data FROM erp_state WHERE id = 1');
  const state = rows[0]?.data || {};
  const devices = Array.isArray(state.biometricDevices) ? state.biometricDevices : [];
  const dev = findMatchingDevice(devices, { deviceId, serialNo });
  if (!dev) {
    const err = new Error('Device not found.');
    err.statusCode = 404;
    throw err;
  }
  if ((dev.protocol || 'ADMS').toUpperCase() === 'ADMS' && dev.serialNo) {
    const cmdId = Date.now() % 100000;
    queueAdmsCommand(dev.serialNo, `C:${cmdId}:CHECK\n`);
    return {
      ok: true,
      queued: true,
      message: `Queued historical ADMS sync command for ${dev.name} (SN: ${dev.serialNo}). It will execute on the device's next heartbeat.`
    };
  }
  return {
    ok: false,
    queued: false,
    message: 'Historical sync command queuing requires ADMS protocol with a configured Serial Number.'
  };
}

async function runBiometricMonitorTick() {
  workerState.lastRunAt = new Date().toISOString();
  workerState.totalRuns += 1;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT data FROM erp_state WHERE id = 1 FOR UPDATE');
    const state = rows[0]?.data || {};
    const devices = Array.isArray(state.biometricDevices) ? state.biometricDevices : [];
    if (!devices.length) {
      await client.query('COMMIT');
      return;
    }

    let changed = false;
    let nextState = { ...state };
    const nowMs = Date.now();
    const updatedDevices = [];

    for (const dev of devices) {
      if (dev.autoSync === false) {
        updatedDevices.push(dev);
        continue;
      }
      const proto = String(dev.protocol || 'ADMS').toUpperCase();
      if (proto === 'ADMS') {
        const hbMs = dev.lastHeartbeatAt ? Date.parse(dev.lastHeartbeatAt) : NaN;
        const timeoutMs = Math.max(180, (Number(dev.syncInterval) || 60) * 3) * 1000;
        if (Number.isFinite(hbMs) && nowMs - hbMs > timeoutMs && dev.status === 'Online') {
          changed = true;
          updatedDevices.push({ ...dev, status: 'Offline', lastSyncError: 'ADMS heartbeat timeout' });
          nextState = recordSyncFailure({ ...nextState, biometricDevices: updatedDevices }, dev.id, 'ADMS heartbeat timeout');
          nextState.biometricNotifications = appendBiometricNotification(nextState, {
            eventKey: `offline:${dev.id}`,
            type: 'DEVICE_DISCONNECTED',
            severity: 'error',
            title: 'Biometric Device Offline',
            message: `${dev.name || dev.serialNo} has not sent an ADMS heartbeat in over ${Math.round(timeoutMs / 60000)} minutes.`,
            deviceId: dev.id
          });
          continue;
        }
      } else if (proto === 'TCP_IP' && dev.host) {
        const tcpPort = Number(dev.deviceTcpPort || dev.port || 5005);
        const probe = await probeTcpSocket(dev.host, tcpPort, 3000);
        if (!probe.ok && dev.status === 'Online') {
          changed = true;
          updatedDevices.push({ ...dev, status: 'Offline', lastSyncError: probe.error });
          nextState = recordSyncFailure({ ...nextState, biometricDevices: updatedDevices }, dev.id, probe.error);
          nextState.biometricNotifications = appendBiometricNotification(nextState, {
            eventKey: `offline:${dev.id}`,
            type: 'DEVICE_DISCONNECTED',
            severity: 'error',
            title: 'Biometric Device Offline (TCP 5005)',
            message: `${dev.name || dev.serialNo} (${dev.host}:${tcpPort}) is unreachable: ${probe.error}`,
            deviceId: dev.id
          });
          continue;
        }
      }
      updatedDevices.push(dev);
    }

    if (changed) {
      nextState.biometricDevices = updatedDevices;
      await client.query('UPDATE erp_state SET data = $1, updated_at = NOW() WHERE id = 1', [JSON.stringify(nextState)]);
    }
    await client.query('COMMIT');
    workerState.lastError = '';
  } catch (err) {
    workerState.lastError = err.message;
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
  } finally {
    client.release();
  }
}

export function startBiometricBackgroundWorker(intervalSeconds = 60) {
  if (workerTimer) clearInterval(workerTimer);
  const sec = Math.max(15, Number(intervalSeconds) || 60);
  workerState.running = true;
  workerState.startedAt = new Date().toISOString();
  workerState.intervalSeconds = sec;
  workerTimer = setInterval(() => {
    runBiometricMonitorTick().catch(() => {});
  }, sec * 1000);
  // Run initial check shortly after boot
  setTimeout(() => runBiometricMonitorTick().catch(() => {}), 5000);
  return { ...workerState };
}

export function restartBiometricBackgroundWorker(intervalSeconds = 60) {
  return startBiometricBackgroundWorker(intervalSeconds);
}

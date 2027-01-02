import { execFile, spawn } from 'child_process';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { pool } from '../db/pool.js';
import { applyRealPunchesToState, recordSyncFailure } from '../../../src/utils/payroll.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SDK_DIR = path.resolve(__dirname, '../../biometric-sdk');
const BRIDGE_EXE = path.join(SDK_DIR, 'SbxpcBridge.exe');
const NATIVE_EXE = path.join(SDK_DIR, 'SbxpcNative.exe');

// In-memory ADMS command queue, Wine64 event listener, & worker telemetry
const admsCommandQueue = new Map();
let workerTimer = null;
let eventProc = null;
let eventRestartTimer = null;
const logClientTcpServers = [];

const workerState = {
  running: false,
  startedAt: null,
  lastRunAt: null,
  intervalSeconds: 60,
  totalRuns: 0,
  lastError: '',
  eventListener: {
    running: false,
    listening: false,
    port: 5005,
    startedAt: null,
    lastEventAt: null,
    totalEvents: 0,
    lastError: ''
  },
  logClientListener: {
    listeningPorts: [],
    totalConnections: 0,
    lastClientAt: null,
    lastClientIp: '',
    lastPacketPreview: '',
    lastError: ''
  }
};

function hasWine64() {
  if (process.platform === 'win32') return false;
  return fs.existsSync('/usr/bin/wine64') || fs.existsSync('/usr/local/bin/wine64');
}

export function getBiometricSdkStatus() {
  const files = ['SbxpcNative.exe', 'SBXPCDLL64.dll', 'SBPCCOMM64.dll', 'GEN_FONT64.dll'];
  const present = files.filter((f) => fs.existsSync(path.join(SDK_DIR, f)));
  const missing = files.filter((f) => !fs.existsSync(path.join(SDK_DIR, f)));
  const wineReady = process.platform !== 'win32' && hasWine64() && fs.existsSync(NATIVE_EXE);
  const winReady = process.platform === 'win32' && (fs.existsSync(NATIVE_EXE) || fs.existsSync(BRIDGE_EXE));
  return {
    installed: missing.length === 0 && (winReady || wineReady),
    wineEnabled: wineReady,
    admsSupported: true,
    platform: process.platform,
    sdkName: process.platform === 'win32' ? 'SBXPC Native (Windows)' : (wineReady ? 'SBXPC Wine64 Worker (Linux)' : 'ADMS + Linux TCP'),
    sdkDir: SDK_DIR,
    present,
    missing,
    worker: { ...workerState, eventListener: { ...workerState.eventListener } }
  };
}

function isPrivateLanIp(ip) {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(String(ip || '').trim());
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

function runSbxpcNative(args = [], timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const exe = fs.existsSync(NATIVE_EXE) ? NATIVE_EXE : (isWin && fs.existsSync(BRIDGE_EXE) ? BRIDGE_EXE : null);
    if (!exe) {
      const err = new Error('SbxpcNative.exe is not compiled in server/biometric-sdk.');
      err.statusCode = 500;
      return reject(err);
    }
    if (!isWin && !hasWine64()) {
      const err = new Error('wine64 is not installed on this Linux server.');
      err.statusCode = 501;
      return reject(err);
    }

    const cmd = isWin ? exe : 'wine64';
    const cmdArgs = isWin ? args : [exe, ...args];
    const env = isWin ? process.env : { ...process.env, WINEDEBUG: '-all' };

    execFile(cmd, cmdArgs, { cwd: SDK_DIR, timeout: timeoutMs, windowsHide: true, env, maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          return resolve(JSON.parse(lines[i]));
        } catch {
          // keep scanning
        }
      }
      if (error) {
        const msg = stderr?.trim() || error.message || 'SBXPC SDK execution failed.';
        const err = new Error(msg);
        err.statusCode = 502;
        return reject(err);
      }
      resolve({ ok: false, error: 'Empty response from SBXPC SDK worker.' });
    });
  });
}

function parseXmlTag(xml, tag) {
  const m = String(xml || '').match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? m[1].trim() : '';
}

function parseSbxpcEventXml(xml) {
  const eventType = parseXmlTag(xml, 'EventType');
  if (eventType !== 'Time Log' && eventType !== 'Verification Success') return null;
  const userId = parseXmlTag(xml, 'UserID');
  if (!userId) return null;
  const yr = parseInt(parseXmlTag(xml, 'Year'), 10);
  const mo = parseInt(parseXmlTag(xml, 'Month'), 10);
  const dy = parseInt(parseXmlTag(xml, 'Day'), 10);
  const hr = parseInt(parseXmlTag(xml, 'Hour'), 10);
  const mn = parseInt(parseXmlTag(xml, 'Minute'), 10);
  const sc = parseInt(parseXmlTag(xml, 'Second'), 10);
  if (!yr || !mo || !dy) return null;

  const pad = (n) => String(n).padStart(2, '0');
  const date = `${yr}-${pad(mo)}-${pad(dy)}`;
  const time = `${pad(hr)}:${pad(mn)}:${pad(sc)}`;
  const attStatus = parseXmlTag(xml, 'AttendanceStatus').toLowerCase();
  const verMode = parseXmlTag(xml, 'VerificationMode').toLowerCase();

  let punchType = 'Unknown';
  if (attStatus.includes('in') || attStatus.includes('on')) punchType = 'IN';
  else if (attStatus.includes('out') || attStatus.includes('off')) punchType = 'OUT';

  let verification = 'Fingerprint';
  if (verMode.includes('face')) verification = 'Face';
  else if (verMode.includes('card')) verification = 'Card';
  else if (verMode.includes('pass')) verification = 'Password';

  return {
    machineId: parseInt(parseXmlTag(xml, 'MachineID'), 10) || 1,
    enrollNumber: userId,
    date,
    time,
    punchType,
    verification,
    verifyMode: verification === 'Face' ? 30 : verification === 'Card' ? 3 : verification === 'Password' ? 2 : 1
  };
}

export function startSbxpcEventListener(port = 5005) {
  if (eventRestartTimer) {
    clearTimeout(eventRestartTimer);
    eventRestartTimer = null;
  }
  if (eventProc) {
    try { eventProc.kill(); } catch { /* ignore */ }
    eventProc = null;
  }

  const isWin = process.platform === 'win32';
  if (!fs.existsSync(NATIVE_EXE) || (!isWin && !hasWine64())) {
    workerState.eventListener.running = false;
    workerState.eventListener.listening = false;
    workerState.eventListener.lastError = 'SbxpcNative.exe or wine64 unavailable.';
    return { ...workerState.eventListener };
  }

  const cmd = isWin ? NATIVE_EXE : 'wine64';
  const args = isWin
    ? ['event-capture', '--ip', '0.0.0.0', '--port', String(Number(port) || 5005)]
    : [NATIVE_EXE, 'event-capture', '--ip', '0.0.0.0', '--port', String(Number(port) || 5005)];

  workerState.eventListener = {
    ...workerState.eventListener,
    running: true,
    listening: false,
    port: Number(port) || 5005,
    startedAt: new Date().toISOString(),
    lastError: ''
  };

  const proc = spawn(cmd, args, {
    cwd: SDK_DIR,
    windowsHide: true,
    env: isWin ? process.env : { ...process.env, WINEDEBUG: '-all' }
  });
  eventProc = proc;

  let buf = '';
  proc.stdout.on('data', async (chunk) => {
    buf += chunk.toString();
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const msg = JSON.parse(trimmed);
        if (msg.listening) {
          workerState.eventListener.listening = true;
        } else if (msg.type === 'event' && msg.xml) {
          workerState.eventListener.lastEventAt = new Date().toISOString();
          workerState.eventListener.totalEvents += 1;
          const punch = parseSbxpcEventXml(msg.xml);
          if (punch) {
            await pushBiometricLogsToVps({
              machineNo: punch.machineId,
              protocol: 'SBXPC_EVENT',
              port: Number(port) || 5005,
              logs: [punch]
            }).catch((err) => {
              workerState.eventListener.lastError = err.message;
            });
          }
        } else if (msg.ok === false && msg.error) {
          workerState.eventListener.lastError = msg.error;
        }
      } catch {
        // ignore non-JSON line
      }
    }
  });

  proc.stderr.on('data', (chunk) => {
    const errText = chunk.toString().trim();
    if (errText) workerState.eventListener.lastError = errText.slice(0, 300);
  });

  proc.on('exit', (code) => {
    if (eventProc !== proc) return;
    eventProc = null;
    workerState.eventListener.running = false;
    workerState.eventListener.listening = false;
    if (code !== 0) {
      workerState.eventListener.lastError = `Event listener exited with code ${code}; restarting in 10s.`;
    }
    eventRestartTimer = setTimeout(() => {
      startSbxpcEventListener(port);
    }, 10000);
  });

  return { ...workerState.eventListener };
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

function findMatchingDevice(devices = [], { deviceId, serialNo, host, machineNo }) {
  const sn = String(serialNo || '').trim().toLowerCase();
  return (devices || []).find((d) =>
    (deviceId && d.id === deviceId)
    || (sn && String(d.serialNo || '').trim().toLowerCase() === sn)
    || (host && d.host && String(d.host).trim() === String(host).trim())
    || (machineNo != null && Number(d.machineNo) === Number(machineNo))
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
        deviceTcpPort: 5005,
        port: 5005,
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
      const nextDevices = devices.map((d) => (d.id === match.id ? {
        ...d,
        status: 'Online',
        lastHeartbeatAt: nowIso,
        lastSeenIp: ip || d.lastSeenIp || '',
        lastSyncError: ''
      } : d));
      await client.query('UPDATE erp_state SET data = $1, updated_at = NOW() WHERE id = 1', [
        JSON.stringify({ ...state, biometricDevices: nextDevices })
      ]);
    }
    await client.query('COMMIT');
  } catch {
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
  const dev = findMatchingDevice(devices, { deviceId, serialNo, host, machineNo });
  const effectiveProto = String(protocol || dev?.protocol || 'SBXPC_EVENT').toUpperCase();
  const effectiveHost = String(host || dev?.host || '').trim();
  const tcpPort = Number(port || dev?.deviceTcpPort || dev?.port || 5005);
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
      lastHeartbeatAt: dev?.lastHeartbeatAt || null,
      error: isOnline ? '' : `No ADMS heartbeat received on port ${Number(dev?.cloudServerPort) || 80} from SN "${effectiveSn}".`
    };
  }

  if (effectiveProto === 'SBXPC_EVENT' || effectiveProto === 'SBXPC_LOG_SERVER') {
    const udpOk = workerState.eventListener.listening;
    const tcpPorts = workerState.logClientListener.listeningPorts || [];
    const listenerOk = udpOk || tcpPorts.length > 0;
    const lastEvMs = workerState.eventListener.lastEventAt ? Date.parse(workerState.eventListener.lastEventAt) : NaN;
    const lastTcpMs = workerState.logClientListener.lastClientAt ? Date.parse(workerState.logClientListener.lastClientAt) : NaN;
    const latestActivityMs = Math.max(Number.isFinite(lastEvMs) ? lastEvMs : 0, Number.isFinite(lastTcpMs) ? lastTcpMs : 0);
    const hasRecentEvent = latestActivityMs > 0 && (Date.now() - latestActivityMs) < 3600000;
    return {
      ok: listenerOk && hasRecentEvent,
      protocol: effectiveProto,
      listenerActive: listenerOk,
      listeningPort: workerState.eventListener.port,
      tcpListeningPorts: tcpPorts,
      totalEventsReceived: workerState.eventListener.totalEvents,
      totalTcpConnections: workerState.logClientListener.totalConnections,
      lastEventAt: workerState.eventListener.lastEventAt,
      lastTcpClientAt: workerState.logClientListener.lastClientAt,
      lastTcpClientIp: workerState.logClientListener.lastClientIp,
      lastPacketPreview: workerState.logClientListener.lastPacketPreview,
      error: !listenerOk
        ? `SBXPC Listener is not running: ${workerState.eventListener.lastError || workerState.logClientListener.lastError || 'check SDK worker'}`
        : (!hasRecentEvent
          ? `SBXPC Listener active (UDP 5005 & TCP ${tcpPorts.join('/')}), waiting for Z500 (${effectiveSn || 'T260803050'}) LogClient connection. On Z500 set Host PC Address = 82.112.230.45 and Host PC Port = 5005 (or 6017).`
          : '')
    };
  }

  // SBXPC_TCP_ACTIVE (0.0.0.0:5005) or SBXPC_TCP_PASSIVE / TCP_IP (VPN IP:5005)
  const targetIp = effectiveProto === 'SBXPC_TCP_ACTIVE' ? '0.0.0.0' : effectiveHost;
  if (!targetIp) {
    return { ok: false, protocol: effectiveProto, error: 'Device IP / VPN tunnel IP is required for TCP Passive mode.' };
  }

  // Never attempt direct outbound TCP connection from public VPS to a private LAN IP without VPN routing
  if (targetIp !== '0.0.0.0' && process.platform !== 'win32' && isPrivateLanIp(targetIp) && !dev?.vpnEnabled) {
    return {
      ok: false,
      protocol: effectiveProto,
      host: targetIp,
      port: tcpPort,
      tcpReachable: false,
      blockedPrivateIp: true,
      error: `Blocked direct connection to private LAN IP ${targetIp}:${tcpPort} from public VPS without VPN. Either use "SBXPC TCP/IP Event Output (Port 5005 Listener)" so the Z500 pushes to 82.112.230.45:5005, or enable a router-to-VPS VPN and check "VPN Routing Enabled".`
    };
  }

  if (targetIp !== '0.0.0.0') {
    const probe = await probeTcpSocket(targetIp, tcpPort, 3500);
    if (!probe.ok) {
      const isPrivateIp = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(targetIp);
      return {
        ok: false,
        protocol: effectiveProto,
        host: targetIp,
        port: tcpPort,
        tcpReachable: false,
        error: isPrivateIp
          ? `${probe.error}. "${targetIp}" is a private LAN IP — connect your office router to the VPS via VPN (WireGuard/OpenVPN) or use SBXPC Event Output / Log Server to 82.112.230.45:5005.`
          : probe.error
      };
    }
  }

  // Protocol-level ConnectTcpip test via SbxpcNative.exe (Wine64 on Linux / Native on Windows)
  const sdkRes = await runSbxpcNative([
    'test',
    '--ip', targetIp,
    '--port', String(tcpPort),
    '--machine', String(Number(machineNo || dev?.machineNo) || 1),
    '--password', String(Number(password || dev?.password) || 0)
  ], 15000);

  return {
    ...sdkRes,
    protocol: effectiveProto,
    tcpReachable: true,
    protocolVerified: Boolean(sdkRes?.ok)
  };
}

export async function fetchBiometricDeviceLogs({ host = '0.0.0.0', port = 5005, machineNo = 1, password = 0, readAll = false, startPos = 0, endPos = 0 }) {
  const args = [
    'logs',
    '--ip', String(host || '0.0.0.0').trim(),
    '--port', String(Number(port) || 5005),
    '--machine', String(Number(machineNo) || 1),
    '--password', String(Number(password) || 0)
  ];
  if (readAll) args.push('--all');
  if (endPos > 0) {
    args.push('--start-pos', String(startPos), '--end-pos', String(endPos));
  }
  return runSbxpcNative(args, 45000);
}

export async function fetchBiometricDeviceUsers({ host, port = 5005, machineNo = 1, password = 0 }) {
  return runSbxpcNative([
    'test',
    '--ip', String(host || '0.0.0.0').trim(),
    '--port', String(Number(port) || 5005),
    '--machine', String(Number(machineNo) || 1),
    '--password', String(Number(password) || 0)
  ], 25000);
}

export async function pushBiometricLogsToVps({ deviceId = null, deviceName = '', serialNo = '', machineNo = null, host = '', port = 5005, protocol = 'SBXPC_EVENT', logs = [] }) {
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
    const match = findMatchingDevice(devices, { deviceId, serialNo, host, machineNo });

    let workingState = state;
    let resolvedDeviceId = match?.id || deviceId || '';

    if (!match && (host || serialNo || machineNo != null)) {
      const newDev = {
        id: resolvedDeviceId || `dev-${Date.now()}`,
        name: deviceName || (serialNo ? `Z500 (${serialNo})` : `Z500 (Machine #${machineNo || 1})`),
        manufacturer: 'Smackbio / OEM',
        model: 'Z500',
        serialNo: serialNo || 'T260803050',
        machineNo: Number(machineNo) || 1,
        location: 'Main Plant',
        protocol,
        host: host || '',
        deviceTcpPort: Number(port) || 5005,
        port: Number(port) || 5005,
        cloudServerAddress: '82.112.230.45',
        cloudServerPort: 80,
        syncInterval: 60,
        timezone: 'Asia/Kolkata',
        autoSync: true,
        status: 'Online',
        lastHeartbeatAt: nowIso,
        lastAttendanceAt: nowIso,
        createdAt: nowIso
      };
      resolvedDeviceId = newDev.id;
      workingState = { ...state, biometricDevices: [...devices, newDev] };
    } else if (match) {
      workingState = {
        ...state,
        biometricDevices: devices.map((d) => (d.id === match.id ? {
          ...d,
          status: 'Online',
          lastHeartbeatAt: nowIso,
          lastAttendanceAt: logs.length ? nowIso : d.lastAttendanceAt,
          lastSeenIp: host || d.lastSeenIp || '',
          lastSyncError: ''
        } : d))
      };
    }

    const { result, next } = applyRealPunchesToState(workingState, logs, new Date(), resolvedDeviceId);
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
          message: `Z500 punched biometric ID "${pin}" which is not mapped to any approved employee in Employee Master.`,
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
    lastAttendanceAt: workerState.eventListener.lastEventAt || lastSuccess,
    cloudServiceStatus: workerState.running ? 'Online' : 'Stopped',
    admsEndpoint: 'http://82.112.230.45/iclock/cdata',
    worker: { ...workerState, eventListener: { ...workerState.eventListener } },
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
  const proto = String(dev.protocol || 'SBXPC_EVENT').toUpperCase();
  if (proto === 'ADMS' && dev.serialNo) {
    const cmdId = Date.now() % 100000;
    queueAdmsCommand(dev.serialNo, `C:${cmdId}:CHECK\n`);
    return { ok: true, queued: true, message: `Queued historical ADMS sync for ${dev.name} (SN: ${dev.serialNo}).` };
  }

  // For SBXPC TCP Passive/Active, pull all logs via Wine64 SbxpcNative.exe
  const targetIp = proto === 'SBXPC_TCP_ACTIVE' ? '0.0.0.0' : dev.host;
  if (!targetIp) {
    return { ok: false, message: 'Device IP / VPN tunnel IP is required to pull historical SBXPC logs.' };
  }
  const sdkRes = await fetchBiometricDeviceLogs({
    host: targetIp,
    port: Number(dev.deviceTcpPort || dev.port || 5005),
    machineNo: Number(dev.machineNo) || 1,
    password: Number(dev.password) || 0,
    readAll: true
  });
  if (!sdkRes?.ok) {
    return { ok: false, message: sdkRes?.error || 'Failed to pull historical logs via SBXPC.' };
  }
  const pushRes = await pushBiometricLogsToVps({
    deviceId: dev.id,
    serialNo: dev.serialNo,
    host: dev.host,
    logs: sdkRes.logs || []
  });
  return {
    ok: true,
    imported: pushRes.imported,
    added: pushRes.added,
    updated: pushRes.updated,
    message: `Historical SBXPC sync complete: ${pushRes.imported} raw punch(es) imported, ${pushRes.added} attendance row(s) created.`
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
      const proto = String(dev.protocol || 'SBXPC_EVENT').toUpperCase();
      if (proto === 'ADMS') {
        const hbMs = dev.lastHeartbeatAt ? Date.parse(dev.lastHeartbeatAt) : NaN;
        const timeoutMs = Math.max(180, (Number(dev.syncInterval) || 60) * 3) * 1000;
        if (Number.isFinite(hbMs) && nowMs - hbMs > timeoutMs && dev.status === 'Online') {
          changed = true;
          updatedDevices.push({ ...dev, status: 'Offline', lastSyncError: 'ADMS heartbeat timeout' });
          nextState = recordSyncFailure({ ...nextState, biometricDevices: updatedDevices }, dev.id, 'ADMS heartbeat timeout');
          continue;
        }
      } else if ((proto === 'SBXPC_TCP_PASSIVE' || proto === 'TCP_IP') && dev.host) {
        // Never attempt direct outbound TCP connection from public VPS to a private LAN IP without VPN routing
        if (process.platform !== 'win32' && isPrivateLanIp(dev.host) && !dev.vpnEnabled) {
          updatedDevices.push(dev);
          continue;
        }
        const tcpPort = Number(dev.deviceTcpPort || dev.port || 5005);
        const probe = await probeTcpSocket(dev.host, tcpPort, 3000);
        if (probe.ok) {
          try {
            const sdkRes = await fetchBiometricDeviceLogs({
              host: dev.host,
              port: tcpPort,
              machineNo: Number(dev.machineNo) || 1,
              password: Number(dev.password) || 0,
              readAll: false
            });
            if (sdkRes?.ok && Array.isArray(sdkRes.logs) && sdkRes.logs.length > 0) {
              const { next } = applyRealPunchesToState({ ...nextState, biometricDevices: updatedDevices }, sdkRes.logs, new Date(), dev.id);
              nextState = next;
              changed = true;
              updatedDevices.push({ ...dev, status: 'Online', lastHeartbeatAt: new Date().toISOString(), lastSyncError: '' });
              continue;
            }
          } catch {
            // fall through
          }
        } else if (dev.status === 'Online') {
          changed = true;
          updatedDevices.push({ ...dev, status: 'Offline', lastSyncError: probe.error });
          nextState = recordSyncFailure({ ...nextState, biometricDevices: updatedDevices }, dev.id, probe.error);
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

export function startLogClientTcpListeners(ports = [5005, 6017]) {
  while (logClientTcpServers.length) {
    const srv = logClientTcpServers.pop();
    try { srv.close(); } catch { /* ignore */ }
  }
  workerState.logClientListener.listeningPorts = [];
  workerState.logClientListener.lastError = '';

  for (const port of ports) {
    const server = net.createServer((socket) => {
      const remoteIp = String(socket.remoteAddress || '').replace(/^::ffff:/, '');
      workerState.logClientListener.totalConnections += 1;
      workerState.logClientListener.lastClientAt = new Date().toISOString();
      workerState.logClientListener.lastClientIp = remoteIp;
      console.log(`[SBXPC LogClient TCP :${port}] Incoming connection from ${remoteIp}`);

      socket.on('data', async (buf) => {
        const text = buf.toString('utf8');
        const hex = buf.subarray(0, 64).toString('hex');
        workerState.logClientListener.lastPacketPreview = `${buf.length}B hex:${hex}`;
        console.log(`[SBXPC LogClient TCP :${port}] ${buf.length} bytes from ${remoteIp} | hex=${hex} | text=${text.replace(/[\r\n\t]+/g, ' ').slice(0, 160)}`);

        if (text.includes('<EventType>') || text.includes('<TimeLog>')) {
          const punch = parseSbxpcEventXml(text);
          if (punch) {
            workerState.eventListener.lastEventAt = new Date().toISOString();
            workerState.eventListener.totalEvents += 1;
            await pushBiometricLogsToVps({
              machineNo: punch.machineId,
              protocol: 'SBXPC_LOG_SERVER',
              host: remoteIp,
              port,
              logs: [punch]
            }).catch((err) => {
              workerState.logClientListener.lastError = err.message;
            });
          }
        }
      });

      socket.on('error', (err) => {
        workerState.logClientListener.lastError = err.message;
      });
    });

    server.on('error', (err) => {
      workerState.logClientListener.lastError = `TCP :${port} ${err.message}`;
      console.error(`[SBXPC LogClient TCP :${port}] Error:`, err.message);
    });

    server.listen(port, '0.0.0.0', () => {
      if (!workerState.logClientListener.listeningPorts.includes(port)) {
        workerState.logClientListener.listeningPorts.push(port);
      }
      console.log(`[SBXPC LogClient TCP] Listening on 0.0.0.0:${port}`);
    });

    logClientTcpServers.push(server);
  }
  return { ...workerState.logClientListener };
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
  // Start SBXPC Event Capture Listener (UDP 5005) + LogClient TCP Listeners (TCP 5005 & 6017)
  startSbxpcEventListener(5005);
  startLogClientTcpListeners([5005, 6017]);
  setTimeout(() => runBiometricMonitorTick().catch(() => {}), 5000);
  return { ...workerState, eventListener: { ...workerState.eventListener }, logClientListener: { ...workerState.logClientListener } };
}

export function restartBiometricBackgroundWorker(intervalSeconds = 60) {
  return startBiometricBackgroundWorker(intervalSeconds);
}

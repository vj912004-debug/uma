import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pool } from '../db/pool.js';
import { applyRealPunchesToState } from '../../../src/utils/payroll.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SDK_DIR = path.resolve(__dirname, '../../biometric-sdk');
const BRIDGE_EXE = path.join(SDK_DIR, 'SbxpcBridge.exe');

export function getBiometricSdkStatus() {
  const files = ['SbxpcBridge.exe', 'SBXPCDLL64.dll', 'SBPCCOMM64.dll', 'GEN_FONT64.dll'];
  const present = files.filter((f) => fs.existsSync(path.join(SDK_DIR, f)));
  const missing = files.filter((f) => !fs.existsSync(path.join(SDK_DIR, f)));
  return {
    installed: missing.length === 0 && process.platform === 'win32',
    platform: process.platform,
    sdkName: 'SBXPC (SDK20180628-1)',
    sdkDir: SDK_DIR,
    present,
    missing
  };
}

function runBridge(args = [], timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      const err = new Error('SBXPC Windows SDK bridge requires a Windows host to communicate directly with the biometric device.');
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
          const parsed = JSON.parse(raw);
          return resolve(parsed);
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

export async function testBiometricDevice({ host, port = 5005, machineNo = 1, password = 0 }) {
  if (!host) {
    const err = new Error('Device IP address (host) is required.');
    err.statusCode = 400;
    throw err;
  }
  return runBridge([
    'test',
    '--ip', String(host).trim(),
    '--port', String(Number(port) || 5005),
    '--machine', String(Number(machineNo) || 1),
    '--password', String(Number(password) || 0)
  ]);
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
 * Persist biometric punches pushed from the Windows Local Sync Agent into erp_state
 * and automatically recalculate attendance rows.
 */
export async function pushBiometricLogsToVps({ deviceId = null, deviceName = '', host = '', port = 5005, logs = [] }) {
  if (!Array.isArray(logs)) {
    const err = new Error('logs array is required.');
    err.statusCode = 400;
    throw err;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT data FROM erp_state WHERE id = 1 FOR UPDATE');
    const state = rows[0]?.data || {};

    // Ensure device exists in state if host is provided
    let workingState = state;
    let resolvedDeviceId = deviceId;
    if (host && (!Array.isArray(state.biometricDevices) || !state.biometricDevices.some((d) => d.id === deviceId || d.host === host))) {
      const newDev = {
        id: deviceId || `dev-${Date.now()}`,
        name: deviceName || `SBXPC (${host})`,
        model: 'SBXPC / M50',
        host,
        port: Number(port) || 5005,
        status: 'Online',
        createdAt: new Date().toISOString()
      };
      resolvedDeviceId = newDev.id;
      workingState = {
        ...state,
        biometricDevices: [...(state.biometricDevices || []), newDev]
      };
    } else if (!resolvedDeviceId && host && Array.isArray(state.biometricDevices)) {
      const match = state.biometricDevices.find((d) => d.host === host);
      if (match) resolvedDeviceId = match.id;
    }

    const { result, next } = applyRealPunchesToState(workingState, logs, new Date(), resolvedDeviceId);

    await client.query(
      `INSERT INTO erp_state (id, data, updated_at)
       VALUES (1, $1, NOW())
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      [JSON.stringify(next)]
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
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    client.release();
  }
}

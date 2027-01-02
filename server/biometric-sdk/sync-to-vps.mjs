import crypto from 'crypto';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, 'biometric-config.json');
const BRIDGE_EXE = path.join(__dirname, 'SbxpcBridge.exe');

const once = process.argv.includes('--once');
const testOnly = process.argv.includes('--test');
const readAllArg = process.argv.includes('--all');

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error(`Missing config file: ${CONFIG_PATH}`);
  }
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

function runBridge(args) {
  return new Promise((resolve, reject) => {
    execFile(BRIDGE_EXE, args, { cwd: __dirname, timeout: 45000, windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      const out = String(stdout || '').trim();
      if (out) {
        try {
          return resolve(JSON.parse(out));
        } catch {
          // ignore
        }
      }
      reject(new Error(stderr?.trim() || err?.message || 'Bridge failed'));
    });
  });
}

async function loginToVps(cfg) {
  const baseUrl = String(cfg.vpsUrl || '').replace(/\/+$/, '');
  const passwordHash = cfg.passwordHash || sha256(cfg.password || '');
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: cfg.username, passwordHash })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) {
    throw new Error(data.error || `VPS login failed (HTTP ${res.status})`);
  }
  return data.token;
}

async function syncOnce(cfg, isFirstRun) {
  const stamp = new Date().toLocaleString();
  const baseUrl = String(cfg.vpsUrl || '').replace(/\/+$/, '');
  const ip = String(cfg.deviceIp || '').trim();
  const port = Number(cfg.devicePort) || 5005;
  const machine = Number(cfg.machineNo) || 1;
  const devPass = Number(cfg.devicePassword) || 0;

  if (!ip) throw new Error('Set deviceIp in biometric-config.json');

  if (testOnly) {
    const testRes = await runBridge(['test', '--ip', ip, '--port', String(port), '--machine', String(machine), '--password', String(devPass)]);
    console.log(`[${stamp}] Device Test:`, JSON.stringify(testRes));
    return;
  }

  const args = ['logs', '--ip', ip, '--port', String(port), '--machine', String(machine), '--password', String(devPass)];
  if (readAllArg || (isFirstRun && cfg.readAllOnFirstRun)) args.push('--all');

  const sdkRes = await runBridge(args);
  if (!sdkRes.ok) {
    console.error(`[${stamp}] Biometric read failed:`, sdkRes.error || sdkRes);
    return;
  }

  const logs = sdkRes.logs || [];
  console.log(`[${stamp}] Read ${logs.length} log(s) from ${ip}:${port}`);

  if (!cfg.password && !cfg.passwordHash) {
    console.error(`[${stamp}] Set "password" in biometric-config.json to push logs to ${baseUrl}`);
    return;
  }

  const token = await loginToVps(cfg);
  const pushRes = await fetch(`${baseUrl}/api/biometric/push-logs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      deviceId: cfg.deviceId || '',
      deviceName: cfg.deviceName || `SBXPC (${ip})`,
      host: ip,
      port,
      logs
    })
  });
  const pushData = await pushRes.json().catch(() => ({}));
  if (!pushRes.ok || !pushData.ok) {
    console.error(`[${stamp}] VPS push failed (HTTP ${pushRes.status}):`, pushData.error || pushData);
    return;
  }
  console.log(`[${stamp}] Synced to VPS -> ${pushData.imported} raw punch(es) imported, ${pushData.added} attendance row(s) created, ${pushData.updated} updated.`);
}

async function main() {
  const cfg = loadConfig();
  console.log(`UMA Biometric Sync Agent -> Device ${cfg.deviceIp}:${cfg.devicePort} -> VPS ${cfg.vpsUrl}`);

  await syncOnce(cfg, true);
  if (once || testOnly) return;

  const intervalMs = Math.max(15, Number(cfg.intervalSeconds) || 60) * 1000;
  setInterval(async () => {
    try {
      await syncOnce(loadConfig(), false);
    } catch (err) {
      console.error(`[${new Date().toLocaleString()}] Sync error:`, err.message);
    }
  }, intervalMs);
}

main().catch((err) => {
  console.error('Fatal error:', err.message);
  process.exit(1);
});

import express from 'express';
import {
  acknowledgeAdmsCommand,
  dequeueAdmsCommand,
  handleAdmsHandshake,
  handleAdmsHeartbeat,
  pushBiometricLogsToVps
} from '../services/biometricService.js';

const router = express.Router();

// ADMS devices send plain-text payloads (tab-separated ATTLOG lines)
router.use(express.text({ type: '*/*', limit: '10mb' }));

const parseAdmsVerify = (code) => {
  const c = Number(code);
  if (c === 15 || c === 30 || c === 34) return 'Face';
  if (c === 3 || c === 4 || c === 53 || c === 103) return 'Card';
  if (c === 2 || c === 52 || c === 102) return 'Password';
  return 'Fingerprint';
};

const parseAdmsPunchType = (status) => {
  const s = Number(status);
  if (s === 0 || s === 2 || s === 4) return 'IN';
  if (s === 1 || s === 3 || s === 5) return 'OUT';
  return 'Unknown';
};

/**
 * Parse ADMS ATTLOG text lines:
 * Format: PIN\tYYYY-MM-DD HH:MM:SS\tStatus\tVerify\tWorkCode...
 */
function parseAttlogBody(bodyText = '') {
  const lines = String(bodyText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const logs = [];
  for (const line of lines) {
    const parts = line.split('\t');
    if (parts.length < 2) continue;
    const enrollNumber = parts[0].trim();
    const dtParts = parts[1].trim().split(/\s+/);
    const date = dtParts[0] || '';
    const time = dtParts[1] || '00:00:00';
    if (!enrollNumber || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;

    const statusCode = parts[2] ?? '0';
    const verifyCode = parts[3] ?? '1';
    logs.push({
      enrollNumber,
      date,
      time: time.length === 5 ? `${time}:00` : time,
      punchType: parseAdmsPunchType(statusCode),
      verification: parseAdmsVerify(verifyCode),
      verifyMode: Number(verifyCode) || 1
    });
  }
  return logs;
}

// Device handshake / registration
router.get('/cdata', async (req, res) => {
  try {
    const sn = String(req.query.SN || req.query.sn || '').trim();
    const ip = req.headers['x-real-ip'] || req.ip || '';
    if (!sn) {
      return res.status(400).type('text/plain').send('ERROR: Missing SN\n');
    }
    const reply = await handleAdmsHandshake({ serialNo: sn, ip });
    return res.status(200).type('text/plain').send(reply);
  } catch (err) {
    console.error('ADMS GET /iclock/cdata error:', err.message);
    return res.status(500).type('text/plain').send('ERROR\n');
  }
});

// Device attendance/operation log push
router.post('/cdata', async (req, res) => {
  try {
    const sn = String(req.query.SN || req.query.sn || '').trim();
    const table = String(req.query.table || '').trim().toUpperCase();
    const ip = req.headers['x-real-ip'] || req.ip || '';
    if (!sn) {
      return res.status(400).type('text/plain').send('ERROR: Missing SN\n');
    }

    if (table === 'ATTLOG' || (!table && typeof req.body === 'string' && req.body.includes('\t'))) {
      const logs = parseAttlogBody(req.body);
      const result = await pushBiometricLogsToVps({
        serialNo: sn,
        host: ip,
        logs,
        protocol: 'ADMS'
      });
      return res.status(200).type('text/plain').send(`OK: ${logs.length}\n`);
    }

    await handleAdmsHeartbeat({ serialNo: sn, ip });
    return res.status(200).type('text/plain').send('OK: 0\n');
  } catch (err) {
    console.error('ADMS POST /iclock/cdata error:', err.message);
    return res.status(500).type('text/plain').send('ERROR\n');
  }
});

// Device heartbeat & pending command poll
router.get('/getrequest', async (req, res) => {
  try {
    const sn = String(req.query.SN || req.query.sn || '').trim();
    const ip = req.headers['x-real-ip'] || req.ip || '';
    if (sn) {
      await handleAdmsHeartbeat({ serialNo: sn, ip });
      const cmd = dequeueAdmsCommand(sn);
      if (cmd) {
        return res.status(200).type('text/plain').send(cmd);
      }
    }
    return res.status(200).type('text/plain').send('OK\n');
  } catch (err) {
    console.error('ADMS GET /iclock/getrequest error:', err.message);
    return res.status(500).type('text/plain').send('ERROR\n');
  }
});

// Device command acknowledgement
router.post('/devicecmd', async (req, res) => {
  try {
    const sn = String(req.query.SN || req.query.sn || '').trim();
    if (sn) {
      acknowledgeAdmsCommand(sn, String(req.body || ''));
    }
    return res.status(200).type('text/plain').send('OK\n');
  } catch (err) {
    return res.status(500).type('text/plain').send('ERROR\n');
  }
});

export default router;

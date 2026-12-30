import path from 'path';
import fs from 'fs';
import net from 'net';
import tls from 'tls';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '../../data');
const EMAIL_CONFIG_FILE = path.join(DATA_DIR, 'email-config.json');

const ensureDataDir = () => {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
};

const readConfig = () => {
  try {
    if (!fs.existsSync(EMAIL_CONFIG_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(EMAIL_CONFIG_FILE, 'utf8'));
    if (!raw?.email || !raw?.password || !raw?.host) return null;
    return raw;
  } catch {
    return null;
  }
};

export const getEmailStatus = () => {
  const cfg = readConfig();
  if (!cfg) {
    return { configured: false, email: '', host: '', port: 587, fromName: '', provider: 'gmail' };
  }
  return {
    configured: true,
    email: cfg.email,
    host: cfg.host,
    port: cfg.port || 587,
    secure: Boolean(cfg.secure),
    fromName: cfg.fromName || 'UMA MICRON',
    provider: cfg.provider || 'custom'
  };
};

const readSmtpResponse = (socket) => new Promise((resolve, reject) => {
  let buffer = '';
  const onData = (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split(/\r?\n/);
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i])) {
        cleanup();
        const code = parseInt(lines[i].slice(0, 3), 10);
        resolve({ code, text: buffer.trim() });
        return;
      }
    }
  };
  const onErr = (err) => { cleanup(); reject(err); };
  const onClose = () => { cleanup(); reject(new Error('SMTP connection closed unexpectedly.')); };
  const timer = setTimeout(() => { cleanup(); reject(new Error('SMTP connection timed out.')); }, 15000);
  const cleanup = () => {
    clearTimeout(timer);
    socket.off('data', onData);
    socket.off('error', onErr);
    socket.off('close', onClose);
  };
  socket.on('data', onData);
  socket.on('error', onErr);
  socket.on('close', onClose);
});

const sendCmd = async (socket, cmd, expectedCodes) => {
  if (cmd !== null) socket.write(`${cmd}\r\n`);
  const res = await readSmtpResponse(socket);
  const okList = Array.isArray(expectedCodes) ? expectedCodes : [expectedCodes];
  if (!okList.includes(res.code)) {
    throw new Error(`SMTP error (${res.code}): ${res.text}`);
  }
  return res;
};

const openSmtpConnection = async (cfg) => {
  const port = Number(cfg.port) || 587;
  const useTlsDirect = Boolean(cfg.secure) || port === 465;

  let socket = useTlsDirect
    ? tls.connect({ host: cfg.host, port, servername: cfg.host })
    : net.connect({ host: cfg.host, port });

  await sendCmd(socket, null, 220);
  await sendCmd(socket, 'EHLO umamicron.local', 250);

  if (!useTlsDirect) {
    await sendCmd(socket, 'STARTTLS', 220);
    socket = await new Promise((resolve, reject) => {
      const upgraded = tls.connect({ socket, servername: cfg.host }, () => resolve(upgraded));
      upgraded.once('error', reject);
    });
    await sendCmd(socket, 'EHLO umamicron.local', 250);
  }

  await sendCmd(socket, 'AUTH LOGIN', 334);
  await sendCmd(socket, Buffer.from(cfg.email, 'utf8').toString('base64'), 334);
  await sendCmd(socket, Buffer.from(cfg.password, 'utf8').toString('base64'), 235);
  return socket;
};

export async function connectEmailAccount({ provider = 'gmail', host, port = 587, secure = false, email, password, fromName = 'UMA MICRON' }) {
  const cleanEmail = String(email || '').trim();
  const cleanPass = String(password || '').trim();
  const cleanHost = String(host || '').trim();
  if (!cleanEmail || !cleanPass || !cleanHost) {
    throw new Error('Email, password/app-password, and SMTP host are required.');
  }
  const cfg = {
    provider,
    host: cleanHost,
    port: Number(port) || 587,
    secure: Boolean(secure) || Number(port) === 465,
    email: cleanEmail,
    password: cleanPass,
    fromName: String(fromName || 'UMA MICRON').trim()
  };

  const socket = await openSmtpConnection(cfg);
  await sendCmd(socket, 'QUIT', [221, 250]).catch(() => {});
  socket.destroy();

  ensureDataDir();
  fs.writeFileSync(EMAIL_CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
  return getEmailStatus();
}

export function disconnectEmailAccount() {
  if (fs.existsSync(EMAIL_CONFIG_FILE)) {
    fs.unlinkSync(EMAIL_CONFIG_FILE);
  }
  return getEmailStatus();
}

export async function sendEmailMessage({ to, cc = '', subject, text = '', attachmentName = '', attachmentBase64 = '' }) {
  const cfg = readConfig();
  if (!cfg) {
    throw new Error('Email is not connected. Connect your email from the Dashboard first.');
  }
  const toList = String(to || '').split(/[;,]/).map((s) => s.trim()).filter(Boolean);
  const ccList = String(cc || '').split(/[;,]/).map((s) => s.trim()).filter(Boolean);
  if (!toList.length) throw new Error('Recipient email (To) is required.');

  const socket = await openSmtpConnection(cfg);
  try {
    await sendCmd(socket, `MAIL FROM:<${cfg.email}>`, 250);
    for (const rcpt of [...toList, ...ccList]) {
      await sendCmd(socket, `RCPT TO:<${rcpt}>`, [250, 251]);
    }
    await sendCmd(socket, 'DATA', 354);

    const boundary = `----=_UmaMime_${Date.now()}`;
    const headers = [
      `From: "${cfg.fromName || 'UMA MICRON'}" <${cfg.email}>`,
      `To: ${toList.join(', ')}`,
      ...(ccList.length ? [`Cc: ${ccList.join(', ')}`] : []),
      `Subject: ${String(subject || 'Document from UMA MICRON').replace(/[\r\n]+/g, ' ')}`,
      'MIME-Version: 1.0'
    ];

    let body = '';
    if (attachmentBase64 && attachmentName) {
      headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
      body = [
        `--${boundary}`,
        'Content-Type: text/plain; charset="utf-8"',
        'Content-Transfer-Encoding: 7bit',
        '',
        String(text || ''),
        `--${boundary}`,
        `Content-Type: application/pdf; name="${attachmentName}"`,
        'Content-Transfer-Encoding: base64',
        `Content-Disposition: attachment; filename="${attachmentName}"`,
        '',
        String(attachmentBase64).replace(/(.{76})/g, '$1\r\n'),
        `--${boundary}--`
      ].join('\r\n');
    } else {
      headers.push('Content-Type: text/plain; charset="utf-8"');
      body = String(text || '');
    }

    const rawMsg = `${headers.join('\r\n')}\r\n\r\n${body}\r\n.`
      .replace(/\r?\n\./g, '\r\n..');
    // Ensure final terminator is a single dot line
    const finalPayload = `${rawMsg.replace(/\r\n\.\.$/, '')}\r\n.`;
    await sendCmd(socket, finalPayload, 250);
    await sendCmd(socket, 'QUIT', [221, 250]).catch(() => {});
    return { ok: true, to: toList };
  } finally {
    socket.destroy();
  }
}

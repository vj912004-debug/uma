export const DEFAULT_ADMIN_PASSWORD_HASH = '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9';
/** SHA-256 of `staff123` — default password for seed Staff accounts */
export const DEFAULT_STAFF_PASSWORD_HASH = '10176e7b7b24d317acfcf8d2064cfd2f24e154f7b5a96603077d5ef813d6a6b6';

/** Usernames shown on the login screen with fixed demo passwords. */
export const SEED_LOGIN_PASSWORD_HASHES = {
  admin: DEFAULT_ADMIN_PASSWORD_HASH,
  staff1: DEFAULT_STAFF_PASSWORD_HASH,
  staff2: DEFAULT_STAFF_PASSWORD_HASH,
  staff3: DEFAULT_STAFF_PASSWORD_HASH
};

export function seedPasswordHashForUsername(username) {
  const key = String(username || '').trim().toLowerCase();
  return SEED_LOGIN_PASSWORD_HASHES[key] || null;
}

function sha256Fallback(str) {
  const utf8 = new TextEncoder().encode(str);
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const bitLen = utf8.length * 8;
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64;
  const msg = new Uint8Array(paddedLen);
  msg.set(utf8);
  msg[utf8.length] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  const rotr = (n, x) => (x >>> n) | (x << (32 - n));
  const W = new Uint32Array(64);
  for (let i = 0; i < paddedLen; i += 64) {
    for (let t = 0; t < 16; t++) W[t] = view.getUint32(i + t * 4, false);
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(7, W[t - 15]) ^ rotr(18, W[t - 15]) ^ (W[t - 15] >>> 3);
      const s1 = rotr(17, W[t - 2]) ^ rotr(19, W[t - 2]) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ ((~e) & g);
      const temp1 = (h + S1 + ch + K[t] + W[t]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return H.map((x) => x.toString(16).padStart(8, '0')).join('');
}

export async function hashPassword(password) {
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const encoder = new TextEncoder();
    const data = encoder.encode(password);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return sha256Fallback(String(password ?? ''));
}

export async function verifyPassword(password, hash) {
  if (!password || !hash) return false;
  const inputHash = await hashPassword(password);
  return inputHash === String(hash).trim().toLowerCase();
}

export function generatePassword(length = 8) {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let password = '';
  const randomValues = new Uint32Array(length);
  crypto.getRandomValues(randomValues);
  for (let i = 0; i < length; i++) {
    password += chars[randomValues[i] % chars.length];
  }
  return password;
}

export function generateEmployeeId(existingUsers = []) {
  const nums = existingUsers
    .map((u) => {
      const code = String(u.employeeId || u.empCode || '').trim();
      const match = code.match(/^EMP(\d+)$/i);
      return match ? parseInt(match[1], 10) : 0;
    })
    .filter((n) => n > 0 && !isNaN(n));
  const next = nums.length ? Math.max(...nums) + 1 : 1;
  return `EMP${String(next).padStart(3, '0')}`;
}

/** Auto code for the software record. Separate from the employee code the company types. */
function readSystemCodeNumber(user) {
  const saved = String(user?.systemCode || '').trim();
  const fromSaved = saved.match(/^SYS(\d+)$/i);
  if (fromSaved) return parseInt(fromSaved[1], 10);
  const n = parseInt(String(user?.id ?? ''), 10);
  if (Number.isFinite(n) && n > 0 && n < 100000) return n;
  return 0;
}

export function generateSystemCode(existingUsers = []) {
  const nums = (existingUsers || []).map(readSystemCodeNumber).filter((n) => n > 0);
  const next = nums.length ? Math.max(...nums) + 1 : 1;
  return `SYS${String(next).padStart(3, '0')}`;
}

export function systemCodeFor(user) {
  const saved = String(user?.systemCode || '').trim();
  if (saved) return saved;
  const n = parseInt(String(user?.id ?? ''), 10);
  if (Number.isFinite(n) && n > 0 && n < 100000) return `SYS${String(n).padStart(3, '0')}`;
  return '';
}

/** Numeric user id for DB sync (PostgreSQL SERIAL) and stable list keys. */
export function nextUserRecordId(existingUsers = []) {
  let max = 0;
  (existingUsers || []).forEach((u) => {
    const n = parseInt(String(u?.id ?? ''), 10);
    if (Number.isFinite(n) && n > max) max = n;
  });
  return String(max + 1);
}

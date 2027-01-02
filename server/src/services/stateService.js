import { query } from '../db/pool.js';
import { getDefaultErpState, getDefaultUsers } from '../utils/defaultState.js';

function mapUserRow(row) {
  let permissions = row.permissions || [];
  if (typeof permissions === 'string') {
    try {
      permissions = JSON.parse(permissions);
    } catch {
      permissions = [];
    }
  }
  if (!Array.isArray(permissions)) permissions = [];
  return {
    id: row.id,
    employeeId: row.employee_id,
    username: row.username,
    name: row.name,
    department: row.department,
    role: row.role,
    permissions,
    moduleAccessConfigured: Array.isArray(permissions),
    active: row.active,
    passwordHash: row.password_hash
  };
}

export async function fetchUsers() {
  const { rows } = await query(
    `SELECT id, employee_id, username, password_hash, name, department, role, permissions, active
     FROM users
     ORDER BY id ASC`
  );
  return rows.map(mapUserRow);
}

export async function findUserByUsername(username) {
  const { rows } = await query(
    `SELECT id, employee_id, username, password_hash, name, department, role, permissions, active
     FROM users
     WHERE LOWER(username) = LOWER($1)
     LIMIT 1`,
    [username]
  );
  return rows[0] ? mapUserRow(rows[0]) : null;
}

/** Seed demo logins when the users table is empty (first boot / unseeded DB). */
export async function ensureDefaultUsers() {
  try {
    const { rows } = await query(`SELECT COUNT(*)::int AS c FROM users`);
    if ((rows[0]?.c || 0) > 0) return;
    await syncUsers(getDefaultUsers());
    await query(
      `SELECT setval(pg_get_serial_sequence('users', 'id'), GREATEST((SELECT COALESCE(MAX(id), 1) FROM users), 1))`
    );
    console.log('Seeded default users (admin / admin123, staff1 / staff123).');
  } catch (err) {
    console.warn('ensureDefaultUsers skipped:', err.message);
  }
}

/** Reset a seed account password hash and reactivate the user. */
export async function repairSeedUserPassword(userId, passwordHash) {
  await query(
    `UPDATE users
     SET password_hash = $1, active = TRUE, updated_at = NOW()
     WHERE id = $2`,
    [passwordHash, userId]
  );
}

export async function findUserById(id) {
  const { rows } = await query(
    `SELECT id, employee_id, username, password_hash, name, department, role, permissions, active
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [id]
  );
  return rows[0] ? mapUserRow(rows[0]) : null;
}

export async function fetchErpState() {
  const { rows } = await query(`SELECT data FROM erp_state WHERE id = 1`);
  if (!rows.length) {
    const defaultState = getDefaultErpState();
    await query(`INSERT INTO erp_state (id, data) VALUES (1, $1)`, [JSON.stringify(defaultState)]);
    return defaultState;
  }
  return rows[0].data;
}

export async function saveErpState(data) {
  await query(
    `INSERT INTO erp_state (id, data, updated_at)
     VALUES (1, $1, NOW())
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
    [JSON.stringify(data)]
  );
}

function parseDbUserId(id) {
  const n = parseInt(String(id ?? ''), 10);
  if (!Number.isFinite(n) || n <= 0 || n > 2147483647) return null;
  return n;
}

function mergeUsersFromErp(dbUsers = [], erpUsers = []) {
  if (!Array.isArray(erpUsers) || !erpUsers.length) return dbUsers;
  const authByUsername = new Map(
    dbUsers.map((u) => [String(u.username || '').toLowerCase(), u])
  );
  const authById = new Map(dbUsers.map((u) => [String(u.id), u]));
  const merged = erpUsers.map((u) => {
    const auth =
      authById.get(String(u.id))
      || authByUsername.get(String(u.username || '').toLowerCase());
    if (!auth) return u;
    return {
      ...u,
      id: u.id ?? auth.id,
      passwordHash: auth.passwordHash || u.passwordHash,
      active: auth.active !== undefined ? auth.active : u.active
    };
  });
  erpUsers.forEach((u) => {
    const exists = merged.some(
      (m) => String(m.id) === String(u.id)
        || (m.username && u.username && String(m.username).toLowerCase() === String(u.username).toLowerCase())
    );
    if (!exists) merged.push(u);
  });
  return merged;
}

export async function syncUsers(users = []) {
  for (const user of users) {
    if (!user?.username) continue;

    const passwordHash = user.passwordHash
      || '0000000000000000000000000000000000000000000000000000000000000000';

    const dbId = parseDbUserId(user.id);
    if (dbId) {
      await query(
        `INSERT INTO users (id, employee_id, username, password_hash, name, department, role, permissions, active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (username) DO UPDATE SET
           employee_id = EXCLUDED.employee_id,
           name = EXCLUDED.name,
           department = EXCLUDED.department,
           role = EXCLUDED.role,
           permissions = EXCLUDED.permissions,
           active = EXCLUDED.active,
           password_hash = CASE
             WHEN EXCLUDED.password_hash = '0000000000000000000000000000000000000000000000000000000000000000'
             THEN users.password_hash
             ELSE EXCLUDED.password_hash
           END,
           updated_at = NOW()`,
        [
          dbId,
          user.employeeId || null,
          user.username,
          passwordHash,
          user.name || user.username,
          user.department || 'General',
          user.role || 'Staff',
          JSON.stringify(user.permissions || []),
          user.active !== false
        ]
      );
    } else {
      await query(
        `INSERT INTO users (employee_id, username, password_hash, name, department, role, permissions, active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (username) DO UPDATE SET
           employee_id = EXCLUDED.employee_id,
           name = EXCLUDED.name,
           department = EXCLUDED.department,
           role = EXCLUDED.role,
           permissions = EXCLUDED.permissions,
           active = EXCLUDED.active,
           updated_at = NOW()`,
        [
          user.employeeId || null,
          user.username,
          passwordHash,
          user.name || user.username,
          user.department || 'General',
          user.role || 'Staff',
          JSON.stringify(user.permissions || []),
          user.active !== false
        ]
      );
    }
  }
}

export async function buildFullState() {
  const [dbUsers, erpState] = await Promise.all([fetchUsers(), fetchErpState()]);
  const users = mergeUsersFromErp(dbUsers, erpState.users);
  return {
    ...erpState,
    users,
    currentUser: null
  };
}

export async function persistClientState(payload) {
  const { users = [], currentUser, ...erpState } = payload || {};
  const existingDb = await fetchErpState();

  // Prevent stale browser tabs from reverting SBXPC device configs back to ADMS or wiping server-collected punches
  const dbDevs = Array.isArray(existingDb?.biometricDevices) ? existingDb.biometricDevices : [];
  let nextDevs = Array.isArray(erpState.biometricDevices) ? erpState.biometricDevices : dbDevs;
  if (dbDevs.length && Array.isArray(erpState.biometricDevices)) {
    nextDevs = erpState.biometricDevices.map((inc) => {
      const dbMatch = dbDevs.find((d) => d.id === inc.id);
      if (dbMatch && dbMatch.protocol && dbMatch.protocol !== 'ADMS' && inc.protocol === 'ADMS' && !inc.host) {
        return dbMatch;
      }
      return inc;
    });
  }

  const dbPunches = Array.isArray(existingDb?.rawPunches) ? existingDb.rawPunches : [];
  const incPunches = Array.isArray(erpState.rawPunches) ? erpState.rawPunches : [];
  const nextPunches = dbPunches.length > incPunches.length ? dbPunches : incPunches;

  await syncUsers(users);
  await saveErpState({ ...erpState, biometricDevices: nextDevs, rawPunches: nextPunches, users });
}

export async function appendAuditLogs(logs = []) {
  if (!logs.length) return;

  for (const log of logs) {
    await query(
      `INSERT INTO audit_logs (log_id, action, module, details, changes, old_value, new_value, message, username, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (log_id) DO NOTHING`,
      [
        log.id,
        log.action,
        log.module,
        log.details || '',
        JSON.stringify(log.changes || []),
        log.oldValue ? JSON.stringify(log.oldValue) : null,
        log.newValue ? JSON.stringify(log.newValue) : null,
        log.message || '',
        log.user || 'System',
        log.timestamp || new Date().toISOString()
      ]
    );
  }
}

export async function fetchAuditLogs(limit = 500) {
  const { rows } = await query(
    `SELECT log_id AS id, action, module, details, changes, old_value AS "oldValue",
            new_value AS "newValue", message, username AS "user", created_at AS timestamp
     FROM audit_logs
     ORDER BY created_at DESC
     LIMIT $1`,
    [limit]
  );
  return rows;
}

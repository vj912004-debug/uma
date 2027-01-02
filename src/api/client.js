const API_BASE = import.meta.env.VITE_API_URL || '/api';
const TOKEN_KEY = 'uma_auth_token';
const API_MODE_KEY = 'uma_use_api';

export function getAuthToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearAuthToken() {
  localStorage.removeItem(TOKEN_KEY);
}

export function isApiModeEnabled() {
  return localStorage.getItem(API_MODE_KEY) === '1';
}

export function enableApiMode() {
  localStorage.setItem(API_MODE_KEY, '1');
}

export function disableApiMode() {
  localStorage.removeItem(API_MODE_KEY);
}

async function parseResponse(res) {
  const text = await res.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { error: text || res.statusText };
  }
  if (!res.ok) {
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return body;
}

export async function apiFetch(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  const token = getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers
  });
  return parseResponse(res);
}

export async function checkApiHealth() {
  try {
    const res = await fetch(`${API_BASE}/health`);
    if (!res.ok) return false;
    const body = await res.json();
    return body.ok === true;
  } catch {
    return false;
  }
}

export async function apiLogin(username, password) {
  return apiFetch('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password })
  });
}

export async function fetchAppState() {
  return apiFetch('/state');
}

export async function saveAppState(state) {
  return apiFetch('/state', {
    method: 'PUT',
    body: JSON.stringify(state)
  });
}

export async function importAppState(state) {
  return apiFetch('/state/import', {
    method: 'POST',
    body: JSON.stringify(state)
  });
}

export async function whatsappStatus() {
  return apiFetch('/whatsapp/status');
}

export async function whatsappContacts() {
  return apiFetch('/whatsapp/contacts');
}

export async function whatsappConnect() {
  return apiFetch('/whatsapp/connect', { method: 'POST', body: '{}' });
}

export async function whatsappDisconnect(logout = false) {
  return apiFetch('/whatsapp/disconnect', {
    method: 'POST',
    body: JSON.stringify({ logout })
  });
}

export async function whatsappSend({ phone, text }) {
  return apiFetch('/whatsapp/send', {
    method: 'POST',
    body: JSON.stringify({ phone, text })
  });
}

export async function emailStatus() {
  return apiFetch('/email/status');
}

export async function emailConnect(payload) {
  return apiFetch('/email/connect', {
    method: 'POST',
    body: JSON.stringify(payload || {})
  });
}

export async function emailDisconnect() {
  return apiFetch('/email/disconnect', { method: 'POST', body: '{}' });
}

export async function emailSend(payload) {
  return apiFetch('/email/send', {
    method: 'POST',
    body: JSON.stringify(payload || {})
  });
}

// Production Planning & Dynamic Scheduling APIs
export const ppFetchDashboard = () => apiFetch('/production-planning/dashboard');
export const ppFetchSchedules = (machineId = '') =>
  apiFetch(`/production-planning/schedules${machineId ? `?machineId=${encodeURIComponent(machineId)}` : ''}`);
export const ppCreatePlan = (payload) =>
  apiFetch('/production-planning/plans', { method: 'POST', body: JSON.stringify(payload) });
export const ppUpdatePlan = (id, payload) =>
  apiFetch(`/production-planning/plans/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) });
export const ppPreviewReschedule = (payload) =>
  apiFetch('/production-planning/preview', { method: 'POST', body: JSON.stringify(payload) });
export const ppConfirmReschedule = (payload) =>
  apiFetch('/production-planning/reschedule', { method: 'POST', body: JSON.stringify(payload) });
export const ppRecalculateMachine = (machineId) =>
  apiFetch('/production-planning/recalculate', { method: 'POST', body: JSON.stringify({ machineId }) });
export const ppUpdatePriority = (id, priorityLevel, reason) =>
  apiFetch(`/production-planning/plans/${encodeURIComponent(id)}/priority`, {
    method: 'PATCH',
    body: JSON.stringify({ priorityLevel, reason })
  });
export const ppPrioritizeLot = (id, payload = {}) =>
  apiFetch(`/production-planning/plans/${encodeURIComponent(id)}/prioritize-lot`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
export const ppToggleLock = (id, isLocked, lockReason = '') =>
  apiFetch(`/production-planning/plans/${encodeURIComponent(id)}/lock`, {
    method: 'PATCH',
    body: JSON.stringify({ isLocked, lockReason })
  });
export const ppSendBprEvent = (payload) =>
  apiFetch('/production-planning/bpr-event', { method: 'POST', body: JSON.stringify(payload) });
export const ppFetchHistory = (planId = '') =>
  apiFetch(`/production-planning/history${planId ? `?planId=${encodeURIComponent(planId)}` : ''}`);
export const ppSaveMachine = (payload) =>
  apiFetch('/production-planning/machines', { method: 'POST', body: JSON.stringify(payload) });
export const ppAddDowntime = (payload) =>
  apiFetch('/production-planning/downtimes', { method: 'POST', body: JSON.stringify(payload) });
export const ppMarkNotificationRead = (id) =>
  apiFetch(`/production-planning/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH', body: '{}' });
export const ppSaveSettings = (payload) =>
  apiFetch('/production-planning/settings', { method: 'PUT', body: JSON.stringify(payload) });

// Biometric SBXPC SDK APIs
export const biometricSdkStatus = () => apiFetch('/biometric/sdk-status');
export const biometricDashboard = () => apiFetch('/biometric/dashboard');
export const biometricErrorLogs = () => apiFetch('/biometric/error-logs');
export const biometricTestConnection = (payload) =>
  apiFetch('/biometric/test', { method: 'POST', body: JSON.stringify(payload) });
export const biometricSyncLogs = (payload) =>
  apiFetch('/biometric/sync-logs', { method: 'POST', body: JSON.stringify(payload) });
export const biometricHistoricalSync = (payload) =>
  apiFetch('/biometric/historical-sync', { method: 'POST', body: JSON.stringify(payload) });
export const biometricRestartWorker = (intervalSeconds = 60) =>
  apiFetch('/biometric/restart-worker', { method: 'POST', body: JSON.stringify({ intervalSeconds }) });
export const biometricFetchUsers = (payload) =>
  apiFetch('/biometric/users', { method: 'POST', body: JSON.stringify(payload) });

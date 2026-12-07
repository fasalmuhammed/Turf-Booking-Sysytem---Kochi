// Thin client for the Cloudex owner API. Cookie session + CSRF header.

let csrf = '';
let onUnauthorized = () => {};

export const setCsrf = (t) => {
  csrf = t || '';
};
export const handleUnauthorized = (fn) => {
  onUnauthorized = fn;
};

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** A key that makes a retried request (double tap, flaky network) apply only once. */
export const newIdempotencyKey = () => (crypto.randomUUID ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export async function api(path, { method = 'GET', body, idempotencyKey, signal } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-CSRF-Token'] = csrf;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError("You're offline or the server can't be reached. Please try again.", 0);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty or non-JSON body */
  }
  if (res.status === 401 && !path.startsWith('/auth/login')) {
    onUnauthorized();
    throw new ApiError(data?.error || 'Please sign in again.', 401);
  }
  if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status}).`, res.status, data?.code);
  return data;
}

export const get = (path, opts) => api(path, opts);
export const post = (path, body, opts = {}) => api(path, { ...opts, method: 'POST', body: body ?? {} });
export const put = (path, body) => api(path, { method: 'PUT', body });
export const del = (path) => api(path, { method: 'DELETE' });

/* ------------------------------------------------------------ live sync */

let source;
const listeners = new Set();

/** Server-sent change events: bookings, payments, slots, notifications. */
export function connectEvents() {
  if (source || !('EventSource' in window)) return;
  source = new EventSource('/api/events');
  source.onmessage = (e) => {
    let data;
    try {
      data = JSON.parse(e.data);
    } catch {
      return;
    }
    for (const fn of listeners) fn(data);
  };
  source.onerror = () => {
    // the browser reconnects on its own; a closed source means the session ended
    if (source?.readyState === EventSource.CLOSED) {
      source = undefined;
      setTimeout(connectEvents, 5000);
    }
  };
}

export function disconnectEvents() {
  source?.close();
  source = undefined;
}

export function onEvent(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

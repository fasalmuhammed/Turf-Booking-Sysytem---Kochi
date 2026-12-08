import { getApiUrl } from './config';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

let token: string | null = null;
let onUnauthorized: (() => void) | null = null;

export const setApiToken = (t: string | null) => {
  token = t;
};
export const getApiToken = () => token;
export const setUnauthorizedHandler = (fn: (() => void) | null) => {
  onUnauthorized = fn;
};

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/**
 * Central API client: JSON in/out, Bearer token, 15 s timeout, and errors
 * turned into readable messages. A 401 on an authenticated call signs out.
 */
export async function api<T>(method: Method, path: string, body?: unknown, opts: { idempotencyKey?: string; timeoutMs?: number } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15_000);
  let res: Response;
  try {
    res = await fetch(`${getApiUrl()}/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal });
  } catch {
    throw new ApiError(`Can't reach the server at ${getApiUrl()}. Check that the backend is running and your phone is on the same Wi-Fi.`, 0, 'network');
  } finally {
    clearTimeout(timer);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith('/auth/')) onUnauthorized?.();
    throw new ApiError(data.error || `Request failed (${res.status})`, res.status, data.code);
  }
  return data as T;
}

export const get = <T>(path: string) => api<T>('GET', path);
export const post = <T>(path: string, body: unknown = {}, opts?: { idempotencyKey?: string }) => api<T>('POST', path, body, opts);
export const put = <T>(path: string, body: unknown) => api<T>('PUT', path, body);
export const del = <T>(path: string, body?: unknown) => api<T>('DELETE', path, body);

/** Server health, for the connection check on the sign-in and settings screens. */
export async function checkHealth(base: string = getApiUrl()): Promise<{ ok: boolean; whatsappMode?: string; error?: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6_000);
  try {
    const res = await fetch(`${base}/health`, { signal: ctrl.signal });
    const json = (await res.json()) as { ok: boolean; whatsappMode: string };
    return { ok: json.ok, whatsappMode: json.whatsappMode };
  } catch {
    return { ok: false, error: `No answer from ${base}` };
  } finally {
    clearTimeout(timer);
  }
}

export const newIdempotencyKey = () => `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const proofUrl = (paymentId: number) => `${getApiUrl()}/api/payments/${paymentId}/proof`;

/**
 * Fetch helpers for the web client. Every call to `/api/*` that wants JSON back goes through `apiFetch` (or the
 * `apiGet` / `apiPost` / ... shorthands) so non-2xx responses always become an `ApiError` carrying the server's
 * `{ error }` message and status, instead of each page parsing responses its own way.
 *
 * Polled endpoints that answer 304 use `createConditionalFetch` (src/lib/conditional-fetch.ts) instead.
 */

/** A non-2xx API response: `message` is the server's `error` field (or the fallback), `data` the parsed body. */
export class ApiError extends Error {
  readonly status: number;
  readonly data: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

/** JSON request init for a write. */
export function jsonInit(method: string, body?: unknown): RequestInit {
  return body === undefined
    ? { method }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

/**
 * Fetches `url` and returns the parsed JSON body (`undefined` for an empty body). Throws `ApiError` for a non-2xx
 * status and lets network errors propagate. `fallback` is the message when the server sent no `error`.
 */
export async function apiFetch<T = unknown>(url: string, init?: RequestInit, fallback = 'Request failed'): Promise<T> {
  const res = init ? await fetch(url, init) : await fetch(url);
  const data = (await res.json().catch(() => undefined)) as (T & { error?: unknown }) | undefined;
  if (!res.ok) {
    const message = data && typeof data.error === 'string' && data.error ? data.error : fallback;
    throw new ApiError(message, res.status, data);
  }
  return data as T;
}

export const apiGet = <T = unknown>(url: string, fallback?: string): Promise<T> => apiFetch<T>(url, undefined, fallback);
export const apiPost = <T = unknown>(url: string, body?: unknown, fallback?: string): Promise<T> => apiFetch<T>(url, jsonInit('POST', body), fallback);
export const apiPut = <T = unknown>(url: string, body?: unknown, fallback?: string): Promise<T> => apiFetch<T>(url, jsonInit('PUT', body), fallback);
export const apiPatch = <T = unknown>(url: string, body?: unknown, fallback?: string): Promise<T> => apiFetch<T>(url, jsonInit('PATCH', body), fallback);
export const apiDelete = <T = unknown>(url: string, body?: unknown, fallback?: string): Promise<T> => apiFetch<T>(url, jsonInit('DELETE', body), fallback);

/** The message to show for a failed call: the server's error text for an `ApiError`, else `fallback` (network errors etc.). */
export function errorMessage(error: unknown, fallback = 'Something went wrong'): string {
  if (error instanceof ApiError && error.message) return error.message;
  return fallback;
}

/**
 * JSON from a polled endpoint through a `ConditionalFetch`: `null` for 304 ("unchanged, keep what you have"), the body
 * for 2xx, `ApiError` otherwise. Pass `conditional: false` for the first / user-triggered load.
 */
export async function apiConditional<T>(
  cfetch: (url: string, init?: RequestInit & { conditional?: boolean }) => Promise<Response | null>,
  url: string,
  conditional: boolean,
  fallback = 'Request failed',
): Promise<T | null> {
  const res = await cfetch(url, { conditional });
  if (!res) return null;
  const data = (await res.json().catch(() => undefined)) as (T & { error?: unknown }) | undefined;
  if (!res.ok) {
    const message = data && typeof data.error === 'string' && data.error ? data.error : fallback;
    throw new ApiError(message, res.status, data);
  }
  return data as T;
}

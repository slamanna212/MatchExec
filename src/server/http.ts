/**
 * HTTP primitives for the Hono server: HttpError, the shared onError handler, body readers and small response helpers.
 *
 * Error convention: routes do not wrap handlers in try/catch. They throw `HttpError` (or let a domain `DomainError`
 * propagate), and `onError` renders `{ error: string, ...extra }` with the status. Anything else is logged once here
 * (method, path, stack) and answered with a generic 500, so internal error text never reaches the client.
 */
import { createHash } from 'node:crypto';
import type { Context, ErrorHandler, MiddlewareHandler, NotFoundHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { logger } from '@/lib/logger';
import { DomainError, type DomainErrorStatus } from '../../shared/errors';

export { DomainError };

export class HttpError extends DomainError {
  constructor(status: DomainErrorStatus, message: string, extra?: Record<string, unknown>) {
    super(message, status, { extra });
  }

  static badRequest(message: string, extra?: Record<string, unknown>): HttpError { return new HttpError(400, message, extra); }
  static unauthorized(message = 'Unauthorized'): HttpError { return new HttpError(401, message); }
  static forbidden(message = 'Forbidden'): HttpError { return new HttpError(403, message); }
  static notFound(message = 'Not found'): HttpError { return new HttpError(404, message); }
  static conflict(message: string, extra?: Record<string, unknown>): HttpError { return new HttpError(409, message, extra); }
  static tooManyRequests(message: string): HttpError { return new HttpError(429, message); }
  static unavailable(message: string): HttpError { return new HttpError(503, message); }
}

/** `{ error: message }` with a status. Prefer throwing `HttpError`; this is for middleware that must return a Response. */
export function jsonError(c: Context, message: string, status: ContentfulStatusCode = 500, extra?: Record<string, unknown>): Response {
  return c.json({ error: message, ...extra }, status);
}

/**
 * Reads a JSON object body. Empty bodies become `{}`; invalid JSON, arrays and primitives throw a 400. Malformed JSON
 * is normally rejected earlier by `jsonBodyGuard`; the check here covers the lenient routes and non-JSON content types.
 */
export async function readJsonObject<T extends object = Record<string, unknown>>(c: Context): Promise<Partial<T>> {
  const text = await c.req.text();
  if (text.trim() === '') return {};
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw HttpError.badRequest('Invalid JSON body');
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw HttpError.badRequest('Request body must be a JSON object');
  return body as Partial<T>;
}

/** Like `readJsonObject` but never throws: unreadable or non-object bodies become `{}` (for routes where the body is optional). */
export async function readOptionalJsonObject<T extends object = Record<string, unknown>>(c: Context): Promise<Partial<T>> {
  try {
    return await readJsonObject<T>(c);
  } catch {
    return {};
  }
}

/** A route ID parameter; 400 (`Invalid ID`) when it is missing or longer than 100 characters. */
export function idParam(c: Context, name: string): string {
  const id = c.req.param(name);
  if (typeof id !== 'string' || id.length === 0 || id.length > 100) throw HttpError.badRequest('Invalid ID');
  return id;
}

/** Throws a 400 for the first failed `{ valid, error }` result (the shape returned by `src/lib/utils/validation`). */
export function assertValid(...checks: Array<{ valid: boolean; error?: string }>): void {
  for (const check of checks) if (!check.valid) throw HttpError.badRequest(check.error ?? 'Invalid request');
}

/** An optional date field: null/undefined/'' -> null, otherwise a valid Date or a 400. */
export function optionalDate(value: unknown, field: string): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const d = new Date(value as string);
  if (Number.isNaN(d.getTime())) throw HttpError.badRequest(`${field} must be a valid date`);
  return d;
}

/** A logo / image field that must be an uploaded image path (`/uploads/...`) or null. */
export function uploadPathOrNull(value: unknown, field = 'logo_url'): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !value.startsWith('/uploads/') || value.length > 500) {
    throw HttpError.badRequest(`${field} must be an uploaded image path or null`);
  }
  return value;
}

export const onError: ErrorHandler = (err, c) => {
  if (err instanceof DomainError) {
    if (err.status >= 500) logger.error(`${c.req.method} ${c.req.path} failed (${err.status}):`, err);
    return c.json({ error: err.message, ...err.extra }, err.status);
  }
  if (err instanceof HTTPException) {
    // Thrown by Hono helpers/middleware; keep its status, normalise the body.
    return c.json({ error: err.message || 'Request failed' }, err.status as ContentfulStatusCode);
  }
  // Malformed JSON bodies surface as SyntaxError-like failures from c.req.json().
  if (err instanceof SyntaxError) {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }
  logger.error(`Unhandled error on ${c.req.method} ${c.req.path}:`, err);
  return c.json({ error: 'Internal server error' }, 500);
};

export const apiNotFound: NotFoundHandler = (c) => {
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'Not found' }, 404);
  return c.text('Not found', 404);
};

/** Routes that deliberately treat an unreadable body as "no body" (generate from the stored teams) or answer it themselves. */
const LENIENT_JSON_ROUTES: RegExp[] = [
  /^\/api\/tournaments\/[^/]+\/generate-matches$/,
  /^\/api\/settings\/backup(\/config)?$/,
  /^\/api\/auth\//,
];

/**
 * Rejects a malformed JSON body with a 400 before any route runs. Routes wrap their handlers in try/catch and would
 * otherwise turn the SyntaxError from `c.req.json()` into a generic 500. An empty body is let through (several routes
 * treat it as `{}`), and the parsed text stays cached on the request so routes do not pay for a second read.
 */
export const jsonBodyGuard: MiddlewareHandler = async (c, next) => {
  const method = c.req.method;
  if (LENIENT_JSON_ROUTES.some((re) => re.test(c.req.path))) return next();
  if ((method === 'POST' || method === 'PUT' || method === 'PATCH') && (c.req.header('content-type') ?? '').includes('application/json')) {
    const text = await c.req.text();
    if (text.trim() !== '') {
      try {
        JSON.parse(text);
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
    }
  }
  return next();
};

/**
 * True when an `If-None-Match` header matches `etag` (RFC 9110 weak comparison). The compression middleware turns strong
 * ETags into weak ones (`W/"..."`) and browsers send back what they got, so `W/` is ignored on both sides; `*` matches.
 */
export function etagMatches(ifNoneMatch: string | undefined | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const strip = (v: string) => v.trim().replace(/^W\//, '');
  const target = strip(etag);
  return ifNoneMatch.split(',').some((v) => v.trim() === '*' || strip(v) === target);
}

/**
 * Conditional GET for a polled resource. `fingerprint` is a cheap change marker of everything the response is built from
 * (null = resource unknown: just build). When the client's If-None-Match matches, answer 304 without running `build`;
 * otherwise a 200 from `build` carries the ETag. The request path and query are hashed in, so endpoints sharing one
 * fingerprint still get distinct ETags.
 */
export async function conditionalGet(c: Context, fingerprint: string | null, build: () => Promise<Response>): Promise<Response> {
  if (fingerprint === null) return build();
  const url = new URL(c.req.url);
  const etag = `"${createHash('sha1').update(`${url.pathname}${url.search}|${fingerprint}`).digest('base64url')}"`;
  if (etagMatches(c.req.header('if-none-match'), etag)) return new Response(null, { status: 304, headers: { ETag: etag } });
  const res = await build();
  if (res.status === 200) res.headers.set('ETag', etag);
  return res;
}

/** API responses must never be cached (polling relies on fresh data). Endpoints may override by setting the header themselves. */
export const noStore: MiddlewareHandler = async (c, next) => {
  await next();
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
};

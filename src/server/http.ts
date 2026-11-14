/**
 * HTTP primitives for the Hono server: HttpError, the shared onError handler and small response helpers.
 * The JSON error shape matches the old Next routes (`apiError`): `{ error: string }` with a status code.
 */
import { createHash } from 'node:crypto';
import type { Context, ErrorHandler, MiddlewareHandler, NotFoundHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { logger } from '@/lib/logger';

export class HttpError extends Error {
  readonly status: ContentfulStatusCode;
  /** Optional extra fields merged into the JSON body next to `error`. */
  readonly extra?: Record<string, unknown>;

  constructor(status: ContentfulStatusCode, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.extra = extra;
  }

  static badRequest(message: string, extra?: Record<string, unknown>): HttpError { return new HttpError(400, message, extra); }
  static unauthorized(message = 'Unauthorized'): HttpError { return new HttpError(401, message); }
  static forbidden(message = 'Forbidden'): HttpError { return new HttpError(403, message); }
  static notFound(message = 'Not found'): HttpError { return new HttpError(404, message); }
  static conflict(message: string, extra?: Record<string, unknown>): HttpError { return new HttpError(409, message, extra); }
  static tooManyRequests(message: string): HttpError { return new HttpError(429, message); }
}

/** `{ error: message }` with a status (same body as the old `apiError`). */
export function jsonError(c: Context, message: string, status: ContentfulStatusCode = 500, extra?: Record<string, unknown>): Response {
  return c.json({ error: message, ...extra }, status);
}

/** `c.json(data, status)` mirror of the old `apiOk`. */
export function jsonOk<T>(c: Context, data: T, status: ContentfulStatusCode = 200): Response {
  return c.json(data, status);
}

export const onError: ErrorHandler = (err, c) => {
  if (err instanceof HttpError) {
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

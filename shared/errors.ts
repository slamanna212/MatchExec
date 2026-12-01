/**
 * Base class for expected, user-facing failures thrown by domain code (validation, not found, conflicts).
 *
 * The web server's `onError` (src/server/http.ts) renders any DomainError as `{ error: message, ...extra }` with its
 * `status`, so routes do not need to catch and map them. Domain modules subclass it so callers that care (the bot,
 * tests) can still tell the failures apart with `instanceof`.
 */
export type DomainErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 500 | 502 | 503;

export class DomainError extends Error {
  readonly status: DomainErrorStatus;
  /** Optional extra fields merged into the JSON error body next to `error`. */
  readonly extra?: Record<string, unknown>;

  constructor(message: string, status: DomainErrorStatus = 400, options?: { extra?: Record<string, unknown>; cause?: unknown }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.status = status;
    this.extra = options?.extra;
  }
}

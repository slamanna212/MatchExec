/**
 * `fetch` for polled detail endpoints that answer conditional GETs (`conditionalGet` in src/server/http.ts). It remembers
 * each URL's ETag and, for conditional calls, sends it as If-None-Match; a 304 resolves to `null` ("nothing changed, keep
 * what you have"). Create one per component (`const [cfetch] = useState(createConditionalFetch)`), so a remount starts
 * without ETags.
 *
 * Only pass `conditional: true` when the caller's state still holds the data of the last 200 for that URL (silent polls).
 * A non-conditional call forgets the stored ETag first, and so does a failed response; call `forget(url)` when the caller
 * drops its data for another reason (an exception while handling the response).
 */
export interface ConditionalFetch {
  (url: string, init?: RequestInit & { conditional?: boolean }): Promise<Response | null>;
  forget(url: string): void;
}

export function createConditionalFetch(): ConditionalFetch {
  const etags = new Map<string, string>();
  const run = async (url: string, { conditional = true, ...init }: RequestInit & { conditional?: boolean } = {}): Promise<Response | null> => {
    if (!conditional) etags.delete(url);
    const headers = new Headers(init.headers);
    const known = etags.get(url);
    if (known) headers.set('If-None-Match', known);
    const res = await fetch(url, { ...init, headers });
    if (res.status === 304) return null;
    const etag = res.headers?.get('etag') ?? null; // tolerate minimal Response stand-ins (tests, polyfills)
    if (res.ok && etag) etags.set(url, etag);
    else etags.delete(url);
    return res;
  };
  return Object.assign(run, { forget: (url: string) => { etags.delete(url); } });
}

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiConditional, apiFetch, apiPost, errorMessage, jsonInit } from '../../../src/lib/api';

const respond = (status: number, body?: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => { if (body === undefined) throw new SyntaxError('empty'); return body; },
}) as unknown as Response;

afterEach(() => { vi.unstubAllGlobals(); });

describe('api client', () => {
  it('returns the parsed body on 2xx', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(200, { a: 1 })));
    await expect(apiFetch('/api/x')).resolves.toEqual({ a: 1 });
  });

  it('throws ApiError with the server error text and status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(409, { error: 'Already scored' })));
    const err = (await apiFetch("/api/x").catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toBe('Already scored');
    expect(err.status).toBe(409);
    expect(errorMessage(err, 'fallback')).toBe('Already scored');
  });

  it('uses the fallback when the error body has no message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(500)));
    await expect(apiFetch('/api/x', undefined, 'Failed to load')).rejects.toThrow('Failed to load');
  });

  it('errorMessage hides network error text', () => {
    expect(errorMessage(new TypeError('Failed to fetch'), 'Could not reach the server')).toBe('Could not reach the server');
  });

  it('apiPost sends JSON', async () => {
    const fetchMock = vi.fn(async () => respond(201, { id: 'x' }));
    vi.stubGlobal('fetch', fetchMock);
    await apiPost('/api/things', { name: 'n' });
    expect(fetchMock).toHaveBeenCalledWith('/api/things', jsonInit('POST', { name: 'n' }));
    expect(jsonInit('POST')).toEqual({ method: 'POST' });
  });

  it('apiConditional: null for 304, body for 200, ApiError otherwise', async () => {
    await expect(apiConditional(async () => null, '/u', true)).resolves.toBeNull();
    await expect(apiConditional(async () => respond(200, [1]), '/u', false)).resolves.toEqual([1]);
    await expect(apiConditional(async () => respond(404, { error: 'Gone' }), '/u', false)).rejects.toThrow('Gone');
  });
});

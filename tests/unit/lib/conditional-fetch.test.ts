import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConditionalFetch } from '../../../src/lib/conditional-fetch';

const respond = (status: number, etag?: string) =>
  new Response(status === 304 ? null : '{}', { status, headers: etag ? { ETag: etag } : {} });

afterEach(() => vi.unstubAllGlobals());

describe('createConditionalFetch', () => {
  it('revalidates with the stored ETag and resolves 304 to null', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(respond(200, '"a"'))
      .mockResolvedValueOnce(respond(304, '"a"'))
      .mockResolvedValueOnce(respond(200, '"b"'));
    vi.stubGlobal('fetch', fetchMock);
    const cfetch = createConditionalFetch();

    expect((await cfetch('/x'))?.status).toBe(200);
    expect(await cfetch('/x')).toBeNull();
    expect(new Headers(fetchMock.mock.calls[1][1].headers).get('If-None-Match')).toBe('"a"');
    expect((await cfetch('/x'))?.status).toBe(200);
  });

  it('non-conditional calls, failures and forget() drop the stored ETag', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => respond(200, '"a"'));
    vi.stubGlobal('fetch', fetchMock);
    const cfetch = createConditionalFetch();
    const sent = () => new Headers(fetchMock.mock.calls.at(-1)![1].headers).get('If-None-Match');

    await cfetch('/x');
    await cfetch('/x', { conditional: false });
    expect(sent()).toBeNull();
    await cfetch('/x');
    expect(sent()).toBe('"a"');

    cfetch.forget('/x');
    await cfetch('/x');
    expect(sent()).toBeNull();

    fetchMock.mockResolvedValueOnce(respond(500, '"err"'));
    await cfetch('/x');
    await cfetch('/x');
    expect(sent()).toBeNull(); // the failed response's ETag was not kept, nor the previous one

    await cfetch('/y');
    expect(sent()).toBeNull(); // ETags are per URL
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPresignedUrl, deleteZ3Object, Z3Error } from '../../src/shared/z3Utils';

const Z3_URL = 'https://testing.project-api.zapehr.com/v1/z3/proj-1-visit-notes/patient-1/visit%20note%20%231.pdf';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('z3Utils', () => {
  const fetchMock = vi.fn(async (_request: Request) => json({}));

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => json({}));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('createPresignedUrl', () => {
    it.each(['upload', 'download'] as const)('asks for a link to %s the object the URL names', async (action) => {
      fetchMock.mockResolvedValueOnce(json({ signedUrl: 'https://s3.test/signed' }));

      await expect(createPresignedUrl('token', Z3_URL, action)).resolves.toBe('https://s3.test/signed');

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [request] = fetchMock.mock.calls[0];
      // The request goes to the URL exactly as it is written: its host, and its path still percent-encoded.
      expect(request.url).toBe(Z3_URL);
      expect(request.method).toBe('POST');
      expect(request.headers.get('authorization')).toBe('Bearer token');
      expect(await request.json()).toEqual({ action });
    });

    it('fails with what the project API said when it refuses', async () => {
      fetchMock.mockResolvedValueOnce(json({ message: 'Forbidden', code: 403 }, 403));

      await expect(createPresignedUrl('token', Z3_URL, 'upload')).rejects.toThrow(
        'Failed to get presigned url: Forbidden'
      );
    });

    it('refuses a URL that is not a Z3 object URL before sending anything', async () => {
      await expect(createPresignedUrl('token', 'https://evil.test/v1/z3/bucket/key', 'download')).rejects.toThrow();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('deleteZ3Object', () => {
    it('deletes the object the URL names', async () => {
      await expect(deleteZ3Object(Z3_URL, 'token')).resolves.toBeUndefined();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [request] = fetchMock.mock.calls[0];
      expect(request.url).toBe(Z3_URL);
      expect(request.method).toBe('DELETE');
      expect(request.headers.get('authorization')).toBe('Bearer token');
    });

    it('accepts an answer with no body', async () => {
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

      await expect(deleteZ3Object(Z3_URL, 'token')).resolves.toBeUndefined();
    });

    // Callers tell a file that is already gone (404) from a delete they may not make (403) by this status.
    it.each([
      [404, { message: 'Not found', code: 404 }],
      [403, { message: 'Forbidden', code: '4030' }],
    ])('fails with a Z3Error carrying the HTTP status %i', async (status, body) => {
      fetchMock.mockResolvedValueOnce(json(body, status));

      const failure = await deleteZ3Object(Z3_URL, 'token').catch((error) => error);

      expect(failure).toBeInstanceOf(Z3Error);
      expect(failure.statusCode).toBe(status);
      expect(failure.message).toBe(`Delete request was not OK: ${status} ${body.message}`);
    });

    it('does not report a request that was never answered as an answer from Z3', async () => {
      fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));

      const failure = await deleteZ3Object(Z3_URL, 'token').catch((error) => error);

      expect(failure).not.toBeInstanceOf(Z3Error);
      expect(failure.message).toBe('fetch failed');
    });
  });
});

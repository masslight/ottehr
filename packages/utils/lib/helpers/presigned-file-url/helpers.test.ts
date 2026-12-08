import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertZ3Url, getPresignedURL, parseZ3Url } from './helpers';

const Z3_URL = 'https://project-api.zapehr.com/v1/z3/project-bucket/patient/file.pdf';
const SIGNED_URL = 'https://s3.test/file.pdf';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('getPresignedURL', () => {
  // The SDK sends a Request; the second argument is only there when a signal is passed on.
  const fetchMock = vi.fn(async (_request: Request, _init?: RequestInit) => json({ signedUrl: SIGNED_URL }));

  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks the project API of the URL for a download link to the object the URL names', async () => {
    await expect(getPresignedURL(Z3_URL, 'token')).resolves.toBe(SIGNED_URL);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [request, init] = fetchMock.mock.calls[0];
    expect(request.url).toBe(Z3_URL);
    expect(request.method).toBe('POST');
    expect(request.headers.get('authorization')).toBe('Bearer token');
    expect(await request.json()).toEqual({ action: 'download' });
    expect(init).toBeUndefined();
  });

  it('still honours an explicit action', async () => {
    await getPresignedURL(Z3_URL, 'token', 'upload');

    expect(await fetchMock.mock.calls[0][0].json()).toEqual({ action: 'upload' });
  });

  it.each([
    'https://testing.project-api.zapehr.com/v1/z3/project-bucket/patient/file.pdf',
    'https://project-api.zapehr.com/v1/z3/project-bucket/patient/visit%20note%20%231.pdf',
    'https://project-api.zapehr.com/v1/z3/project-bucket/2024-01-01T10:00:00/a%2Bb.pdf',
  ])('sends the request to %s as it is written', async (url) => {
    await getPresignedURL(url, 'token');

    expect(fetchMock.mock.calls[0][0].url).toBe(url);
  });

  it('passes the abort signal to the request, which also governs reading its response', async () => {
    const controller = new AbortController();

    await getPresignedURL(Z3_URL, 'token', 'download', controller.signal);

    expect(fetchMock.mock.calls[0][1]?.signal).toBe(controller.signal);
  });

  it('fails as the abort when the request is aborted', async () => {
    const controller = new AbortController();
    fetchMock.mockImplementationOnce(async (_request, init) => {
      controller.abort();
      throw init?.signal?.reason;
    });

    await expect(getPresignedURL(Z3_URL, 'token', 'download', controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('fails with the URL when the project API refuses', async () => {
    fetchMock.mockResolvedValueOnce(json({ message: 'Forbidden', code: 403 }, 403));

    await expect(getPresignedURL(Z3_URL, 'token')).rejects.toThrow(`Failed to fetch presigned URL for ${Z3_URL}`);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('parseZ3Url', () => {
  it('reads the bucket, the object path and the project API', () => {
    expect(parseZ3Url('https://testing.project-api.zapehr.com/v1/z3/project-bucket/patient/a/file.pdf')).toEqual({
      projectApiUrl: 'https://testing.project-api.zapehr.com/v1',
      object: { bucketName: 'project-bucket', 'objectPath+': 'patient/a/file.pdf' },
    });
  });

  it('leaves the object path as the URL encodes it', () => {
    expect(parseZ3Url('https://project-api.zapehr.com/v1/z3/b/visit%20note.pdf').object['objectPath+']).toBe(
      'visit%20note.pdf'
    );
  });

  it('rejects a URL that is not a Z3 object', () => {
    expect(() => parseZ3Url('https://other.example/v1/z3/project-bucket/file.pdf')).toThrow('Invalid file URL');
    expect(() => parseZ3Url('https://project-api.zapehr.com/v1/z3/bad%zzbucket/file.pdf')).toThrow('Invalid file URL');
  });
});

describe('assertZ3Url', () => {
  it.each([
    'https://project-api.zapehr.com/v1/z3/project-bucket/patient/file.pdf',
    'https://testing.project-api.zapehr.com/v1/z3/project-bucket/patient/file.pdf',
  ])('accepts %s', (url) => {
    expect(assertZ3Url(url)).toBe(url);
  });

  it.each([
    'not a url',
    'http://project-api.zapehr.com/v1/z3/project-bucket/patient/file.pdf',
    'https://other.example/v1/z3/project-bucket/patient/file.pdf',
    'https://project-api.zapehr.com.other.example/v1/z3/project-bucket/file.pdf',
    'https://user@project-api.zapehr.com/v1/z3/project-bucket/file.pdf',
    'https://project-api.zapehr.com:8443/v1/z3/project-bucket/file.pdf',
    'https://project-api.zapehr.com/v1/zambda/some-id/execute-public',
    'https://project-api.zapehr.com/v1/z3/project-bucket/patient/../../../zambda/some-id/execute-public',
    'https://project-api.zapehr.com/v1/z3/project-bucket/patient/%2e%2e/%2e%2e/%2e%2e/zambda/x/execute-public',
    'https://project-api.zapehr.com/v1/z3/project-bucket/patient%2F..%2F..%2Fx',
    'https://project-api.zapehr.com/v1/z3/project-bucket/a\\..\\..\\..\\zambda/x/execute-public',
    'https://project-api.zapehr.com/v1/z3/project-bucket',
  ])('rejects %s', (url) => {
    expect(() => assertZ3Url(url)).toThrow();
  });
});

describe('getPresignedURL with an invalid URL', () => {
  it('makes no request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(getPresignedURL('https://other.example/x.png', 'token')).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

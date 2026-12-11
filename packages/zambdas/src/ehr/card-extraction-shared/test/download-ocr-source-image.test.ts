import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadOcrSourceImage } from '../extraction-helpers';

vi.mock('../../../shared/presigned-file-urls/helpers', () => ({ assertZ3UrlInProject: vi.fn() }));
vi.mock('utils/lib/helpers/presigned-file-url/helpers', () => ({
  getPresignedURL: vi.fn().mockResolvedValue('https://signed.example/img'),
}));

const input = { attachmentUrl: 'https://z3/x', token: 't', secrets: null, fallbackContentType: undefined };

describe('downloadOcrSourceImage', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([403, 404])('maps a permanent HTTP %i to a 422 API error, not a 500', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('denied', { status })));
    await expect(downloadOcrSourceImage(input)).rejects.toMatchObject({ code: 4417, statusCode: 422 });
  });

  it.each([429, 500, 503])('keeps HTTP %i a plain retryable error', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('x', { status })));
    const err = await downloadOcrSourceImage(input).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.statusCode).toBeUndefined();
  });

  it('rejects an empty body before it can reach Vertex as an empty inlineData', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array(0), { status: 200 })));
    await expect(downloadOcrSourceImage(input)).rejects.toMatchObject({ code: 4417, statusCode: 422 });
  });
});

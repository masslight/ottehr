import { APIErrorCode } from 'utils/lib/types/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getOrderableItems } from '../../src/ehr/lab/shared/orderable-items';

const SEARCH_URL = 'https://labs-api.zapehr.com/v1/orderableItem';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const itemsNamed = (prefix: string, count: number): { item: { itemName: string } }[] =>
  Array.from({ length: count }, (_, index) => ({ item: { itemName: `${prefix}-${index}` } }));

describe('getOrderableItems', () => {
  const fetchMock = vi.fn(async (_request: Request) => json({ orderableItems: [] }));

  const requestedUrl = (call: number): URL => new URL(fetchMock.mock.calls[call][0].url);

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => json({ orderableItems: [] }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('searches the Labs API for a test name at the given labs, with the caller token', async () => {
    fetchMock.mockResolvedValueOnce(json({ orderableItems: itemsNamed('cbc', 2) }));

    const found = await getOrderableItems(['lab-1', 'lab-2'], { textSearch: 'cbc w/ diff & platelets' }, 'm2m-token');

    expect(found).toEqual(itemsNamed('cbc', 2));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [request] = fetchMock.mock.calls[0];
    expect(request.method).toBe('GET');
    expect(request.headers.get('authorization')).toBe('Bearer m2m-token');
    const url = requestedUrl(0);
    expect(url.origin + url.pathname).toBe(SEARCH_URL);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      labIds: 'lab-1,lab-2',
      itemNames: 'cbc w/ diff & platelets',
      limit: '100',
    });
  });

  it('searches by item code, and by both when both are given', async () => {
    await getOrderableItems(['lab-1'], { itemCodes: ['001', '002'] }, 'm2m-token');
    await getOrderableItems(['lab-1'], { textSearch: 'cbc', itemCodes: ['001'] }, 'm2m-token');

    expect(Object.fromEntries(requestedUrl(0).searchParams)).toEqual({
      labIds: 'lab-1',
      itemCodes: '001,002',
      limit: '100',
    });
    expect(Object.fromEntries(requestedUrl(1).searchParams)).toEqual({
      labIds: 'lab-1',
      itemNames: 'cbc',
      itemCodes: '001',
      limit: '100',
    });
  });

  it('leaves the name out when the text is empty, which asks for every item at the labs', async () => {
    await getOrderableItems(['lab-1'], { textSearch: '' }, 'm2m-token');

    expect(requestedUrl(0).searchParams.has('itemNames')).toBe(false);
  });

  it('follows the cursor until there is none', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ orderableItems: itemsNamed('a', 40), metadata: { nextCursor: 'page-2' } }))
      .mockResolvedValueOnce(json({ orderableItems: itemsNamed('b', 40), metadata: { nextCursor: null } }));

    const found = await getOrderableItems(['lab-1'], { textSearch: 'a' }, 'm2m-token');

    expect(found).toHaveLength(80);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestedUrl(0).searchParams.has('cursor')).toBe(false);
    expect(requestedUrl(1).searchParams.get('cursor')).toBe('page-2');
  });

  it('stops following the cursor once it holds more than 100 items', async () => {
    fetchMock.mockImplementation(async () =>
      json({ orderableItems: itemsNamed('a', 60), metadata: { nextCursor: 'more' } })
    );

    const found = await getOrderableItems(['lab-1'], { textSearch: 'a' }, 'm2m-token');

    expect(found).toHaveLength(120);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns nothing when the answer holds no list of items', async () => {
    fetchMock.mockResolvedValueOnce(json({ orderableItems: 'none' }));

    await expect(getOrderableItems(['lab-1'], { textSearch: 'a' }, 'm2m-token')).resolves.toEqual([]);
  });

  it('reports a refusal as a lab error carrying the HTTP status, whatever code the body carries', async () => {
    fetchMock.mockResolvedValueOnce(json({ message: 'labIds is required', code: '4003' }, 400));

    await expect(getOrderableItems([], { textSearch: 'a' }, 'm2m-token')).rejects.toEqual({
      code: APIErrorCode.EXTERNAL_LAB_GENERAL,
      message: 'Failed to fetch orderable items: 400',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not report a request that was never answered as a lab error', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));

    await expect(getOrderableItems(['lab-1'], { textSearch: 'a' }, 'm2m-token')).rejects.toThrow('fetch failed');
  });
});

import { describe, expect, it, Mock, vi } from 'vitest';
import { fetchAllOffsetPages, OffsetPage } from './concurrency';

const pagesOf = (total: number, pageSize: number): Mock<(offset: number) => Promise<OffsetPage<number>>> =>
  vi.fn(
    async (offset: number): Promise<OffsetPage<number>> => ({
      items: Array.from({ length: Math.max(0, Math.min(pageSize, total - offset)) }, (_, i) => offset + i),
      total,
    })
  );

describe('fetchAllOffsetPages', () => {
  it('returns every item in order, reading later pages from the first page size', async () => {
    const fetchPage = pagesOf(250, 100);

    await expect(fetchAllOffsetPages(fetchPage, 5)).resolves.toEqual(Array.from({ length: 250 }, (_, i) => i));
    expect(fetchPage.mock.calls.map(([offset]) => offset)).toEqual([0, 100, 200]);
  });

  it('stops after the first page when it holds everything', async () => {
    const fetchPage = pagesOf(40, 100);

    await expect(fetchAllOffsetPages(fetchPage, 5)).resolves.toHaveLength(40);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('stops after an empty first page even if the total says otherwise', async () => {
    const fetchPage = vi.fn(async (): Promise<OffsetPage<number>> => ({ items: [], total: 10 }));

    await expect(fetchAllOffsetPages(fetchPage, 5)).resolves.toEqual([]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });
});

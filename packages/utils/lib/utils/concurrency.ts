// The first rejection stops new items but does not cancel work already in flight.
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const run = async (): Promise<void> => {
    for (;;) {
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        results[index] = await worker(items[index], index);
      } catch (error) {
        nextIndex = items.length;
        throw error;
      }
    }
  };

  const poolSize = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: poolSize }, () => run()));
  return results;
}

export interface OffsetPage<T> {
  items: T[];
  total: number;
}

export async function fetchAllOffsetPages<T>(
  fetchPage: (offset: number) => Promise<OffsetPage<T>>,
  concurrency: number
): Promise<T[]> {
  const firstPage = await fetchPage(0);
  const pageLength = firstPage.items.length;
  const offsets: number[] = [];
  for (let offset = pageLength; pageLength > 0 && offset < firstPage.total; offset += pageLength) {
    offsets.push(offset);
  }
  const otherPages = await mapWithConcurrency(offsets, concurrency, fetchPage);
  return [...firstPage.items, ...otherPages.flatMap((page) => page.items)];
}

export const settledValueOrThrow = <T>(result: PromiseSettledResult<T>): T => {
  if (result.status === 'rejected') throw result.reason;
  return result.value;
};

export const throwIfAnyRejected = (results: readonly PromiseSettledResult<unknown>[]): void => {
  for (const result of results) settledValueOrThrow(result);
};

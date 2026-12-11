import Oystehr, { LabOrderableItemListParams, LabOrderableItemListResponse } from '@oystehr/sdk';
import { OrderableItemSearchResult } from 'utils/lib/types/data/labs/labs.types';
import { EXTERNAL_LAB_ERROR } from 'utils/lib/types/errors';
import { wasRefused, watchResponseStatus } from '../../../shared/response-status';

export type OrderableItemSearch =
  | { textSearch: string }
  | { itemCodes: string[] }
  | { textSearch: string; itemCodes: string[] };

/**
 * Searches the Oystehr Labs orderable item API for tests offered by the given labs,
 * by test name and/or item code. Used by the create-order resource fetch (provider
 * typing a test name) and by the global template flows (re-resolving a saved
 * lab + test combo to a live orderable item at preview/apply time).
 */
export const getOrderableItems = async (
  labGuids: string[],
  search: OrderableItemSearch,
  m2mToken: string
): Promise<OrderableItemSearchResult[]> => {
  // The callers hold a token, not a client. The Labs API is the same for every project, at the SDK's own URL.
  const responses = watchResponseStatus();
  const { lab } = new Oystehr({ accessToken: m2mToken, fetch: responses.fetch });
  let cursor = '';
  let totalReturn = 0;
  const items: OrderableItemSearchResult[] = [];

  const searchParams: LabOrderableItemListParams = { labIds: labGuids.join(','), limit: 100 };

  // an empty textSearch means every item at the given labs (e.g. the search was only a lab name)
  if ('textSearch' in search && search.textSearch) searchParams.itemNames = search.textSearch;

  if ('itemCodes' in search) searchParams.itemCodes = search.itemCodes.join(',');

  console.log('orderable item search params', searchParams);

  do {
    let response: LabOrderableItemListResponse;
    try {
      response = await lab.orderableItemList({ ...searchParams, ...(cursor && { cursor }) });
    } catch (error) {
      const status = responses.status();
      // A request the Labs API never answered is not a lab error, as it was not when this was a fetch.
      if (!wasRefused(status)) throw error;
      throw EXTERNAL_LAB_ERROR(`Failed to fetch orderable items: ${status}`);
    }

    console.log(`orderable item search for search term "${JSON.stringify(search)}"`);

    let orderableItemRes: unknown = response?.orderableItems;
    if (!Array.isArray(orderableItemRes)) {
      console.error(
        `orderableItemRes was not an array. It was: ${JSON.stringify(orderableItemRes)}. Returning no orderable items`
      );
      orderableItemRes = [];
    }
    const found = orderableItemRes as OrderableItemSearchResult[];
    const itemsToBeReturned = found.length;
    console.log('This is orderableItemRes len', itemsToBeReturned);

    items.push(...found);
    cursor = response?.metadata?.nextCursor || '';
    totalReturn += itemsToBeReturned;
    console.log('totalReturn:', totalReturn);
  } while (cursor && totalReturn <= 100); // capping at 100 so that the zambda doesn't fail. (no one is scrolling through that many anyway)
  // if we hear no complaints about the 100 return (i highly doubt we will) we can simplify this logic by getting rid of the cursor logic
  // and the do while - the first call will only ever return 100 and i suspect thats really all we need

  return items;
};

import Oystehr from '@oystehr/sdk';
import { Basic } from 'fhir/r4b';
import { HOLD_TAG_NAME } from 'utils/lib/types/data/billing/system-tags';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { performEffect } from '../../../src/billing/delete-billing-tag';
import { DeleteBillingTagParams } from '../../../src/billing/delete-billing-tag/index';
import { TAG_CODE_SYSTEM } from '../../../src/billing/shared';

const search = vi.fn();
const batch = vi.fn();
const deleteFn = vi.fn();
const oystehr = { fhir: { search, batch, delete: deleteFn } } as unknown as Oystehr;

const params: DeleteBillingTagParams = { tagId: 'tag-1', secrets: {} } as DeleteBillingTagParams;

// Written onto seeded definitions by the releases that seeded system tags. Nothing writes or reads
// it any more; it is still constructed here to pin that it never drives delete protection.
const LEGACY_IS_SYSTEM_TAG_URL = 'https://fhir.ottehr.com/billing/is-system-tag';

const tagBasic = (name: string, systemExtension?: boolean): Basic => ({
  resourceType: 'Basic',
  id: 'tag-1',
  code: { text: name, coding: [{ system: TAG_CODE_SYSTEM, code: 'tag' }] },
  extension: systemExtension
    ? [
        {
          url: LEGACY_IS_SYSTEM_TAG_URL,
          valueBoolean: true,
        },
      ]
    : undefined,
});

// The search returns the tag definition; the batch is the count-only claim-usage search.
const mockSearches = (tag: Basic, claimsUsingTag: number | undefined): void => {
  search.mockResolvedValue({ unbundle: () => [tag] });
  batch.mockResolvedValue({
    entry: [
      {
        resource: {
          resourceType: 'Bundle',
          type: 'searchset',
          total: claimsUsingTag,
        },
      },
    ],
  });
};

describe('delete-billing-tag performEffect', () => {
  beforeEach(() => vi.clearAllMocks());

  it('deletes an unused user tag', async () => {
    mockSearches(tagBasic('VIP'), 0);
    await expect(performEffect(oystehr, params)).resolves.toEqual({ deleted: true });
    expect(deleteFn).toHaveBeenCalledWith({ resourceType: 'Basic', id: 'tag-1' });
  });

  it('refuses to delete a system-managed tag, even one stored without the is-system-tag extension', async () => {
    mockSearches(tagBasic(HOLD_TAG_NAME), 0);
    await expect(performEffect(oystehr, params)).rejects.toThrow('Cannot delete system-level tags');
    expect(deleteFn).not.toHaveBeenCalled();
  });

  it('deletes a stale extension-flagged definition that is no longer system-managed (e.g. the pre-rename auto-accident)', async () => {
    mockSearches(tagBasic('auto-accident', true), 0);
    await expect(performEffect(oystehr, params)).resolves.toEqual({ deleted: true });
    expect(deleteFn).toHaveBeenCalledWith({ resourceType: 'Basic', id: 'tag-1' });
  });

  it('refuses to delete a tag that claims still use', async () => {
    mockSearches(tagBasic('VIP'), 3);
    await expect(performEffect(oystehr, params)).rejects.toThrow(/associated with one or more claims/);
    expect(deleteFn).not.toHaveBeenCalled();
  });

  it('refuses to delete a tag that only ERAs use', async () => {
    mockSearches(tagBasic('VIP'), 0);
    const searchset = (total: number): unknown => ({
      entry: [{ resource: { resourceType: 'Bundle', type: 'searchset', total } }],
    });
    // the claim count is requested first, then the ERA count
    batch.mockResolvedValueOnce(searchset(0)).mockResolvedValueOnce(searchset(2));
    await expect(performEffect(oystehr, params)).rejects.toThrow(/associated with one or more claims or ERAs/);
    expect(deleteFn).not.toHaveBeenCalled();
  });

  it('refuses to delete a tag whose usage could not be counted', async () => {
    mockSearches(tagBasic('VIP'), undefined);
    await expect(performEffect(oystehr, params)).rejects.toThrow(/Unable to verify tag usage/);
    expect(deleteFn).not.toHaveBeenCalled();
  });
});

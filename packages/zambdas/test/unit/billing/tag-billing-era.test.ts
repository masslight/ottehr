import Oystehr from '@oystehr/sdk';
import { Basic, PaymentReconciliation } from 'fhir/r4b';
import { ERA_TAG_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import { HOLD_TAG_NAME } from 'utils/lib/types/data/billing/system-tags';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eraTagFilterParams } from '../../../src/billing/search-billing-eras';
import { getEraTagNames, TAG_CODE_SYSTEM } from '../../../src/billing/shared';
import { complexValidation, performEffect, TagBillingEraParams } from '../../../src/billing/tag-billing-era';

const search = vi.fn();
const transaction = vi.fn();
const oystehr = { fhir: { search, transaction } } as unknown as Oystehr;

const params = (action: 'add' | 'remove', tagName: string): TagBillingEraParams =>
  ({ eraId: 'era-1', action, tagName, secrets: {} }) as TagBillingEraParams;

const tagBasic = (name: string): Basic => ({
  resourceType: 'Basic',
  code: { text: name, coding: [{ system: TAG_CODE_SYSTEM, code: 'tag' }] },
});

const workspaceTag = { system: 'https://fhir.ottehr.com/workspace', code: 'billing' };

const era = (tagNames: string[]): PaymentReconciliation =>
  ({
    resourceType: 'PaymentReconciliation',
    id: 'era-1',
    meta: { versionId: '3', tag: [workspaceTag, ...tagNames.map((code) => ({ system: ERA_TAG_SYSTEM, code }))] },
  }) as PaymentReconciliation;

const patchedTags = (): unknown => {
  const [patch] = transaction.mock.calls[0][0].requests;
  expect(patch).toMatchObject({ method: 'PATCH', url: '/PaymentReconciliation/era-1', ifMatch: 'W/"3"' });
  return JSON.parse(atob(patch.resource.data))[0].value;
};

describe('tag-billing-era complexValidation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    search.mockResolvedValue({ unbundle: () => [tagBasic('VIP')] });
  });

  it('allows adding a defined tag', async () => {
    await expect(complexValidation(oystehr, params('add', 'VIP'))).resolves.toBeUndefined();
  });

  it('rejects adding an unknown tag', async () => {
    await expect(complexValidation(oystehr, params('add', 'Nope'))).rejects.toThrow(/unknown tag "Nope"/);
  });

  it('rejects a system-managed claim tag', async () => {
    await expect(complexValidation(oystehr, params('add', HOLD_TAG_NAME))).rejects.toThrow(/system-managed/);
  });

  it('allows removing an orphaned tag without a lookup', async () => {
    await expect(complexValidation(oystehr, params('remove', 'Legacy'))).resolves.toBeUndefined();
    expect(search).not.toHaveBeenCalled();
  });
});

describe('tag-billing-era performEffect', () => {
  beforeEach(() => vi.clearAllMocks());

  const fetchReturns = (resource: PaymentReconciliation): void => {
    search.mockResolvedValue({ unbundle: () => [resource] });
  };

  it("adds the tag, keeping the ERA's other tags, locked to the version read", async () => {
    fetchReturns(era(['Audit']));

    await performEffect(oystehr, params('add', 'VIP'));

    expect(patchedTags()).toEqual([
      workspaceTag,
      { system: ERA_TAG_SYSTEM, code: 'Audit' },
      { system: ERA_TAG_SYSTEM, code: 'VIP' },
    ]);
  });

  it('removes only that tag', async () => {
    fetchReturns(era(['Audit', 'VIP']));

    await performEffect(oystehr, params('remove', 'VIP'));

    expect(patchedTags()).toEqual([workspaceTag, { system: ERA_TAG_SYSTEM, code: 'Audit' }]);
  });

  it('writes nothing when the ERA already has the tag being added, or lacks the one being removed', async () => {
    fetchReturns(era(['VIP']));
    await performEffect(oystehr, params('add', 'VIP'));
    await performEffect(oystehr, params('remove', 'Audit'));

    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('ERA tags', () => {
  it('reads only ERA tags off an ERA', () => {
    expect(getEraTagNames(era(['VIP', 'Audit']))).toEqual(['VIP', 'Audit']);
  });

  it('ORs included tags in one param by default', () => {
    expect(eraTagFilterParams({ tag: ['a', 'b'] })).toEqual([
      { name: '_tag', value: `${ERA_TAG_SYSTEM}|a,${ERA_TAG_SYSTEM}|b` },
    ]);
  });

  it("ANDs included tags with a param each when matching 'all', and drops ERAs with any excluded tag", () => {
    expect(eraTagFilterParams({ tag: ['a', 'b'], tagMatch: 'all', excludeTag: ['x', 'y'] })).toEqual([
      { name: '_tag', value: `${ERA_TAG_SYSTEM}|a` },
      { name: '_tag', value: `${ERA_TAG_SYSTEM}|b` },
      { name: '_tag:not', value: `${ERA_TAG_SYSTEM}|x` },
      { name: '_tag:not', value: `${ERA_TAG_SYSTEM}|y` },
    ]);
  });

  it('adds nothing without tag filters', () => {
    expect(eraTagFilterParams({})).toEqual([]);
  });
});

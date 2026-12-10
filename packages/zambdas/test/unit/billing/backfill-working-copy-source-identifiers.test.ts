import Oystehr from '@oystehr/sdk';
import { Location, Organization, Practitioner } from 'fhir/r4b';
import { describe, expect, it, vi } from 'vitest';
import {
  BILLING_WORKING_COPY_TAG,
  SOURCE_IDENTIFIER_SYSTEM,
  workingCopySourceIdentifier,
} from '../../../src/billing/shared';
import {
  backfillWorkingCopySourceIdentifiers,
  indexableSourceId,
  planSourceIdentifiers,
} from '../../../src/scripts/backfill-working-copy-source-identifiers.helpers';

type IndexedCopy = Practitioner | Organization | Location;

const NPI = { system: 'http://hl7.org/fhir/sid/us-npi', value: '1234567893' };

const copyOf = <T extends IndexedCopy>(copy: T, sourceReference?: string): T => ({
  ...copy,
  meta: { versionId: '1', tag: [BILLING_WORKING_COPY_TAG] },
  ...(sourceReference && {
    extension: [{ url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: sourceReference } }],
  }),
});

function mockOystehr(copiesByType: Partial<Record<IndexedCopy['resourceType'], IndexedCopy[]>>): {
  oystehr: Oystehr;
  search: ReturnType<typeof vi.fn>;
  patch: ReturnType<typeof vi.fn>;
} {
  const search = vi.fn().mockImplementation(async ({ resourceType }: { resourceType: IndexedCopy['resourceType'] }) => {
    const copies = copiesByType[resourceType] ?? [];
    return {
      total: copies.length,
      entry: copies.map((resource) => ({ resource, search: { mode: 'match' } })),
      unbundle: () => copies,
    };
  });
  const patch = vi.fn().mockResolvedValue(undefined);
  return { oystehr: { fhir: { search, patch } } as unknown as Oystehr, search, patch };
}

describe('indexableSourceId', () => {
  it('reads the source id off the extension', () => {
    expect(indexableSourceId(copyOf({ resourceType: 'Practitioner', id: 'c1' }, 'Practitioner/src-1'))).toBe('src-1');
  });

  it.each([
    ['no source extension', undefined],
    ['an unresolved urn:uuid source', 'urn:uuid:new-org'],
  ])('is unset for %s', (_label, reference) => {
    expect(indexableSourceId(copyOf({ resourceType: 'Organization', id: 'c1' }, reference))).toBeUndefined();
  });
});

describe('planSourceIdentifiers', () => {
  it('adds the identifier, keeping the others', () => {
    expect(planSourceIdentifiers({ resourceType: 'Practitioner', identifier: [NPI] }, 'src-1')).toEqual([
      NPI,
      workingCopySourceIdentifier('src-1'),
    ]);
  });

  it('plans nothing when the copy already has it', () => {
    expect(
      planSourceIdentifiers(
        { resourceType: 'Practitioner', identifier: [NPI, workingCopySourceIdentifier('src-1')] },
        'src-1'
      )
    ).toBeUndefined();
  });

  it('replaces a stale or duplicated one', () => {
    expect(
      planSourceIdentifiers(
        {
          resourceType: 'Location',
          identifier: [workingCopySourceIdentifier('old'), NPI, workingCopySourceIdentifier('src-1')],
        },
        'src-1'
      )
    ).toEqual([NPI, workingCopySourceIdentifier('src-1')]);
  });
});

describe('backfillWorkingCopySourceIdentifiers', () => {
  const unindexed = copyOf<Practitioner>(
    { resourceType: 'Practitioner', id: 'p-copy', identifier: [NPI] },
    'Practitioner/p-src'
  );
  const withoutIdentifiers = copyOf<Location>({ resourceType: 'Location', id: 'l-copy' }, 'Location/l-src');
  const indexed = copyOf<Organization>(
    { resourceType: 'Organization', id: 'o-copy', identifier: [workingCopySourceIdentifier('o-src')] },
    'Organization/o-src'
  );
  const sourceless = copyOf<Organization>({ resourceType: 'Organization', id: 'o-orphan' });

  const copies = {
    Practitioner: [unindexed],
    Organization: [indexed, sourceless],
    Location: [withoutIdentifiers],
  };

  it('scans only working copies of each provider and facility type', async () => {
    const { oystehr, search } = mockOystehr(copies);
    await backfillWorkingCopySourceIdentifiers({ oystehr, dryRun: true });
    expect(search.mock.calls.map(([request]) => request.resourceType)).toEqual([
      'Practitioner',
      'Organization',
      'Location',
    ]);
    search.mock.calls.forEach(([request]) =>
      expect(request.params).toContainEqual({
        name: '_tag',
        value: `${BILLING_WORKING_COPY_TAG.system}|${BILLING_WORKING_COPY_TAG.code}`,
      })
    );
  });

  it('counts what it would change without writing during a dry run', async () => {
    const { oystehr, patch } = mockOystehr(copies);
    const stats = await backfillWorkingCopySourceIdentifiers({ oystehr, dryRun: true });
    expect(stats).toEqual({ examined: 4, changed: 2, alreadyIndexed: 1, skippedWithoutSource: 1, failed: 0 });
    expect(patch).not.toHaveBeenCalled();
  });

  it('patches the copies missing the identifier, under the version read', async () => {
    const { oystehr, patch } = mockOystehr(copies);
    await backfillWorkingCopySourceIdentifiers({ oystehr, dryRun: false });

    expect(patch).toHaveBeenCalledTimes(2);
    expect(patch).toHaveBeenCalledWith(
      {
        resourceType: 'Practitioner',
        id: 'p-copy',
        operations: [{ op: 'replace', path: '/identifier', value: [NPI, workingCopySourceIdentifier('p-src')] }],
      },
      { optimisticLockingVersionId: '1' }
    );
    expect(patch).toHaveBeenCalledWith(
      {
        resourceType: 'Location',
        id: 'l-copy',
        operations: [{ op: 'add', path: '/identifier', value: [workingCopySourceIdentifier('l-src')] }],
      },
      { optimisticLockingVersionId: '1' }
    );
  });

  it('counts a failed patch and keeps going', async () => {
    const { oystehr, patch } = mockOystehr(copies);
    patch.mockRejectedValueOnce(new Error('boom'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const stats = await backfillWorkingCopySourceIdentifiers({ oystehr, dryRun: false });
    expect(stats.failed).toBe(1);
    expect(stats.changed).toBe(1);
  });
});

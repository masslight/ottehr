import Oystehr from '@oystehr/sdk';
import { Identifier, Location, Organization, Practitioner } from 'fhir/r4b';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { patchWithOptimisticLock } from 'utils/lib/fhir/helpers';
import { addOperation, replaceOperation } from 'utils/lib/helpers/operations';
import {
  BILLING_WORKING_COPY_TAG,
  copySourceId,
  withWorkingCopySourceIdentifier,
  WORKING_COPY_SOURCE_IDENTIFIER_SYSTEM,
} from '../billing/shared';

// Gives the provider and facility working copies made before prepareCopy indexed their source the
// identifier it now adds (WORKING_COPY_SOURCE_IDENTIFIER_SYSTEM), read off their source extension.

const BACKFILL_PAGE_SIZE = 200;
const BACKFILL_PATCH_CONCURRENCY = 5;

export const SOURCE_ID_INDEXED_RESOURCE_TYPES = ['Practitioner', 'Organization', 'Location'] as const;

type IndexedCopy = Practitioner | Organization | Location;

export interface WorkingCopySourceIdentifierBackfillStats {
  examined: number;
  changed: number;
  alreadyIndexed: number;
  // No source extension, or one still holding an unresolved urn:uuid: nothing to index.
  skippedWithoutSource: number;
  failed: number;
}

// The copy's source id, when its source extension names a resource that exists on its own.
export function indexableSourceId(copy: IndexedCopy): string | undefined {
  const sourceId = copySourceId(copy);
  return sourceId && !sourceId.startsWith('urn:uuid:') ? sourceId : undefined;
}

// The identifiers the copy should have, or undefined when it already has exactly them.
export function planSourceIdentifiers(copy: IndexedCopy, sourceId: string): Identifier[] | undefined {
  const current = (copy.identifier ?? []).filter(
    (identifier) => identifier.system === WORKING_COPY_SOURCE_IDENTIFIER_SYSTEM
  );
  if (current.length === 1 && current[0].value === sourceId) return undefined;
  return withWorkingCopySourceIdentifier(copy.identifier, sourceId);
}

export async function syncSourceIdentifier(oystehr: Oystehr, copy: IndexedCopy, sourceId: string): Promise<void> {
  await patchWithOptimisticLock(oystehr, { ...copy, id: copy.id! }, (current) => {
    const planned = planSourceIdentifiers(current, sourceId);
    if (!planned) return [];
    return current.identifier ? [replaceOperation('/identifier', planned)] : [addOperation('/identifier', planned)];
  });
}

export async function backfillWorkingCopySourceIdentifiers({
  oystehr,
  dryRun,
}: {
  oystehr: Oystehr;
  dryRun: boolean;
}): Promise<WorkingCopySourceIdentifierBackfillStats> {
  const stats: WorkingCopySourceIdentifierBackfillStats = {
    examined: 0,
    changed: 0,
    alreadyIndexed: 0,
    skippedWithoutSource: 0,
    failed: 0,
  };

  for (const resourceType of SOURCE_ID_INDEXED_RESOURCE_TYPES) {
    const copies = await getAllFhirSearchPages<IndexedCopy>(
      {
        resourceType,
        params: [{ name: '_tag', value: `${BILLING_WORKING_COPY_TAG.system}|${BILLING_WORKING_COPY_TAG.code}` }],
      },
      oystehr,
      BACKFILL_PAGE_SIZE
    );
    stats.examined += copies.length;
    console.log(`Examining ${copies.length} ${resourceType} working copies`);

    for (let index = 0; index < copies.length; index += BACKFILL_PATCH_CONCURRENCY) {
      const batch = copies.slice(index, index + BACKFILL_PATCH_CONCURRENCY);
      await Promise.all(
        batch.map(async (copy) => {
          const sourceId = indexableSourceId(copy);
          if (!copy.id || !sourceId) {
            stats.skippedWithoutSource++;
            return;
          }
          if (!planSourceIdentifiers(copy, sourceId)) {
            stats.alreadyIndexed++;
            return;
          }
          if (!dryRun) {
            try {
              await syncSourceIdentifier(oystehr, copy, sourceId);
            } catch (error) {
              stats.failed++;
              console.error(`Failed to index the source of ${resourceType}/${copy.id}`, error);
              return;
            }
          }
          stats.changed++;
          console.log(`${resourceType}/${copy.id} ${dryRun ? 'would be' : 'was'} indexed by source ${sourceId}`);
        })
      );
    }
  }

  return stats;
}

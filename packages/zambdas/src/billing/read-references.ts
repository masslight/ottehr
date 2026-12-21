import Oystehr from '@oystehr/sdk';
import { FhirResource } from 'fhir/r4b';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { mapWithConcurrency } from 'utils/lib/utils/concurrency';

const REFERENCE_READ_CHUNK_SIZE = 100;
const REFERENCE_READ_CONCURRENCY = 4;

export async function readReferencedResources<T extends FhirResource>(
  oystehr: Oystehr,
  references: Iterable<string>,
  { types, elementsOf }: { types?: T['resourceType'][]; elementsOf: (type: T['resourceType']) => string[] }
): Promise<Map<string, T>> {
  const idsByType = new Map<T['resourceType'], Set<string>>();
  for (const reference of references) {
    const [type, id, ...rest] = reference.split('/') as [T['resourceType'], string | undefined, ...string[]];
    if (!type || !id || rest.length > 0 || (types && !types.includes(type))) continue;
    idsByType.set(type, (idsByType.get(type) ?? new Set()).add(id));
  }

  const chunks: { type: T['resourceType']; ids: string[] }[] = [];
  idsByType.forEach((ids, type) => {
    const list = [...ids];
    for (let start = 0; start < list.length; start += REFERENCE_READ_CHUNK_SIZE) {
      chunks.push({ type, ids: list.slice(start, start + REFERENCE_READ_CHUNK_SIZE) });
    }
  });
  const resources = (
    await mapWithConcurrency(chunks, REFERENCE_READ_CONCURRENCY, ({ type, ids }) =>
      getAllFhirSearchPages<T>(
        {
          resourceType: type,
          params: [
            { name: '_id', value: ids.join(',') },
            { name: '_elements', value: [...new Set(['id', ...elementsOf(type)])].join(',') },
          ],
        },
        oystehr,
        ids.length
      )
    )
  ).flat();
  return new Map(resources.map((resource) => [`${resource.resourceType}/${resource.id}`, resource]));
}

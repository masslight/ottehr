import Oystehr from '@oystehr/sdk';
import { Coverage, HumanName, Patient, RelatedPerson } from 'fhir/r4b';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { mapWithConcurrency } from 'utils/lib/utils/concurrency';
import { fhirName } from './shared';

const SUBSCRIBER_READ_CHUNK_SIZE = 100;
const SUBSCRIBER_READ_CONCURRENCY = 4;

// The Coverage elements resolveCoverageSubscribers reads (the subscriber may be contained).
export const COVERAGE_SUBSCRIBER_ELEMENTS = ['subscriber', 'contained'];

// A coverage's subscriber (the responsible party): their name as the claims list shows it, and the
// words of their names, which the Responsible Party filter matches.
export interface CoverageSubscriber {
  displayName: string;
  nameWords: string[];
}

const nameWordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

const humanNameWords = (names: HumanName[] | undefined): string[] =>
  (names ?? []).flatMap((name) =>
    [...(name.given ?? []), name.family ?? '', name.text ?? ''].flatMap((part) => nameWordsOf(part))
  );

type SubscriberPerson = Pick<Patient | RelatedPerson, 'name'>;
const toSubscriber = (person: SubscriberPerson): CoverageSubscriber => ({
  displayName: fhirName(person),
  nameWords: humanNameWords(person.name),
});

// Whether the subscriber answers to a name, case ignored: every word of it starts a word of one of the
// subscriber's names ("jon al" matches "Alex Jones"). Never by id: each claim's coverage points at its
// own working copy of the subscriber, so a picked person's id is on no claim, or on just one.
export function subscriberMatches(subscriber: CoverageSubscriber | undefined, name: string): boolean {
  if (!subscriber) return false;
  const typed = nameWordsOf(name);
  return typed.length > 0 && typed.every((word) => subscriber.nameWords.some((name) => name.startsWith(word)));
}

/**
 * The subscriber of each coverage (which must carry subscriber and contained): the patient themself
 * or a RelatedPerson, read for their names, or one contained in the coverage. A coverage whose
 * subscriber can't be read is left out. Patients the caller already holds (with their names) aren't
 * read again.
 */
export async function resolveCoverageSubscribers(
  oystehr: Oystehr,
  coverages: Coverage[],
  knownPatients: Patient[] = []
): Promise<Map<Coverage, CoverageSubscriber>> {
  const subscriberByReference = new Map<string, CoverageSubscriber>(
    knownPatients.map((patient) => [`Patient/${patient.id}`, toSubscriber(patient)])
  );

  const idsByType = new Map<'Patient' | 'RelatedPerson', Set<string>>();
  coverages.forEach((coverage) => {
    const reference = coverage.subscriber?.reference ?? '';
    if (subscriberByReference.has(reference)) return;
    const [type, id, ...rest] = reference.split('/');
    if ((type === 'Patient' || type === 'RelatedPerson') && id && rest.length === 0) {
      idsByType.set(type, (idsByType.get(type) ?? new Set()).add(id));
    }
  });

  const chunks: { type: 'Patient' | 'RelatedPerson'; ids: string[] }[] = [];
  idsByType.forEach((ids, type) => {
    const list = [...ids];
    for (let start = 0; start < list.length; start += SUBSCRIBER_READ_CHUNK_SIZE) {
      chunks.push({ type, ids: list.slice(start, start + SUBSCRIBER_READ_CHUNK_SIZE) });
    }
  });
  const people = (
    await mapWithConcurrency(chunks, SUBSCRIBER_READ_CONCURRENCY, ({ type, ids }) =>
      getAllFhirSearchPages<Patient | RelatedPerson>(
        {
          resourceType: type,
          params: [
            { name: '_id', value: ids.join(',') },
            { name: '_elements', value: 'id,name' },
          ],
        },
        oystehr,
        ids.length
      )
    )
  ).flat();
  people.forEach((person) => subscriberByReference.set(`${person.resourceType}/${person.id}`, toSubscriber(person)));

  const subscribers = new Map<Coverage, CoverageSubscriber>();
  coverages.forEach((coverage) => {
    const reference = coverage.subscriber?.reference;
    if (!reference) return;
    if (reference.startsWith('#')) {
      const contained = coverage.contained?.find((resource) => resource.id === reference.slice(1));
      if (contained?.resourceType === 'Patient' || contained?.resourceType === 'RelatedPerson') {
        subscribers.set(coverage, toSubscriber(contained));
      }
      return;
    }
    const subscriber = subscriberByReference.get(reference);
    if (subscriber) subscribers.set(coverage, subscriber);
  });
  return subscribers;
}

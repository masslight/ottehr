import Oystehr from '@oystehr/sdk';
import { Coverage, Patient, RelatedPerson } from 'fhir/r4b';
import { humanNameWords, personNameMatcher } from './name-match';
import { readReferencedResources } from './read-references';
import { fhirName } from './shared';

export const COVERAGE_SUBSCRIBER_ELEMENTS = ['subscriber', 'contained'];

export interface CoverageSubscriber {
  displayName: string;
  nameWords: string[];
}

type SubscriberPerson = Pick<Patient | RelatedPerson, 'name'>;
const toSubscriber = (person: SubscriberPerson): CoverageSubscriber => ({
  displayName: fhirName(person),
  nameWords: humanNameWords(person.name),
});

export function subscriberMatches(subscriber: CoverageSubscriber | undefined, name: string): boolean {
  return !!subscriber && personNameMatcher(subscriber.nameWords)(name);
}

export async function resolveCoverageSubscribers(
  oystehr: Oystehr,
  coverages: Coverage[],
  knownPatients: Patient[] = []
): Promise<Map<Coverage, CoverageSubscriber>> {
  const subscriberByReference = new Map<string, CoverageSubscriber>(
    knownPatients.map((patient) => [`Patient/${patient.id}`, toSubscriber(patient)])
  );

  const unread = coverages.flatMap((coverage) => {
    const reference = coverage.subscriber?.reference;
    return reference && !subscriberByReference.has(reference) ? [reference] : [];
  });
  const people = await readReferencedResources<Patient | RelatedPerson>(oystehr, new Set(unread), {
    types: ['Patient', 'RelatedPerson'],
    elementsOf: () => ['name'],
  });
  people.forEach((person, reference) => subscriberByReference.set(reference, toSubscriber(person)));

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

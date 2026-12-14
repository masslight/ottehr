import Oystehr from '@oystehr/sdk';
import { Organization } from 'fhir/r4b';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { EncounterBillingSummary } from 'utils/lib/types/api/encounter-billing-summaries.types';
import { findRef, resolvePayersByRef } from '../shared';

// Payer names by encounter id, from the payers the EHR summarized for each visit: insurers are named
// as RCM or the billing app's custom insurance organizations know them, falling back to the EHR's
// name; the employer is the billing app's own non-insurance organization.
export async function getClaimTaskPayerNames(
  billing: Oystehr,
  encounters: Record<string, EncounterBillingSummary>,
  payerCache = new Map<string, Organization>()
): Promise<Map<string, string[]>> {
  const summaries = Object.entries(encounters);
  const payerRefs = summaries.flatMap(([, summary]) => summary.insurancePayers.map((payer) => payer.reference));
  const nioIds = [
    ...new Set(summaries.flatMap(([, summary]) => getIdFromReference(summary.employer?.reference) || [])),
  ];
  const [resolvedPayers, nonInsurancePayers] = await Promise.all([
    resolvePayersByRef(
      billing,
      payerRefs.filter((ref) => !payerCache.has(ref))
    ),
    nioIds.length
      ? getAllFhirSearchPages<Organization>(
          { resourceType: 'Organization', params: [{ name: '_id', value: nioIds.join(',') }] },
          billing
        )
      : [],
  ]);
  resolvedPayers.forEach((payer, ref) => payerCache.set(ref, payer));
  return new Map(
    summaries.map(([encounterId, { insurancePayers, employer }]) => {
      const names = insurancePayers.flatMap((payer) => payerCache.get(payer.reference)?.name || payer.name || []);
      const employerName = findRef<Organization>(nonInsurancePayers, employer?.reference)?.name || employer?.name;
      if (employerName) names.push(employerName);
      return [encounterId, [...new Set(names)]];
    })
  );
}

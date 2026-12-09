import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Account, Appointment, Coverage, Encounter, Organization, Patient } from 'fhir/r4b';
import { chunkThings } from 'utils/lib/fhir/chat';
import { ACCOUNT_TYPE_CODE_SYSTEM, SERVICE_CATEGORY_SYSTEM } from 'utils/lib/fhir/constants';
import { buildAppointmentStartMap, getEncounterDateTime } from 'utils/lib/fhir/encounter';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getCoding } from 'utils/lib/fhir/helpers';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { extractPayerIdFromUrl } from 'utils/lib/helpers/helpers';
import {
  EncounterBillingSummary,
  GetEncounterBillingSummariesInputSchema,
  GetEncounterBillingSummariesResponse,
} from 'utils/lib/types/api/encounter-billing-summaries.types';
import {
  fhirName,
  findOccupationalMedicineAccount,
  findRef,
  getNonInsurancePayerReference,
  isEmployerBilledVisit,
  selectClaimCoverages,
} from '../../billing/shared';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { validateWithSchema } from '../../shared/validation';

const ZAMBDA_NAME = 'get-encounter-billing-summaries';

let m2mToken: string;

// The EHR's door to what a billing listing shows about a visit, for callers that cannot read
// clinical FHIR: the billing claim task queue invokes it over the wire to date each visit, name its
// patient and name the payers a claim for it would bill.
export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { encounterIds, patientIds, secrets } = validateWithSchema(GetEncounterBillingSummariesInputSchema, input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  const response = await performEffect(oystehr, encounterIds, patientIds);
  // Not lambdaResponse, which logs the body: these summaries carry patient names and visit dates.
  console.log(
    `Summarized ${Object.keys(response.encounters).length} encounters, named ${
      Object.keys(response.patientNames).length
    } patients`
  );
  return { statusCode: 200, body: JSON.stringify(response) };
});

export const performEffect = async (
  oystehr: Oystehr,
  encounterIds: string[],
  patientIds: string[]
): Promise<GetEncounterBillingSummariesResponse> => {
  const [encounters, patientNames] = await Promise.all([
    summarizeEncounters(oystehr, [...new Set(encounterIds)]),
    getPatientNames(oystehr, [...new Set(patientIds)]),
  ]);
  return { encounters, patientNames };
};

async function getPatientNames(oystehr: Oystehr, patientIds: string[]): Promise<Record<string, string>> {
  if (!patientIds.length) return {};
  const patients = (
    await oystehr.fhir.search<Patient>({
      resourceType: 'Patient',
      params: [
        { name: '_id', value: patientIds.join(',') },
        { name: '_count', value: String(patientIds.length) },
      ],
    })
  ).unbundle();
  return Object.fromEntries(
    patients.flatMap((patient) => (patient.id && fhirName(patient) ? [[patient.id, fhirName(patient)]] : []))
  );
}

async function summarizeEncounters(
  oystehr: Oystehr,
  encounterIds: string[]
): Promise<Record<string, EncounterBillingSummary>> {
  if (!encounterIds.length) return {};
  const resources = (
    await oystehr.fhir.search<Encounter | Appointment | Account>({
      resourceType: 'Encounter',
      params: [
        { name: '_id', value: encounterIds.join(',') },
        { name: '_include', value: 'Encounter:appointment' },
        { name: '_include', value: 'Encounter:account' },
        { name: '_count', value: String(encounterIds.length) },
      ],
    })
  ).unbundle();
  const appointmentStarts = buildAppointmentStartMap(resources);
  const visits = resources
    .filter((r): r is Encounter => r.resourceType === 'Encounter' && !!r.id)
    .map((encounter) => {
      const appointment = findRef<Appointment>(resources, encounter.appointment?.[0]?.reference);
      const service = getCoding(appointment?.serviceCategory, SERVICE_CATEGORY_SYSTEM)?.code;
      const accounts = (encounter.account ?? []).flatMap((ref) => findRef<Account>(resources, ref.reference) ?? []);
      const employerAccount = findOccupationalMedicineAccount(accounts);
      return {
        encounter,
        service,
        accounts,
        employer: getNonInsurancePayerReference(encounter, employerAccount),
        needsEmployerAccount: !employerAccount && isEmployerBilledVisit(service, encounter),
      };
    });

  // Occupational medicine accounts are not always linked directly to the encounter.
  const patientRefs = [
    ...new Set(visits.flatMap((v) => (v.needsEmployerAccount ? v.encounter.subject?.reference || [] : []))),
  ];
  const employerAccounts = patientRefs.length
    ? await getAllFhirSearchPages<Account>(
        {
          resourceType: 'Account',
          params: [
            { name: 'patient', value: patientRefs.join(',') },
            { name: 'status', value: 'active' },
            { name: 'type', value: `${ACCOUNT_TYPE_CODE_SYSTEM}|OCCUPATIONALMEDICINEACCT` },
          ],
        },
        oystehr
      )
    : [];
  for (const visit of visits) {
    if (visit.needsEmployerAccount) {
      const account = employerAccounts.find(
        (a) => a.subject?.some((s) => s.reference === visit.encounter.subject?.reference)
      );
      visit.employer = getNonInsurancePayerReference(visit.encounter, account);
    }
  }

  const coverageIds = [
    ...new Set(
      visits
        .flatMap((v) => v.accounts.flatMap((a) => a.coverage ?? []))
        .flatMap((c) => getIdFromReference(c.coverage.reference) || [])
    ),
  ];
  const coverageResources: (Coverage | Organization)[] = [];
  for (const ids of chunkThings(coverageIds, 100)) {
    coverageResources.push(
      ...(await getAllFhirSearchPages<Coverage | Organization>(
        {
          resourceType: 'Coverage',
          params: [
            { name: '_id', value: ids.join(',') },
            { name: '_include', value: 'Coverage:payor' },
          ],
        },
        oystehr
      ))
    );
  }
  const coverages = coverageResources.filter(
    (r): r is Coverage =>
      r.resourceType === 'Coverage' &&
      !!r.payor?.[0]?.reference &&
      extractPayerIdFromUrl(r.payor[0].reference) !== '00000'
  );
  const organizations = coverageResources.filter((r): r is Organization => r.resourceType === 'Organization');

  return Object.fromEntries(
    visits.map(({ encounter, service, accounts, employer }) => {
      const selected = selectClaimCoverages(service, accounts, coverages, (c) => `Coverage/${c.id}`);
      const summary: EncounterBillingSummary = {
        date: getEncounterDateTime(encounter, appointmentStarts),
        appointmentId: getIdFromReference(encounter.appointment?.[0]?.reference),
        insurancePayers: selected.map((coverage) => {
          const payor = coverage.payor[0];
          const name = findRef<Organization>(organizations, payor.reference)?.name || payor.display;
          return { reference: payor.reference!, ...(name ? { name } : {}) };
        }),
        ...(employer?.reference
          ? { employer: { reference: employer.reference, ...(employer.display ? { name: employer.display } : {}) } }
          : {}),
      };
      return [encounter.id!, summary];
    })
  );
}

import Oystehr from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { CandidApi, CandidApiClient } from 'candidhealth';
import {
  Appointment,
  Coverage,
  Encounter,
  Location,
  Organization,
  Patient,
  RelatedPerson,
  Resource,
  Schedule,
  Task,
  TaskInput,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getMemberIdFromCoverage } from 'utils/lib/fhir/helpers';
import { getOrCreateCandidApiClient } from 'utils/lib/helpers/candidApi';
import { findOrgMatchingReference, getPayerId } from 'utils/lib/helpers/helpers';
import { getSecret, Secrets, SecretsKeys } from 'utils/lib/secrets';
import { StatementDetails } from 'utils/lib/statements/generate-statement';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { formatCurrencyFromCents } from 'utils/lib/utils/convert';
import { formatDateToMDYWithTime } from 'utils/lib/utils/date';
import { createBillingClient, createEraReadClient } from '../../billing/shared';
import { getAccountAndCoverageResourcesForPatient } from '../../ehr/shared/harvest';
import { getDefaultBillingProviderResource } from '../../patient/get-eligibility/validation';
import { getCandidEncounterIdFromEncounter, shouldUseOttehrBillingForPatientBalances } from '../candid';
import { resolveTimezone } from '../helpers';
import { getBillingStatementLines, StatementLineDetails } from './get-billing-statement-lines';
import { getLogoBase64 } from './get-logo-base64';
import { getProcedureCodeTitle } from './get-procedure-code-title';

export type StatementType = 'standard' | 'past-due' | 'final-notice';

interface StatementResources {
  appointment: Appointment;
  encounter: Encounter;
  patient: Patient;
  location: Location | undefined;
  schedule: Schedule | undefined;
}

interface StatementInsuranceDetails {
  payerName: string;
  memberId: string;
}

interface StatementBillerDetails {
  name: string;
  addressLine1: string;
  addressLine2: string | undefined;
  city: string;
  provinceOrState: string;
  postalOrZip: string;
  countryCode: string | 'US';
  website: string;
  email: string;
}

export type StatementAmountsSource =
  | {
      source: 'candid';
      candidApiClient: CandidApiClient;
    }
  | {
      source: 'ottehr-billing';
      billingOystehr: Oystehr;
      eraReadOystehr: Oystehr;
    };

interface GetStatementDetailsInput {
  encounterId: string;
  statementType: StatementType;
  secrets: Secrets;
  oystehr: Oystehr;
  amountsSource: StatementAmountsSource;
}

export async function resolveStatementAmountsSource(input: {
  secrets: Secrets;
  oystehr: Oystehr;
  m2mToken: string;
  // An invoice the billing app sent is always for a billing claim, whatever PATIENT_BALANCE_SOURCE says.
  billingAppInvoice?: boolean;
}): Promise<StatementAmountsSource> {
  const { secrets, oystehr, m2mToken, billingAppInvoice } = input;

  if (billingAppInvoice || shouldUseOttehrBillingForPatientBalances(secrets)) {
    return {
      source: 'ottehr-billing',
      billingOystehr: createBillingClient(m2mToken, secrets),
      eraReadOystehr: createEraReadClient(m2mToken, secrets),
    };
  }

  return {
    source: 'candid',
    candidApiClient: await getOrCreateCandidApiClient(oystehr, secrets),
  };
}

const BILLING_APP_INVOICE_CODING = {
  system: 'https://fhir.ottehr.com/CodeSystem/generate-statement-task-input',
  code: 'billing-app',
};

// Marks a generate statement task the billing app asked for, so the PDF uses billing claim amounts too.
export const BILLING_APP_INVOICE_STATEMENT_INPUT: TaskInput = {
  type: { coding: [BILLING_APP_INVOICE_CODING] },
  valueBoolean: true,
};

export const isBillingAppInvoiceStatement = (task: Task): boolean =>
  task.input?.some(
    (input) =>
      input.valueBoolean === true &&
      input.type.coding?.some(
        (coding) =>
          coding.system === BILLING_APP_INVOICE_CODING.system && coding.code === BILLING_APP_INVOICE_CODING.code
      )
  ) ?? false;

const UNKNOWN_BILLER_VALUE = 'unknown';

const getResources = async (encounterId: string, oystehr: Oystehr): Promise<StatementResources> => {
  const items: Array<Appointment | Encounter | Patient | Location | Schedule> = (
    await oystehr.fhir.search<Appointment | Encounter | Patient | Location | Schedule>({
      resourceType: 'Encounter',
      params: [
        {
          name: '_id',
          value: encounterId,
        },
        {
          name: '_include',
          value: 'Encounter:appointment',
        },
        {
          name: '_include',
          value: 'Encounter:subject',
        },
        {
          name: '_include:iterate',
          value: 'Appointment:location',
        },
        {
          name: '_revinclude:iterate',
          value: 'Schedule:actor:Location',
        },
      ],
    })
  ).unbundle();

  const appointment = items.find((item: Resource) => item.resourceType === 'Appointment') as Appointment | undefined;
  if (!appointment) throw new Error('Appointment not found');

  const encounter = items.find((item: Resource) => item.resourceType === 'Encounter') as Encounter | undefined;
  if (!encounter) throw new Error('Encounter not found');

  const patient = items.find((item: Resource) => item.resourceType === 'Patient') as Patient | undefined;
  if (!patient) throw new Error('Patient not found');

  const location = items.find((item: Resource) => item.resourceType === 'Location') as Location | undefined;
  const schedule = location?.id
    ? (items.filter((item: Resource) => item.resourceType === 'Schedule') as Schedule[]).find(
        (s) => s.actor?.some((a) => a.reference === `Location/${location.id}`)
      )
    : undefined;

  return {
    appointment,
    encounter,
    patient,
    location,
    schedule,
  };
};

function getDateOfBirth(birthDate?: string): string {
  if (!birthDate) return '';
  return DateTime.fromISO(birthDate).toFormat('MM/dd/yyyy');
}

function getInsuranceDetails(
  coverages: { primary?: Coverage; secondary?: Coverage },
  insuranceOrgs: Organization[]
): StatementInsuranceDetails {
  const coverage = coverages.primary ?? coverages.secondary;
  if (!coverage) {
    return {
      payerName: '',
      memberId: '',
    };
  }

  const payorReference = coverage.payor?.[0]?.reference;
  const payerOrgByReference = payorReference ? findOrgMatchingReference(payorReference, insuranceOrgs) : undefined;
  const payerOrgByPayerId = coverage.class?.[0]?.value
    ? insuranceOrgs.find((org) => getPayerId(org) === coverage.class?.[0]?.value)
    : undefined;
  const payerOrg = payerOrgByReference ?? payerOrgByPayerId;

  return {
    payerName: payerOrg?.name ?? '',
    memberId: getMemberIdFromCoverage(coverage) ?? coverage.subscriberId ?? '',
  };
}

function getBillerDetails(billingResource: Organization): StatementBillerDetails {
  const fallback: StatementBillerDetails = {
    name: UNKNOWN_BILLER_VALUE,
    addressLine1: UNKNOWN_BILLER_VALUE,
    addressLine2: undefined,
    city: UNKNOWN_BILLER_VALUE,
    provinceOrState: UNKNOWN_BILLER_VALUE,
    postalOrZip: UNKNOWN_BILLER_VALUE,
    countryCode: 'US',
    website: UNKNOWN_BILLER_VALUE,
    email: UNKNOWN_BILLER_VALUE,
  };

  const billingAddress = [billingResource.address]
    .flatMap((address) => address ?? [])
    .find((address) => address.type === 'postal' && address.use === 'work');
  const fallbackAddress = [billingResource.address].flatMap((address) => address ?? [])[0];
  const address = billingAddress ?? fallbackAddress;

  const website = billingResource.telecom?.find((contact) => contact.system === 'url')?.value;
  const email = billingResource.telecom?.find((contact) => contact.system === 'email')?.value;

  return {
    name: getBillerName(billingResource) ?? fallback.name,
    addressLine1: address?.line?.[0] ?? fallback.addressLine1,
    addressLine2: address?.line?.[1] ?? fallback.addressLine2,
    city: address?.city ?? fallback.city,
    provinceOrState: address?.state ?? fallback.provinceOrState,
    postalOrZip: address?.postalCode ?? fallback.postalOrZip,
    countryCode: address?.country ?? fallback.countryCode,
    website: website ?? fallback.website,
    email: email ?? fallback.email,
  };
}

function getBillerName(billingResource: Organization): string {
  return billingResource.name ?? UNKNOWN_BILLER_VALUE;
}

async function getCandidStatementLines(
  encounter: Encounter,
  candid: CandidApiClient,
  oystehr: Oystehr
): Promise<StatementLineDetails> {
  const encounterId = encounter.id;
  if (!encounterId) {
    throw new Error('Encounter id is missing');
  }

  const candidEncounterId = getCandidEncounterIdFromEncounter(encounter);
  if (!candidEncounterId) {
    throw new Error(`Candid encounter id is missing for "Encounter/${encounterId}"`);
  }

  const candidEncounterResponse = await candid.encounters.v4.get(CandidApi.EncounterId(candidEncounterId));

  const candidClaimId =
    candidEncounterResponse && candidEncounterResponse.ok
      ? candidEncounterResponse.body?.claims?.[0]?.claimId
      : undefined;

  if (!candidClaimId) {
    throw new Error(`Candid encounter "${candidEncounterId}" has no claim`);
  }

  const candidClaimResponse = await candid.patientAr.v1.itemize(CandidApi.ClaimId(candidClaimId));
  const itemizationResponse = candidClaimResponse && candidClaimResponse.ok ? candidClaimResponse.body : undefined;

  if (!itemizationResponse) {
    throw new Error('Failed to get itemization response');
  }

  const serviceLines = await Promise.all(
    itemizationResponse.serviceLineItemization.map(async (serviceLine) => {
      const chargeAfterAdjustments =
        serviceLine.chargeAmountCents - serviceLine.insuranceAdjustments.totalAdjustmentCents;
      const insurancePaid = serviceLine.insurancePayments.totalPaymentCents;
      const patientPaid = serviceLine.patientPayments.totalPaymentCents;
      const patientOwes = serviceLine.patientBalanceCents;

      return {
        cpt: serviceLine.procedureCode,
        description: await getProcedureCodeTitle({
          code: serviceLine.procedureCode,
          oystehr,
        }),
        charged: formatCurrencyFromCents(chargeAfterAdjustments),
        insurancePaid: formatCurrencyFromCents(insurancePaid),
        patientPaid: formatCurrencyFromCents(patientPaid),
        writeOffs: formatCurrencyFromCents(0),
        patientOwes: formatCurrencyFromCents(patientOwes),
      };
    })
  );

  const totalsCents = itemizationResponse.serviceLineItemization.reduce(
    (acc, serviceLine) => {
      const chargeAfterAdjustments =
        serviceLine.chargeAmountCents - serviceLine.insuranceAdjustments.totalAdjustmentCents;
      acc.charged += chargeAfterAdjustments;
      acc.insurancePaid += serviceLine.insurancePayments.totalPaymentCents;
      acc.patientPaid += serviceLine.patientPayments.totalPaymentCents;
      acc.balanceDue += serviceLine.patientBalanceCents;
      acc.deductible += serviceLine.deductibleCents ?? 0;
      return acc;
    },
    {
      charged: 0,
      insurancePaid: 0,
      patientPaid: 0,
      balanceDue: 0,
      deductible: 0,
    }
  );

  return {
    serviceLines,
    totals: {
      charged: formatCurrencyFromCents(totalsCents.charged),
      insurancePaid: formatCurrencyFromCents(totalsCents.insurancePaid),
      patientPaid: formatCurrencyFromCents(totalsCents.patientPaid),
      writeOffs: formatCurrencyFromCents(0),
      deductible: formatCurrencyFromCents(totalsCents.deductible),
      balanceDue: formatCurrencyFromCents(totalsCents.balanceDue),
    },
  };
}

function createStatementDetails(
  input: GetStatementDetailsInput,
  resources: StatementResources,
  guarantorResource: RelatedPerson | Patient,
  insuranceDetails: StatementInsuranceDetails,
  billerDetails: StatementBillerDetails,
  serviceLines: StatementDetails['service'],
  totals: StatementDetails['totals'],
  paymentUrl: string
): StatementDetails {
  const { statementType } = input;
  const pastDue = statementType === 'past-due' || statementType === 'final-notice';
  const finalNotice = statementType === 'final-notice';
  const logoBase64 = getLogoBase64();
  const { patient, location, schedule, appointment } = resources;
  const statementNumber = appointment.id ?? 'unknown';
  const patientName = patient.name?.[0];
  const guarantorName = guarantorResource.name?.[0];
  const guarantorAddress = guarantorResource.address?.[0];
  const timezone = resolveTimezone(schedule, location);
  const { date: visitDate = '', time: visitTime = '' } = formatDateToMDYWithTime(appointment?.start, timezone) ?? {
    date: '',
    time: '',
  };

  const today = DateTime.now();
  const patientFirstName = patientName?.given?.[0] ?? '';
  const patientLastName = patientName?.family ?? '';

  return {
    respParty: {
      firstName: guarantorName?.given?.[0] ?? '',
      lastName: guarantorName?.family ?? '',
      addressLine1: guarantorAddress?.line?.[0] ?? '',
      addressLine2: guarantorAddress?.line?.[1] ?? '',
      city: guarantorAddress?.city ?? '',
      provinceOrState: guarantorAddress?.state ?? '',
      postalOrZip: guarantorAddress?.postalCode ?? '',
      countryCode: guarantorAddress?.country ?? 'US',
    },
    pastDue,
    finalNotice,
    statement: {
      number: statementNumber,
      issueDate: today.toFormat('MMMM d, yyyy'),
      dueDate: today.plus({ days: 30 }).toFormat('MMMM d, yyyy'),
    },
    patient: {
      firstName: patientFirstName,
      lastName: patientLastName,
      dob: getDateOfBirth(patient.birthDate),
    },
    insurance: {
      payerName: insuranceDetails.payerName,
      memberId: insuranceDetails.memberId,
    },
    visit: {
      date: visitDate,
      time: visitTime,
    },
    facility: {
      name: location?.name ?? '',
    },
    service: serviceLines,
    totals,
    payment: {
      url: paymentUrl,
    },
    biller: {
      name: billerDetails.name,
      addressLine1: billerDetails.addressLine1,
      addressLine2: billerDetails.addressLine2,
      city: billerDetails.city,
      provinceOrState: billerDetails.provinceOrState,
      postalOrZip: billerDetails.postalOrZip,
      countryCode: billerDetails.countryCode,
      website: billerDetails.website,
      email: billerDetails.email,
      logoBase64,
    },
  };
}

export async function getStatementDetails(input: GetStatementDetailsInput): Promise<StatementDetails> {
  const { encounterId, secrets, oystehr, amountsSource } = input;
  const resources = await getResources(encounterId, oystehr);
  const [accountResult, statementLinesResult, billerDetailsResult] = await Promise.allSettled([
    getAccountAndCoverageResourcesForPatient(resources.patient.id ?? '', oystehr),
    amountsSource.source === 'candid'
      ? getCandidStatementLines(resources.encounter, amountsSource.candidApiClient, oystehr)
      : getBillingStatementLines({
          encounterId,
          billingOystehr: amountsSource.billingOystehr,
          eraReadOystehr: amountsSource.eraReadOystehr,
          clinicalOystehr: oystehr,
        }),
    (async (): Promise<StatementBillerDetails> => {
      try {
        const defaultBillingResource = await getDefaultBillingProviderResource(secrets, oystehr);
        if (defaultBillingResource.resourceType !== 'Organization') {
          throw new Error(
            `DEFAULT_BILLING_RESOURCE must reference an Organization for statements. Received ${defaultBillingResource.resourceType}.`
          );
        }

        return getBillerDetails(defaultBillingResource);
      } catch (error: unknown) {
        captureException(error);
        console.error(
          'Failed to resolve default billing resource for statement details; using unknown biller fields',
          error
        );
        return {
          name: UNKNOWN_BILLER_VALUE,
          addressLine1: UNKNOWN_BILLER_VALUE,
          addressLine2: UNKNOWN_BILLER_VALUE,
          city: UNKNOWN_BILLER_VALUE,
          provinceOrState: UNKNOWN_BILLER_VALUE,
          postalOrZip: UNKNOWN_BILLER_VALUE,
          countryCode: 'US',
          website: UNKNOWN_BILLER_VALUE,
          email: UNKNOWN_BILLER_VALUE,
        };
      }
    })(),
  ]);
  const { guarantorResource, coverages, insuranceOrgs } = settledValueOrThrow(accountResult);
  if (!guarantorResource) {
    throw new Error(`Guarantor resource not found for Patient/${resources.patient.id}`);
  }
  const { serviceLines, totals } = settledValueOrThrow(statementLinesResult);
  const billerDetails = settledValueOrThrow(billerDetailsResult);

  const insuranceDetails = getInsuranceDetails(coverages, insuranceOrgs);
  const paymentUrl = getSecret(SecretsKeys.PATIENT_LOGIN_REDIRECT_URL, secrets);

  return createStatementDetails(
    input,
    resources,
    guarantorResource,
    insuranceDetails,
    billerDetails,
    serviceLines,
    totals,
    paymentUrl
  );
}

import Oystehr, {
  BatchInputDeleteRequest,
  BatchInputPatchRequest,
  BatchInputPostRequest,
  BatchInputPutRequest,
} from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import {
  Account,
  AccountCoverage,
  Appointment,
  Basic,
  Claim,
  ClaimDiagnosis,
  ClaimItem,
  CodeableConcept,
  Coding,
  Condition,
  Coverage,
  CoverageEligibilityRequest,
  CoverageEligibilityResponse,
  Encounter,
  Extension,
  Identifier,
  Location,
  MedicationAdministration,
  Organization,
  Patient,
  Period,
  Person,
  Practitioner,
  Procedure,
  Provenance,
  ProvenanceAgent,
  Reference,
  RelatedPerson,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { isAppointmentOccupationalMedicine } from 'utils/lib/fhir/appointments';
import {
  claimNonInsurancePayerExtension,
  claimNonInsurancePayerTag,
  getCptBillableUnitsFromCoding,
  getDefaultClaimSubmissionExtensions,
  setCoveragePlanType,
} from 'utils/lib/fhir/billing';
import { FHIR_IDENTIFIER_NPI, SERVICE_CATEGORY_SYSTEM } from 'utils/lib/fhir/constants';
import { getPaymentVariantFromEncounter, PaymentVariant } from 'utils/lib/fhir/encounter';
import { codeableConcept, getCoding, getExtensionValue } from 'utils/lib/fhir/helpers';
import {
  getDosageFromMA,
  getMedicationCptEntryFromMA,
  getMedicationFromMA,
  getNdcCodeFromMedication,
  isInHouseMedicationOrder,
  MedicationUnitOptions,
} from 'utils/lib/fhir/medication-administration';
import { getNPIIdentifier, getPatientFriendlyId } from 'utils/lib/fhir/patient';
import { getAttendingPractitionerId } from 'utils/lib/fhir/practitioners';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { ottehrIdentifierSystem } from 'utils/lib/fhir/systemUrls';
import {
  extractCustomInsuranceOrgIdFromReferenceUrl,
  getCandidPlanTypeCodeFromCoverage,
  getPayerId,
} from 'utils/lib/helpers/helpers';
import { InternalError } from 'utils/lib/helpers/oystehrApi';
import {
  CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY,
  CODE_SYSTEM_CMS_PLACE_OF_SERVICE,
  CODE_SYSTEM_CPT_MODIFIER,
  CODE_SYSTEM_HL7_HCPCS,
  CODE_SYSTEM_ICD_10,
  CODE_SYSTEM_OYSTEHR_CLAIM_DATE_TYPE,
  CODE_SYSTEM_OYSTEHR_CLAIM_PROCEDURE_MODIFIER,
  CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE,
  CODE_SYSTEM_PROCESS_PRIORITY,
  CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM,
  EXTENSION_CLAIM_AUTO_ACCIDENT,
  EXTENSION_CLAIM_AUTO_ACCIDENT_STATE,
  EXTENSION_CLAIM_EMPLOYMENT_ACCIDENT,
  EXTENSION_CLAIM_OTHER_ACCIDENT,
  EXTENSION_URL_CPT_MODIFIER,
} from 'utils/lib/helpers/rcm/constants';
import { getSecret, Secrets, SecretsKeys } from 'utils/lib/secrets';
import { AccidentDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { TIMEZONES } from 'utils/lib/types/constants';
import {
  DrugUnitCode,
  NDC_REGEX,
  ndcToDigits,
  normalizeNdcTo11Digits,
} from 'utils/lib/types/data/billing/billing.constants';
import { CreateBillingClaimFromEncounterInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import {
  AR_STAGE,
  claimStatusValuesToTags,
  withArStageInitialization,
} from 'utils/lib/types/data/billing/claim-status';
import { FHIR_RESOURCE_NOT_FOUND, INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { getTimezone } from 'utils/lib/utils/scheduleUtils';
import { isValidUUID } from 'utils/lib/validation/helper';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { chartDataResourceHasMetaTagByCode, makeAccidentDTOFromFhirResources } from '../../shared/chart-data';
import { sendErrors } from '../../shared/errors';
import { assertDefined, createClinicalOystehrClient } from '../../shared/helpers';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { reconcilePaymentNoticesForClaim } from '../payments';
import { claimProvenanceRequest, recordedNow, resolveClaimActor } from '../provenance';
import {
  billingCopyMatches,
  BillingFhirResource,
  buildClaimItemDrugDetail,
  ClaimLineDrug,
  copyBillingPatient,
  copyEligibilityResources,
  copySourceRef,
  createBillingClient,
  CURRENT_STATUS_TAG_SYSTEM,
  deriveClaimBillablePeriodFromEncounter,
  determineRulesEngineForClaim,
  ensureClaimInsurance,
  EXCLUDE_WORKING_COPIES_PARAMS,
  findOccupationalMedicineAccount,
  findRef,
  getClaimTypeCoding,
  getNonInsurancePayerReference,
  isEmployerBilledVisit,
  kickOffRulesEngine,
  PatientEligibility,
  payerDisplay,
  prepareCopy,
  prepareWorkingCopy,
  PROVIDER_ROLE_BILLING,
  PROVIDER_ROLE_RENDERING,
  PROVIDER_ROLE_TAG,
  resourceDisplayName,
  searchPatientsByClinicalIds,
  selectClaimCoverages,
  SOURCE_IDENTIFIER_SYSTEM,
  uuidOrUrnReference,
} from '../shared';

type CreateClaimFromEncounterParams = ValidatedZambdaInput<typeof CreateBillingClaimFromEncounterInputSchema>;

// Local const so that DEPRECATED system doesn't get imported from utils
const CODE_SYSTEM_HCPCS = 'http://www.cms.gov/Medicare/Coding/HCPCSReleaseCodeSets'; // used by Ottehr clinical in-house meds

export type ComplexValidationOutput = { clinicalResources: ClinicalResources; billingResources: BillingResources };

type CoverageRefs = { coverageRef: Reference; payorRef: Reference }[];

interface ClinicalResources {
  encounter: Encounter;
  patient: Patient;
  appointment: Appointment;
  accounts: Account[];
  coverages: Coverage[];
  practitioners: Practitioner[];
  location: Location;
  billingProvider: Organization;
  payors: Organization[];
  diagnoses: Array<Condition>;
  procedures: Array<Procedure>;
  eligibility?: PatientEligibility;
  /** In-house medication administrations the procedures are part of (Procedure.partOf). */
  medicationAdministrations?: MedicationAdministration[];
  accident?: AccidentDTO;
  /** The patient's occ-med Account (owner = the visit's employer); resolved only for employer-billed visits. */
  occupationalMedicineAccount?: Account;
}

interface BillingResources {
  person?: Person;
  mainPatient?: Patient;
  accounts: Account[];
  coverages: Coverage[];
  subscribers: RelatedPerson[];
  eligibility?: PatientEligibility;
  practitioners: Practitioner[];
  renderingProvider?: Practitioner;
  serviceFacility?: Location;
  billingProvider?: Organization;
  billingService?: Basic;
}

interface ClaimResources {
  patientId: string;
  encounter: Encounter;
  appointment: Appointment;
  // Only patient is required, everything else will prompt for data before claim submission in the UI
  /** Ordered list of coverages. First entry is the target of the claim. */
  coverageRefs: CoverageRefs;
  /** The visit's non-insurance payer (billing-side NIO Organization reference), when one applies. */
  nonInsurancePayer?: Reference;
  // The per-claim working copies (their ids are urn:uuid placeholders the transaction resolves), so
  // the claim references the copies and later edits (UI, rules engine) never touch the shared originals.
  serviceFacility?: Location;
  // Only rendering and billing providers handled now
  renderingProvider?: Practitioner;
  billingProvider?: Organization;
  diagnoses?: Array<Condition>;
  procedures?: Array<Procedure>;
  medicationAdministrations?: MedicationAdministration[];
  accident?: AccidentDTO;
}

export type CreateClaimFromEncounterRequests = Array<
  | BatchInputPostRequest<BillingFhirResource | Provenance>
  | BatchInputPatchRequest<BillingFhirResource>
  | BatchInputPutRequest<BillingFhirResource>
  | BatchInputDeleteRequest
>;

let m2mToken: string;

export async function handler(input: ZambdaInput): Promise<APIGatewayProxyResult> {
  const params = validateWithSchema(CreateBillingClaimFromEncounterInputSchema, input);
  const response = await createClaimFromEncounter(params);
  return { statusCode: 200, body: JSON.stringify(response) };
}

export async function createClaimFromEncounter(params: CreateClaimFromEncounterParams): Promise<{ claimId: string }> {
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const billingOystehr = createBillingClient(m2mToken, params.secrets);
  // eslint-disable-next-line ottehr/billing-fhir-client-only -- the claim is built from the clinical encounter and its resources
  const clinicalOystehr = createClinicalOystehrClient(m2mToken, params.secrets);

  const cvo = await complexValidation(clinicalOystehr, billingOystehr, params);
  const agent = await resolveClaimActor('system', billingOystehr, undefined, params.secrets);

  const writeStart = Date.now();
  const { claimId, claim } = await performEffect(billingOystehr, cvo, agent);
  console.log(`create claim from encounter: write took ${Date.now() - writeStart}ms`);
  const engine = determineRulesEngineForClaim(claim);
  if (engine) await kickOffRulesEngine(billingOystehr, engine, claimId, agent.who, params.secrets);
  return { claimId };
}

export async function performEffect(
  billingOystehr: Oystehr,
  cvo: ComplexValidationOutput,
  agent: ProvenanceAgent
): Promise<{ claimId: string; claim: Claim }> {
  const { clinicalResources, billingResources } = cvo;

  const requests: CreateClaimFromEncounterRequests = [];
  const order: string[] = [];

  // Create or update main billing patient from clinical patient
  let mainPatient = billingResources.mainPatient;
  if (!mainPatient) {
    mainPatient = copyBillingPatient({
      patient: clinicalResources.patient,
      clinicalId: clinicalResources.patient.id!,
      clinicalFriendlyId: getPatientFriendlyId(clinicalResources.patient),
    });
    mainPatient.id = 'urn:uuid:main-patient';
    requests.push({ method: 'POST', url: '/Patient', resource: mainPatient, fullUrl: mainPatient.id });
    order.push('patient');
  } else {
    const updatedMainPatient = copyBillingPatient({
      patient: clinicalResources.patient,
      clinicalId: clinicalResources.patient.id!,
      clinicalFriendlyId: getPatientFriendlyId(clinicalResources.patient),
    });
    updatedMainPatient.id = mainPatient.id;
    if (!billingCopyMatches(withoutIdentifier(mainPatient), withoutIdentifier(updatedMainPatient))) {
      mainPatient = updatedMainPatient;
      requests.push({ method: 'PUT', url: `/Patient/${mainPatient.id}`, resource: updatedMainPatient });
      order.push('patient');
    }
  }

  // Create working copy from main patient
  const claimPatient = copyBillingPatient({
    patient: mainPatient,
    workingCopy: true,
    clinicalId: clinicalResources.patient.id!,
    clinicalFriendlyId: getPatientFriendlyId(clinicalResources.patient),
  });

  claimPatient.id = 'urn:uuid:claim-patient';
  requests.push({ method: 'POST', url: '/Patient', resource: claimPatient, fullUrl: claimPatient.id });
  order.push('patient');

  // Sync accounts, coverages, and subscriber between clinical and billing
  const mainPatientCoverages: Coverage[] = [];
  const mainPatientSubscribers: RelatedPerson[] = [];
  const mainPatientAccounts = clinicalResources.accounts.map((a) => {
    const existingBillingAccount = billingResources.accounts.find(
      (bac) => copySourceRef(bac) === uuidOrUrnReference('Account', a.id!).reference
    );
    if (!existingBillingAccount) {
      // No existing billing copy, create new everything
      const [covRequests, covOrder] = copyCoverageAndSubscriberForAccount(
        billingOystehr,
        clinicalResources.coverages,
        a,
        mainPatient.id!,
        clinicalResources.payors
      );
      mainPatientCoverages.push(
        ...covRequests
          .filter((cov): cov is BatchInputPostRequest<Coverage> => cov.method === 'POST' && cov.url === '/Coverage')
          .map((cov) => cov.resource)
      );
      mainPatientSubscribers.push(
        ...covRequests
          .filter(
            (rp): rp is BatchInputPostRequest<RelatedPerson> => rp.method === 'POST' && rp.url === '/RelatedPerson'
          )
          .map((rp) => rp.resource)
      );
      requests.push(...covRequests);
      order.push(...covOrder);
      const accountCopy = copyAccount(a, mainPatient.id!, mainPatientCoverages);
      requests.push({ method: 'POST', url: '/Account', resource: accountCopy });
      order.push('account');
      return accountCopy;
    } else {
      // Update billing copy if changed
      let accountCopy = copyAccount(a, mainPatient.id!, billingResources.coverages);
      accountCopy.id = existingBillingAccount.id;
      if (billingCopyMatches(existingBillingAccount, accountCopy)) {
        const accountCoverages = coveragesForAccount(existingBillingAccount, billingResources.coverages);
        mainPatientCoverages.push(...accountCoverages);
        mainPatientSubscribers.push(...subscribersForCoverages(accountCoverages, billingResources.subscribers));
        return existingBillingAccount;
      }
      // This leaks coverages, but we decided it is safe to do
      const [covRequests, covOrder] = copyCoverageAndSubscriberForAccount(
        billingOystehr,
        clinicalResources.coverages,
        a,
        mainPatient.id!,
        clinicalResources.payors
      );
      mainPatientCoverages.push(
        ...covRequests
          .filter((cov): cov is BatchInputPostRequest<Coverage> => cov.method === 'POST' && cov.url === '/Coverage')
          .map((cov) => cov.resource)
      );
      mainPatientSubscribers.push(
        ...covRequests
          .filter(
            (rp): rp is BatchInputPostRequest<RelatedPerson> => rp.method === 'POST' && rp.url === '/RelatedPerson'
          )
          .map((rp) => rp.resource)
      );
      requests.push(...covRequests);
      order.push(...covOrder);
      accountCopy = copyAccount(a, mainPatient.id!, mainPatientCoverages);
      requests.push({ method: 'PUT', url: `/Account/${existingBillingAccount.id}`, resource: accountCopy });
      order.push('account');
      return accountCopy;
    }
  });

  // Create coverage copies for working copy patient
  const claimCoverages = mainPatientCoverages
    .map((c) => {
      const [covRequests, covOrder] = copyCoverageAndSubscriber(
        billingOystehr,
        c,
        claimPatient.id!,
        clinicalResources.payors,
        c.subscriber?.reference && !c.subscriber.reference.startsWith('#')
          ? mainPatientSubscribers.find((s) => {
              return s.id === c.subscriber?.reference?.replace('RelatedPerson/', '');
            })
          : undefined,
        true
      );
      requests.push(...covRequests);
      order.push(...covOrder);
      return covRequests.find((r): r is BatchInputPostRequest<Coverage> => r.method === 'POST' && r.url === '/Coverage')
        ?.resource;
    })
    .filter((c): c is Coverage => !!c);

  // Create or update billing person that links patients
  if (billingResources.person) {
    requests.push({
      method: 'PATCH',
      url: `/Person/${billingResources.person.id!}`,
      operations: [
        {
          op: 'replace',
          path: '/link',
          value: [...(billingResources.person.link ?? []), { target: uuidOrUrnReference('Patient', claimPatient.id) }],
        },
      ],
      ifMatch: `W/"${billingResources.person.meta?.versionId}"`,
    });
  } else {
    requests.push({
      method: 'POST',
      url: '/Person',
      resource: {
        resourceType: 'Person',
        link: [
          { target: uuidOrUrnReference('Patient', mainPatient.id!) },
          { target: uuidOrUrnReference('Patient', claimPatient.id) },
        ],
        extension: [
          {
            url: SOURCE_IDENTIFIER_SYSTEM,
            valueReference: {
              reference: `Patient/${clinicalResources.patient.id!}`,
            },
          },
        ],
      },
    });
  }
  order.push('person');

  // Create working copy from rendering provider
  let claimRenderingProvider: Practitioner | undefined;
  if (billingResources.renderingProvider) {
    claimRenderingProvider = prepareWorkingCopy<Practitioner>(
      billingResources.renderingProvider,
      billingResources.renderingProvider.id!
    );
    claimRenderingProvider.id = 'urn:uuid:claim-rendering-provider';
    requests.push({
      method: 'POST',
      url: '/Practitioner',
      resource: claimRenderingProvider,
      fullUrl: claimRenderingProvider.id,
    });
    order.push('rendering-provider');
  }

  // Create working copy from billing provider
  let claimBillingProvider: Organization | undefined;
  if (billingResources.billingProvider) {
    claimBillingProvider = prepareWorkingCopy<Organization>(
      billingResources.billingProvider,
      billingResources.billingProvider.id!
    );
    claimBillingProvider.id = 'urn:uuid:claim-billing-provider';
    requests.push({
      method: 'POST',
      url: '/Organization',
      resource: claimBillingProvider,
      fullUrl: claimBillingProvider.id,
    });
    order.push('billing-provider');
  }

  // Create working copy from service facility
  let claimServiceFacility: Location | undefined;
  if (billingResources.serviceFacility) {
    claimServiceFacility = prepareWorkingCopy<Location>(
      billingResources.serviceFacility,
      billingResources.serviceFacility.id!
    );
    claimServiceFacility.id = 'urn:uuid:claim-service-facility';
    requests.push({
      method: 'POST',
      url: '/Location',
      resource: claimServiceFacility,
      fullUrl: claimServiceFacility.id,
    });
    order.push('service-facility');
  }

  const appointmentService = getService(clinicalResources.appointment);
  if (appointmentService && !billingResources.billingService) {
    requests.push({
      method: 'POST',
      url: '/Basic',
      resource: {
        resourceType: 'Basic',
        code: {
          text: appointmentService,
          coding: [{ system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: appointmentService }],
        },
      },
    });
    order.push('billing-service');
  }

  // Create billing app copies of existing eligibility checks
  let requestCopy: CoverageEligibilityRequest | undefined;
  let responseCopy: CoverageEligibilityResponse | undefined;
  if (clinicalResources.eligibility) {
    // No existing eligibility checks
    if (!billingResources.eligibility) {
      const { request, response } = copyEligibilityResources({
        eligibility: clinicalResources.eligibility,
        patient: mainPatient,
        provider: claimBillingProvider,
        billingCoverages: mainPatientCoverages,
      });
      requestCopy = request;
      responseCopy = response;
    } else if (
      // Latest eligibility check in clinical is not the same as billing
      getExtensionValue(billingResources.eligibility?.request, SOURCE_IDENTIFIER_SYSTEM, 'valueReference')
        ?.reference !== `CoverageEligibilityRequest/${clinicalResources.eligibility?.request.id}` &&
      // Latest eligibility check in clinical is newer than billing
      billingResources.eligibility?.request.created &&
      new Date(clinicalResources.eligibility?.request.created).valueOf() >
        new Date(billingResources.eligibility.request.created).valueOf()
    ) {
      const { request, response } = copyEligibilityResources({
        eligibility: clinicalResources.eligibility,
        patient: mainPatient,
        provider: claimBillingProvider,
        billingCoverages: mainPatientCoverages,
      });
      requestCopy = request;
      responseCopy = response;
    }
  }
  if (requestCopy && responseCopy) {
    requests.push(
      {
        method: 'POST',
        url: '/CoverageEligibilityRequest',
        resource: requestCopy,
        fullUrl: requestCopy.id,
      },
      {
        method: 'POST',
        url: '/CoverageEligibilityResponse',
        resource: responseCopy,
        fullUrl: responseCopy.id,
      }
    );
    order.push('coverage-eligibility-request', 'coverage-eligibility-response');
  }

  const claim = buildClaim({
    patientId: claimPatient.id,
    encounter: clinicalResources.encounter,
    appointment: clinicalResources.appointment,
    diagnoses: clinicalResources.diagnoses,
    procedures: clinicalResources.procedures,
    medicationAdministrations: clinicalResources.medicationAdministrations,
    coverageRefs: getClaimCoveragesForEncounter(appointmentService, mainPatientAccounts, claimCoverages),
    nonInsurancePayer: await resolveNonInsurancePayer(billingOystehr, clinicalResources),
    renderingProvider: claimRenderingProvider,
    serviceFacility: claimServiceFacility,
    billingProvider: claimBillingProvider,
    accident: clinicalResources.accident,
  });
  const claimUrn = 'urn:uuid:claim';
  requests.push({ method: 'POST', url: '/Claim', resource: claim, fullUrl: claimUrn });
  order.push('claim');

  // Creation Provenance for the working claim, written in the same transaction. It targets the
  // claim's urn:uuid, which the transaction resolves to the real Claim reference.
  const creationProvenance = claimProvenanceRequest({
    targetReference: claimUrn,
    claimReference: claimUrn,
    after: claim,
    agent,
    activity: 'create',
    recorded: recordedNow(),
  });
  if (creationProvenance) {
    requests.push(creationProvenance);
    order.push('provenance');
  }

  // Remove urns from id before submitting transaction
  requests.forEach((r) => {
    if (r.method === 'POST' && r.resource.id?.startsWith('urn:uuid:')) {
      delete r.resource.id;
    }
  });

  console.log('all claim requests', JSON.stringify(requests, undefined, 2));
  const txResult = await billingOystehr.fhir.transaction<BillingFhirResource | Provenance>({ requests });
  const entries = (txResult.entry ?? []).map((e) => e.resource);

  if (entries.length !== order.length) {
    console.log(
      'Tx result does not match length of request',
      entries.length,
      txResult.entry?.length,
      order.length,
      requests.length,
      JSON.stringify(order)
    );
    throw InternalError;
  }

  const createdClaim = entries.find((e): e is Claim => e?.resourceType === 'Claim');
  if (!createdClaim || !createdClaim.id) {
    console.log('Claim not created');
    throw InternalError;
  }

  // Adopt any payments the stripe webhook recorded before this claim existed
  try {
    await reconcilePaymentNoticesForClaim(billingOystehr, createdClaim);
  } catch (err) {
    console.error('Failed to reconcile PaymentNotices for new claim', err);
  }

  return { claimId: createdClaim.id, claim: createdClaim };
}

// Claim.insurance reference to a coverage copy, carrying the payer's name as the display so history
// records read as e.g. "Aetna (60054)" instead of a urn/id reference.
function coverageDisplayReference(coverage: Coverage): Reference {
  return { ...uuidOrUrnReference('Coverage', coverage.id!), display: coverage.payor?.[0]?.display };
}

function getService(appointment: Appointment): string | undefined {
  return getCoding(appointment?.serviceCategory, SERVICE_CATEGORY_SYSTEM)?.code;
}

export function getClaimCoveragesForEncounter(
  service: string | undefined,
  mainPatientAccounts: Account[],
  claimCoverages: Coverage[]
): CoverageRefs {
  return selectClaimCoverages(service, mainPatientAccounts, claimCoverages, copySourceRef).map((coverage) => ({
    coverageRef: coverageDisplayReference(coverage),
    payorRef: coverage.payor[0],
  }));
}

// The visit's NIO employer: a visit-level selection on the Encounter (pre-op) wins, else the
// patient's occ-med Account owner (occupational medicine). Only billing-app NIO reference tokens
// become the claim's non-insurance payer — the token's uuid IS the billing-side NIO Organization id,
// so the claim references it natively. Legacy clinical employer Organizations have no billing copy
// and leave the claim unstamped, as before.
export async function resolveNonInsurancePayer(
  billingOystehr: Oystehr,
  clinicalResources: Pick<ClinicalResources, 'encounter' | 'occupationalMedicineAccount'>
): Promise<Reference | undefined> {
  const payer = getNonInsurancePayerReference(
    clinicalResources.encounter,
    clinicalResources.occupationalMedicineAccount
  );
  if (!payer) return undefined;
  const nioId = payer.reference!.split('/')[1];
  let display = payer.display;
  if (!display) {
    // Claim history snapshots displays at write time, so backfill a missing one from the NIO itself.
    try {
      display = (await billingOystehr.fhir.get<Organization>({ resourceType: 'Organization', id: nioId })).name;
    } catch (error) {
      console.error(`Failed to resolve name for non-insurance payer Organization/${nioId}`, error);
    }
  }
  return { reference: `Organization/${nioId}`, ...(display ? { display } : {}) };
}

export function copyAccount(account: Account, patientId: string, billingCoverages?: Coverage[]): Account {
  const copy = prepareCopy<Account>(account, account.id!);
  copy.subject = [uuidOrUrnReference('Patient', patientId)];
  if (billingCoverages?.length) {
    copy.coverage = account.coverage
      ?.map((acov): AccountCoverage | undefined => {
        const billingCoverage = billingCoverages?.find((bcov) => copySourceRef(bcov) === acov.coverage.reference);
        if (billingCoverage) {
          return {
            coverage: uuidOrUrnReference('Coverage', billingCoverage.id!),
            priority: acov.priority,
          };
        }
        return;
      })
      .filter((cov): cov is AccountCoverage => !!cov);
  }
  return copy;
}

export function coveragesForAccount(account: Account, coverages: Coverage[]): Coverage[] {
  return coverages.filter((cov) =>
    (account.coverage ?? []).some((acov) => acov.coverage.reference?.replace('Coverage/', '') === cov.id)
  );
}

export function subscribersForCoverages(coverages: Coverage[], subscribers: RelatedPerson[]): RelatedPerson[] {
  return subscribers.filter((sub) =>
    coverages.some((cov) => cov.subscriber?.reference?.replace('RelatedPerson/', '') === sub.id)
  );
}

export function copyCoverageAndSubscriberForAccount(
  billingOystehr: Oystehr,
  coverages: Coverage[],
  account: Account,
  patientUuidOrUrn: string,
  payors: Organization[]
): [CreateClaimFromEncounterRequests, string[]] {
  const requests: CreateClaimFromEncounterRequests = [];
  const order: string[] = [];
  // Find full Coverage resources related to this Account
  coveragesForAccount(account, coverages).forEach((ccov) => {
    const [covRequests, covOrder] = copyCoverageAndSubscriber(billingOystehr, ccov, patientUuidOrUrn, payors);
    requests.push(...covRequests);
    order.push(...covOrder);
  });
  return [requests, order];
}

export function copyCoverageAndSubscriber(
  billingOystehr: Oystehr,
  coverage: Coverage,
  patientUuidOrUrn: string,
  payors: Organization[],
  coverageSubscriber?: RelatedPerson,
  workingCopy?: boolean
): [CreateClaimFromEncounterRequests, string[]] {
  const requests: CreateClaimFromEncounterRequests = [];
  const order: string[] = [];
  const cleanedCoverageId = coverage.id?.replace('urn:uuid:', '');
  let copy = workingCopy
    ? prepareWorkingCopy<Coverage>(coverage, coverage.id!)
    : prepareCopy<Coverage>(coverage, coverage.id!);
  // Replace beneficiary reference
  copy.beneficiary = uuidOrUrnReference('Patient', patientUuidOrUrn);
  // Subscriber is patient by default, check for contained RelatedPerson
  let subscriberId = patientUuidOrUrn;
  if (coverage.subscriber?.reference?.startsWith('#') && coverage.contained && coverage.contained.length > 0) {
    // Subscriber is contained on the coverage
    const containedSubscriber = coverage.contained.find(
      (contained): contained is RelatedPerson =>
        contained.id === coverage.subscriber?.reference?.replace('#', '') && contained.resourceType === 'RelatedPerson'
    );
    if (containedSubscriber) {
      const subscriber = workingCopy
        ? prepareWorkingCopy<RelatedPerson>(containedSubscriber)
        : prepareCopy<RelatedPerson>(containedSubscriber);
      subscriber.id = `urn:uuid:${workingCopy ? 'claim' : 'billing'}-coverage-rp-${cleanedCoverageId}`;
      subscriber.patient = uuidOrUrnReference('Patient', patientUuidOrUrn);
      requests.push({
        method: 'POST',
        url: '/RelatedPerson',
        resource: subscriber,
        fullUrl: subscriber.id,
      });
      order.push('relatedperson');
      subscriberId = subscriber.id;
    }
  } else if (coverageSubscriber) {
    // Subscriber was found and passed in to the function
    const subscriber = workingCopy
      ? prepareWorkingCopy<RelatedPerson>(coverageSubscriber, coverageSubscriber.id!)
      : prepareCopy<RelatedPerson>(coverageSubscriber, coverageSubscriber.id!);
    subscriber.id = `urn:uuid:${workingCopy ? 'claim' : 'billing'}-coverage-rp-${cleanedCoverageId}`;
    requests.push({
      method: 'POST',
      url: '/RelatedPerson',
      resource: subscriber,
      fullUrl: subscriber.id,
    });
    order.push('relatedperson');
    subscriberId = subscriber.id;
  }
  copy.subscriber = uuidOrUrnReference('RelatedPerson', subscriberId);
  // Move all coverages to payer URLs, carrying the payer's display name so downstream references
  // (claim.insurer, history records) stay human-readable.
  const payorRef = copy.payor[0].reference;
  const internalRefId = payorRef?.replace('Organization/', '');
  const customInsuranceOrgId = extractCustomInsuranceOrgIdFromReferenceUrl(payorRef);
  if (customInsuranceOrgId) {
    // A custom insurance organization is billing-owned: the clinical token's id IS the billing
    // Organization id, so the copy references it natively, the same way billing's own Coverage
    // builder does (see buildPayorReference in ../shared).
    const org = payors.find((p) => p.id === customInsuranceOrgId);
    copy.payor = [{ reference: `Organization/${customInsuranceOrgId}`, display: payerDisplay(org) }];
  } else if (internalRefId && isValidUUID(internalRefId)) {
    // TODO: this does not support billing copies of non-insurance payers
    const org = payors.find((p) => p.id === internalRefId);
    const payerId = getPayerId(org);
    if (payerId) {
      copy.payor = [{ reference: billingOystehr.rcm.constructPayerUrl({ id: payerId }), display: payerDisplay(org) }];
    }
  } else if (payorRef && !copy.payor[0].display) {
    // Payor is already a payer URL: resolve its display from the payer organizations fetched upstream.
    const org = payors.find((p) => {
      const payerId = getPayerId(p);
      return payerId && billingOystehr.rcm.constructPayerUrl({ id: payerId }) === payorRef;
    });
    if (org) copy.payor = [{ reference: payorRef, display: payerDisplay(org) }];
  }
  const planTypeCode = getCandidPlanTypeCodeFromCoverage(coverage);
  if (planTypeCode) copy = setCoveragePlanType(copy, planTypeCode);
  copy.id = `urn:uuid:${workingCopy ? 'claim' : 'billing'}-coverage-${cleanedCoverageId}`;
  requests.push({
    method: 'POST',
    url: '/Coverage',
    resource: copy,
    fullUrl: copy.id,
  });
  order.push('coverage');
  return [requests, order];
}

// Manually look up payors because they may be internal Organization resources, Oystehr RCM payer URLs,
// or custom insurance organization tokens (billing-owned, so read from the billing project).
export async function resolveCoveragePayors(
  clinicalOystehr: Oystehr,
  billingOystehr: Oystehr,
  coverages: Coverage[]
): Promise<Organization[]> {
  return Promise.all(
    coverages.map<Promise<Organization>>(async (c) => {
      // Assume single payor per coverage
      const payorRef = c.payor?.[0]?.reference;
      if (!payorRef) throw FHIR_RESOURCE_NOT_FOUND('Organization');
      const customInsuranceOrgId = extractCustomInsuranceOrgIdFromReferenceUrl(payorRef);
      if (customInsuranceOrgId) {
        return billingOystehr.fhir.get<Organization>({ resourceType: 'Organization', id: customInsuranceOrgId });
      }
      return isValidUUID(payorRef.replace('Organization/', ''))
        ? clinicalOystehr.fhir.get<Organization>({
            resourceType: 'Organization',
            id: payorRef.replace('Organization/', ''),
          })
        : clinicalOystehr.rcm.getPayerByUrl({ url: payorRef });
    })
  );
}

async function getClinicalResources(
  oystehr: Oystehr,
  billingOystehr: Oystehr,
  params: CreateClaimFromEncounterParams
): Promise<ClinicalResources> {
  const resources = (
    await oystehr.fhir.search<Encounter | Patient | Location | Practitioner | Account | Condition | Procedure>({
      resourceType: 'Encounter',
      params: [
        {
          // By id
          name: '_id',
          value: params.encounterId,
        },
        {
          // Include patient
          name: '_include',
          value: 'Encounter:subject',
        },
        {
          // Include appointment
          name: '_include',
          value: 'Encounter:appointment',
        },
        {
          // Include location
          name: '_include',
          value: 'Encounter:location',
        },
        {
          // Include practitioners
          name: '_include',
          value: 'Encounter:practitioner',
        },
        {
          // Include accounts
          name: '_include',
          value: 'Encounter:account',
        },
        {
          // Include diagnosis
          name: '_include',
          value: 'Encounter:diagnosis',
        },
        { name: '_revinclude', value: 'Condition:encounter' },
        {
          // Reverse include procedures
          name: '_revinclude',
          value: 'Procedure:encounter:Encounter',
        },
      ],
    })
  ).unbundle();

  const encounter = resources.find((r): r is Encounter => r.resourceType === 'Encounter');
  if (!encounter) throw FHIR_RESOURCE_NOT_FOUND('Encounter');

  const patient = findRef<Patient>(resources, encounter.subject?.reference);
  if (!patient) throw FHIR_RESOURCE_NOT_FOUND('Patient');
  const patientAddress = patient.address?.[0];
  if (!patientAddress?.line?.[0] || !patientAddress.city || !patientAddress.state || !patientAddress.postalCode) {
    throw INVALID_INPUT_ERROR(
      'Patient address is required. Add street, city, state, and ZIP code in the clinical app, then retry.'
    );
  }

  const appointment = findRef<Appointment>(resources, encounter.appointment?.[0].reference);
  if (!appointment) throw FHIR_RESOURCE_NOT_FOUND('Appointment');

  // TODO: consider whether these should be required
  const location = findRef<Location>(resources, encounter.location?.[0].location.reference);
  if (!location) throw FHIR_RESOURCE_NOT_FOUND('Location');

  const practitioners = resources.filter((r): r is Practitioner => r.resourceType === 'Practitioner');
  const attendingProviderId = getAttendingPractitionerId(encounter);
  const attendingProvider = practitioners.find((p) => p.id === attendingProviderId);
  if (!attendingProviderId || !attendingProvider) {
    throw INVALID_INPUT_ERROR(
      'The encounter has no attending provider. Set the attending provider in the clinical app, then retry.'
    );
  }
  if (!getNPIIdentifier(attendingProvider)?.value) {
    throw INVALID_INPUT_ERROR(
      'The clinical attending provider has no NPI. Add its NPI in the clinical app, then retry.'
    );
  }

  const accounts = resources.filter((r): r is Account => r.resourceType === 'Account');
  if (!accounts.length) throw FHIR_RESOURCE_NOT_FOUND('Account');

  let diagnoses = (encounter.diagnosis ?? []).flatMap((diagnosis) => {
    const condition = resources.find(
      (r): r is Condition => r.resourceType === 'Condition' && diagnosis.condition.reference === `Condition/${r.id}`
    );
    return condition ? [condition] : [];
  });
  if (!diagnoses.length) throw FHIR_RESOURCE_NOT_FOUND('Condition');
  const primaryDiagnosisId = encounter.diagnosis
    ?.find((d) => d.rank === 1)
    ?.condition.reference?.replace('Condition/', '');
  if (primaryDiagnosisId) {
    const primaryDiagnosis = diagnoses.find((d) => d.id === primaryDiagnosisId);
    diagnoses = [
      ...(primaryDiagnosis ? [primaryDiagnosis] : []),
      ...diagnoses.filter((d) => d.id !== primaryDiagnosisId),
    ];
  }

  // Filter out extra procedure data attached to the Encounter
  const procedures = resources.filter(
    (r): r is Procedure =>
      r.resourceType === 'Procedure' &&
      (chartDataResourceHasMetaTagByCode(r, 'cpt-code') || chartDataResourceHasMetaTagByCode(r, 'em-code'))
  );
  if (!procedures.length) throw FHIR_RESOURCE_NOT_FOUND('Procedure');

  // In-house medication procedures point at their MedicationAdministration, which carries the
  // NDC and dose for the claim line.
  const medicationAdministrationIds = [
    ...new Set(
      procedures
        .flatMap((procedure) => procedure.partOf ?? [])
        .map((ref) => ref.reference)
        .filter((ref): ref is string => !!ref?.startsWith('MedicationAdministration/'))
        .map((ref) => ref.replace('MedicationAdministration/', ''))
    ),
  ];
  const medicationAdministrations = medicationAdministrationIds.length
    ? (
        await oystehr.fhir.search<MedicationAdministration>({
          resourceType: 'MedicationAdministration',
          params: [{ name: '_id', value: medicationAdministrationIds.join(',') }],
        })
      ).unbundle()
    : [];

  // Manually look up coverages because FHIR doesn't support Account:coverage include
  const coverageIds = accounts.flatMap<string>((account) =>
    (account.coverage ?? [])
      .map<string | undefined>((coverage) => coverage.coverage.reference?.replace('Coverage/', ''))
      .filter<string>((coverageId): coverageId is string => !!coverageId)
  );
  let coverages: Coverage[] = [];
  if (coverageIds.length > 0) {
    coverages = (
      await oystehr.fhir.search<Coverage>({
        resourceType: 'Coverage',
        params: [{ name: '_id', value: coverageIds.join(',') }],
      })
    ).unbundle();
  }
  coverages = coverages.filter(
    (c) => c.payor?.[0]?.reference && c.payor[0].reference !== oystehr.rcm.constructPayerUrl({ id: '00000' })
  );

  const payors = await resolveCoveragePayors(oystehr, billingOystehr, coverages);

  // The occ-med Account (owner = the visit's employer) is patient-level and not consistently
  // referenced from the Encounter, so for employer-billed visits fall back to a patient search
  // when the encounter-linked accounts don't include it.
  let occupationalMedicineAccount = findOccupationalMedicineAccount(accounts);
  if (!occupationalMedicineAccount && isEmployerBilledVisit(getService(appointment), encounter)) {
    const patientAccounts = (
      await oystehr.fhir.search<Account>({
        resourceType: 'Account',
        params: [
          { name: 'patient', value: patient.id! },
          { name: 'status', value: 'active' },
        ],
      })
    ).unbundle();
    occupationalMedicineAccount = findOccupationalMedicineAccount(patientAccounts);
  }

  const defaultBillingProviderRef = params.secrets.DEFAULT_BILLING_RESOURCE;
  if (!defaultBillingProviderRef) throw FHIR_RESOURCE_NOT_FOUND('Organization');
  const billingProviders = (
    await oystehr.fhir.search<Organization>({
      resourceType: 'Organization',
      params: [
        {
          name: '_id',
          value: defaultBillingProviderRef.replace('Organization/', ''),
        },
      ],
    })
  ).unbundle();
  if (!billingProviders.length) throw FHIR_RESOURCE_NOT_FOUND('Organization');

  const accident = makeAccidentDTOFromFhirResources(resources);

  // This is latest eligibility check only, not per coverage
  let existingEligibility: PatientEligibility | undefined;
  const cerSearch = (
    await oystehr.fhir.search<CoverageEligibilityRequest | CoverageEligibilityResponse>({
      resourceType: 'CoverageEligibilityRequest',
      params: [
        { name: 'patient', value: `Patient/${patient.id}` },
        {
          // Include response
          name: '_revinclude',
          value: 'CoverageEligibilityResponse:request:CoverageEligibilityRequest',
        },
        { name: '_sort', value: '-created' },
        { name: '_count', value: 1 },
      ],
    })
  ).unbundle();
  if (cerSearch.length) {
    const req = cerSearch.find((cer) => cer.resourceType === 'CoverageEligibilityRequest');
    const resp = cerSearch.find(
      (cer): cer is CoverageEligibilityResponse =>
        cer.resourceType === 'CoverageEligibilityResponse' &&
        cer.request.reference === `CoverageEligibilityRequest/${req?.id}`
    );
    if (req && resp) {
      existingEligibility = { request: req, response: resp };
    }
  }

  return {
    encounter,
    patient,
    appointment,
    practitioners,
    location,
    billingProvider: billingProviders[0],
    accounts,
    coverages,
    eligibility: existingEligibility,
    payors,
    diagnoses,
    procedures,
    ...(medicationAdministrations.length ? { medicationAdministrations } : {}),
    ...(accident ? { accident } : {}),
    ...(occupationalMedicineAccount ? { occupationalMedicineAccount } : {}),
  };
}

export async function findMainBillingPatient(
  billingOystehr: Oystehr,
  clinicalPatientId: string
): Promise<{ total: number; patient?: Patient }> {
  const { total, results } = await searchPatientsByClinicalIds({
    oystehr: billingOystehr,
    baseSearchParams: [
      {
        name: '_sort',
        value: '-_lastUpdated',
      },
      {
        name: '_total',
        value: 'accurate',
      },
      ...EXCLUDE_WORKING_COPIES_PARAMS,
    ],
    offset: 0,
    pageSize: 1,
    uuid: clinicalPatientId,
  });
  return {
    total,
    patient: results[0],
  };
}

async function findExistingBillingResources(
  billingOystehr: Oystehr,
  clinicalResources: ClinicalResources,
  secrets: Secrets
): Promise<BillingResources> {
  // Main patient is the patient of record on billing app side that we stamp out per-claim copies from
  const mainPatientSearch = await findMainBillingPatient(billingOystehr, clinicalResources.patient.id!);
  if (mainPatientSearch.total > 1) {
    await sendErrors(
      new Error(`More than one main billing patient for Patient/${clinicalResources.patient.id}`),
      getSecret(SecretsKeys.ENVIRONMENT, secrets)
    );
  }
  const existingMainPatient = mainPatientSearch.patient;

  let existingPerson: Person | undefined;
  let existingAccounts: Account[] = [];
  let existingEligibility: PatientEligibility | undefined;
  if (existingMainPatient) {
    // Find billing cross-Patient Person resource
    const [personSearchPromise, cerSearchPromise] = await Promise.allSettled([
      billingOystehr.fhir.search<Person | Patient | Account>({
        resourceType: 'Person',
        params: [
          { name: 'link', value: `Patient/${existingMainPatient.id}` },
          { name: '_include', value: 'Person:patient' },
          {
            // Include account coverages
            name: '_revinclude',
            value: 'Account:patient:Patient',
          },
        ],
      }),
      billingOystehr.fhir.search<CoverageEligibilityRequest | CoverageEligibilityResponse>({
        resourceType: 'CoverageEligibilityRequest',
        params: [
          { name: 'patient', value: `Patient/${existingMainPatient.id}` },
          {
            // Include response
            name: '_revinclude',
            value: 'CoverageEligibilityResponse:request:CoverageEligibilityRequest',
          },
          { name: '_sort', value: '-created' },
          { name: '_count', value: 1 },
        ],
      }),
    ]);
    const personSearch = settledValueOrThrow(personSearchPromise).unbundle();
    const cerSearch = settledValueOrThrow(cerSearchPromise).unbundle();
    const existingPersons = personSearch.filter((r): r is Person => r.resourceType === 'Person');
    if (existingPersons.length > 1) {
      await sendErrors(
        new Error(`More than one billing person for Patient/${clinicalResources.patient.id}`),
        getSecret(SecretsKeys.ENVIRONMENT, secrets)
      );
    }
    existingPerson = existingPersons.length ? existingPersons[0] : undefined;

    // Account resources that link billing-side Coverages with the main billing Patient
    existingAccounts = personSearch.filter((r): r is Account => r.resourceType === 'Account');

    // CERs
    if (cerSearch.length) {
      const req = cerSearch.find((cer) => cer.resourceType === 'CoverageEligibilityRequest');
      const resp = cerSearch.find(
        (cer): cer is CoverageEligibilityResponse =>
          cer.resourceType === 'CoverageEligibilityResponse' &&
          cer.request.reference === `CoverageEligibilityRequest/${req?.id}`
      );
      if (req && resp) {
        existingEligibility = { request: req, response: resp };
      }
    }
  }

  // Separately look up coverages and subscribers because FHIR doesn't support Account:coverage include
  const coverageIds = existingAccounts.flatMap<string>((account) =>
    (account.coverage ?? [])
      .map<string | undefined>((coverage) => coverage.coverage.reference?.replace('Coverage/', ''))
      .filter<string>((coverageId): coverageId is string => !!coverageId)
  );
  let existingCoverages: Coverage[] = [];
  let existingSubscribers: RelatedPerson[] = [];
  if (coverageIds.length > 0) {
    const coverageSearch = (
      await billingOystehr.fhir.search<Coverage | RelatedPerson>({
        resourceType: 'Coverage',
        params: [
          { name: '_id', value: coverageIds.join(',') },
          {
            // Include coverage subscribers
            name: '_include',
            value: 'Coverage:subscriber',
          },
        ],
      })
    ).unbundle();
    existingCoverages = coverageSearch.filter((r): r is Coverage => r.resourceType === 'Coverage');
    existingSubscribers = coverageSearch.filter((r): r is RelatedPerson => r.resourceType === 'RelatedPerson');
  }

  // Match the service facility by exact name.
  const serviceFacilitySearch = (
    await billingOystehr.fhir.search<Location>({
      resourceType: 'Location',
      params: [
        {
          name: 'name:exact',
          value: clinicalResources.location.name!,
        },
        {
          name: 'status',
          value: 'active',
        },
        { name: '_count', value: '2' },
        ...EXCLUDE_WORKING_COPIES_PARAMS,
      ],
    })
  ).unbundle();
  const matchingServiceFacilities = serviceFacilitySearch.filter(
    (facility) => facility.name === clinicalResources.location.name
  );
  if (matchingServiceFacilities.length > 1) {
    throw INVALID_INPUT_ERROR(
      `Multiple active billing service facilities are named "${clinicalResources.location.name}". Keep one active facility with that name in billing, then retry.`
    );
  }

  // Look for rendering providers that match NPIs for Practitioners involved in the Encounter
  const matchingPractitioners = (
    await Promise.all(
      clinicalResources.practitioners.map<Promise<Practitioner | undefined>>(async (p) => {
        const npi = getNPIIdentifier(p)?.value;
        if (!npi) return undefined;
        const practitionerSearch = (
          await billingOystehr.fhir.search<Practitioner>({
            resourceType: 'Practitioner',
            params: [
              {
                name: 'identifier',
                value: `${FHIR_IDENTIFIER_NPI}|${npi}`,
              },
              {
                name: '_tag',
                value: `${PROVIDER_ROLE_TAG}|${PROVIDER_ROLE_RENDERING}`,
              },
              ...EXCLUDE_WORKING_COPIES_PARAMS,
            ],
          })
        ).unbundle();
        return practitionerSearch.length > 0 ? practitionerSearch[0] : undefined;
      })
    )
  ).filter((p): p is Practitioner => !!p);
  const clinicalAttendingProviderId = getAttendingPractitionerId(clinicalResources.encounter);
  const clinicalAttendingProvider = clinicalResources.practitioners.find(
    (prac) => prac.id === clinicalAttendingProviderId
  );
  const renderingProvider = matchingPractitioners.find(
    (prac) =>
      clinicalAttendingProvider &&
      getNPIIdentifier(prac) &&
      getNPIIdentifier(clinicalAttendingProvider) &&
      getNPIIdentifier(prac)?.value === getNPIIdentifier(clinicalAttendingProvider)?.value
  );

  // Look for the billing provider with an NPI matching the clinical "default billing resource"
  const billingProviderSearch = (
    await billingOystehr.fhir.search<Organization>({
      resourceType: 'Organization',
      params: [
        {
          name: 'identifier',
          value: `${FHIR_IDENTIFIER_NPI}|${getNPIIdentifier(clinicalResources.billingProvider)?.value}`,
        },
        { name: '_tag', value: `${PROVIDER_ROLE_TAG}|${PROVIDER_ROLE_BILLING}` },
        ...EXCLUDE_WORKING_COPIES_PARAMS,
      ],
    })
  ).unbundle();
  const matchingBillingProvider = billingProviderSearch.length > 0 ? billingProviderSearch[0] : undefined;

  // Look for the "billing service" (urgent-care, workers-comp, etc) matching the appointment's serviceCategory
  let billingService: Basic | undefined;
  const appointmentService = getService(clinicalResources.appointment);
  if (appointmentService) {
    const serviceSearch = (
      await billingOystehr.fhir.search<Basic>({
        resourceType: 'Basic',
        params: [{ name: 'code', value: `${CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM}|${appointmentService}` }],
      })
    ).unbundle();
    if (serviceSearch.length) {
      billingService = serviceSearch[0];
    }
  }

  return {
    person: existingPerson,
    mainPatient: existingMainPatient,
    accounts: existingAccounts,
    coverages: existingCoverages,
    subscribers: existingSubscribers,
    eligibility: existingEligibility,
    practitioners: matchingPractitioners,
    renderingProvider: renderingProvider,
    serviceFacility: matchingServiceFacilities[0],
    billingProvider: matchingBillingProvider,
    billingService,
  };
}

// Initial AR Stage for a claim built from an encounter. Precedence (first match wins): the visit's
// payment selection (employer / insurance / self), then an occupational-medicine visit, then whether
// any coverage is present. Workers'-comp carries a WC coverage, so it falls out as Insurance Payer AR.
export function determineArStage(resources: ClaimResources): string {
  const paymentVariant = getPaymentVariantFromEncounter(resources.encounter);
  if (paymentVariant === PaymentVariant.employer) return AR_STAGE.nonInsurancePayer;
  if (paymentVariant === PaymentVariant.insurance) return AR_STAGE.insurancePayer;
  if (paymentVariant === PaymentVariant.selfPay) return AR_STAGE.patient;
  if (isAppointmentOccupationalMedicine(resources.appointment)) return AR_STAGE.nonInsurancePayer;
  return resources.coverageRefs.length > 0 ? AR_STAGE.insurancePayer : AR_STAGE.patient;
}

function buildClaim(resources: ClaimResources): Claim {
  const now = new Date().toISOString().slice(0, 10);
  const serviceCoding = getServiceCoding(resources.appointment);

  // AR Stage tag + the stage's auto-initialized progress status (e.g. Insurance AR Status -> "Created").
  const claimStatusTags = claimStatusValuesToTags(withArStageInitialization({ arStage: determineArStage(resources) }));
  const nonInsurancePayerId = getIdFromReference(resources.nonInsurancePayer?.reference);

  const claim: Claim = {
    resourceType: 'Claim',
    identifier: [
      // Backlink to the source clinical encounter; also the key complexValidation() dedups on.
      { system: ottehrIdentifierSystem('claim-encounter-id'), value: resources.encounter.id! },
      // Backlink to the source clinical appointment — the EHR /visit/<id> route key for jumping to clinical.
      { system: ottehrIdentifierSystem('claim-appointment-id'), value: resources.appointment.id! },
    ],
    status: 'draft',
    meta: {
      tag: [
        { system: CURRENT_STATUS_TAG_SYSTEM, code: 'open' },
        getClaimTypeCoding(),
        ...(serviceCoding ? [serviceCoding] : []),
        ...claimStatusTags,
        ...(nonInsurancePayerId ? [claimNonInsurancePayerTag(nonInsurancePayerId)] : []),
      ],
    },
    type: { coding: [getClaimTypeCoding()] },
    use: 'claim',
    created: now,
    extension: [
      ...getDefaultClaimSubmissionExtensions(),
      ...(resources.nonInsurancePayer ? [claimNonInsurancePayerExtension(resources.nonInsurancePayer)] : []),
      ...getAccidentExtensions(resources.accident),
    ],
    patient: uuidOrUrnReference('Patient', resources.patientId),
    provider: resources.billingProvider?.id
      ? {
          ...uuidOrUrnReference('Organization', resources.billingProvider.id),
          display: resourceDisplayName(resources.billingProvider),
        }
      : { display: 'Unknown' },
    facility: resources.serviceFacility?.id
      ? {
          ...uuidOrUrnReference('Location', resources.serviceFacility.id),
          display: resourceDisplayName(resources.serviceFacility),
        }
      : undefined,
    insurer: resources.coverageRefs.length
      ? resources.coverageRefs[0].payorRef
        ? resources.coverageRefs[0].payorRef
        : undefined
      : undefined,
    insurance: ensureClaimInsurance(
      resources.coverageRefs.map((cov, i) => ({
        sequence: i + 1,
        focal: i === 0,
        coverage: cov.coverageRef,
      }))
    ),
    careTeam: resources.renderingProvider?.id
      ? [
          {
            sequence: 1,
            provider: {
              ...uuidOrUrnReference('Practitioner', resources.renderingProvider.id),
              display: resourceDisplayName(resources.renderingProvider),
            },
            role: { coding: [{ system: CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE, code: '82' }] },
          },
          {
            sequence: 2,
            provider: {
              ...uuidOrUrnReference('Practitioner', resources.renderingProvider.id),
              display: resourceDisplayName(resources.renderingProvider),
            },
            role: { coding: [{ system: CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE, code: '71' }] },
          },
        ]
      : undefined,
    diagnosis: resources.diagnoses
      ? resources.diagnoses.map<ClaimDiagnosis>((dx, i) => ({
          sequence: i + 1,
          diagnosisCodeableConcept: {
            ...dx.code,
            coding: (dx.code?.coding ?? []).map((coding) => ({ ...coding, system: CODE_SYSTEM_ICD_10 })),
          },
        }))
      : [],
    priority: { coding: [{ system: CODE_SYSTEM_PROCESS_PRIORITY, code: 'normal' }] },
    supportingInfo: resources.accident?.date
      ? [
          {
            sequence: 1,
            category: codeableConcept('info', CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY),
            code: codeableConcept('439', CODE_SYSTEM_OYSTEHR_CLAIM_DATE_TYPE),
            timingDate: resources.accident.date,
          },
        ]
      : undefined,
    billablePeriod: deriveClaimBillablePeriodFromEncounter(resources.encounter),
    item: resources.procedures
      ? resources.procedures.map<ClaimItem>((p, i) => {
          const procedureCode = assertDefined(p.code, 'Procedure code');
          // Swap Ottehr's legacy HCPCS code system for HL7's
          procedureCode.coding = [
            ...(procedureCode.coding ?? [])
              .filter((coding) => coding.system === CODE_SYSTEM_HCPCS)
              .map((coding) => ({
                ...coding,
                system: CODE_SYSTEM_HL7_HCPCS,
              })),
            ...(procedureCode.coding ?? []).filter((coding) => coding.system !== CODE_SYSTEM_HCPCS),
          ];
          return {
            sequence: i + 1,
            careTeamSequence: resources.renderingProvider ? [1] : undefined,
            diagnosisSequence: resources.diagnoses ? [1] : undefined,
            productOrService: procedureCode,
            modifier: p.code?.coding?.[0].extension
              ?.flatMap<CodeableConcept | undefined>((ext) =>
                ext.url === EXTENSION_URL_CPT_MODIFIER
                  ? ext.valueCodeableConcept?.coding
                      ?.map<CodeableConcept | undefined>((cc) =>
                        cc.system === CODE_SYSTEM_CPT_MODIFIER
                          ? { coding: [{ system: CODE_SYSTEM_OYSTEHR_CLAIM_PROCEDURE_MODIFIER, code: cc.code }] }
                          : undefined
                      )
                      .filter((cc): cc is CodeableConcept => !!cc)
                  : undefined
              )
              .filter((cca): cca is CodeableConcept => !!cca),
            servicedPeriod: getProcedureServicedPeriod(p, resources),
            locationCodeableConcept:
              resources.serviceFacility &&
              resources.serviceFacility.extension?.some((ext) => ext.url === CODE_SYSTEM_CMS_PLACE_OF_SERVICE)
                ? {
                    coding: [
                      {
                        system: CODE_SYSTEM_CMS_PLACE_OF_SERVICE,
                        code: resources.serviceFacility.extension.find(
                          (ext) => ext.url === CODE_SYSTEM_CMS_PLACE_OF_SERVICE
                        )?.valueString,
                      },
                    ],
                  }
                : undefined,
            // Lines are created unpriced: charge master prices are applied by the rules engine's
            // applyChargeMasterPrices action (rule sets run automatically on creation), or entered
            // by the biller in the claim editor.
            net: {
              value: 0,
              currency: 'USD',
            },
            quantity: { value: getCptBillableUnitsFromCoding(procedureCode.coding?.[0]) ?? 1, unit: 'UN' },
            detail: buildClaimItemDrugDetail(getProcedureDrug(p, resources.medicationAdministrations ?? [])),
          };
        })
      : [],
    total: {
      value: 0,
      currency: 'USD',
    },
  };

  return claim;
}

// In-house medication dose units mapped to X12 drug quantity unit codes; the rest are counted as units.
const DRUG_UNIT_CODE_BY_MEDICATION_UNIT: Partial<Record<MedicationUnitOptions, DrugUnitCode>> = {
  mg: 'ME',
  mcg: 'ME', // X12 has no mcg code; the quantity is converted to mg
  ml: 'ML',
  cc: 'ML',
  g: 'GR',
};

function getProcedureMedicationAdministration(
  procedure: Procedure,
  medicationAdministrations: MedicationAdministration[]
): MedicationAdministration | undefined {
  const maRef = procedure.partOf?.find((ref) => ref.reference?.startsWith('MedicationAdministration/'))?.reference;
  if (!maRef) return undefined;
  return medicationAdministrations.find((ma) => `MedicationAdministration/${ma.id}` === maRef);
}

// The NDC, dose and units of the in-house medication a procedure was billed for. Only the code
// designated as the drug itself carries it; administration codes on the same order get none.
export function getProcedureDrug(
  procedure: Procedure,
  medicationAdministrations: MedicationAdministration[]
): ClaimLineDrug | undefined {
  const ma = getProcedureMedicationAdministration(procedure, medicationAdministrations);
  if (!ma || !isInHouseMedicationOrder(ma)) return undefined;

  const medicationEntry = getMedicationCptEntryFromMA(ma);
  if (medicationEntry && !procedure.code?.coding?.some((coding) => coding.code === medicationEntry.code)) {
    return undefined;
  }

  const medication = getMedicationFromMA(ma);
  const storedNdc = medication ? getNdcCodeFromMedication(medication)?.trim() : undefined;
  if (!storedNdc) return undefined;
  // Dashed 10-digit NDCs (4-4-2, 5-3-2, 5-4-1) are padded to 5-4-2; then the claim editor's rule applies:
  // only 11-digit NDCs (5-4-2, dashes optional)
  const ndc = normalizeNdcTo11Digits(storedNdc);
  if (!NDC_REGEX.test(ndc)) {
    console.warn(`NDC "${storedNdc}" on MedicationAdministration/${ma.id} is not an 11-digit NDC; skipping it`);
    return undefined;
  }

  const storedDosage = getDosageFromMA(ma);
  const dosage = storedDosage && Number.isFinite(storedDosage.dose) && storedDosage.dose > 0 ? storedDosage : undefined;
  return {
    ndc: ndcToDigits(ndc),
    quantity: dosage ? (dosage.units === 'mcg' ? dosage.dose / 1000 : dosage.dose) : 1,
    units: (dosage && DRUG_UNIT_CODE_BY_MEDICATION_UNIT[dosage.units]) ?? 'UN',
  };
}

function getAccidentExtensions(accident?: AccidentDTO): Extension[] {
  const extensions: Extension[] = [];
  if (accident) {
    accident.type.forEach((type) => {
      if (type === 'AA') {
        extensions.push({ url: EXTENSION_CLAIM_AUTO_ACCIDENT, valueBoolean: true });
      } else if (type === 'EM') {
        extensions.push({ url: EXTENSION_CLAIM_EMPLOYMENT_ACCIDENT, valueBoolean: true });
      } else if (type === 'OA') {
        extensions.push({ url: EXTENSION_CLAIM_OTHER_ACCIDENT, valueBoolean: true });
      }
    });
    if (accident.state) {
      extensions.push({ url: EXTENSION_CLAIM_AUTO_ACCIDENT_STATE, valueString: accident.state });
    }
  }
  return extensions;
}

function getLocalDateOfService(appointmentStart: string, location: Location | undefined): string {
  const timezone = location ? getTimezone(location) : TIMEZONES[0];
  return DateTime.fromISO(appointmentStart).setZone(timezone).toISODate()!;
}

function getProcedureServicedPeriod(procedure: Procedure, resources: ClaimResources): Period {
  const location = resources.serviceFacility;
  if (procedure.performedPeriod?.start) {
    return {
      start: getLocalDateOfService(procedure.performedPeriod.start, location),
      end: procedure.performedPeriod.end ? getLocalDateOfService(procedure.performedPeriod.end, location) : undefined,
    };
  }
  if (procedure.performedDateTime) {
    return { start: getLocalDateOfService(procedure.performedDateTime, location) };
  }
  return {
    start: getLocalDateOfService(assertDefined(resources.appointment.start, 'Encounter start'), location),
    end: resources.appointment.end ? getLocalDateOfService(resources.appointment.end, location) : undefined,
  };
}

function getServiceCoding(appointment: Appointment): Coding | undefined {
  const service = getService(appointment);
  if (!service) {
    return undefined;
  }
  return {
    system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM,
    code: service,
  };
}

export async function complexValidation(
  clinicalOystehr: Oystehr,
  billingOystehr: Oystehr,
  params: CreateClaimFromEncounterParams
): Promise<ComplexValidationOutput> {
  const existingClaims = (
    await billingOystehr.fhir.search<Claim>({
      resourceType: 'Claim',
      params: [{ name: 'identifier', value: `${ottehrIdentifierSystem('claim-encounter-id')}|${params.encounterId}` }],
    })
  ).unbundle();
  if (existingClaims.length > 0) {
    throw INVALID_INPUT_ERROR('Claim has already been created for this encounter');
  }
  const clinicalReadsStart = Date.now();
  const clinicalResources = await getClinicalResources(clinicalOystehr, billingOystehr, params);
  console.log(`create claim from encounter: clinical reads took ${Date.now() - clinicalReadsStart}ms`);
  if (!clinicalResources.location.name) {
    throw INVALID_INPUT_ERROR('The encounter location has no name. Add its name in the clinical app, then retry.');
  }
  const billingProviderNpi = getNPIIdentifier(clinicalResources.billingProvider)?.value;
  if (!billingProviderNpi) {
    throw INVALID_INPUT_ERROR('The clinical default billing provider has no NPI. Add its NPI, then retry.');
  }
  const clinicalAttendingProviderId = getAttendingPractitionerId(clinicalResources.encounter);
  const clinicalAttendingProvider = clinicalResources.practitioners.find(
    (prac) => prac.id === clinicalAttendingProviderId
  );
  const attendingProviderNpi = clinicalAttendingProvider
    ? getNPIIdentifier(clinicalAttendingProvider)?.value
    : undefined;
  if (!attendingProviderNpi) {
    throw INVALID_INPUT_ERROR('The clinical attending provider has no NPI. Add its NPI, then retry.');
  }
  const billingReadsStart = Date.now();
  const billingResources = await findExistingBillingResources(billingOystehr, clinicalResources, params.secrets);
  console.log(`create claim from encounter: billing reads took ${Date.now() - billingReadsStart}ms`);
  if (!billingResources.serviceFacility) {
    throw INVALID_INPUT_ERROR(
      `No active billing service facility named "${clinicalResources.location.name}". Add it in billing or fix the visit location, then retry.`
    );
  }
  if (!billingResources.renderingProvider) {
    throw INVALID_INPUT_ERROR(
      `No billing rendering provider matches the attending provider NPI "${attendingProviderNpi}". Add a rendering provider with that NPI in the billing app, then retry.`
    );
  }
  if (!billingResources.billingProvider) {
    throw INVALID_INPUT_ERROR(
      `No billing provider matches the clinical default provider NPI "${billingProviderNpi}". Add a billing provider with that NPI in the billing app, then retry.`
    );
  }
  return { clinicalResources, billingResources };
}

function withoutIdentifier<T extends { identifier?: Identifier[] }>(resource: T): Omit<T, 'meta'> {
  const fields = { ...resource };
  delete fields.identifier;
  return fields;
}

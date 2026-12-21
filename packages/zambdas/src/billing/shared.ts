import { deepStrictEqual } from 'node:assert';
import Oystehr, {
  BatchInputGetRequest,
  BatchInputPostRequest,
  BatchInputPutRequest,
  FhirResourceReturnValue,
  OystehrConfig,
  SearchParam,
} from '@oystehr/sdk';
import {
  Account,
  Address,
  Basic,
  Bundle,
  ChargeItemDefinition,
  ChargeItemDefinitionPropertyGroup,
  Claim,
  ClaimCareTeam,
  ClaimItem,
  ClaimItemDetail,
  ClaimResponse,
  ClaimResponseItem,
  ClaimSupportingInfo,
  Coding,
  Coverage,
  CoverageEligibilityRequest,
  CoverageEligibilityResponse,
  DocumentReference,
  DomainResource,
  Encounter,
  FhirResource,
  HumanName,
  Identifier,
  List,
  Location,
  Organization,
  Patient,
  PaymentReconciliation,
  Period,
  Person,
  Practitioner,
  Provenance,
  Reference,
  RelatedPerson,
  Resource,
  Task,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { setCoveragePlanType } from 'utils/lib/fhir/billing';
import {
  ACCOUNT_TYPE_CODE_SYSTEM,
  BILLING_RESOURCE_TAG,
  CPT_CODE_SYSTEM,
  FHIR_IDENTIFIER_CLIA,
  FHIR_IDENTIFIER_CODE_STATE_LICENSE,
  FHIR_IDENTIFIER_CODE_TAX_EMPLOYER,
  FHIR_IDENTIFIER_CODE_TAX_SS,
  FHIR_IDENTIFIER_CODE_TAXONOMY,
  FHIR_IDENTIFIER_NPI,
  FHIR_IDENTIFIER_SYSTEM,
  PATIENT_BILLING_ACCOUNT_TYPE,
  WORKERS_COMP_ACCOUNT_TYPE,
} from 'utils/lib/fhir/constants';
import { convertFhirNameToDisplayName } from 'utils/lib/fhir/convertFhirNameToDisplayName';
import {
  getPaymentVariantFromEncounter,
  getVisitOccupationalMedicineEmployerFromEncounter,
  PaymentVariant,
} from 'utils/lib/fhir/encounter';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import {
  buildCoverageSubscriberRelatedPerson,
  createCoverageMemberIdentifier,
  getCoding,
  getExtensionValue,
  getNPI,
  getResourcesFromBatchInlineRequests,
  getSubscriberRelationshipCodeableConcept,
  getTaxID,
  setNpi,
} from 'utils/lib/fhir/helpers';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { getPatchBinary, getPatchOperationForNewMetaTag } from 'utils/lib/fhir/resourcePatch';
import { ottehrCodeSystemUrl, ottehrIdentifierSystem } from 'utils/lib/fhir/systemUrls';
import {
  extractNioIdFromReferenceUrl,
  extractPayerIdFromUrl,
  getPayerId,
  getPayerUrl,
  isPayerUrl,
} from 'utils/lib/helpers/helpers';
import {
  CLAIM_INFO_NUMBER_TYPE_PRIOR_AUTHORIZATION,
  CLAIM_ITEM_INFO_TYPE_PRIOR_AUTHORIZATION,
  CODE_SYSTEM_CLAIM_INFO_NUMBER_TYPE,
  CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY,
  CODE_SYSTEM_CLAIM_ITEM_INFO_TYPE,
  CODE_SYSTEM_CLAIM_SECONDARY_IDENTIFIER_TYPE,
  CODE_SYSTEM_CLAIM_TYPE,
  CODE_SYSTEM_CLAIM_TYPE_CODES,
  CODE_SYSTEM_COVERAGE_CLASS,
  CODE_SYSTEM_NDC,
  CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE,
  CODE_SYSTEM_SERVICE_CATEGORY_CODES,
  CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM,
  EXTENSION_URL_CPT_MODIFIER,
} from 'utils/lib/helpers/rcm/constants';
import { zambdaApiUrlOverride } from 'utils/lib/helpers/zambda-api-url-override';
import { getSecret, Secrets, SecretsKeys } from 'utils/lib/secrets';
import { STATE_CODES } from 'utils/lib/types/common';
import {
  asEraClaimStatusCode,
  CLAIM_TAG_SYSTEM,
  DEFAULT_BILLING_PROVIDER_EXTENSION_URL,
  ERA_SOURCE,
  ERA_TAG_SYSTEM,
  EraSource,
  ndcToDigits,
} from 'utils/lib/types/data/billing/billing.constants';
import {
  BillingInsuranceType,
  BillingPolicyHolderInput,
  BillingSubscriberRelationship,
} from 'utils/lib/types/data/billing/billing.schemas';
import {
  BILLING_INSURANCE_TYPE_LABELS,
  BillingChargeItemDefinitionProcedureCode,
  BillingProviderLicense,
  BillingProviderOption,
  CHARGE_ITEM_DEFINITION_DEFAULTS,
  ChargeItemDefinitionDefault,
  ChargeItemDefinitionType,
  ClaimCoverageType,
  ClaimRemit,
} from 'utils/lib/types/data/billing/billing.types';
import {
  AR_STAGE,
  CLAIM_STATUS_FIELDS,
  CLAIM_STATUS_FIELDS_BY_KEY,
  ClaimStatusFieldKey,
  ClaimStatusValues,
  claimStatusValuesToTags,
  getClaimStatusFieldValue,
  getClaimStatusValues,
  isValidClaimStatusValue,
  withArStageInitialization,
} from 'utils/lib/types/data/billing/claim-status';
import { CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL } from 'utils/lib/types/data/billing/non-insurance-org.types';
import { RulesEngineInsurance, RulesEngineType } from 'utils/lib/types/data/billing/rules-engine.constants';
import { BillingRule } from 'utils/lib/types/data/billing/rules-engine.schemas';
import { isSystemManagedTagName } from 'utils/lib/types/data/billing/system-tags';
import { FHIR_RESOURCE_NOT_FOUND, INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { getVisitStatusHistory } from 'utils/lib/utils/visitUtils';
import { isValidUUID } from 'utils/lib/validation/helper';
import { sendErrors } from '../shared/errors';
import { fetchAllPages } from '../shared/fhir';
import {
  extractClaimResponseAmounts,
  extractRemitAdjustments,
  fetchClaimEraLinks,
  fetchClaimResponsesByClaimIds,
  sortClaimResponsesByOldestFirst,
} from './claim-amounts';
import {
  getCustomInsuranceOrgBusinessId,
  isCustomInsuranceOrganization,
  resolvePayerOrganization,
} from './custom-insurance-org.helpers';
import { buildEraRemitServiceLines } from './era-remits';
import { RULES_ENGINE_FHIR, RULES_ENGINE_TAG_SYSTEM } from './rules-engine/constants';
import { buildRulesEngineKickoffTask, listToRules } from './rules-engine/serialization';

// Type alias for resources relevant to billing
export type BillingFhirResource =
  | Patient
  | Coverage
  | Practitioner
  | Organization
  | Location
  | Person
  | Claim
  | Account
  | RelatedPerson
  | Basic
  | CoverageEligibilityRequest
  | CoverageEligibilityResponse;

export const BILLING_WORKING_COPY_TAG = {
  system: 'https://fhir.ottehr.com/billing/resource-type',
  code: 'billing-working-copy',
};

export const CURRENT_STATUS_TAG_SYSTEM = 'https://fhir.ottehr.com/billing/current-status';

export interface ClaimSearchParam {
  name: string;
  value: string;
}

// TODO: this function has fallback chain so it is hard to return enum and we don't have standardized status codes yet
export function getClaimStatus(claim: Claim): string {
  return claim.meta?.tag?.find((t) => t.system === CURRENT_STATUS_TAG_SYSTEM)?.code ?? claim.status ?? 'unknown';
}

export function assertValidClaimStatusField(field: ClaimStatusFieldKey, value: string | null): string {
  const resolved = value ?? '';
  if (!isValidClaimStatusValue(CLAIM_STATUS_FIELDS_BY_KEY[field], resolved)) {
    throw INVALID_INPUT_ERROR(`Invalid value "${resolved}" for claim status field "${field}"`);
  }
  return resolved;
}

// The claim's full meta.tag array with one status field changed: current status values plus the
// update (AR Stage entry runs the same stage-initialization rule used at claim creation), rebuilt
// while preserving every non-status tag. Committing (with its history record) lives in
// provenance.ts#applyClaimStatusField.
export function buildUpdatedClaimStatusTags(claim: Claim, field: ClaimStatusFieldKey, value: string): Coding[] {
  const values: ClaimStatusValues = { ...getClaimStatusValues(claim), [field]: value };
  const updatedValues = field === 'arStage' ? withArStageInitialization(values) : values;

  const statusSystems = new Set(CLAIM_STATUS_FIELDS.map((f) => f.system));
  return [
    ...(claim.meta?.tag ?? []).filter((t) => !t.system || !statusSystems.has(t.system)),
    ...claimStatusValuesToTags(updatedValues),
  ];
}

export function sortClaimInsurance(claim: Pick<Claim, 'insurance'>): NonNullable<Claim['insurance']> {
  return [...(claim.insurance ?? [])].sort((a, b) => a.sequence - b.sequence);
}

// FHIR Claim.insurance has cardinality 1..*, but purely self-pay claims (straight to Patient AR) have no
// real Coverage. We satisfy the cardinality with a stub insurance entry whose coverage is a logical
// reference (identifier only, no literal Coverage/<id> reference). Real coverages always carry
// coverage.reference, so the identifier.system marker unambiguously distinguishes the stub. The read
// endpoints key off coverage.reference, so the stub renders as blank in the UI.
export const NO_COVERAGE_SYSTEM = 'https://fhir.ottehr.com/billing/no-coverage';
export const NO_COVERAGE_DISPLAY = 'No insurance coverage';

type ClaimInsurance = NonNullable<Claim['insurance']>[number];

export function buildNoCoverageStub(): ClaimInsurance {
  return {
    sequence: 1,
    focal: true,
    coverage: {
      identifier: { system: NO_COVERAGE_SYSTEM, value: 'no-coverage' },
      display: NO_COVERAGE_DISPLAY,
    },
  };
}

export function isNoCoverageStub(entry: ClaimInsurance): boolean {
  return entry.coverage?.identifier?.system === NO_COVERAGE_SYSTEM;
}

export function getChargeItemDefinitionDefault(claim: Claim): ChargeItemDefinitionDefault {
  if (getExtensionValue(claim, CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL, 'valueReference')?.reference) {
    return 'non-insurance';
  }
  if (claimHasRealCoverage(claim.insurance)) {
    return 'insurance';
  }
  return 'self-pay';
}

// True when the claim carries at least one real (non-stub) coverage.
export function claimHasRealCoverage(insurance?: Claim['insurance']): boolean {
  return (insurance ?? []).some((entry) => !isNoCoverageStub(entry));
}

// Enforce the Claim.insurance invariant: strip the stub whenever a real coverage is present, and
// re-insert the stub when no real coverage remains. Real entries are re-sequenced 1..n with the
// first marked focal. Call this from every site that mutates Claim.insurance.
export function ensureClaimInsurance(insurance?: Claim['insurance']): NonNullable<Claim['insurance']> {
  const real = (insurance ?? []).filter((entry) => !isNoCoverageStub(entry));
  if (real.length === 0) return [buildNoCoverageStub()];
  return [...real]
    .sort((a, b) => a.sequence - b.sequence)
    .map((entry, idx) => ({ ...entry, sequence: idx + 1, focal: idx === 0 }));
}

// Resolve payer references — Oystehr RCM payer list URLs, or a billing-app custom insurance
// organization's direct Organization/{id} reference (see buildPayorReference) — to their Organizations.
export async function resolvePayersByRef(
  oystehr: Oystehr,
  refs: (string | undefined)[]
): Promise<Map<string, Organization>> {
  const byRef = new Map<string, Organization>();
  const uniqueRefs = [...new Set(refs.filter((r): r is string => !!r))];
  await Promise.all(
    uniqueRefs.map(async (ref) => {
      try {
        if (isPayerUrl(ref)) {
          byRef.set(ref, await oystehr.rcm.getPayerByUrl({ url: ref }));
        } else if (ref.startsWith('Organization/')) {
          byRef.set(ref, await resolvePayerOrganization(oystehr, ref.slice('Organization/'.length)));
        }
      } catch (err) {
        console.error(`Failed to resolve payer ${ref}:`, err);
      }
    })
  );
  return byRef;
}

// The identifier shown as a payer's "Payer ID" — the RCM identifier, or for a billing-app custom
// insurance organization (which has no RCM identifier), its "OTR-" business id.
export function resolvedPayerId(org: Organization | undefined): string | undefined {
  if (!org) return undefined;
  return getPayerId(org) ?? (isCustomInsuranceOrganization(org) ? getCustomInsuranceOrgBusinessId(org) : undefined);
}

// Payer display string used across billing: "Name (Payer ID)".
export function payerDisplay(org: Organization | undefined): string | undefined {
  if (!org) return undefined;
  const name = org.name ?? '';
  const payerId = resolvedPayerId(org) ?? '';
  if (name && payerId) return `${name} (${payerId})`;
  return name || payerId || undefined;
}

// Provider role: one tag system  (a provider can bill and/or render).
export const PROVIDER_ROLE_TAG = 'https://fhir.ottehr.com/billing/provider-role';
export const PROVIDER_ROLE_BILLING = 'billing';
export const PROVIDER_ROLE_RENDERING = 'rendering';
export const LICENSE_TAG = 'https://fhir.ottehr.com/billing/license-type';
// Stripe connected account whose payments belong to this billing provider, one account per TIN
export const STRIPE_ACCOUNT_IDENTIFIER_SYSTEM = 'https://fhir.ottehr.com/billing/stripe-account-id';

export const CHARGE_ITEM_DEFINITION_TYPE_SYSTEM = 'https://fhir.ottehr.com/billing/charge-item-definition-type';
export const CHARGE_ITEM_DEFINITION_DEFAULT_SYSTEM = 'https://fhir.ottehr.com/billing/charge-item-definition-default';

const CLINICAL_ID_SCAN_PAGE_SIZE = 200;

// A working copy can itself be copied, so a copy is not always one hop from its main Patient
export const MAX_COPY_CHAIN_HOPS = 10;

export const SOURCE_IDENTIFIER_SYSTEM = 'https://fhir.ottehr.com/billing/source-resource';
export const SOURCE_FRIENDLY_PATIENT_ID_EXTENSION =
  'https://extensions.fhir.ottehr.com/billing/source-friendly-patient-id';
export const SOURCE_FRIENDLY_PATIENT_ID_SYSTEM = 'https://fhir.ottehr.com/billing/source-friendly-patient-id';
export const ERA_CHECK_SYSTEM = 'https://identifiers.fhir.oystehr.com/era-check-number';
// CLP02 claim status code from the ERA, stamped on ClaimResponses by both Oystehr converters
export const ERA_STATUS_CODE_EXTENSION = 'https://extensions.fhir.oystehr.com/era-status-code';
// CLP01 patient control number and CLP07 payer claim control number (ICN), as echoed by the payer.
// Both arrive as ClaimResponse extensions, not identifiers.
export const ERA_PCN_EXTENSION = 'https://extensions.fhir.oystehr.com/era-pcn';
export const ERA_ICN_EXTENSION = 'https://extensions.fhir.oystehr.com/era-icn';
// SVC01 procedure code and SVC05 units, stamped on each ClaimResponse.item. The converter never
// writes the submitted lines onto the contained Claim, so these are the only line identity the
// remit itself carries.
export const ERA_ITEM_PROCEDURE_CODE_EXTENSION = 'https://extensions.fhir.oystehr.com/era-item-procedure-code';
export const ERA_ITEM_UNITS_EXTENSION = 'https://extensions.fhir.oystehr.com/era-item-units';
// LQ remark codes (RARC) on each ClaimResponse.item; one extension per code.
export const ERA_ITEM_REMARK_CODE_EXTENSION = 'https://extensions.fhir.oystehr.com/era-item-remark-code';
// Our own PaymentReconciliation extensions: where the ERA came from (ERA_SOURCE; absent on
// clearing-house ERAs), the paper remit's own dates, and a stamp every manual save rewrites so the
// resource version moves even when only claims changed.
export const ERA_SOURCE_EXTENSION = 'https://extensions.fhir.ottehr.com/billing/era-source';
export const ERA_REMIT_DATE_EXTENSION = 'https://extensions.fhir.ottehr.com/billing/era-remit-date';
export const ERA_DEPOSIT_DATE_EXTENSION = 'https://extensions.fhir.ottehr.com/billing/era-deposit-date';
export const ERA_LAST_EDITED_EXTENSION = 'https://extensions.fhir.ottehr.com/billing/era-last-edited';
// On a manually keyed ClaimResponse: points at the contained claim holding what the biller keyed
// (patient, lines, payee, member id). It keeps those contained resources referenced from the
// response even once `request` and `patient` point at a matched Claim, as FHIR requires of contained
// resources, so unmatching and editing can still read them back.
export const ERA_KEYED_CLAIM_EXTENSION = 'https://extensions.fhir.ottehr.com/billing/era-keyed-claim';
// X12 835 BPR04 payment method, on PaymentReconciliation.paymentIdentifier.type
export const X12_PAYMENT_METHOD_SYSTEM = 'https://x12.org/codes/payment-method-codes';
// Oystehr RCM tags each ClaimResponse it writes with its kind, and the claim-update subscription
// listens for `era`, so a remit keyed in by hand is tagged the same way.
export const RCM_CLAIM_RESPONSE_TYPE_TAG_SYSTEM = 'https://tags.fhir.oystehr.com/rcm-claim-response-type';
export const ERA_CLAIM_RESPONSE_TYPE_TAG: Coding = { system: RCM_CLAIM_RESPONSE_TYPE_TAG_SYSTEM, code: 'era' };
export const EXTENSION_CLAIM_ADMISSION_TYPE_CODE = 'https://extensions.fhir.oystehr.com/rcm-claim-admission-type-code';
export const EXTENSION_CLAIM_POINT_OF_ORIGIN_CODE =
  'https://extensions.fhir.oystehr.com/rcm-claim-point-of-origin-code';
export const EXTENSION_CLAIM_PATIENT_DISCHARGE_STATUS =
  'https://extensions.fhir.oystehr.com/rcm-claim-patient-discharge-status';
export const EXTENSION_CLAIM_FACILITY_TYPE_CODE = 'https://extensions.fhir.oystehr.com/rcm-claim-facility-type-code';
export const EXTENSION_CLAIM_FREQUENCY_CODE = 'https://extensions.fhir.oystehr.com/rcm-claim-frequency-code';
export const EXTENSION_CLAIM_MEDICARE_SECONDARY_CODE =
  'https://extensions.fhir.oystehr.com/rcm-claim-medicare-secondary-code';
export const CODE_SYSTEM_NUBC_REVENUE = 'https://www.nubc.org/CodeSystem/RevenueCodes';

export const CLAIM_PAYER_CLAIM_CONTROL_NUMBER_IDENTIFIER_SYSTEM = ottehrIdentifierSystem(
  'claim-payer-claim-control-number'
);
export const CLAIM_PAYER_CLAIM_CONTROL_NUMBER_INSURANCE_ORD_SYSTEM = ottehrCodeSystemUrl(
  'claim-payer-claim-control-number-insurance-ordinal'
);

export interface ClaimLineDrug {
  ndc: string;
  quantity: number;
  units: string;
}

// A line's medication (NDC + drug quantity/unit) is stored as its single item.detail entry; the NDC as 11 plain digits.
export const buildClaimItemDrugDetail = (drug: ClaimLineDrug | undefined): ClaimItemDetail[] | undefined =>
  drug
    ? [
        {
          sequence: 1,
          productOrService: { coding: [{ system: CODE_SYSTEM_NDC, code: ndcToDigits(drug.ndc) }] },
          quantity: { value: drug.quantity, unit: drug.units },
        },
      ]
    : undefined;

export const readClaimItemDrug = (item: ClaimItem): ClaimLineDrug | undefined => {
  const detail = item.detail?.find((d) => getCoding(d.productOrService, CODE_SYSTEM_NDC));
  const ndc = getCoding(detail?.productOrService, CODE_SYSTEM_NDC)?.code;
  if (!detail || !ndc) return undefined;
  return { ndc, quantity: detail.quantity?.value ?? 0, units: detail.quantity?.unit ?? 'UN' };
};

export const EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER =
  'https://extensions.fhir.oystehr.com/rcm-claim-item-ordering-provider';
// Manually entered ordering providers live in Claim.contained under ids with this prefix.
const CONTAINED_ORDERING_PROVIDER_ID_PREFIX = 'ordering-provider-';

export interface ClaimLineOrderingProvider {
  firstName: string;
  lastName: string;
  npi?: string;
  // FHIR id of an existing Practitioner
  providerId?: string;
}

const orderingProviderName = (provider: ClaimLineOrderingProvider): HumanName => ({
  family: provider.lastName,
  given: [provider.firstName],
});

// Points each claim item at its line's ordering provider (providers[i] belongs to claim.item[i])
// through an extension's valueReference. Only a Practitioner can be one: an existing Practitioner
// by reference, a manually entered one as a Practitioner contained in the claim (identical entries
// share one). Replaces the claim's previously contained ordering providers.
export function setClaimItemOrderingProviders(
  claim: Claim,
  providers: (ClaimLineOrderingProvider | undefined)[]
): void {
  const contained = (claim.contained ?? []).filter(
    (resource) => !resource.id?.startsWith(CONTAINED_ORDERING_PROVIDER_ID_PREFIX)
  );
  const containedIdByKey = new Map<string, string>();

  const reference = (provider: ClaimLineOrderingProvider): Reference => {
    const display = convertFhirNameToDisplayName(orderingProviderName(provider));
    if (provider.providerId) return { reference: `Practitioner/${provider.providerId}`, display };
    const key = JSON.stringify([provider.firstName, provider.lastName, provider.npi ?? '']);
    let id = containedIdByKey.get(key);
    if (!id) {
      id = `${CONTAINED_ORDERING_PROVIDER_ID_PREFIX}${containedIdByKey.size + 1}`;
      containedIdByKey.set(key, id);
      const practitioner: Practitioner = {
        resourceType: 'Practitioner',
        id,
        name: [orderingProviderName(provider)],
      };
      if (provider.npi) setNpi(practitioner, provider.npi);
      contained.push(practitioner);
    }
    return { reference: `#${id}`, display };
  };

  claim.item = claim.item?.map((item, i) => {
    const extension = (item.extension ?? []).filter((ext) => ext.url !== EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER);
    const provider = providers[i];
    if (provider) extension.push({ url: EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER, valueReference: reference(provider) });
    return { ...item, extension: extension.length ? extension : undefined };
  });
  claim.contained = contained.length ? contained : undefined;
}

// Drops the contained ordering providers no claim item references any more (e.g. after lines were
// removed), keeping everything else contained in the claim.
export function pruneUnreferencedOrderingProviders(claim: Claim): void {
  if (!claim.contained) return;
  const referenced = new Set(
    (claim.item ?? []).map(
      (item) =>
        item.extension?.find((ext) => ext.url === EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER)?.valueReference?.reference
    )
  );
  const contained = claim.contained.filter(
    (resource) => !resource.id?.startsWith(CONTAINED_ORDERING_PROVIDER_ID_PREFIX) || referenced.has(`#${resource.id}`)
  );
  claim.contained = contained.length ? contained : undefined;
}

// Existing Practitioners referenced as ordering providers must be there, so no item points at nothing.
export async function assertOrderingProvidersExist(
  oystehr: Oystehr,
  providers: (ClaimLineOrderingProvider | undefined)[]
): Promise<void> {
  const ids = [...new Set(providers.map((provider) => provider?.providerId).filter((id): id is string => !!id))];
  if (!ids.length) return;
  const found = await getResourcesFromBatchInlineRequests(oystehr, [`/Practitioner?_id=${ids.join(',')}`]);
  const missing = ids.filter((id) => !findRef(found, `Practitioner/${id}`));
  if (missing.length) throw INVALID_INPUT_ERROR(`Ordering provider Practitioner not found: ${missing.join(', ')}`);
}

// Ids of the existing Practitioners the claim's items reference as their ordering providers.
const orderingProviderIds = (claim: Claim): string[] => [
  ...new Set(
    (claim.item ?? [])
      .map(
        (item) =>
          item.extension?.find((ext) => ext.url === EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER)?.valueReference?.reference
      )
      .filter((ref): ref is string => !!ref?.startsWith('Practitioner/'))
      .map((ref) => ref.replace('Practitioner/', ''))
  ),
];

// The item's ordering provider, resolved from the claim's contained resources or, for an existing
// Practitioner, from `practitioners` (the ones fetchClaimGraph loads).
export function readClaimItemOrderingProvider(
  claim: Claim,
  item: ClaimItem,
  practitioners: Practitioner[]
): ClaimLineOrderingProvider | undefined {
  const valueReference = item.extension?.find((ext) => ext.url === EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER)
    ?.valueReference;
  const ref = valueReference?.reference;
  if (!ref) return undefined;

  const isContained = ref.startsWith('#');
  const practitioner = isContained
    ? claim.contained?.find((r): r is Practitioner => r.id === ref.slice(1) && r.resourceType === 'Practitioner')
    : findRef<Practitioner>(practitioners, ref);
  if (!practitioner) return undefined;

  const npi = getNPI(practitioner);
  return {
    firstName: practitioner.name?.[0]?.given?.join(' ') ?? '',
    lastName: practitioner.name?.[0]?.family ?? '',
    ...(npi ? { npi } : {}),
    // contained providers were entered by hand, so they carry no provider id
    ...(isContained ? {} : { providerId: practitioner.id }),
  };
}

export function getEraExtensionString(
  resource: Pick<ClaimResponse, 'extension'> | Pick<ClaimResponseItem, 'extension'>,
  url: string
): string | undefined {
  return resource.extension?.find((ext) => ext.url === url)?.valueString;
}
// Oystehr emits one Provenance per ERA (activity era-processing) whose targets are all resources
// created from that ERA — the PaymentReconciliation and its ClaimResponses. This is how a single
// ERA's resources are linked to each other.
export const PROVENANCE_ACTIVITY_TYPE_SYSTEM = 'http://hl7.org/fhir/ValueSet/provenance-activity-type';
export const ERA_PROCESSING_ACTIVITY_CODE = 'era-processing';
export const ERA_VOID_ACTIVITY_CODE = 'era-void';
export const INVOICE_VOID_ACTIVITY_CODE = 'invoice-void';

export function isEraProcessingProvenance(provenance: Pick<Provenance, 'activity'>): boolean {
  return provenance.activity?.coding?.some((coding) => coding.code === ERA_PROCESSING_ACTIVITY_CODE) ?? false;
}

export function copySourceRef(resource?: DomainResource): string | undefined {
  return resource?.extension?.find((e) => e.url === SOURCE_IDENTIFIER_SYSTEM)?.valueReference?.reference;
}

export function copySourceId(resource?: DomainResource): string | undefined {
  const ref = copySourceRef(resource);
  if (!ref) return undefined;
  return ref.includes('/') ? ref.slice(ref.lastIndexOf('/') + 1) : ref;
}

export function clinicalFriendlyIdOfCopy(patient: Patient): string | undefined {
  return patient.extension?.find((e) => e.url === SOURCE_FRIENDLY_PATIENT_ID_EXTENSION)?.valueString;
}

export function clinicalPatientIdentifier(clinicalPatientId: string): Identifier {
  return {
    system: SOURCE_IDENTIFIER_SYSTEM,
    value: clinicalPatientId,
  };
}

export function clinicalFriendlyIdIdentifier(friendlyId: string): Identifier {
  return {
    system: SOURCE_FRIENDLY_PATIENT_ID_SYSTEM,
    value: friendlyId,
  };
}

export function identifierSearchToken(identifier: Identifier): string {
  return `${identifier.system}|${identifier.value}`;
}

export async function searchPatientsByClinicalIds({
  oystehr,
  baseSearchParams,
  offset,
  pageSize,
  uuid,
  friendlyId,
}: {
  oystehr: Oystehr;
  baseSearchParams: SearchParam[];
  offset: number;
  pageSize: number;
  uuid?: string;
  friendlyId?: string;
}): Promise<{ total: number; results: Patient[] }> {
  // creates an OR search
  const identifierTokens = [
    ...(uuid ? [identifierSearchToken(clinicalPatientIdentifier(uuid))] : []),
    ...(friendlyId ? [identifierSearchToken(clinicalFriendlyIdIdentifier(friendlyId))] : []),
  ];

  if (identifierTokens.length > 0) {
    const indexed = await oystehr.fhir.search<Patient>({
      resourceType: 'Patient',
      params: [
        ...baseSearchParams,
        {
          name: 'identifier',
          value: identifierTokens.join(','),
        },
        {
          name: '_count',
          value: String(pageSize),
        },
        {
          name: '_offset',
          value: String(offset),
        },
      ],
    });
    const results = indexed.unbundle();
    if (results.length > 0) {
      return {
        total: indexed.total ?? results.length,
        results,
      };
    }
  }

  return { total: 0, results: [] };
}

export interface ClinicalPatientIds {
  clinicalId?: string;
  clinicalFriendlyId?: string;
  workingCopyParentId?: string;
}

export async function resolveClinicalPatientIds({
  oystehr,
  patient,
  fetchBillingPatient = (id) => findById<Patient>(oystehr, 'Patient', id),
}: {
  oystehr: Oystehr;
  patient: Patient;
  fetchBillingPatient?: (id: string) => Promise<Patient | undefined>;
}): Promise<ClinicalPatientIds> {
  const sourceId = copySourceId(patient);
  if (!isWorkingCopy(patient)) {
    return {
      clinicalId: sourceId,
      clinicalFriendlyId: clinicalFriendlyIdOfCopy(patient),
    };
  }
  const main = await findMainPatientOfWorkingCopy({
    patient,
    sourceId,
    fetchBillingPatient,
  });
  return {
    clinicalId: main ? copySourceId(main) : undefined,
    clinicalFriendlyId: (main ? clinicalFriendlyIdOfCopy(main) : undefined) ?? clinicalFriendlyIdOfCopy(patient),
    workingCopyParentId: sourceId,
  };
}

async function findMainPatientOfWorkingCopy({
  patient,
  sourceId,
  fetchBillingPatient,
}: {
  patient: Patient;
  sourceId?: string;
  fetchBillingPatient: (id: string) => Promise<Patient | undefined>;
}): Promise<Patient | undefined> {
  const visited = new Set<string>(patient.id ? [patient.id] : []);
  let ancestorId = sourceId;
  if (!ancestorId) return noMainPatient(patient, 'it has no source reference');
  for (let hop = 0; hop < MAX_COPY_CHAIN_HOPS; hop++) {
    if (visited.has(ancestorId)) return noMainPatient(patient, `the chain cycles back to Patient/${ancestorId}`);
    visited.add(ancestorId);
    const ancestor = await fetchBillingPatient(ancestorId);
    if (!ancestor) return noMainPatient(patient, `Patient/${ancestorId} in the chain no longer exists`);
    if (!isWorkingCopy(ancestor)) return ancestor;
    const nextAncestorId = copySourceId(ancestor);
    if (!nextAncestorId) return noMainPatient(patient, `Patient/${ancestorId} in the chain has no source reference`);
    ancestorId = nextAncestorId;
  }
  return noMainPatient(patient, `the chain is deeper than ${MAX_COPY_CHAIN_HOPS} hops`);
}

// A copy that resolves no main patient is written with no clinical identifiers, which nothing
// downstream can tell apart from a copy that never had a clinical patient, so say which chain broke.
function noMainPatient(patient: Patient, reason: string): undefined {
  console.warn(`No main billing Patient resolved for working copy Patient/${patient.id}: ${reason}`);
  return undefined;
}

export async function searchOnClinicalIDs(
  oystehr: Oystehr,
  baseSearchParams: SearchParam[],
  baseOffset: number,
  basePageSize: number,
  uuid?: string,
  friendlyId?: string
): Promise<{ total: number; results: Patient[] }> {
  let results: Patient[] = [];
  await fetchAllPages(async (offset, count) => {
    const response = oystehr.fhir.search<Patient>({
      resourceType: 'Patient',
      params: [
        ...baseSearchParams,
        {
          name: '_count',
          value: String(count),
        },
        {
          name: '_offset',
          value: String(offset),
        },
      ],
    });
    results.push(...(await response).unbundle());
    return response;
  }, CLINICAL_ID_SCAN_PAGE_SIZE);
  if (uuid || friendlyId) {
    results = results.filter(
      (p) => (!!uuid && copySourceId(p) === uuid) || (!!friendlyId && clinicalFriendlyIdOfCopy(p) === friendlyId)
    );
  }
  const total = results.length;
  results = results.slice(baseOffset, baseOffset + basePageSize);
  return { total, results };
}

export function billingCopyMatches<T extends Resource>(stored: T, copy: T): boolean {
  try {
    deepStrictEqual(withoutMeta(stored), withoutMeta(copy));
    return true;
  } catch {
    return false;
  }
}

function withoutMeta<T extends Resource>(resource: T): Omit<T, 'meta'> {
  const fields = { ...resource };
  delete fields.meta;
  return fields;
}

// Claim.MD stamps the check number as a searchable identifier; process-era only sets
// paymentIdentifier.
export function getEraCheckNumber(
  pr: Pick<PaymentReconciliation, 'identifier' | 'paymentIdentifier'>
): string | undefined {
  return pr.identifier?.find((id) => id.system === ERA_CHECK_SYSTEM)?.value ?? pr.paymentIdentifier?.value;
}

// Where an ERA came from. Manual and imported ERAs carry the era-source extension; unmarked ones
// are clearing-house deliveries. Nothing on the resource tells the two Oystehr-written kinds apart
// (neither carries the era-check-number identifier), so X12 imports from before the marker read as
// clearing house.
export function getEraSource(pr: Pick<PaymentReconciliation, 'extension'>): EraSource {
  const marked = pr.extension?.find((ext) => ext.url === ERA_SOURCE_EXTENSION)?.valueCode;
  if (marked === ERA_SOURCE.manual || marked === ERA_SOURCE.x12Import) return marked;
  return ERA_SOURCE.clearingHouse;
}

export function eraCheckNumberMatches(
  pr: Pick<PaymentReconciliation, 'identifier' | 'paymentIdentifier'>,
  checkNumber: string
): boolean {
  const normalizedCheckNumber = checkNumber.trim().toLowerCase();
  if (!normalizedCheckNumber) return false;
  const stored = getEraCheckNumber(pr)?.trim().toLowerCase();
  return !!stored && stored === normalizedCheckNumber;
}

export const CLAIM_PCN_IDENTIFIER_SYSTEM = 'https://identifiers.fhir.oystehr.com/rcm-claim-patient-control-number';

export function getClaimPcn(claim: Pick<Claim, 'id' | 'identifier'>): string | undefined {
  return claim.identifier?.find((id) => id.system === CLAIM_PCN_IDENTIFIER_SYSTEM)?.value;
}

export const TAG_CODE_SYSTEM = 'https://fhir.ottehr.com/billing/tag';
export const TAG_DESCRIPTION_URL = 'https://fhir.ottehr.com/billing/tag-description';

export function isSystemTag(tag: Basic): boolean {
  return isSystemManagedTagName(tag.code?.text);
}

// All tag definitions in the tags feature (Basic resources; the name lives in code.text), newest
// first. The one search behind both the Tags page (search-billing-tags) and the tag-existence
// validations, so the two can't diverge.
export async function searchTagBasics(oystehr: Oystehr): Promise<Basic[]> {
  return getAllFhirSearchPages<Basic>(
    {
      resourceType: 'Basic',
      params: [
        { name: 'code', value: `${TAG_CODE_SYSTEM}|tag` },
        { name: '_sort', value: '-_lastUpdated' },
      ],
    },
    oystehr
  );
}

// Names of the defined tags — used to validate tag references before they are written onto claims
// or into rules.
export async function fetchDefinedTagNames(oystehr: Oystehr): Promise<Set<string>> {
  const basics = await searchTagBasics(oystehr);
  return new Set(basics.map((tag) => tag.code?.text).filter((name): name is string => !!name));
}

export async function countClaimsByTag(oystehr: Oystehr, tagNames: string[]): Promise<Map<string, number | undefined>> {
  return countResourcesByTag(oystehr, 'Claim', CLAIM_TAG_SYSTEM, tagNames);
}

export async function countErasByTag(oystehr: Oystehr, tagNames: string[]): Promise<Map<string, number | undefined>> {
  return countResourcesByTag(oystehr, 'PaymentReconciliation', ERA_TAG_SYSTEM, tagNames);
}

// How many claims and ERAs carry each tag; undefined when either count could not be read.
export async function countTagUsage(oystehr: Oystehr, tagNames: string[]): Promise<Map<string, number | undefined>> {
  const [claimCounts, eraCounts] = await Promise.all([
    countClaimsByTag(oystehr, tagNames),
    countErasByTag(oystehr, tagNames),
  ]);
  return new Map(
    tagNames.map((name) => {
      const claims = claimCounts.get(name);
      const eras = eraCounts.get(name);
      return [name, claims === undefined || eras === undefined ? undefined : claims + eras];
    })
  );
}

async function countResourcesByTag(
  oystehr: Oystehr,
  resourceType: 'Claim' | 'PaymentReconciliation',
  tagSystem: string,
  tagNames: string[]
): Promise<Map<string, number | undefined>> {
  const counts = new Map<string, number | undefined>();
  if (tagNames.length === 0) return counts;

  const requests: BatchInputGetRequest[] = tagNames.map((name) => ({
    method: 'GET',
    url: `${resourceType}?_tag=${tagSystem}|${name}&_total=accurate&_count=0`,
  }));

  const batchResult = await oystehr.fhir.batch<FhirResource>({ requests });

  tagNames.forEach((name, index) => {
    const searchset = batchResult.entry?.[index]?.resource as Bundle | undefined;
    counts.set(name, searchset?.resourceType === 'Bundle' ? searchset.total : undefined);
  });

  return counts;
}

// The names of the tags applied to an ERA.
export function getEraTagNames(era: PaymentReconciliation): string[] {
  return (era.meta?.tag ?? [])
    .filter((tag) => tag.system === ERA_TAG_SYSTEM && tag.code)
    .map((tag) => tag.code as string);
}

// A claim's billable period spans its service lines: the earliest service start and the latest
// service end across all items. Used at claim creation so UB-04 admission/discharge dates default
// to the actual span of care rather than being left blank.
export function deriveClaimBillablePeriod(items: ClaimItem[] | undefined): Period | undefined {
  const millis = (date: string): number => DateTime.fromISO(date).toMillis();
  const start = (items ?? [])
    .map((item) => item.servicedPeriod?.start ?? item.servicedDate)
    .filter((date): date is string => !!date)
    .sort((a, b) => millis(a) - millis(b))
    .at(0);
  const end = (items ?? [])
    .map((item) => item.servicedPeriod?.end ?? item.servicedDate)
    .filter((date): date is string => !!date)
    .sort((a, b) => millis(a) - millis(b))
    .at(-1);
  return start ? { start, end } : undefined;
}

// A claim built from an encounter reflects the encounter's actual course of care rather than its
// service lines: billablePeriod.start is when the visit first became billable (arrived, falling back
// to intake, falling back to provider, in case an earlier status was never recorded), and
// billablePeriod.end is when the visit was discharged. Uses the most recent occurrence of each status
// since a visit's status can move backward and forward through the same status more than once.
export function deriveClaimBillablePeriodFromEncounter(encounter: Encounter): Period | undefined {
  const statusHistory = getVisitStatusHistory(encounter);
  const start =
    statusHistory.findLast((entry) => entry.status === 'arrived')?.period.start ??
    statusHistory.findLast((entry) => entry.status === 'intake')?.period.start ??
    statusHistory.findLast((entry) => entry.status === 'provider')?.period.start;
  const end = statusHistory.findLast((entry) => entry.status === 'discharged')?.period.start;
  return start ? { start, end } : undefined;
}

// Re-point careTeam sequence 1 (the rendering provider) at `provider`, preserving other members,
// and point every service line at it. The one careTeam shape both the claim editor
// (update-billing-claim) and the rules engine write.
// Mark rendering provider as an attending provider.
export function setClaimRenderingProviderCareTeam(claim: Claim, provider: Reference): void {
  claim.careTeam = [
    {
      sequence: 1,
      provider,
      role: {
        coding: [
          {
            system: CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE,
            code: '82',
          },
        ],
      },
    },
    {
      sequence: 2,
      provider,
      role: {
        coding: [
          {
            system: CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE,
            code: '71',
          },
        ],
      },
    },
    ...(claim.careTeam ?? []).filter((member) => member.sequence !== 1 && member.sequence !== 2),
  ];
  claim.item = claim.item?.map((item) => ({
    ...item,
    careTeamSequence: Array.from(new Set([1, 2, ...(item.careTeamSequence ?? [])])),
  }));
}

export const getClaimRenderingCareTeamMember = (claim: Claim): ClaimCareTeam | undefined =>
  claim.careTeam?.find((member) => member.sequence === 1);

export const CLAIM_CARE_TEAM_ROLE_CODE = {
  referring: 'DN',
  ordering: 'DK',
  supervising: 'DQ',
} as const;
export type ClaimCareTeamRole = keyof typeof CLAIM_CARE_TEAM_ROLE_CODE;

const careTeamMemberHasRole = (member: ClaimCareTeam, role: ClaimCareTeamRole): boolean =>
  !!member.role?.coding?.some(
    (coding) =>
      coding.system === CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE &&
      coding.code === CLAIM_CARE_TEAM_ROLE_CODE[role]
  );

export const getClaimCareTeamRoleMember = (claim: Claim, role: ClaimCareTeamRole): ClaimCareTeam | undefined =>
  claim.careTeam?.find((member) => careTeamMemberHasRole(member, role));

export function setClaimCareTeamRoleProvider(
  claim: Claim,
  role: ClaimCareTeamRole,
  provider: Reference | undefined
): void {
  const careTeam = claim.careTeam ?? [];
  const existing = careTeam.find((member) => careTeamMemberHasRole(member, role));
  if (!provider) {
    if (!existing) return;
    const others = careTeam.filter((member) => member !== existing);
    claim.careTeam = others.length ? others : undefined;
    claim.item = claim.item?.map((item) => {
      if (!item.careTeamSequence?.includes(existing.sequence)) return item;
      const sequences = item.careTeamSequence.filter((sequence) => sequence !== existing.sequence);
      return { ...item, careTeamSequence: sequences.length ? sequences : undefined };
    });
    return;
  }
  if (existing) {
    claim.careTeam = careTeam.map((member) => (member === existing ? { ...member, provider } : member));
    return;
  }
  const sequence = Math.max(2, ...careTeam.map((member) => member.sequence)) + 1;
  claim.careTeam = [
    ...careTeam,
    {
      sequence,
      provider,
      role: {
        coding: [{ system: CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE, code: CLAIM_CARE_TEAM_ROLE_CODE[role] }],
      },
    },
  ];
}

const PROTECTED_OVERRIDE_KEYS = new Set(['id', 'meta', 'resourceType', 'extension']);

export function sanitizeOverrides(overrides?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!overrides) return undefined;
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(overrides)) {
    if (!PROTECTED_OVERRIDE_KEYS.has(key)) clean[key] = value;
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

// Working copy visibility convention:
// List pages (default view): exclude working copies (only show billing originals)
// List pages (active search): also exclude working copies
// Autocomplete dropdowns (Create Claim, etc.): never include working copies
export const EXCLUDE_WORKING_COPIES_PARAMS = [
  { name: '_tag:not', value: `${BILLING_WORKING_COPY_TAG.system}|${BILLING_WORKING_COPY_TAG.code}` },
];

declare const billingScope: unique symbol;

// The client createBillingClient makes, whose FHIR reads and writes see only billing-tagged resources.
// ottehr/billing-fhir-client-only tells it from other clients by this type, so billing code can't get
// another client unnoticed. The brand is keyed by a symbol nothing else can name, so only this factory
// makes one.
export interface BillingOystehr extends Oystehr {
  readonly [billingScope]: true;
}

export function createBillingClient(
  token: string,
  secrets: Secrets | null,
  overrides?: Partial<OystehrConfig>
): BillingOystehr {
  // eslint-disable-next-line ottehr/billing-fhir-client-only -- the billing client factory, which sets the workspace tag
  return new Oystehr({
    accessToken: token,
    services: {
      fhirApiUrl: getSecret(SecretsKeys.FHIR_API, secrets).replace(/\/r4/g, ''),
      projectApiUrl: getSecret(SecretsKeys.PROJECT_API, secrets),
      zambdaApiUrl: zambdaApiUrlOverride(),
    },
    ...overrides,
    workspaceTag: BILLING_RESOURCE_TAG,
  }) as BillingOystehr;
}

declare const unscopedScope: unique symbol;

// The client createEraReadClient makes, which sees untagged and billing-tagged resources alike: for code
// that must see resources before they are tagged, or that nothing tags. Billing code that needs one gets
// it with a justified exception to ottehr/billing-fhir-client-only, then uses it like any other client.
export interface UnscopedOystehr extends Oystehr {
  readonly [unscopedScope]: true;
}

// ERA resources are untagged by Oystehr
export function createEraReadClient(token: string, secrets: Secrets | null): UnscopedOystehr {
  // eslint-disable-next-line ottehr/billing-fhir-client-only -- the unscoped client factory
  return new Oystehr({
    accessToken: token,
    services: {
      fhirApiUrl: getSecret(SecretsKeys.FHIR_API, secrets).replace(/\/r4/g, ''),
      projectApiUrl: getSecret(SecretsKeys.PROJECT_API, secrets),
      zambdaApiUrl: zambdaApiUrlOverride(),
    },
  }) as UnscopedOystehr;
}

export async function findById<T extends FhirResource>(
  oystehr: Oystehr,
  resourceType: T['resourceType'],
  id: string
): Promise<FhirResourceReturnValue<T> | undefined> {
  const result = await oystehr.fhir.search<T>({
    resourceType,
    params: [
      {
        name: '_id',
        value: id,
      },
    ],
  });
  return result.unbundle()[0] as FhirResourceReturnValue<T>;
}

export async function fetchById<T extends FhirResource>(
  oystehr: Oystehr,
  resourceType: T['resourceType'],
  id: string
): Promise<FhirResourceReturnValue<T>> {
  const resource = await findById<T>(oystehr, resourceType, id);
  if (!resource) throw FHIR_RESOURCE_NOT_FOUND(resourceType);
  return resource;
}

// An engine's singleton rules List (undefined when no rules have been configured for it yet).
export async function findRulesEngineList(oystehr: Oystehr, engine: RulesEngineType): Promise<List | undefined> {
  const result = await oystehr.fhir.search<List>({
    resourceType: 'List',
    params: [{ name: '_tag', value: `${RULES_ENGINE_TAG_SYSTEM}|${RULES_ENGINE_FHIR[engine].listCode}` }],
  });
  return result.unbundle()[0];
}

// listToRules with malformed-rule observability: each unparseable rule (returned as a disabled
// placeholder) is also reported to Sentry, with the rule's identity as event tags.
export async function listToRulesReportingMalformed(list: List, env: string): Promise<BillingRule[]> {
  const failures: { error: unknown; tags: Record<string, string> }[] = [];
  const rules = listToRules(list, (error, { ruleId, ruleName }) =>
    failures.push({ error, tags: { ruleId, ruleName } })
  );
  await Promise.all(failures.map(({ error, tags }) => sendErrors(error, env, tags)));
  return rules;
}

/**
 * The rules engine responsible for a claim, decided by its AR Stage:
 * - Insurance Payer AR -> Claim Submission Rules
 * - Non-insurance Payer AR -> Non-Insurance Payer Pre-Invoice Rules
 * - Insurance Payer AR + Adjudicated AR Status -> Post-Adjudication Rules
 * - Patient AR -> Patient AR Pre-Invoice Rules
 * Undefined when no engine applies. If an override is provided, that will be used instead.
 *
 * An engine runs automatically only when a claim is created in its stage. Changing an existing
 * claim's AR Stage never runs an engine — set-billing-claim-status holds the claim instead, and the
 * biller runs the rules explicitly (Submit claim / Prepare for invoice).
 */
export function determineRulesEngineForClaim(
  claim: Claim,
  engineOverride?: RulesEngineType
): RulesEngineType | undefined {
  if (engineOverride) return engineOverride;
  const arStage = getClaimStatusFieldValue(claim, CLAIM_STATUS_FIELDS_BY_KEY.arStage);
  const insuranceARStatus = getClaimStatusFieldValue(claim, CLAIM_STATUS_FIELDS_BY_KEY.insuranceArStatus);
  if (arStage === AR_STAGE.insurancePayer && insuranceARStatus === 'adjudicated') return 'post-adjudication';
  if (arStage === AR_STAGE.insurancePayer) return 'claim-submission';
  if (arStage === AR_STAGE.nonInsurancePayer) return 'non-insurance-payer-pre-invoice';
  if (arStage === AR_STAGE.patient) return 'patient-ar-pre-invoice';
  return undefined;
}

// Enqueue a rules engine for a claim; a Subscription runs it asynchronously. The claim is already
// committed when this runs, so a kickoff failure must not fail the request (a retry would create a
// duplicate claim) — that is why the catch lives here rather than in the callers: the failure is
// logged and reported to Sentry, and the engine can be run on demand via run-billing-rules-engine.
export async function kickOffRulesEngine(
  oystehr: Oystehr,
  engine: RulesEngineType,
  claimId: string,
  requester: Reference,
  secrets: Secrets | null
): Promise<void> {
  // Resolved before the try so the best-effort catch cannot itself throw on a missing secret.
  const env = getSecret(SecretsKeys.ENVIRONMENT, secrets);
  try {
    await oystehr.fhir.create<Task>(buildRulesEngineKickoffTask(engine, claimId, false, requester));
  } catch (error) {
    console.error(`Failed to enqueue ${engine} rules-engine Task for Claim/${claimId}:`, error);
    await sendErrors(error, env, { claimId, engine });
  }
}

// The claim plus the working-copy resources it references, resolved from the claim's own references.
// Shared by the claim detail endpoint and the rules engine so "what makes up a claim" is fetched one
// way. Coverages are ordered focal-first (the focal entry is the authoritative primary).
export interface ClaimGraph {
  claim: Claim;
  patient?: Patient;
  billingProvider?: Practitioner | Organization;
  serviceFacility?: Location;
  coverages: Coverage[];
  renderingProvider?: Practitioner | Organization;
  // Existing Practitioners the service lines reference as their ordering providers.
  orderingProviders: Practitioner[];
  // Working-copy subscriber RelatedPersons of the fetched coverages.
  subscribers: RelatedPerson[];
  // Attachments
  documentReferences: DocumentReference[];
}

export async function fetchClaimGraph(oystehr: Oystehr, claimId: string): Promise<ClaimGraph> {
  const bundle = await oystehr.fhir.search<Claim>({
    resourceType: 'Claim',
    params: [
      { name: '_id', value: claimId },
      { name: '_include', value: 'Claim:patient' },
      { name: '_include', value: 'Claim:provider' },
      { name: '_include', value: 'Claim:facility' },
    ],
  });
  const resources = bundle.unbundle() as Resource[];
  const claim = resources.find((r) => r.resourceType === 'Claim' && r.id === claimId) as Claim | undefined;
  if (!claim) throw FHIR_RESOURCE_NOT_FOUND('Claim');

  const patient = findRef<Patient>(resources, claim.patient?.reference);
  const billingProvider = findRef<Practitioner | Organization>(resources, claim.provider?.reference);
  const serviceFacility = findRef<Location>(resources, claim.facility?.reference);

  // Coverages (with their subscribers) and the rendering provider live behind references the
  // initial _include can't follow, so they are fetched in one follow-up batch.
  const coverageRefs = [...sortClaimInsurance(claim)]
    .sort((a, b) => (b.focal ? 1 : 0) - (a.focal ? 1 : 0))
    .map((entry) => entry.coverage?.reference)
    .filter((ref): ref is string => !!ref && ref.startsWith('Coverage/'));
  const renderingRef = getClaimRenderingCareTeamMember(claim)?.provider?.reference;

  const queries = coverageRefs.map(
    (ref) => `/Coverage?_id=${ref.replace('Coverage/', '')}&_include=Coverage:subscriber`
  );
  if (renderingRef && (renderingRef.startsWith('Practitioner/') || renderingRef.startsWith('Organization/'))) {
    const [type, id] = renderingRef.split('/');
    queries.push(`/${type}?_id=${id}`);
  }
  const orderingIds = orderingProviderIds(claim);
  if (orderingIds.length) queries.push(`/Practitioner?_id=${orderingIds.join(',')}`);

  // Any DocumentReference resources referenced in supportingInfo entries cannot be _include'd
  queries.push(
    ...(claim.supportingInfo ?? [])
      .filter(
        (
          supportingInfo
        ): supportingInfo is Omit<ClaimSupportingInfo, 'valueReference'> & { valueReference: Reference } =>
          !!supportingInfo.valueReference && !!supportingInfo.valueReference.reference
      )
      .map(
        (supportingInfo) =>
          `/${supportingInfo.valueReference.reference?.split('/')[0]}?_id=${getIdFromReference(
            supportingInfo.valueReference.reference
          )}`
      )
  );

  const followUp = queries.length ? await getResourcesFromBatchInlineRequests(oystehr, queries) : [];

  const coverages = coverageRefs
    .map((ref) => followUp.find((r) => r.resourceType === 'Coverage' && r.id === ref.replace('Coverage/', '')))
    .filter((c): c is Coverage => !!c);
  const renderingId = getIdFromReference(renderingRef);
  const renderingProvider = renderingId
    ? (followUp.find(
        (r) => r.id === renderingId && (r.resourceType === 'Practitioner' || r.resourceType === 'Organization')
      ) as Practitioner | Organization | undefined)
    : undefined;
  const subscribers = followUp.filter((r): r is RelatedPerson => r.resourceType === 'RelatedPerson');
  const documentReferences = followUp.filter((r): r is DocumentReference => r.resourceType === 'DocumentReference');
  const orderingProviders = orderingIds
    .map((ordId) => findRef<Practitioner>(followUp, `Practitioner/${ordId}`))
    .filter((practitioner): practitioner is Practitioner => !!practitioner);

  return {
    claim,
    patient,
    billingProvider,
    serviceFacility,
    coverages,
    renderingProvider,
    orderingProviders,
    subscribers,
    documentReferences,
  };
}

export async function fetchErasForClaim(
  oystehr: Oystehr,
  claimId: string
): Promise<{
  claimResponses: ClaimResponse[];
  paymentReconciliationIdByClaimResponseId: Map<string, string>;
  paymentReconciliationById: Map<string, PaymentReconciliation>;
}> {
  const erasByClaimId = await fetchClaimResponsesByClaimIds(oystehr, [claimId]);
  const claimResponses = sortClaimResponsesByOldestFirst(erasByClaimId.get(claimId) ?? []);
  const { paymentReconciliations, paymentReconciliationIdByClaimResponseId } = await fetchClaimEraLinks(
    oystehr,
    claimResponses
  );
  const paymentReconciliationById = new Map(
    paymentReconciliations.map((paymentReconciliation) => [paymentReconciliation.id ?? '', paymentReconciliation])
  );
  return {
    claimResponses,
    paymentReconciliationIdByClaimResponseId,
    paymentReconciliationById,
  };
}

export async function buildClaimRemits(
  oystehr: Oystehr,
  claim: Claim,
  claimResponses: ClaimResponse[],
  paymentReconciliationIdByClaimResponseId: Map<string, string>,
  paymentReconciliationById: Map<string, PaymentReconciliation>,
  payersByRefParam?: Map<string, Organization>
): Promise<ClaimRemit[]> {
  const payersByRef =
    payersByRefParam ??
    (await resolvePayersByRef(oystehr, [
      ...claimResponses.map((era) => era.insurer?.reference),
      ...paymentReconciliationById
        .values()
        .map((paymentReconciliation) => paymentReconciliation.paymentIssuer?.reference),
    ]));
  return [...claimResponses].reverse().map((cr) => {
    const amounts = extractClaimResponseAmounts(cr);
    const era = paymentReconciliationById.get(paymentReconciliationIdByClaimResponseId.get(cr.id ?? '') ?? '');
    // the ERA's paymentIssuer outranks ClaimResponse.insurer, which a manual match may have corrupted
    const issuerRef = era?.paymentIssuer?.reference;
    const payer =
      (issuerRef ? payersByRef.get(issuerRef) : undefined) ??
      (cr.insurer?.reference ? payersByRef.get(cr.insurer.reference) : undefined);
    return {
      claimResponseId: cr.id ?? '',
      date: cr.created ?? '',
      payerName: payer?.name ?? cr.insurer?.display ?? '',
      eraStatusCode: asEraClaimStatusCode(
        cr.extension?.find((ext) => ext.url === ERA_STATUS_CODE_EXTENSION)?.valueString
      ),
      allowed: amounts.allowed ?? null,
      paid: amounts.paid,
      patientResp: amounts.patientResp ?? null,
      adjustments: extractRemitAdjustments(cr),
      paymentReconciliationId: era?.id ?? '',
      checkNumber: era ? getEraCheckNumber(era) ?? '' : '',
      checkDate: era?.paymentDate ?? '',
      serviceLines: buildEraRemitServiceLines(cr, claim),
    };
  });
}

export function getTag(resource: Resource, system: string): string | undefined {
  return resource.meta?.tag?.find((t) => t.system === system)?.code;
}

// Valid 1-based pointers into the claim's diagnosis list; falls back to the first diagnosis.
export function buildDiagnosisSequence(pointers: number[] | undefined, diagnosisCount: number): number[] | undefined {
  const valid = [...new Set((pointers ?? []).filter((p) => p <= diagnosisCount))];
  if (valid.length) return valid;
  return diagnosisCount ? [1] : undefined;
}

// A resource can carry multiple tags in the same system (e.g. both provider roles), so check (system, code).
export function hasTag(resource: Resource, system: string, code: string): boolean {
  return resource.meta?.tag?.some((t) => t.system === system && t.code === code) ?? false;
}

// Taxonomy is stored as a ZZ-typed identifier
export function getTaxonomy(resource: Practitioner | Organization): string {
  return (
    resource.identifier?.find(
      (id) =>
        id.type?.coding?.some(
          (c) => c.system === CODE_SYSTEM_CLAIM_SECONDARY_IDENTIFIER_TYPE && c.code === FHIR_IDENTIFIER_CODE_TAXONOMY
        )
    )?.value ?? ''
  );
}

export function formatAddress(addr?: { line?: string[]; city?: string; state?: string; postalCode?: string }): string {
  if (!addr) return '';
  return [...(addr.line ?? []), addr.city, addr.state, addr.postalCode].filter(Boolean).join(', ');
}

export function toAddressParts(addr?: Address): {
  line1: string;
  line2: string;
  city: string;
  state: string;
  postalCode: string;
} {
  return {
    line1: addr?.line?.[0] ?? '',
    line2: addr?.line?.[1] ?? '',
    city: addr?.city ?? '',
    state: addr?.state ?? '',
    postalCode: addr?.postalCode ?? '',
  };
}

export function buildAddress(parts: {
  line1?: string;
  line2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
}): Address {
  const line = [parts.line1, parts.line2].filter((l): l is string => !!l);
  return {
    ...(line.length ? { line } : {}),
    city: parts.city,
    state: parts.state,
    postalCode: parts.postalCode,
  };
}

export function setTaxId(resource: Practitioner | Organization, taxId: string): void {
  const isTax = (id: Identifier): boolean =>
    !!id.type?.coding?.some(
      (tc) =>
        tc.system === FHIR_IDENTIFIER_SYSTEM &&
        (tc.code === FHIR_IDENTIFIER_CODE_TAX_EMPLOYER || tc.code === FHIR_IDENTIFIER_CODE_TAX_SS)
    );
  const identifier = resource.identifier ?? [];
  const existing = identifier.find(isTax);
  if (taxId) {
    if (existing) existing.value = taxId;
    else {
      identifier.push({
        type: { coding: [{ system: FHIR_IDENTIFIER_SYSTEM, code: FHIR_IDENTIFIER_CODE_TAX_EMPLOYER }] },
        value: taxId,
      });
    }
    resource.identifier = identifier;
  } else if (existing) {
    resource.identifier = identifier.filter((id) => !isTax(id));
  }
}

export function setTaxonomy(resource: Practitioner | Organization, taxonomyCode: string): void {
  const isTaxonomy = (id: Identifier): boolean =>
    !!id.type?.coding?.some(
      (tc) => tc.system === CODE_SYSTEM_CLAIM_SECONDARY_IDENTIFIER_TYPE && tc.code === FHIR_IDENTIFIER_CODE_TAXONOMY
    );
  const identifier = resource.identifier ?? [];
  const existing = identifier.find(isTaxonomy);
  if (taxonomyCode) {
    if (existing) existing.value = taxonomyCode;
    else {
      identifier.push({
        type: {
          coding: [{ system: CODE_SYSTEM_CLAIM_SECONDARY_IDENTIFIER_TYPE, code: FHIR_IDENTIFIER_CODE_TAXONOMY }],
        },
        value: taxonomyCode,
      });
    }
    resource.identifier = identifier;
  } else if (existing) {
    resource.identifier = identifier.filter((id) => !isTaxonomy(id));
  }
}

// The license is an SL-typed identifier whose value is type + number + two-letter state code
// (e.g. "MD01234TX"). Type codes vary in length and some prefix others (PA/PAR), so the type is also
// kept as a meta tag, which is what lets the value be split back into its parts.
const isStateLicense = (id: Identifier): boolean =>
  !!id.type?.coding?.some(
    (tc) => tc.system === CODE_SYSTEM_CLAIM_SECONDARY_IDENTIFIER_TYPE && tc.code === FHIR_IDENTIFIER_CODE_STATE_LICENSE
  );

export function getProviderLicense(practitioner: Practitioner): BillingProviderLicense | undefined {
  const type = getTag(practitioner, LICENSE_TAG) ?? '';
  const value = practitioner.identifier?.find(isStateLicense)?.value ?? '';
  if (!type && !value) return undefined;
  let number = type && value.startsWith(type) ? value.slice(type.length) : value;
  const state = number.slice(-2);
  if (!STATE_CODES.has(state)) return { type, number, state: '' };
  number = number.slice(0, -2);
  return { type, number, state };
}

export function setStateLicense(practitioner: Practitioner, license: BillingProviderLicense | undefined): void {
  const identifier = (practitioner.identifier ?? []).filter((id) => !isStateLicense(id));
  if (license) {
    identifier.push({
      type: {
        coding: [{ system: CODE_SYSTEM_CLAIM_SECONDARY_IDENTIFIER_TYPE, code: FHIR_IDENTIFIER_CODE_STATE_LICENSE }],
      },
      value: `${license.type}${license.number}${license.state}`,
    });
  }
  if (identifier.length) practitioner.identifier = identifier;
  else delete practitioner.identifier;
}

export function setClia(resource: Location, clia: string | null): void {
  const identifier = resource.identifier ?? [];
  const existing = identifier.find((id) => id.system === FHIR_IDENTIFIER_CLIA);
  if (clia) {
    if (existing) existing.value = clia;
    else identifier.push({ system: FHIR_IDENTIFIER_CLIA, value: clia });
    resource.identifier = identifier;
  } else if (existing) {
    resource.identifier = identifier.filter((id) => id.system !== FHIR_IDENTIFIER_CLIA);
  }
}

export const getStripeAccountId = (resource: Practitioner | Organization): string | undefined =>
  resource.identifier?.find((id) => id.system === STRIPE_ACCOUNT_IDENTIFIER_SYSTEM)?.value;

export function setStripeAccountId(resource: Practitioner | Organization, stripeAccountId: string): void {
  const identifier = resource.identifier ?? [];
  const existing = identifier.find((id) => id.system === STRIPE_ACCOUNT_IDENTIFIER_SYSTEM);
  if (stripeAccountId) {
    if (existing) existing.value = stripeAccountId;
    else identifier.push({ system: STRIPE_ACCOUNT_IDENTIFIER_SYSTEM, value: stripeAccountId });
    resource.identifier = identifier;
  } else if (existing) {
    resource.identifier = identifier.filter((id) => id.system !== STRIPE_ACCOUNT_IDENTIFIER_SYSTEM);
  }
}

export function fhirName(resource?: Patient | Practitioner): string {
  const name = resource?.name?.[0];
  if (!name) return '';
  if (name.family && name.given?.length) return convertFhirNameToDisplayName(name);
  // a partial name (e.g. a remit that only reported a last name) must not render "undefined"
  return name.family || name.given?.join(' ') || name.text || '';
}

// Friendly display name for any resource that can be referenced from a claim (undefined when the
// resource has no usable name, so callers can set Reference.display without empty strings).
export function resourceDisplayName(resource: Resource | undefined): string | undefined {
  if (!resource) return undefined;
  const name =
    resource.resourceType === 'Practitioner' || resource.resourceType === 'Patient'
      ? fhirName(resource as Practitioner | Patient)
      : (resource as Organization | Location).name;
  return name || undefined;
}

/**
 * Clone a billing resource into a working copy: strips id, tags it, adds source identifier.
 */
export function prepareWorkingCopy<T extends CopyableBillingResource>(resource: CRT<T>, originalId?: string): CRT<T> {
  const copy = prepareCopy<T>(resource, originalId);
  // Keep provider role/license tags so the snapshot mirrors the original; the working-copy tag
  // is what keeps it out of default lists and pick lists, not the absence of role tags.
  const providerTags = (resource.meta?.tag ?? []).filter(
    (t) => t.system === PROVIDER_ROLE_TAG || t.system === LICENSE_TAG
  );
  copy.meta = { tag: [...providerTags, BILLING_WORKING_COPY_TAG] };
  return copy;
}

export function copyBillingPatient({
  patient,
  workingCopy,
  clinicalId,
  clinicalFriendlyId,
}: {
  patient: Patient;
  workingCopy?: boolean;
  clinicalId?: string;
  clinicalFriendlyId?: string;
}): Patient {
  const copy = workingCopy
    ? prepareWorkingCopy<Patient>(patient, patient.id!)
    : prepareCopy<Patient>(patient, patient.id!);
  if (!clinicalId && !clinicalFriendlyId) return copy;
  copy.identifier ??= [];
  if (clinicalId) {
    // Source reference in extension is managed by prepareCopy
    copy.identifier.push(clinicalPatientIdentifier(clinicalId));
  }
  if (clinicalFriendlyId) {
    copy.extension = [
      ...(copy.extension ?? []),
      {
        url: SOURCE_FRIENDLY_PATIENT_ID_EXTENSION,
        valueString: clinicalFriendlyId,
      },
    ];
    copy.identifier.push(clinicalFriendlyIdIdentifier(clinicalFriendlyId));
  }
  return copy;
}

export async function copyBillingPatientWithClinicalIds({
  oystehr,
  patient,
  workingCopy,
}: {
  oystehr: Oystehr;
  patient: Patient;
  workingCopy?: boolean;
}): Promise<Patient> {
  const { clinicalId, clinicalFriendlyId } = await resolveClinicalPatientIds({
    oystehr,
    patient,
  });
  return copyBillingPatient({
    patient,
    workingCopy,
    clinicalId,
    clinicalFriendlyId,
  });
}

export type PatientEligibility = { request: CoverageEligibilityRequest; response: CoverageEligibilityResponse };

export function copyEligibilityResources({
  eligibility,
  patient,
  provider,
  billingCoverages,
}: {
  eligibility: PatientEligibility;
  patient: Patient;
  provider: Organization | Practitioner | undefined;
  billingCoverages: Coverage[];
}): { request: CoverageEligibilityRequest; response: CoverageEligibilityResponse } {
  const requestCopy = prepareCopy<CoverageEligibilityRequest>(eligibility.request, eligibility.request.id!);
  const responseCopy = prepareCopy<CoverageEligibilityResponse>(eligibility.response, eligibility.response.id!);
  // Override CERequest references
  requestCopy.id = 'urn:uuid:patient-eligibility-request';
  requestCopy.patient = uuidOrUrnReference('Patient', patient.id!);
  if (provider) {
    requestCopy.provider = uuidOrUrnReference(provider.resourceType, provider.id!);
  }
  const matchingCoverage = billingCoverages.find((cov) => {
    const sourceCoverageRef = getExtensionValue(cov, SOURCE_IDENTIFIER_SYSTEM, 'valueReference');
    if (!sourceCoverageRef || !requestCopy.insurance?.[0]) return false;
    return (
      getIdFromReference(sourceCoverageRef.reference) ===
      getIdFromReference(requestCopy.insurance[0].coverage.reference)
    );
  });
  if (matchingCoverage) {
    requestCopy.insurance = [{ coverage: uuidOrUrnReference('Coverage', matchingCoverage.id!) }];
  }
  // Override CEResponse references
  responseCopy.id = 'urn:uuid:patient-eligibility-response';
  responseCopy.request = uuidOrUrnReference('CoverageEligibilityRequest', requestCopy.id);
  responseCopy.patient = uuidOrUrnReference('Patient', patient.id!);
  if (matchingCoverage) {
    responseCopy.insurance = [{ coverage: uuidOrUrnReference('Coverage', matchingCoverage.id!) }];
  }
  return { request: requestCopy, response: responseCopy };
}

/**
 * Clone a billing resource into a working copy: strips id, tags it, adds source identifier.
 */
export function prepareCopy<T extends CopyableBillingResource>(resource: CRT<T>, originalId?: string): CRT<T> {
  const propHolder: Partial<Writable<CRT<T>>> = {};
  const resourceProps = copyableProps(resource);
  for (const prop of resourceProps) {
    if (resource[prop]) {
      propHolder[prop] = resource[prop];
    }
  }
  const copy: CRT<T> = structuredClone(propHolder) as CRT<T>;
  delete copy.id;
  const existing = (copy.extension ?? []).filter((ext) => ext.url !== SOURCE_IDENTIFIER_SYSTEM);
  copy.extension = [
    ...existing,
    ...(originalId
      ? [
          {
            url: SOURCE_IDENTIFIER_SYSTEM,
            valueReference: {
              reference: originalId.startsWith('urn:uuid:') ? originalId : `${resource.resourceType}/${originalId}`,
            },
          },
        ]
      : []),
  ];
  return copy;
}

export function isWorkingCopy<T extends CopyableBillingResource>(resource: CRT<T>): boolean {
  return (
    resource.meta?.tag?.some(
      (tag) => tag.system === BILLING_WORKING_COPY_TAG.system && tag.code === BILLING_WORKING_COPY_TAG.code
    ) ?? false
  );
}

/**
 * Map of resource types and their valid properties
 */
type ResourceProperties<Resources extends BillingFhirResource> = { [R in Resources as R['resourceType']]: (keyof R)[] };
/**
 * Billing resources that are eligible to be copied
 */
export type CopyableBillingResource = Exclude<BillingFhirResource, Claim | Person | Basic>;
/**
 * Extracts the specific billing resource out of the union type
 */
type CRT<T extends CopyableBillingResource> = Extract<CopyableBillingResource, { resourceType: T['resourceType'] }>;
/**
 * List of copyable properties for each resource type
 */
const CopyableProperties: ResourceProperties<CopyableBillingResource> = {
  Account: ['resourceType', 'status', 'type', 'subject', 'guarantor', 'coverage', 'contained'],
  Coverage: [
    'resourceType',
    'status',
    'subscriber',
    'beneficiary',
    'payor',
    'subscriberId',
    'relationship',
    'class',
    'type',
    // extension carries the insurance type for oystehr rcm service
    'extension',
  ],
  // extension carries the CMS place-of-service and timezone, which claim building derives from.
  Location: ['resourceType', 'extension', 'identifier', 'address', 'description', 'name', 'telecom', 'type'],
  Organization: ['resourceType', 'identifier', 'active', 'address', 'contact', 'name', 'telecom', 'type'],
  Patient: ['resourceType', 'name', 'active', 'gender', 'address', 'telecom', 'birthDate'],
  Practitioner: [
    'resourceType',
    'identifier',
    'active',
    'address',
    'birthDate',
    'gender',
    'name',
    'qualification',
    'telecom',
  ],
  RelatedPerson: ['resourceType', 'name', 'birthDate', 'gender', 'patient', 'address', 'relationship'],
  CoverageEligibilityRequest: [
    'resourceType',
    'status',
    'purpose',
    'created',
    'servicedDate',
    'patient',
    'insurer',
    'insurance',
    'provider',
    'item',
    'extension',
  ],
  CoverageEligibilityResponse: [
    'resourceType',
    'request',
    'status',
    'purpose',
    'outcome',
    'disposition',
    'created',
    'servicedDate',
    'patient',
    'insurer',
    'insurance',
    'error',
    'extension',
  ],
} as const;
/**
 * Helper to remove readonly from fields
 */
type Writable<T> = { -readonly [K in keyof T]: T[K] };
/**
 * Helper to handle types for CopyableProperties
 * @param r
 * @returns
 */
function copyableProps<R extends CopyableBillingResource>(r: CRT<R>): (keyof CRT<R>)[] {
  const props = CopyableProperties[r.resourceType];
  return props as (keyof CRT<R>)[];
}

// FHIR Reference handling mixed IDs for transactions
export function uuidOrUrnReference(resourceType: BillingFhirResource['resourceType'], uuidOrUrn: string): Reference {
  return { reference: uuidOrUrnReferenceString(resourceType, uuidOrUrn) };
}

// FHIR Reference string handling mixed IDs for transactions
function uuidOrUrnReferenceString(resourceType: BillingFhirResource['resourceType'], uuidOrUrn: string): string {
  if (uuidOrUrn.startsWith('urn:uuid:')) {
    return uuidOrUrn;
  }
  return `${resourceType}/${uuidOrUrn}`;
}

// Resolve FHIR reference like "Patient/uuid-12345" from resource array.
export function findRef<T extends Resource>(resources: Resource[], reference?: string): T | undefined {
  if (!reference) return undefined;
  const id = reference.includes('/') ? reference.split('/')[1] : reference;
  return resources.find((r) => r.id === id) as T | undefined;
}

export function getClaimType(claim: Claim): keyof typeof CODE_SYSTEM_CLAIM_TYPE_CODES {
  const code = claim.type.coding?.find((c) => c.system === CODE_SYSTEM_CLAIM_TYPE)?.code;
  if (!code) {
    return CODE_SYSTEM_CLAIM_TYPE_CODES.professional;
  }
  switch (code) {
    case 'professional':
      return CODE_SYSTEM_CLAIM_TYPE_CODES.professional;
    case 'institutional':
      return CODE_SYSTEM_CLAIM_TYPE_CODES.institutional;
    default:
      // Currently all claims start as professional claims
      return CODE_SYSTEM_CLAIM_TYPE_CODES.professional;
  }
}

export function isInstitutionalClaim(claim: Claim): boolean {
  return getClaimType(claim) === CODE_SYSTEM_CLAIM_TYPE_CODES.institutional;
}

export function getClaimTypeCoding(type?: keyof typeof CODE_SYSTEM_CLAIM_TYPE_CODES): Coding {
  // Currently all claims start as professional claims
  return { system: CODE_SYSTEM_CLAIM_TYPE, code: type ?? CODE_SYSTEM_CLAIM_TYPE_CODES.professional };
}

// The 4-digit bill type, rebuilt from the facility type and frequency extensions.
export function getClaimBillType(claim: Claim): string {
  const facilityTypeCode = getExtensionValue(claim, EXTENSION_CLAIM_FACILITY_TYPE_CODE, 'valueString');
  const frequencyCode = getExtensionValue(claim, EXTENSION_CLAIM_FREQUENCY_CODE, 'valueString') || '1';
  return facilityTypeCode ? `0${facilityTypeCode}${frequencyCode}` : '';
}

export function getClaimService(claim: Claim): string | undefined {
  const code = claim.meta?.tag?.find((c) => c.system === CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM)?.code;
  if (!code) {
    return undefined;
  }
  return code;
}

// The codes of the services on claims created from visits: one Basic per service, created with the
// first such claim (create-billing-claim-from-encounter). Read in full by the services list
// (search-billing-services) and by rule saving, which checks the service a rule sets is one of them.
export async function searchBillingServiceCodes(oystehr: Oystehr): Promise<string[]> {
  const basics = await getAllFhirSearchPages<Basic>(
    { resourceType: 'Basic', params: [{ name: 'code', value: `${CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM}|` }] },
    oystehr
  );
  return basics
    .map(
      (basic) => basic.code?.coding?.find((coding) => coding.system === CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM)?.code
    )
    .filter((serviceCode): serviceCode is string => !!serviceCode);
}

// --- Coverage / insurance helpers ---
//
// Coverage construction reuses the shared builders in `utils` (buildCoverageSubscriberRelatedPerson,
// getSubscriberRelationshipCodeableConcept) so the billing app and the clinical EHR / harvest stay
// aligned. The one intentional difference: the subscriber RelatedPerson is persisted standalone here
// (so it can be searched), whereas harvest contains it on the Coverage.

export function buildPayorReference(payerOrg: Organization): string {
  const payerId = getPayerId(payerOrg);
  if (isValidUUID(payerOrg.id ?? '')) return `Organization/${payerOrg.id}`;
  if (!payerId) throw new Error('payerId unexpectedly missing from payer organization');
  return getPayerUrl(payerId);
}

export function setCoverageRelationship(coverage: Coverage, relationship: BillingSubscriberRelationship): void {
  coverage.relationship = getSubscriberRelationshipCodeableConcept(relationship);
}

// Standalone RelatedPerson policy holder (the coverage subscriber for non-self relationships).
export function buildSubscriberRelatedPerson(
  patientId: string,
  relationship: BillingSubscriberRelationship,
  policyHolder: BillingPolicyHolderInput
): RelatedPerson {
  return buildCoverageSubscriberRelatedPerson(
    patientId,
    { ...policyHolder, address: policyHolder.address ? buildAddress(policyHolder.address) : undefined },
    relationship
  );
}

// Set payor reference + coverage class + member-id identifier from a payer Organization.
export function setCoveragePayer(
  coverage: Coverage,
  payerOrg: Organization,
  memberId: string,
  groupNumber?: string
): void {
  // A UUID-backed org (RCM payer with a real FHIR resource, or a custom insurance organization)
  // references itself directly and doesn't need an RCM payer id; only a pure RCM payer (no backing
  // resource) requires one, since buildPayorReference falls back to an RCM payer URL for it.
  const payerId = resolvedPayerId(payerOrg);
  if (!payerId && !isValidUUID(payerOrg.id ?? ''))
    throw new Error('payerId unexpectedly missing from payer organization');
  coverage.payor = [{ reference: buildPayorReference(payerOrg) }];
  coverage.class = [
    {
      type: { coding: [{ system: CODE_SYSTEM_COVERAGE_CLASS, code: 'plan' }] },
      value: groupNumber?.trim() || payerId!,
      name: payerOrg.name ?? '',
    },
  ];
  coverage.identifier = [createCoverageMemberIdentifier(memberId, payerOrg)];
}

export function buildBillingCoverage(params: {
  patientId: string;
  payerOrg: Organization;
  memberId: string;
  groupNumber?: string;
  status: Coverage['status'];
  planType?: string;
  relationship: BillingSubscriberRelationship;
  // 'Patient/{id}' for self, or 'RelatedPerson/{id}' for a standalone policy-holder subscriber.
  subscriberReference: string;
}): Coverage {
  let coverage: Coverage = {
    resourceType: 'Coverage',
    status: params.status,
    beneficiary: { type: 'Patient', reference: `Patient/${params.patientId}` },
    subscriber: { reference: params.subscriberReference },
    subscriberId: params.memberId,
    payor: [],
  };
  setCoveragePayer(coverage, params.payerOrg, params.memberId, params.groupNumber);
  setCoverageRelationship(coverage, params.relationship);
  if (params.planType) {
    coverage = setCoveragePlanType(coverage, params.planType);
  }
  return coverage;
}

// The per-claim working copies of one of the patient's coverages and its standalone policy holder,
// re-pointed at the claim's patient. Linking and persisting them is the caller's job, because the
// reference form differs: the claim editor creates them and stores real ids, while the rules engine
// mints urn:uuid placeholders resolved inside its own transaction. When the claim has no patient
// reference the copies keep the original's references (nothing to re-point at) and no policy-holder
// copy is made — matching what the claim editor does.
export function buildClaimCoverageCopies(params: {
  coverage: Coverage;
  subscriber?: RelatedPerson;
  patientReference?: string;
}): { coverage: Coverage; subscriber?: RelatedPerson } {
  const coverage = prepareWorkingCopy<Coverage>(params.coverage, params.coverage.id);
  if (!params.patientReference) return { coverage };

  coverage.beneficiary = { reference: params.patientReference };
  // Self by default; a standalone policy holder is linked by the caller once its reference exists.
  coverage.subscriber = { reference: params.patientReference };
  if (!params.subscriber?.id) return { coverage };

  const subscriber = prepareWorkingCopy<RelatedPerson>(params.subscriber, params.subscriber.id);
  subscriber.patient = { reference: params.patientReference };
  return { coverage, subscriber };
}

// Point the claim's coverage slot at `coverageReference`, keeping any other insurance entries
// (re-sequenced after the new primary). ensureClaimInsurance drops the no-coverage stub and
// re-sequences, so a non-primary coverage attached to a self-pay claim becomes the focal entry.
// Claim.insurer names the focal payer, so it is re-pointed only when the attached coverage is focal
// after normalization — attaching a secondary behind an existing primary leaves it alone.
// Returns whether the attached coverage ended up focal.
export function attachCoverageToClaim(params: {
  claim: Claim;
  coverageReference: string;
  type: ClaimCoverageType;
  display?: string;
  payerReference?: string;
}): boolean {
  const { claim, coverageReference, display, payerReference } = params;
  const sequence = params.type === 'primary' ? 1 : params.type === 'secondary' ? 2 : params.type === 'tertiary' ? 3 : 4;
  const focal = params.type === 'primary';
  claim.insurance = ensureClaimInsurance([
    { sequence, focal, coverage: { reference: coverageReference, display } },
    ...(claim.insurance ?? []).filter((i) => i.sequence !== sequence),
  ]);
  const attachedIsFocal = claim.insurance.find((i) => i.coverage.reference === coverageReference)?.focal ?? false;
  if (attachedIsFocal && payerReference) claim.insurer = { reference: payerReference, display };
  return attachedIsFocal;
}

// Account type + priority an insurance type maps to. primary/secondary share the patient billing
// account (PBILLACCT, priority 1/2); workersComp lives in its own account (WCOMPACCT, priority 1).
const ACCOUNT_PLACEMENT: Record<BillingInsuranceType, { type: Account['type']; code: string; priority: number }> = {
  primary: { type: PATIENT_BILLING_ACCOUNT_TYPE, code: 'PBILLACCT', priority: 1 },
  secondary: { type: PATIENT_BILLING_ACCOUNT_TYPE, code: 'PBILLACCT', priority: 2 },
  tertiary: { type: PATIENT_BILLING_ACCOUNT_TYPE, code: 'PBILLACCT', priority: 3 },
  quaternary: { type: PATIENT_BILLING_ACCOUNT_TYPE, code: 'PBILLACCT', priority: 4 },
  workersComp: { type: WORKERS_COMP_ACCOUNT_TYPE, code: 'WCOMPACCT', priority: 1 },
};

function accountMatchesCode(account: Account, code: string): boolean {
  return account.type?.coding?.some((c) => c.system === ACCOUNT_TYPE_CODE_SYSTEM && c.code === code) ?? false;
}

export async function getPatientAccounts(oystehr: Oystehr, patientId: string): Promise<Account[]> {
  const result = await oystehr.fhir.search<Account>({
    resourceType: 'Account',
    params: [{ name: 'subject', value: `Patient/${patientId}` }, ...EXCLUDE_WORKING_COPIES_PARAMS],
  });
  return result.unbundle();
}

// Derive the billing / workers-comp Accounts from an already-fetched list (avoids extra searches).
export function findPatientBillingAccount(accounts: Account[]): Account | undefined {
  return accounts.find((acc) => accountMatchesCode(acc, 'PBILLACCT'));
}

export function findPatientWorkersCompAccount(accounts: Account[]): Account | undefined {
  return accounts.find((acc) => accountMatchesCode(acc, 'WCOMPACCT'));
}

// Share coverage selection between claim creation and the queue.
export function selectClaimCoverages(
  service: string | undefined,
  accounts: Account[],
  coverages: Coverage[],
  sourceReference: (coverage: Coverage) => string | undefined
): Coverage[] {
  const isWorkersComp = service === CODE_SYSTEM_SERVICE_CATEGORY_CODES['workers-comp'];
  const account = isWorkersComp ? findPatientWorkersCompAccount(accounts) : findPatientBillingAccount(accounts);
  const selected = new Map<number, Coverage | undefined>();
  for (const entry of account?.coverage ?? []) {
    const coverage = coverages.find((c) => sourceReference(c) === entry.coverage.reference);
    if (isWorkersComp) {
      if (coverage) selected.set(1, coverage);
    } else if (entry.priority && [1, 2, 3, 4].includes(entry.priority)) {
      selected.set(entry.priority, coverage);
    }
  }
  return [1, 2, 3, 4].flatMap((priority) => selected.get(priority) ?? []);
}

export function findOccupationalMedicineAccount(accounts: Account[]): Account | undefined {
  return accounts.find((account) => accountMatchesCode(account, 'OCCUPATIONALMEDICINEACCT'));
}

export function isEmployerBilledVisit(service: string | undefined, encounter: Encounter): boolean {
  return (
    service === CODE_SYSTEM_SERVICE_CATEGORY_CODES['occupational-medicine'] ||
    getPaymentVariantFromEncounter(encounter) === PaymentVariant.employer
  );
}

export function getNonInsurancePayerReference(encounter: Encounter, account?: Account): Reference | undefined {
  const employer = getVisitOccupationalMedicineEmployerFromEncounter(encounter) ?? account?.owner;
  const nioId = extractNioIdFromReferenceUrl(employer?.reference);
  return nioId
    ? { reference: `Organization/${nioId}`, ...(employer?.display ? { display: employer.display } : {}) }
    : undefined;
}

// A coverage's insurance type is determined by which account holds it (PBILLACCT priority 1/2 or the
// workers-comp account) — the same signal create-billing-claim-from-encounter reads.
export function getCoverageInsuranceType(
  coverage: Coverage,
  pbillAccount?: Account,
  wcompAccount?: Account
): BillingInsuranceType | undefined {
  const ref = `Coverage/${coverage.id}`;
  if (wcompAccount?.coverage?.some((c) => c.coverage?.reference === ref)) return 'workersComp';
  const pbillEntry = pbillAccount?.coverage?.find((c) => c.coverage?.reference === ref);
  if (pbillEntry?.priority === 1) return 'primary';
  if (pbillEntry?.priority === 2) return 'secondary';
  if (pbillEntry?.priority === 3) return 'tertiary';
  if (pbillEntry?.priority === 4) return 'quaternary';
  return undefined;
}

// One of the patient's coverages as the billing app sees it: the coverage, the slot its billing
// accounts place it in, and its standalone policy holder (when the subscriber is a RelatedPerson
// rather than the patient).
export interface PatientCoverageRecord {
  coverage: Coverage;
  // Undefined when an account references the coverage without one of the canonical placements
  // (PBILLACCT priority 1/2, WCOMPACCT).
  insuranceType?: BillingInsuranceType;
  subscriber?: RelatedPerson;
}

// Every coverage the patient's billing accounts reference, resolved to its slot and policy holder.
// Shared by the claim detail coverage picker (get-patient-coverages) and the rules engine's
// "Coverage (from patient)" prefetch so both read the patient's coverages one way. Working copies
// are excluded — these are the patient's reference coverages, which claims copy from.
export async function fetchPatientCoverages(oystehr: Oystehr, patientId: string): Promise<PatientCoverageRecord[]> {
  const [coverageBundle, subscriberBundle, accounts] = await Promise.all([
    oystehr.fhir.search<Coverage>({
      resourceType: 'Coverage',
      params: [{ name: 'beneficiary', value: `Patient/${patientId}` }, ...EXCLUDE_WORKING_COPIES_PARAMS],
    }),
    oystehr.fhir.search<RelatedPerson>({
      resourceType: 'RelatedPerson',
      params: [{ name: 'patient', value: `Patient/${patientId}` }, ...EXCLUDE_WORKING_COPIES_PARAMS],
    }),
    getPatientAccounts(oystehr, patientId),
  ]);

  const pbillAccount = findPatientBillingAccount(accounts);
  const wcompAccount = findPatientWorkersCompAccount(accounts);
  const subscribersById = new Map(subscriberBundle.unbundle().map((rp) => [rp.id ?? '', rp]));

  // Only coverages an account references are the patient's billing coverages; anything else on the
  // patient is not part of their insurance setup.
  const referencedByAccount = (coverage: Coverage): boolean => {
    const ref = `Coverage/${coverage.id}`;
    return [pbillAccount, wcompAccount].some(
      (account) => account?.coverage?.some((c) => c.coverage?.reference === ref)
    );
  };

  return coverageBundle
    .unbundle()
    .filter(referencedByAccount)
    .map((coverage) => {
      const subscriberRef = coverage.subscriber?.reference;
      return {
        coverage,
        insuranceType: getCoverageInsuranceType(coverage, pbillAccount, wcompAccount),
        subscriber: subscriberRef?.startsWith('RelatedPerson/')
          ? subscribersById.get(subscriberRef.slice('RelatedPerson/'.length))
          : undefined,
      };
    });
}

type AccountWriteRequest = BatchInputPostRequest<Account> | BatchInputPutRequest<Account>;

// Transaction request(s) that place `coverageRef` as the given insurance type for the patient,
// removing it from any other account it currently occupies. `coverageRef` may be a real
// `Coverage/{id}` or a `urn:uuid:` placeholder resolved within the same transaction.
export function reconcileAccountsForCoverage(
  accounts: Account[],
  patientId: string,
  coverageRef: string,
  insuranceType: BillingInsuranceType
): AccountWriteRequest[] {
  const placement = ACCOUNT_PLACEMENT[insuranceType];
  const target = accounts.find((acc) => accountMatchesCode(acc, placement.code));
  const requests: AccountWriteRequest[] = [];

  // Drop this coverage from any other account it currently sits in.
  for (const account of accounts) {
    if (account === target) continue;
    if (account.coverage?.some((c) => c.coverage?.reference === coverageRef)) {
      requests.push({
        method: 'PUT',
        url: `Account/${account.id}`,
        resource: { ...account, coverage: account.coverage.filter((c) => c.coverage?.reference !== coverageRef) },
      });
    }
  }

  if (!target) {
    requests.push({
      method: 'POST',
      url: '/Account',
      resource: {
        resourceType: 'Account',
        status: 'active',
        type: { ...placement.type },
        subject: [{ reference: `Patient/${patientId}` }],
        coverage: [{ coverage: { reference: coverageRef }, priority: placement.priority }],
      },
    });
  } else {
    const coverage = (target.coverage ?? []).filter(
      (c) => c.priority !== placement.priority && c.coverage?.reference !== coverageRef
    );
    coverage.push({ coverage: { reference: coverageRef }, priority: placement.priority });
    requests.push({
      method: 'PUT',
      url: `Account/${target.id}`,
      resource: { ...target, coverage: coverage.sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0)) },
    });
  }
  return requests;
}

// Transaction request(s) removing `coverageRef` from every account that references it.
export function accountUnlinkRequests(accounts: Account[], coverageRef: string): BatchInputPutRequest<Account>[] {
  return accounts
    .filter((acc) => acc.coverage?.some((c) => c.coverage?.reference === coverageRef))
    .map((acc) => ({
      method: 'PUT',
      url: `Account/${acc.id}`,
      resource: { ...acc, coverage: (acc.coverage ?? []).filter((c) => c.coverage?.reference !== coverageRef) },
    }));
}

export function coverageInsuranceTypeLabel(insuranceType: BillingInsuranceType): string {
  return BILLING_INSURANCE_TYPE_LABELS[insuranceType];
}

// Find an active (non-cancelled) coverage already assigned to the given insurance type for the patient.
export async function findCoverageOfType(
  oystehr: Oystehr,
  patientId: string,
  insuranceType: BillingInsuranceType,
  excludeCoverageId?: string
): Promise<Coverage | undefined> {
  const [response, accounts] = await Promise.all([
    oystehr.fhir.search<Coverage>({
      resourceType: 'Coverage',
      params: [{ name: 'beneficiary', value: `Patient/${patientId}` }, ...EXCLUDE_WORKING_COPIES_PARAMS],
    }),
    getPatientAccounts(oystehr, patientId),
  ]);
  const pbillAccount = findPatientBillingAccount(accounts);
  const wcompAccount = findPatientWorkersCompAccount(accounts);

  return response.unbundle().find((cov) => {
    if (cov.id === excludeCoverageId || cov.status === 'cancelled') return false;
    return getCoverageInsuranceType(cov, pbillAccount, wcompAccount) === insuranceType;
  });
}

export function chargeItemDefinitionNameToUrl(type: 'charge-master' | 'fee-schedule', name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `urn:uuid:${type}:${slug}`;
}

export function getTypeForChargeItemDefinition(cid: ChargeItemDefinition): ChargeItemDefinitionType {
  const typeCode = cid.meta?.tag?.find((t) => t.system === CHARGE_ITEM_DEFINITION_TYPE_SYSTEM)?.code;
  const typeValue: ChargeItemDefinitionType | undefined =
    typeCode && ['charge-master', 'fee-schedule'].includes(typeCode)
      ? (typeCode as ChargeItemDefinitionType)
      : undefined;
  if (!typeValue) {
    throw INVALID_INPUT_ERROR(`ChargeItemDefinition ${cid.id} does not have a valid type`);
  }
  return typeValue;
}

export function getDefaultSettingForChargeItemDefinition(
  cid: ChargeItemDefinition
): ChargeItemDefinitionDefault | undefined {
  const defaultCode = cid.meta?.tag?.find((t) => t.system === CHARGE_ITEM_DEFINITION_DEFAULT_SYSTEM)
    ?.code as ChargeItemDefinitionDefault;
  const defaultValue: ChargeItemDefinitionDefault | undefined =
    defaultCode && CHARGE_ITEM_DEFINITION_DEFAULTS.includes(defaultCode) ? defaultCode : undefined;
  return defaultValue;
}

export function procedureCodesToPropertyGroups(
  procedureCodes: BillingChargeItemDefinitionProcedureCode[]
): ChargeItemDefinitionPropertyGroup[] {
  return procedureCodes.map<ChargeItemDefinitionPropertyGroup>((pc) => ({
    priceComponent: [
      {
        type: 'base',
        code: {
          coding: [{ system: CPT_CODE_SYSTEM, code: pc.code, ...(pc.description ? { display: pc.description } : {}) }],
        },
        amount: { value: pc.amount, currency: 'USD' },
        ...(pc.modifier ? { extension: [{ url: EXTENSION_URL_CPT_MODIFIER, valueCode: pc.modifier }] } : {}),
      },
    ],
  }));
}

export async function tagEraResources({
  oystehr,
  resources,
}: {
  oystehr: Oystehr;
  resources: FhirResource[];
}): Promise<number> {
  const untagged = new Map<string, FhirResource>();
  for (const resource of resources) {
    if (!resource.id || hasTag(resource, BILLING_RESOURCE_TAG.system, BILLING_RESOURCE_TAG.code)) continue;
    untagged.set(`${resource.resourceType}/${resource.id}`, resource);
  }
  if (untagged.size === 0) return 0;
  const requests = [...untagged.values()].map((resource) =>
    getPatchBinary({
      resourceType: resource.resourceType,
      resourceId: resource.id!,
      patchOperations: [getPatchOperationForNewMetaTag(resource, BILLING_RESOURCE_TAG)],
    })
  );
  await oystehr.fhir.transaction({ requests });
  return untagged.size;
}

export async function resolveLinkedPatientIds({
  oystehr,
  patientId,
}: {
  oystehr: Oystehr;
  patientId: string;
}): Promise<string[]> {
  const result = await oystehr.fhir.search<Person>({
    resourceType: 'Person',
    params: [
      {
        name: 'link',
        value: `Patient/${patientId}`,
      },
    ],
  });
  const persons = result.unbundle();
  const linkedIds = persons
    .flatMap((person) => person.link ?? [])
    .map((entry) => entry.target?.reference)
    .filter((ref): ref is string => !!ref && ref.startsWith('Patient/'))
    .map((ref) => ref.replace('Patient/', ''));
  const resolved = [...new Set([patientId, ...linkedIds])];
  console.debug(
    `resolveLinkedPatientIds: Patient/${patientId} matched ${persons.length} Person(s), ${resolved.length} patient id(s)`
  );
  return resolved;
}

export const patientSearchParam = (patientIds: string[]): ClaimSearchParam => ({
  name: 'patient',
  value: patientIds.map((id) => `Patient/${id}`).join(','),
});

export function mapProvider(resource: Practitioner | Organization): BillingProviderOption {
  const workingCopyReferenceResourceId = isWorkingCopy(resource) ? copySourceId(resource) : undefined;
  const addr = resource.address?.[0];
  const common = {
    id: resource.id ?? '',
    npi: getNPI(resource) ?? '',
    taxonomyCode:
      resource.identifier?.find(
        (id) =>
          id.type?.coding?.some(
            (c) => c.system === CODE_SYSTEM_CLAIM_SECONDARY_IDENTIFIER_TYPE && c.code === FHIR_IDENTIFIER_CODE_TAXONOMY
          )
      )?.value ?? '',
    taxId: getTaxID(resource) ?? '',
    address: formatAddress(addr),
    addressParts: toAddressParts(addr),
    renders: hasTag(resource, PROVIDER_ROLE_TAG, PROVIDER_ROLE_RENDERING),
    bills: hasTag(resource, PROVIDER_ROLE_TAG, PROVIDER_ROLE_BILLING),
    isDefaultBillingProvider: isDefaultBillingProvider(resource),
    isWorkingCopy: hasTag(resource, BILLING_WORKING_COPY_TAG.system, BILLING_WORKING_COPY_TAG.code),
    workingCopyReferenceResourceId,
  };
  if (resource.resourceType === 'Practitioner') {
    return {
      ...common,
      kind: 'individual',
      name: fhirName(resource),
      firstName: resource.name?.[0]?.given?.join(' ') ?? '',
      lastName: resource.name?.[0]?.family ?? '',
      license: getProviderLicense(resource),
    };
  }
  return {
    ...common,
    kind: 'organization',
    name: resource.name ?? '',
    stripeAccountId: getStripeAccountId(resource) ?? '',
  };
}
export const CLAIM_ATTACHMENT_REPORT_TYPE_CODE_SYSTEM =
  'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-attachment-report-type-code';
export const BILLING_APP_BUCKET = (projectId: string): string => {
  return `${projectId}-billing-app`;
};
export function getClaimAttachmentBucketAndPathFromZ3Url(projectApi: string, z3Url: string): [string, string] {
  const [bucket, ...pathParts] = z3Url.replace(`${projectApi}/z3/`, '').split('/');
  return [bucket, pathParts.join('/')];
}

function getClaimSupportingInfoIndex(
  claim: Claim,
  categorySystem: string,
  categoryCode: string,
  codingSystem: string,
  codingCode: string
): number {
  return (
    claim.supportingInfo?.findIndex(
      (info) =>
        info.category.coding?.some(
          (catCoding) => catCoding.system === categorySystem && catCoding.code === categoryCode
        ) &&
        info.code?.coding?.some((codeCoding) => codeCoding.system === codingSystem && codeCoding.code === codingCode)
    ) ?? -1
  );
}

export function getClaimSupportingInfo(
  claim: Claim,
  categorySystem: string,
  categoryCode: string,
  codingSystem: string,
  codingCode: string
): ClaimSupportingInfo | undefined {
  const infoIndex = getClaimSupportingInfoIndex(claim, categorySystem, categoryCode, codingSystem, codingCode);
  if (infoIndex >= 0) {
    return claim.supportingInfo?.[infoIndex];
  }
  return undefined;
}

export const nextSupportingInfoSequence = (supportingInfo: ClaimSupportingInfo[]): number =>
  Math.max(0, ...supportingInfo.map((info) => info.sequence)) + 1;

export function updateClaimSupportingInfo(
  claim: Claim,
  categorySystem: string,
  categoryCode: string,
  codingSystem: string,
  codingCode: string,
  newInfo: Partial<ClaimSupportingInfo>
): void {
  claim.supportingInfo ??= [];
  const infoIndex = getClaimSupportingInfoIndex(claim, categorySystem, categoryCode, codingSystem, codingCode);
  if (infoIndex >= 0) {
    claim.supportingInfo[infoIndex] = {
      ...claim.supportingInfo[infoIndex],
      ...newInfo,
    };
  } else {
    claim.supportingInfo.push({
      sequence: nextSupportingInfoSequence(claim.supportingInfo),
      category: { coding: [{ system: categorySystem, code: categoryCode }] },
      code: { coding: [{ system: codingSystem, code: codingCode }] },
      ...newInfo,
    });
  }
}

export function removeClaimSupportingInfo(
  claim: Claim,
  categorySystem: string,
  categoryCode: string,
  codingSystem: string,
  codingCode: string
): void {
  const infoIndex = getClaimSupportingInfoIndex(claim, categorySystem, categoryCode, codingSystem, codingCode);
  if (infoIndex >= 0) keepClaimSupportingInfo(claim, (_, index) => index !== infoIndex);
}

export function keepClaimSupportingInfo(
  claim: Claim,
  keep: (info: ClaimSupportingInfo, index: number) => boolean
): void {
  const kept = (claim.supportingInfo ?? []).filter(keep);
  // Sequences stay as they are: lines reference them, and the CMS-1500 tells claim text from line text by them
  const keptSequences = new Set(kept.map((info) => info.sequence));
  claim.supportingInfo = kept.length ? kept : undefined;
  claim.item = claim.item?.map((item) => {
    if (!item.informationSequence) return item;
    const informationSequence = item.informationSequence.filter((sequence) => keptSequences.has(sequence));
    return { ...item, informationSequence: informationSequence.length ? informationSequence : undefined };
  });
}

const CLAIM_PRIOR_AUTHORIZATION_INFO = [
  CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY,
  'info',
  CODE_SYSTEM_CLAIM_INFO_NUMBER_TYPE,
  CLAIM_INFO_NUMBER_TYPE_PRIOR_AUTHORIZATION,
] as const;

export const readClaimPriorAuthorizationNumber = (claim: Claim): string | undefined =>
  getClaimSupportingInfo(claim, ...CLAIM_PRIOR_AUTHORIZATION_INFO)?.valueString;

export function setClaimPriorAuthorizationNumber(claim: Claim, priorAuthorizationNumber: string | undefined): void {
  if (priorAuthorizationNumber) {
    updateClaimSupportingInfo(claim, ...CLAIM_PRIOR_AUTHORIZATION_INFO, { valueString: priorAuthorizationNumber });
  } else {
    removeClaimSupportingInfo(claim, ...CLAIM_PRIOR_AUTHORIZATION_INFO);
  }
}

const isItemPriorAuthorization = (info: ClaimSupportingInfo): boolean =>
  !!info.code?.coding?.some(
    (coding) =>
      coding.system === CODE_SYSTEM_CLAIM_ITEM_INFO_TYPE && coding.code === CLAIM_ITEM_INFO_TYPE_PRIOR_AUTHORIZATION
  );

export const isPriorAuthorizationInfo = (info: ClaimSupportingInfo): boolean =>
  isItemPriorAuthorization(info) ||
  !!info.code?.coding?.some(
    (coding) =>
      coding.system === CODE_SYSTEM_CLAIM_INFO_NUMBER_TYPE && coding.code === CLAIM_INFO_NUMBER_TYPE_PRIOR_AUTHORIZATION
  );

export const readClaimItemPriorAuthorizationNumber = (claim: Claim, item: ClaimItem): string | undefined =>
  claim.supportingInfo?.find(
    (info) => isItemPriorAuthorization(info) && item.informationSequence?.includes(info.sequence)
  )?.valueString;

export function setClaimItemPriorAuthorizationNumbers(claim: Claim, numbers: (string | undefined)[]): void {
  keepClaimSupportingInfo(claim, (info) => !isItemPriorAuthorization(info));
  const supportingInfo = [...(claim.supportingInfo ?? [])];
  const sequenceByNumber = new Map<string, number>();
  claim.item = claim.item?.map((item, i) => {
    const number = numbers[i];
    if (!number) return item;
    let sequence = sequenceByNumber.get(number);
    if (!sequence) {
      sequence = nextSupportingInfoSequence(supportingInfo);
      sequenceByNumber.set(number, sequence);
      supportingInfo.push({
        sequence,
        category: { coding: [{ system: CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY, code: 'info' }] },
        code: {
          coding: [{ system: CODE_SYSTEM_CLAIM_ITEM_INFO_TYPE, code: CLAIM_ITEM_INFO_TYPE_PRIOR_AUTHORIZATION }],
        },
        valueString: number,
      });
    }
    return { ...item, informationSequence: [...(item.informationSequence ?? []), sequence] };
  });
  claim.supportingInfo = supportingInfo.length ? supportingInfo : undefined;
}

export function pruneUnreferencedPriorAuthorizationNumbers(claim: Claim): void {
  const referenced = new Set((claim.item ?? []).flatMap((item) => item.informationSequence ?? []));
  keepClaimSupportingInfo(claim, (info) => !isItemPriorAuthorization(info) || referenced.has(info.sequence));
}

export async function getGroupNumber(
  oystehr: Oystehr,
  coverage: Coverage,
  payersByRefParam: Awaited<ReturnType<typeof resolvePayersByRef>>
): Promise<string | undefined> {
  if (!coverage) return undefined;
  const payersByRef =
    payersByRefParam ??
    (await resolvePayersByRef(
      oystehr,
      [coverage].map((coverage) => coverage.payor?.[0]?.reference)
    ));

  const payorRef = coverage.payor?.[0]?.reference;
  const payorOrg = payorRef ? payersByRef.get(payorRef) : undefined;

  return coverageGroupNumber(coverage, payorOrg);
}

// A coverage's group number: the value of its first class entry, unless that value is the payer-ID
// placeholder the EHR stores there (and the billing app falls back to when no group number is
// entered — see setCoveragePayer). Synchronous, so it recognizes the placeholder from the payor
// reference (an RCM payer URL carries the payer ID; a direct Organization reference, its id); pass
// the resolved payer Organization when available to also recognize its resolved payer ID.
export function coverageGroupNumber(coverage: Coverage, payerOrg?: Organization): string | undefined {
  const value = coverage.class?.[0]?.value;
  if (!value) return undefined;
  const payorRef = coverage.payor?.[0]?.reference;
  const placeholders = [
    payerOrg?.id,
    resolvedPayerId(payerOrg),
    extractPayerIdFromUrl(payorRef),
    payorRef?.startsWith('Organization/') ? payorRef.slice('Organization/'.length) : undefined,
  ];
  return placeholders.includes(value) ? undefined : value;
}

export function isPayerClaimControlNumberFor(identifier: Identifier, insurance: RulesEngineInsurance): boolean {
  if (identifier.system !== CLAIM_PAYER_CLAIM_CONTROL_NUMBER_IDENTIFIER_SYSTEM) return false;
  // a type-less identifier is the legacy one for the primary insurance
  if (!identifier.type) return insurance === 'primary';
  return (
    identifier.type.coding?.some(
      (c) => c.system === CLAIM_PAYER_CLAIM_CONTROL_NUMBER_INSURANCE_ORD_SYSTEM && c.code === insurance
    ) ?? false
  );
}

export function getPayerClaimControlNumber(claim: Claim, insurance: RulesEngineInsurance): string | undefined {
  // an identifier without a value carries no number to read
  return (claim.identifier ?? []).find((i) => i.value && isPayerClaimControlNumberFor(i, insurance))?.value;
}

export function payerClaimControlNumberIdentifier(
  value: string,
  insurance: RulesEngineInsurance | undefined
): Identifier {
  return {
    system: CLAIM_PAYER_CLAIM_CONTROL_NUMBER_IDENTIFIER_SYSTEM,
    value,
    ...(insurance
      ? { type: { coding: [{ system: CLAIM_PAYER_CLAIM_CONTROL_NUMBER_INSURANCE_ORD_SYSTEM, code: insurance }] } }
      : {}),
  };
}

export async function getInsuranceOrdinal(
  oystehr: Oystehr,
  claim: Claim,
  insurer: Reference | undefined
): Promise<RulesEngineInsurance | undefined> {
  const coverageIds = (claim.insurance ?? []).flatMap((ins) => {
    const id = ins.coverage.reference?.replace('Coverage/', '');
    return id ? [id] : [];
  });
  if (!insurer?.reference || coverageIds.length === 0) return undefined;
  const coverages = (
    await oystehr.fhir.search<Coverage>({
      resourceType: 'Coverage',
      params: [{ name: '_id', value: coverageIds.join(',') }],
    })
  ).unbundle();
  const targetCoverage = coverages.find((cov) => cov.payor?.[0]?.reference === insurer.reference);
  if (!targetCoverage) return undefined;
  const sequence = claim.insurance.find((ins) => ins.coverage.reference?.replace('Coverage/', '') === targetCoverage.id)
    ?.sequence;
  if (!sequence) return undefined;
  return sequence === 1 ? 'primary' : sequence === 2 ? 'secondary' : sequence === 3 ? 'tertiary' : 'quaternary';
}

export async function getAllBillingProviders(oystehr: Oystehr): Promise<(Organization | Practitioner)[]> {
  const [orgSearchBundle, pracSearchBundle] = await Promise.all([
    oystehr.fhir.search<Organization>({
      resourceType: 'Organization',
      params: [
        {
          name: 'identifier',
          value: `${FHIR_IDENTIFIER_NPI}|`,
        },
        { name: '_tag', value: `${PROVIDER_ROLE_TAG}|${PROVIDER_ROLE_BILLING}` },
        ...EXCLUDE_WORKING_COPIES_PARAMS,
      ],
    }),
    oystehr.fhir.search<Practitioner>({
      resourceType: 'Practitioner',
      params: [
        {
          name: 'identifier',
          value: `${FHIR_IDENTIFIER_NPI}|`,
        },
        { name: '_tag', value: `${PROVIDER_ROLE_TAG}|${PROVIDER_ROLE_BILLING}` },
        ...EXCLUDE_WORKING_COPIES_PARAMS,
      ],
    }),
  ]);
  return [...orgSearchBundle.unbundle(), ...pracSearchBundle.unbundle()];
}

export function isDefaultBillingProvider(bp: Organization | Practitioner): boolean {
  return (
    bp.extension?.some((ext) => ext.url === DEFAULT_BILLING_PROVIDER_EXTENSION_URL && ext.valueBoolean === true) ??
    false
  );
}

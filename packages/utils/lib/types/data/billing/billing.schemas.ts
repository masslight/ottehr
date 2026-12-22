import { z } from 'zod';
import { BILLING_INVOICE_KINDS } from '../../../fhir/billing-invoice';
import { SUBSCRIBER_RELATIONSHIPS } from '../../../fhir/constants';
import { INSURANCE_CANDID_PLAN_TYPE_CODES } from '../../../fhir/insurance';
import { isCLIAValid, isNPIValidWithChecksum } from '../../../helpers/helpers';
import {
  CLAIM_ACCIDENT_TYPES,
  CMS_PLACE_OF_SERVICE_CODE_SET,
  CODE_SYSTEM_CLAIM_TYPE_CODE_NAMES,
} from '../../../helpers/rcm/constants';
import { fullZipRegex, stripeAccountIdRegex, taxIdRegex, zipRegex } from '../../../validation/regex';
import { PAYMENT_REFUND_MEDIUMS, PAYMENT_REFUND_VOID_REASONS } from '../../api/patient-payment-types';
import { PractitionerQualificationCodesLabels } from '../../api/practitioner.types';
import { STATE_CODES } from '../../common';
import {
  BILLING_INVOICE_LIMITS,
  BILLING_INVOICE_LIST_STATUSES,
  BILLING_INVOICE_PAYMENT_METHODS,
  BILLING_MANUAL_PAYMENT_METHODS,
  BILLING_TASK_STATUSES,
  DRUG_UNIT_CODE_VALUES,
  ERA_CLAIM_STATUS_CODES,
  ERA_PAYMENT_METHOD_CODES,
  ERA_STATUSES,
  MANUAL_ERA_LIMITS,
  NDC_REGEX,
  PRIOR_AUTHORIZATION_NUMBER_MAX_LENGTH,
  REFRESH_REPORT_KINDS,
  TAG_NAME_FORBIDDEN_CHARACTERS,
  TAG_NAME_FORBIDDEN_CHARACTERS_ERROR,
  X12_ADJUSTMENT_GROUP_CODES,
} from './billing.constants';
import { CHARGE_ITEM_DEFINITION_DEFAULTS } from './billing.types';
import { ClaimFilterConditionSchema } from './claim-filters.schemas';
import { CLAIM_NOTE_MAX_LENGTH } from './claim-history';
import {
  CLAIM_STATUS_FIELD_KEYS,
  CLAIM_STATUS_FIELDS_BY_KEY,
  ClaimStatusFieldKey,
  isValidClaimStatusValue,
} from './claim-status';
import { CLAIMS_LIST_COLUMN_IDS, isClaimsListColumnId } from './claims-list-columns';
import { RULES_ENGINE_INSURANCES, RULES_ENGINE_SUBMISSION_TYPES } from './rules-engine.constants';

const nonEmptyString = z.string().trim().min(1);
const nonNegativeInt = z.number().int().nonnegative();
const gender = z.enum(['male', 'female', 'unknown']);
// Accepts one value or a list of them and always yields a list (the values are ORed together).
const oneOrMany = <T extends z.ZodTypeAny>(schema: T): z.ZodEffects<z.ZodUnion<[T, z.ZodArray<T>]>, z.output<T>[]> =>
  z.union([schema, z.array(schema)]).transform((value) => (Array.isArray(value) ? value : [value]));

// When a resource is edited in the context of a claim (the claim detail screen editing the claim's
// working copies), the edit endpoints record the change in that claim's history. Edits from the
// master screens carry no claim context and write no history record.
const historyClaimId = z.string().uuid().optional();

export const ALLOWED_BILLING_RESOURCE_TYPES = [
  'Patient',
  'Coverage',
  'Practitioner',
  'Organization',
  'Location',
] as const;

// --- Input schemas ---

export const GetClaimDetailInputSchema = z.object({
  claimId: z.string().uuid(),
});

export const GetClaimHistoryInputSchema = z.object({
  claimId: nonEmptyString.uuid(),
});

export const AddClaimNoteInputSchema = z.object({
  claimId: nonEmptyString.uuid(),
  message: nonEmptyString.max(CLAIM_NOTE_MAX_LENGTH),
});

export const ExportClaimX12InputSchema = z.object({
  claimId: z.string().uuid(),
  submissionType: z.enum(RULES_ENGINE_SUBMISSION_TYPES).optional(),
  submissionInsurance: z.enum(RULES_ENGINE_INSURANCES).optional(),
  payerClaimControlNumber: z.string().min(1).optional(),
});

export const GetClaimCms1500InputSchema = z.object({
  claimId: z.string().uuid(),
  submissionType: z.enum(RULES_ENGINE_SUBMISSION_TYPES).optional(),
  submissionInsurance: z.enum(RULES_ENGINE_INSURANCES).optional(),
  payerClaimControlNumber: z.string().min(1).optional(),
});

export const GetEraDetailInputSchema = z.object({
  eraId: nonEmptyString,
});

export const VoidEraInputSchema = z.object({
  eraId: nonEmptyString,
});

// How a tag filter's included tags match: 'any' keeps a record with at least one of them, 'all'
// only one with every one. Shared by the claim and ERA searches.
export const CLAIM_TAG_MATCH_MODES = ['any', 'all'] as const;
export const ClaimTagMatchSchema = z.enum(CLAIM_TAG_MATCH_MODES);
export type ClaimTagMatch = z.output<typeof ClaimTagMatchSchema>;

export const SearchErasInputSchema = z.object({
  // ERA-level filters (work for matched + unmatched)
  status: z.enum(ERA_STATUSES).optional(),
  checkNumber: nonEmptyString.optional(),
  eraDateFrom: nonEmptyString.optional(),
  eraDateTo: nonEmptyString.optional(),
  // A value shaped like a custom insurance organization's business id ("OTR-...") is resolved to
  // that org rather than looked up as an RCM payer id (see resolvePayerIssuerFilter).
  payerId: nonEmptyString.optional(),
  payerName: nonEmptyString.optional(),
  matchingStatus: nonEmptyString.optional(),
  // ERA tags, matched the way the claim search matches claim tags
  tag: oneOrMany(nonEmptyString).optional(),
  tagMatch: ClaimTagMatchSchema.optional(),
  // ERAs carrying any of these tags are left out.
  excludeTag: oneOrMany(nonEmptyString).optional(),
  // Claim-level filters (only ERAs with matched claims satisfying these)
  claimStatus: nonEmptyString.optional(),
  dosFrom: nonEmptyString.optional(),
  dosTo: nonEmptyString.optional(),
  patientId: nonEmptyString.optional(),
  searchText: nonEmptyString.optional(),
  offset: nonNegativeInt.optional(),
  pageSize: nonNegativeInt.optional(),
});

export const SaveBillingTagInputSchema = z.object({
  tagId: nonEmptyString.optional(),
  name: z
    .string()
    .refine((name) => !TAG_NAME_FORBIDDEN_CHARACTERS.test(name), TAG_NAME_FORBIDDEN_CHARACTERS_ERROR)
    .transform((name) => name.trim().replace(/ {2,}/g, ' '))
    .pipe(z.string().min(1)),
  description: z.string().optional(),
});

export const DeleteBillingTagInputSchema = z.object({
  tagId: nonEmptyString,
});

export const TagBillingClaimInputSchema = z.object({
  claimId: z.string().uuid(),
  action: z.enum(['add', 'remove']),
  tagName: nonEmptyString,
});

export const TagBillingEraInputSchema = z.object({
  eraId: nonEmptyString,
  action: z.enum(['add', 'remove']),
  tagName: nonEmptyString,
});

// Set (or clear, when value is null/empty) one claim-status meta.tag.
export const SetClaimStatusInputSchema = z
  .object({
    claimId: z.string().uuid(),
    field: z.enum(CLAIM_STATUS_FIELD_KEYS),
    value: z.string().nullable().optional(),
  })
  .superRefine((data, ctx) => {
    // A provided value must be one of the field's allowed options (empty/null clears it).
    if (!isValidClaimStatusValue(CLAIM_STATUS_FIELDS_BY_KEY[data.field], data.value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: `Invalid value "${data.value}" for claim status field "${data.field}"`,
      });
    }
  });

// Status indicators keyed by ClaimStatusFieldKey; unknown keys are rejected and each provided value
// must be a valid option for its field.
export const claimStatusesSchema = z
  .record(z.enum(CLAIM_STATUS_FIELD_KEYS), z.string())
  .superRefine((statuses, ctx) => {
    for (const [key, value] of Object.entries(statuses)) {
      if (!isValidClaimStatusValue(CLAIM_STATUS_FIELDS_BY_KEY[key as ClaimStatusFieldKey], value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `Invalid value "${value}" for claim status field "${key}"`,
        });
      }
    }
  });

export const GetPatientDetailInputSchema = z.object({
  patientId: nonEmptyString,
});

export const GetPatientCoveragesInputSchema = z.object({
  patientId: nonEmptyString,
});

export const GetBillingProviderInputSchema = z.object({
  providerType: z.enum(['rendering', 'billing']),
  providerId: nonEmptyString,
});

// The claim list columns a search can sort by. Neither has a Claim search parameter, so the search
// scans the matching claims and sorts them in memory.
export const CLAIM_SORT_FIELDS = ['serviceDate', 'billed'] as const;
export const ClaimSortSchema = z.object({
  field: z.enum(CLAIM_SORT_FIELDS),
  direction: z.enum(['asc', 'desc']),
});

export const SearchBillingClaimsInputSchema = z.object({
  searchText: nonEmptyString.optional(),
  // Limit search to patient names and claim IDs.
  patientNameOnly: z.boolean().optional(),
  // Each list filter below matches a claim with any one of its values (tag: see tagMatch).
  type: oneOrMany(z.enum(CODE_SYSTEM_CLAIM_TYPE_CODE_NAMES)).optional(),
  arStage: oneOrMany(nonEmptyString).optional(),
  status: oneOrMany(nonEmptyString).optional(),
  tag: oneOrMany(nonEmptyString).optional(),
  // How `tag` matches: 'any' (the default) keeps a claim with at least one of the tags, 'all' only a
  // claim with every one of them.
  tagMatch: ClaimTagMatchSchema.optional(),
  // Claims carrying any of these tags are left out.
  excludeTag: oneOrMany(nonEmptyString).optional(),
  planType: oneOrMany(nonEmptyString).optional(),
  createdFrom: nonEmptyString.optional(),
  createdTo: nonEmptyString.optional(),
  // only claims last updated on/before this ISO timestamp (stale-claim drilldowns)
  updatedBefore: nonEmptyString.optional(),
  serviceDateFrom: nonEmptyString.optional(),
  serviceDateTo: nonEmptyString.optional(),
  payerName: nonEmptyString.optional(),
  // A value shaped like a custom insurance organization's business id ("OTR-...") is resolved to
  // that org rather than looked up as an RCM payer id (see resolvePayerIssuerFilter).
  payerId: oneOrMany(nonEmptyString).optional(),
  nonInsurancePayerId: oneOrMany(nonEmptyString.uuid()).optional(),
  service: oneOrMany(nonEmptyString).optional(),
  patientId: oneOrMany(nonEmptyString).optional(),
  cptCode: oneOrMany(nonEmptyString).optional(),
  modifier: oneOrMany(nonEmptyString).optional(),
  placeOfService: oneOrMany(nonEmptyString).optional(),
  // Unset keeps the default order: most recently updated first.
  sort: ClaimSortSchema.optional(),
  offset: nonNegativeInt.optional(),
  pageSize: nonNegativeInt.optional(),
});

// The columns to write, in order: the ones the claims list shows. Unset writes every column. Ids
// this deployment doesn't know (e.g. a column the app shipped before these zambdas) and repeats are
// dropped rather than refused, so the export still runs; at least one known column must remain.
const claimExportColumnsSchema = z
  .array(z.string())
  .transform((ids) => [...new Set(ids)].filter(isClaimsListColumnId))
  .pipe(z.array(z.enum(CLAIMS_LIST_COLUMN_IDS)).min(1, 'Choose at least one column the claims list has'))
  .optional();

export const ExportBillingClaimsInputSchema = SearchBillingClaimsInputSchema.omit({
  patientNameOnly: true,
  sort: true,
  offset: true,
  pageSize: true,
}).extend({
  columns: claimExportColumnsSchema,
});

export const SearchBillingClaimsInputV2Schema = z
  .object({
    searchText: nonEmptyString.optional(),
    filters: z.array(ClaimFilterConditionSchema),
    sort: ClaimSortSchema.optional(),
    offset: nonNegativeInt.optional(),
    pageSize: nonNegativeInt.optional(),
  })
  .strict();

export const ExportBillingClaimsInputV2Schema = z
  .object({
    searchText: nonEmptyString.optional(),
    filters: z.array(ClaimFilterConditionSchema),
    columns: claimExportColumnsSchema,
  })
  .strict();

// Whether a claim search or export body is V2: it carries `filters`.
export const isClaimSearchV2Body = (body: unknown): boolean =>
  typeof body === 'object' && body !== null && 'filters' in body;

export const GetBillingClaimsExportStatusInputSchema = z.object({
  taskId: nonEmptyString,
});

export const SearchBillingPatientARClaimsInputSchema = z.object({
  patientId: nonEmptyString.optional(),
  claimIds: z.array(nonEmptyString).optional(),
  includeZeroBalance: z.boolean().optional(),
  offset: nonNegativeInt.optional(),
  pageSize: nonNegativeInt.optional(),
});

export const GetBillingPatientBalanceInputSchema = z.object({
  encounterIds: z.array(z.string().uuid()).min(1).max(1000),
});

export const SearchBillingProvidersInputSchema = z.object({
  providerType: z.enum(['rendering', 'billing']),
  providerId: nonEmptyString.optional(),
  name: nonEmptyString.optional(),
  offset: nonNegativeInt.optional(),
  pageSize: nonNegativeInt.optional(),
});

export const SearchBillingPatientsInputSchema = z.object({
  name: nonEmptyString.optional(),
  dob: nonEmptyString.optional(),
  identifier: nonEmptyString.optional(),
  uuid: z.string().uuid().optional(),
  offset: nonNegativeInt.optional(),
  pageSize: nonNegativeInt.optional(),
});

export const SearchBillingLocationsInputSchema = z.object({
  name: nonEmptyString.optional(),
});

export const SearchBillingServicesInputSchema = z.object({});

export const SearchBillingPayersInputSchema = z.object({
  name: nonEmptyString.optional(),
  payerId: nonEmptyString.optional(),
  cursor: nonEmptyString.optional(),
  limit: z.number().int().positive().max(200).optional(),
});

const claimDiagnosisSchema = z.object({
  code: nonEmptyString,
  display: z.string().optional(),
});

const priorAuthorizationNumberSchema = z
  .string()
  .regex(/^[A-Za-z0-9]+$/, 'Prior authorization number can only contain letters and digits')
  .max(
    PRIOR_AUTHORIZATION_NUMBER_MAX_LENGTH,
    `Prior authorization number can't be longer than ${PRIOR_AUTHORIZATION_NUMBER_MAX_LENGTH} characters`
  );

const claimServiceLineSchema = z.object({
  cptCode: nonEmptyString,
  units: z.number().positive(),
  charges: z.number(),
  serviceDate: nonEmptyString,
  placeOfService: nonEmptyString,
  modifiers: z.array(z.string()).optional(),
  // 1-based references into the claim's diagnosis list (FHIR item.diagnosisSequence)
  diagnosisPointers: z.array(z.number().int().positive()).optional(),
  revenueCode: z.string().max(5).optional(),
  drug: z
    .object({
      ndc: z.string().regex(NDC_REGEX, 'NDC must be 11 digits in the 5-4-2 layout; dashes are optional'),
      quantity: z.number().positive(),
      units: z.enum(DRUG_UNIT_CODE_VALUES),
    })
    .optional(),
  orderingProvider: z
    .object({
      firstName: nonEmptyString,
      lastName: nonEmptyString,
      npi: z.string().trim().optional(),
      // FHIR id of an existing Practitioner (only a Practitioner can be an ordering provider)
      providerId: z.string().optional(),
    })
    // Providers picked from the system (providerId set) are trusted as stored; only
    // manually entered NPIs get checksum-validated.
    .superRefine((provider, ctx) => {
      if (provider.npi && !provider.providerId && !isNPIValidWithChecksum(provider.npi)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['npi'],
          message: 'NPI must be 10 digits with a valid check digit',
        });
      }
    })
    .optional(),
  priorAuthorizationNumber: priorAuthorizationNumberSchema.optional(),
});

export const GetServiceFacilityInputSchema = z.object({
  facilityId: nonEmptyString,
});

export const SearchServiceFacilitiesInputSchema = z.object({
  facilityId: nonEmptyString.optional(),
  name: nonEmptyString.optional(),
  // Exact-match identifier filters, used to find facilities sharing an NPI / CLIA number.
  npi: nonEmptyString.optional(),
  clia: nonEmptyString.optional(),
  offset: nonNegativeInt.optional(),
  pageSize: nonNegativeInt.optional(),
});

export const SaveServiceFacilityInputSchema = z.object({
  facilityId: nonEmptyString.optional(),
  // Only honored when updating an existing facility (a claim's working copy); creates are recorded
  // by the subsequent claim attach.
  claimId: historyClaimId,
  name: nonEmptyString,
  addressLine1: nonEmptyString,
  addressLine2: z.string().trim().optional(),
  city: nonEmptyString,
  state: nonEmptyString.refine((code) => STATE_CODES.has(code), 'Unknown state code'),
  zip: z.string().trim().regex(fullZipRegex, 'ZIP code must be 5 digits, with a 4-digit extension'),
  npi: z
    .string()
    .trim()
    .refine(isNPIValidWithChecksum, 'NPI must be 10 digits with a valid check digit')
    .nullable()
    .optional(),
  clia: z
    .string()
    .trim()
    .refine(isCLIAValid, 'CLIA must match the format NNDNNNNNNN, e.g. 05D1234567')
    .nullable()
    .optional(),
  posCode: z
    .string()
    .refine((code) => CMS_PLACE_OF_SERVICE_CODE_SET.has(code), 'Unknown place of service code')
    .nullable()
    .optional(),
});

export const DeleteServiceFacilityInputSchema = z.object({
  facilityId: nonEmptyString,
});

// Create assembles a claim from existing resources by reference only. Tweaking a referenced
// resource's details (names, NPIs, addresses, etc.) is done afterward via the claim editing UI,
// so this input carries no override fields.
export const CreateBillingClaimInputSchema = z.object({
  patientId: nonEmptyString,
  // Optional — self-pay claims are represented with a no-coverage stub in Claim.insurance.
  coverageId: nonEmptyString.optional(),
  renderingProvider: z
    .object({
      id: nonEmptyString,
      type: z.enum(['Practitioner', 'Organization']),
    })
    .optional(),
  facilityId: nonEmptyString.optional(),
  billingProvider: z
    .object({
      id: nonEmptyString,
      type: z.enum(['Practitioner', 'Organization']),
    })
    .optional(),
  diagnoses: z.array(claimDiagnosisSchema).optional(),
  serviceLines: z.array(claimServiceLineSchema).optional(),
  // Initial claim status indicators; AR Stage's progress status is auto-initialized server-side.
  statuses: claimStatusesSchema.optional(),
});

const billingProviderRole = z.enum(['billing', 'rendering']);

const billingAddressSchema = z
  .object({
    line1: nonEmptyString.optional(),
    line2: nonEmptyString.optional(),
    city: nonEmptyString.optional(),
    state: nonEmptyString.optional(),
    postalCode: nonEmptyString.optional(),
  })
  .strict();

const billingNpiSchema = nonEmptyString.refine(
  isNPIValidWithChecksum,
  'NPI must be a valid 10-digit number with a correct check digit'
);
const billingTaxIdSchema = nonEmptyString.regex(taxIdRegex, 'Tax ID / EIN must be exactly 9 digits');
const billingStripeAccountIdSchema = nonEmptyString.regex(
  stripeAccountIdRegex,
  'Stripe account ID must start with acct_'
);
const billingTaxonomyCodeSchema = z.string().trim().length(10, 'Taxonomy code must be exactly 10 characters');
// A claim's accident details are complete: any accident type needs the accident date, and an auto
// accident also needs the state it happened in. Shared by the claim editor's update schema and the
// rules engine's end-of-run check, so a rule can't leave a claim in a state the editor would reject.
export function claimAccidentProblems(info: {
  accidentType?: readonly string[];
  accidentState?: string;
  accidentDate?: string;
}): string[] {
  const problems: string[] = [];
  if (info.accidentType?.includes('auto') && !info.accidentState) {
    problems.push('Accident state is required for auto accidents');
  }
  if (info.accidentType?.length && !info.accidentDate) problems.push('Accident date is required');
  return problems;
}

// Providers require a validated ZIP (5-digit or ZIP+4); the base address schema stays loose
// because patient working copies carry addresses cloned from clinical data.
const billingProviderAddressSchema = billingAddressSchema.extend({
  postalCode: nonEmptyString
    .regex(zipRegex, 'ZIP code must be 5 digits, optionally with a 4-digit extension')
    .optional(),
});

const billingProviderLicenseSchema = z.object({
  type: nonEmptyString.refine((code) => code in PractitionerQualificationCodesLabels, 'Unknown license type'),
  number: nonEmptyString,
  state: nonEmptyString.refine((code) => STATE_CODES.has(code), 'Unknown state code'),
});

export const CreateBillingProviderInputSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('individual'),
    firstName: nonEmptyString,
    lastName: nonEmptyString,
    roles: z.array(billingProviderRole).min(1),
    npi: billingNpiSchema.optional(),
    taxonomyCode: billingTaxonomyCodeSchema.optional(),
    license: billingProviderLicenseSchema.optional(),
    taxId: billingTaxIdSchema.optional(),
    address: billingProviderAddressSchema.optional(),
    isDefaultBillingProvider: z.boolean().default(false),
  }),
  z.object({
    kind: z.literal('organization'),
    name: nonEmptyString,
    roles: z.array(billingProviderRole).min(1),
    npi: billingNpiSchema.optional(),
    taxonomyCode: billingTaxonomyCodeSchema.optional(),
    taxId: billingTaxIdSchema.optional(),
    stripeAccountId: billingStripeAccountIdSchema.optional(),
    address: billingProviderAddressSchema.optional(),
    isDefaultBillingProvider: z.boolean().default(false),
  }),
]);

export const CreateBillingPatientInputSchema = z.object({
  firstName: nonEmptyString,
  lastName: nonEmptyString,
  dob: nonEmptyString.optional(),
  gender: gender.optional(),
  phone: nonEmptyString.optional(),
  address: billingAddressSchema.optional(),
});

export const UpdateBillingProviderInputSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('individual'),
    providerId: nonEmptyString,
    claimId: historyClaimId,
    firstName: nonEmptyString,
    lastName: nonEmptyString,
    roles: z.array(billingProviderRole).min(1),
    npi: billingNpiSchema.optional(),
    taxonomyCode: billingTaxonomyCodeSchema.optional(),
    license: billingProviderLicenseSchema.optional(),
    taxId: billingTaxIdSchema.optional(),
    address: billingProviderAddressSchema.optional(),
    isDefaultBillingProvider: z.boolean(),
  }),
  z.object({
    kind: z.literal('organization'),
    providerId: nonEmptyString,
    claimId: historyClaimId,
    name: nonEmptyString,
    roles: z.array(billingProviderRole).min(1),
    npi: billingNpiSchema.optional(),
    taxonomyCode: billingTaxonomyCodeSchema.optional(),
    taxId: billingTaxIdSchema.optional(),
    stripeAccountId: billingStripeAccountIdSchema.optional(),
    address: billingProviderAddressSchema.optional(),
    isDefaultBillingProvider: z.boolean(),
  }),
]);

export const DeleteBillingProviderInputSchema = z.object({
  providerId: nonEmptyString,
  kind: z.enum(['individual', 'organization']),
});

export const UpdateBillingPatientInputSchema = z.object({
  patientId: nonEmptyString,
  claimId: historyClaimId,
  firstName: nonEmptyString,
  lastName: nonEmptyString,
  dob: nonEmptyString.optional(),
  gender: gender.optional(),
  phone: nonEmptyString.optional(),
  email: nonEmptyString.optional(),
  address: billingAddressSchema.optional(),
});

// --- Coverage (insurance) CRUD ---

const subscriberRelationshipSchema = z.enum(SUBSCRIBER_RELATIONSHIPS);

const insuranceTypeSchema = z.enum(['primary', 'secondary', 'tertiary', 'quaternary', 'workersComp']);

export const BillingPolicyHolderSchema = z.object({
  firstName: nonEmptyString,
  middleName: z.string().optional(),
  lastName: nonEmptyString,
  dob: nonEmptyString,
  gender: gender,
  address: billingAddressSchema.optional(),
});

export const CreateBillingCoverageInputSchema = z
  .object({
    patientId: nonEmptyString,
    payerId: nonEmptyString,
    memberId: nonEmptyString,
    groupNumber: z.string().trim().optional(),
    insuranceType: insuranceTypeSchema.optional(),
    planType: nonEmptyString.optional(),
    relationship: subscriberRelationshipSchema,
    policyHolder: BillingPolicyHolderSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.relationship !== 'Self' && !data.policyHolder) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['policyHolder'],
        message: 'Policy holder details are required when the relationship to insured is not "Self"',
      });
    }
  });

export const UpdateBillingCoverageInputSchema = z
  .object({
    coverageId: nonEmptyString,
    claimId: historyClaimId,
    payerId: nonEmptyString.optional(),
    memberId: nonEmptyString.optional(),
    groupNumber: z.string().trim().optional(),
    insuranceType: insuranceTypeSchema.optional(),
    planType: nonEmptyString.optional(),
    relationship: subscriberRelationshipSchema.optional(),
    policyHolder: BillingPolicyHolderSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.relationship && data.relationship !== 'Self' && !data.policyHolder) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['policyHolder'],
        message: 'Policy holder details are required when the relationship to insured is not "Self"',
      });
    }
  });

export const GetBillingCoverageInputSchema = z.object({
  coverageId: nonEmptyString,
});

export const DeleteBillingCoverageInputSchema = z.object({
  coverageId: nonEmptyString,
});

export const CreateBillingWorkingCopyInputSchema = z.object({
  resourceType: z.enum(ALLOWED_BILLING_RESOURCE_TYPES),
  resourceId: nonEmptyString,
  overrides: z.record(z.unknown()).optional(),
});

export const CreateBillingClaimFromEncounterInputSchema = z.object({
  encounterId: z.string().uuid(),
});

export const CreateBillingClaimTaskInputSchema = z.object({
  encounterId: z.string().uuid(),
  patientId: z.string().uuid(),
});

export const UpdateBillingClaimTaskInputSchema = z.object({
  taskId: z.string().uuid(),
  action: z.enum(['retry', 'cancel']),
});

export const SearchBillingClaimTasksInputSchema = z.object({
  status: z.enum(BILLING_TASK_STATUSES).optional(),
  createdFrom: z.string().date().optional(),
  createdTo: z.string().date().optional(),
  patientId: z.string().uuid().optional(),
  patientName: nonEmptyString.regex(/[^\s,]/, 'Patient name cannot be blank').optional(),
  patientIdentifier: nonEmptyString.regex(/^\d+$/, 'Expected a numeric patient ID').optional(),
  payerName: nonEmptyString.optional(),
  offset: nonNegativeInt.default(0),
  pageSize: z.number().int().min(1).max(100).default(25),
});

const updatableAddressSchema = z
  .object({
    line1: z.string().optional(),
    line2: z.string().optional(),
    city: z.string().optional(),
    state: z.string().optional(),
    postalCode: z.string().optional(),
  })
  .optional();

const claimProviderRefSchema = z.object({
  id: nonEmptyString,
  type: z.enum(['Practitioner', 'Organization']),
});

const updateBillingResourceUnion = z.discriminatedUnion('resourceType', [
  z.object({
    resourceType: z.literal('Patient'),
    resourceId: nonEmptyString,
    claimId: nonEmptyString.uuid(),
    fields: z.object({
      firstName: z.string().optional(),
      lastName: z.string().optional(),
      dob: z.string().optional(),
      gender: z.string().optional(),
      address: updatableAddressSchema,
    }),
  }),
  z.object({
    resourceType: z.literal('Practitioner'),
    resourceId: nonEmptyString,
    claimId: nonEmptyString.uuid(),
    fields: z.object({
      firstName: z.string().optional(),
      lastName: z.string().optional(),
      npi: z.string().optional(),
      taxId: z.string().optional(),
      taxonomyCode: z.string().optional(),
    }),
  }),
  z.object({
    resourceType: z.literal('Coverage'),
    resourceId: nonEmptyString,
    claimId: nonEmptyString.uuid(),
    fields: z.object({
      subscriberId: z.string().optional(),
      relationship: subscriberRelationshipSchema.optional(),
      policyHolder: BillingPolicyHolderSchema.optional(),
    }),
  }),
  z.object({
    resourceType: z.literal('Location'),
    resourceId: nonEmptyString,
    claimId: nonEmptyString.uuid(),
    fields: z.object({
      name: z.string().optional(),
      npi: z.string().nullable().optional(),
      clia: z.string().nullable().optional(),
      address: updatableAddressSchema,
    }),
  }),
  z.object({
    resourceType: z.literal('Organization'),
    resourceId: nonEmptyString,
    claimId: nonEmptyString.uuid(),
    fields: z.object({
      name: z.string().optional(),
      npi: z.string().optional(),
      taxId: z.string().optional(),
      taxonomyCode: z.string().optional(),
    }),
  }),
  // Attach working copies for resources the claim was created without, re-point the payer (RCM payer id),
  // or replace the diagnosis / service line sets.
  z.object({
    resourceType: z.literal('Claim'),
    resourceId: nonEmptyString,
    claimId: nonEmptyString.uuid(),
    fields: z
      .object({
        type: z.enum(CODE_SYSTEM_CLAIM_TYPE_CODE_NAMES).optional(),
        service: nonEmptyString.optional(),
        // Claim-level date of service; written to every service line by update-billing-claim.
        serviceDate: nonEmptyString.optional(),
        billingProvider: claimProviderRefSchema.optional(),
        renderingProvider: claimProviderRefSchema.optional(),
        facilityId: nonEmptyString.optional(),
        coverageId: nonEmptyString.optional(),
        coverageType: z.enum(['primary', 'secondary', 'tertiary', 'quaternary']).optional(),
        removeCoverage: nonEmptyString.optional(),
        payerId: nonEmptyString.optional(),
        planType: z
          .string()
          .refine((code) => INSURANCE_CANDID_PLAN_TYPE_CODES.includes(code), 'Invalid plan type')
          .optional(),
        nonInsurancePayer: z.object({ id: nonEmptyString.uuid() }).nullable().optional(),
        diagnoses: z.array(claimDiagnosisSchema).optional(),
        serviceLines: z
          .array(
            claimServiceLineSchema.extend({
              sequence: z.number().int().positive().optional(),
            })
          )
          .optional(),
        medicareSecondaryReasonCode: nonEmptyString.optional().or(z.literal('')),
        billType: nonEmptyString.min(4).max(4).optional().or(z.literal('')),
        patientDischargeStatusCode: nonEmptyString.max(2).optional().or(z.literal('')),
        admissionType: nonEmptyString.max(1).optional().or(z.literal('')),
        admissionSource: nonEmptyString.max(1).optional().or(z.literal('')),
        admissionDate: nonEmptyString.optional().or(z.literal('')),
        dischargeDate: nonEmptyString.optional().or(z.literal('')),
        accidentType: z.array(z.enum([...CLAIM_ACCIDENT_TYPES] as [string, ...string[]])).optional(),
        accidentState: nonEmptyString.optional().or(z.literal('')),
        accidentDate: nonEmptyString.optional().or(z.literal('')),
        priorAuthorizationNumber: priorAuthorizationNumberSchema.optional().or(z.literal('')),
      })
      .superRefine((data, ctx) => {
        for (const message of claimAccidentProblems(data)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message });
        }
      }),
  }),
]);

export const UpdateBillingResourceInputSchema = updateBillingResourceUnion.superRefine((data, ctx) => {
  // Match update-billing-coverage: a non-self relationship requires policy-holder details.
  if (
    data.resourceType === 'Coverage' &&
    data.fields.relationship &&
    data.fields.relationship !== 'Self' &&
    !data.fields.policyHolder
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fields', 'policyHolder'],
      message: 'Policy holder details are required when the relationship to insured is not "Self"',
    });
  }

  // Institutional claim submission requires a full admission/discharge period: neither can be blank.
  // Only checked when at least one key is present in the payload (the UI always submits them
  // together); a payload that omits both entirely is left alone since it isn't touching this pair.
  if (data.resourceType === 'Claim' && (data.fields.admissionDate != null || data.fields.dischargeDate != null)) {
    if (!data.fields.admissionDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fields', 'admissionDate'],
        message: 'Admission date is required',
      });
    }
    if (!data.fields.dischargeDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fields', 'dischargeDate'],
        message: 'Discharge date is required',
      });
    }
    const admission = Date.parse(data.fields.admissionDate ?? '');
    const discharge = Date.parse(data.fields.dischargeDate ?? '');
    if (!Number.isNaN(admission) && !Number.isNaN(discharge) && discharge < admission) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fields', 'dischargeDate'],
        message: 'Discharge date must be on or after admission date',
      });
    }
  }
});

export const SearchChargeItemDefinitionsInputSchema = z.object({
  type: z.enum(['charge-master', 'fee-schedule']),
  name: nonEmptyString.optional(),
  offset: nonNegativeInt.default(0),
  pageSize: nonNegativeInt.default(25),
});

export const CreateChargeItemDefinitionInputSchema = z.object({
  type: z.enum(['charge-master', 'fee-schedule']),
  name: nonEmptyString,
  effectiveDate: nonEmptyString.optional(),
  description: nonEmptyString.optional(),
  default: z.enum(CHARGE_ITEM_DEFINITION_DEFAULTS).optional(),
});

export const GetChargeItemDefinitionInputSchema = z.object({
  type: z.enum(['charge-master', 'fee-schedule']),
  chargeItemDefinitionId: nonEmptyString.uuid(),
});

export const ChargeItemDefinitionProcedureCodeSchema = z.object({
  code: nonEmptyString,
  description: nonEmptyString.optional(),
  modifier: nonEmptyString.optional(),
  amount: z.number().nonnegative(),
});

export const UpdateChargeItemDefinitionInputSchema = z.object({
  type: z.enum(['charge-master', 'fee-schedule']),
  chargeItemDefinitionId: nonEmptyString.uuid(),
  name: nonEmptyString.optional(),
  status: z.enum(['active', 'retired']).optional(),
  effectiveDate: nonEmptyString.nullable().optional(),
  description: nonEmptyString.nullable().optional(),
  default: z.enum(CHARGE_ITEM_DEFINITION_DEFAULTS).nullable().optional(),
  procedureCodes: z.array(ChargeItemDefinitionProcedureCodeSchema).optional(),
});

export const DeleteChargeItemDefinitionInputSchema = z.object({
  type: z.enum(['charge-master', 'fee-schedule']),
  chargeItemDefinitionId: nonEmptyString.uuid(),
});

export const BulkAddChargeItemDefinitionProcedureCodesInputSchema = z.object({
  type: z.enum(['charge-master', 'fee-schedule']),
  chargeItemDefinitionId: nonEmptyString.uuid(),
  procedureCodes: z.array(ChargeItemDefinitionProcedureCodeSchema).min(1),
  replaceAll: z.boolean().default(false),
});

export const ImportEraInputSchema = z.object({
  era: nonEmptyString,
});

export const MatchClaimResponseToClaimInputSchema = z.object({
  claimResponseId: nonEmptyString,
  claimId: nonEmptyString,
});

export const UnmatchClaimResponseInputSchema = z.object({
  claimResponseId: nonEmptyString,
});

// report date-window fields: ISO date (YYYY-MM-DD), with from <= to when both are set
const isCalendarDate = (value: string): boolean => {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day ?? 1));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === (day ?? 1);
};
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected an ISO date (YYYY-MM-DD)')
  .refine(isCalendarDate, 'Not a valid calendar date');
const isoMonth = z
  .string()
  .regex(/^\d{4}-\d{2}$/, 'Expected an ISO month (YYYY-MM)')
  .refine(isCalendarDate, 'Not a valid calendar month');
const dateWindowIsOrdered = (from?: string, to?: string): boolean => !from || !to || Date.parse(from) <= Date.parse(to);
const DATE_WINDOW_MESSAGE = { message: 'dateFrom must not be after dateTo', path: ['dateFrom'] };

export const GetBillingReportInputSchema = z.object({
  kind: z.enum(REFRESH_REPORT_KINDS),
  // validated against the definition's paramsSchema server-side
  params: z.record(z.unknown()).optional(),
  // queue an async recompute (idempotent per kind+params)
  refresh: z.boolean().optional(),
  // filtered slice of the report's cached detail dataset
  drilldown: z.record(z.unknown()).optional(),
  // list this kind's cached runs instead of serving a report
  history: z.boolean().optional(),
});

// date window shared by the parameterized report kinds
export const ReportDateWindowParamsSchema = z
  .object({
    dateFrom: isoDate.optional(),
    dateTo: isoDate.optional(),
  })
  .refine((data) => dateWindowIsOrdered(data.dateFrom, data.dateTo), DATE_WINDOW_MESSAGE);

export const EmptyReportParamsSchema = z.object({});

export const GetBillingPaymentsReportDrilldownInputSchema = z
  .object({
    // payer row context: payer ID, or 'none' for ERAs without a payer reference
    payerId: nonEmptyString.optional(),
    // check (payment) date window, ISO dates
    dateFrom: isoDate.optional(),
    dateTo: isoDate.optional(),
    // waterfall cell context: 'YYYY-MM' or 'unknown'
    serviceMonth: z.union([isoMonth, z.literal('unknown')]).optional(),
    checkMonth: z.union([isoMonth, z.literal('unknown')]).optional(),
  })
  .refine((data) => dateWindowIsOrdered(data.dateFrom, data.dateTo), DATE_WINDOW_MESSAGE);

// patient-payments drilldown row filter (the date window travels in the report params)
export const PatientPaymentsDrilldownParamsSchema = z.object({
  // FHIR Location id; 'none' selects payments with no resolvable location
  locationId: nonEmptyString.optional(),
  paymentMethod: nonEmptyString.optional(),
});

// net-collections drilldown: one payer's ERAs (the date window travels in the report params)
export const NetCollectionsDrilldownParamsSchema = z.object({
  // the payer row's payerKey (ERA-carried payer id + name identity)
  payerKey: nonEmptyString,
});

// Same key on a retry resumes what that request started. Embedded in a FHIR token search
// (`system|value`), so no `|` or whitespace.
const idempotencyKey = z
  .string()
  .max(128)
  .regex(/^[A-Za-z0-9._-]+$/);

export const RecordBillingManualPaymentInputSchema = z.object({
  encounterId: nonEmptyString.uuid(),
  amountInCents: z.number().int().positive(),
  paymentMethod: z.enum(BILLING_MANUAL_PAYMENT_METHODS),
  // any date allowed — payments can be backdated or future-dated (e.g. scheduled per an ERA)
  paymentDateISO: z.string().datetime({ offset: true }).optional(),
  checkNumber: nonEmptyString.optional(),
  description: nonEmptyString.optional(),
  idempotencyKey,
});

export const GetBillingInvoiceRecipientInputSchema = z.object({
  claimId: z.string().uuid(),
});

export const CreateBillingInvoiceInputSchema = z.object({
  claimId: nonEmptyString.uuid(),
  amountCents: z.number().int().positive(),
  dueDate: z.string().date(),
  smsMessage: nonEmptyString,
  memo: nonEmptyString,
  idempotencyKey,
});

export const PreviewBillingNioInvoiceInputSchema = z.object({
  claimIds: z
    .array(nonEmptyString.uuid())
    .min(1)
    .max(BILLING_INVOICE_LIMITS.nioInvoiceClaimCount)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: 'claimIds must not repeat a claim',
    }),
});

export const CreateBillingNioInvoiceInputSchema = PreviewBillingNioInvoiceInputSchema.extend({
  idempotencyKey,
});

export const SearchBillingInvoicesInputSchema = z
  .object({
    status: z.enum(BILLING_INVOICE_LIST_STATUSES).optional(),
    // A full billing patient or claim ID, or the start of a patient's name.
    searchText: nonEmptyString.optional(),
    facilityId: nonEmptyString.optional(),
    issuedFrom: z.string().date().optional(),
    issuedTo: z.string().date().optional(),
    offset: nonNegativeInt.optional(),
    pageSize: nonNegativeInt.optional(),
    kind: z.enum(BILLING_INVOICE_KINDS).optional(),
    recipientId: nonEmptyString.uuid().optional(),
  })
  .refine((data) => dateWindowIsOrdered(data.issuedFrom, data.issuedTo), {
    message: 'issuedFrom must not be after issuedTo',
    path: ['issuedFrom'],
  });

export const GetBillingInvoiceInputSchema = z.object({
  invoiceId: nonEmptyString.uuid(),
});

const offsetDateTime = z.string().datetime({ offset: true });

export const ListBillingOutreachTasksInputSchema = z
  .object({
    // status, actionType and triggerEvent each take one value or several separated by commas.
    status: nonEmptyString.optional(),
    actionType: nonEmptyString.optional(),
    triggerEvent: nonEmptyString.optional(),
    dueDateFrom: offsetDateTime.optional(),
    dueDateTo: offsetDateTime.optional(),
    createdFrom: offsetDateTime.optional(),
    createdTo: offsetDateTime.optional(),
    // A full billing patient, claim or invoice ID, or the start of a patient's name.
    searchText: nonEmptyString.optional(),
    offset: nonNegativeInt.optional(),
    pageSize: nonNegativeInt.optional(),
  })
  .refine((data) => dateWindowIsOrdered(data.dueDateFrom, data.dueDateTo), {
    message: 'dueDateFrom must not be after dueDateTo',
    path: ['dueDateFrom'],
  })
  .refine((data) => dateWindowIsOrdered(data.createdFrom, data.createdTo), {
    message: 'createdFrom must not be after createdTo',
    path: ['createdFrom'],
  });

export const BillingOutreachTaskInputSchema = z.object({
  taskId: nonEmptyString.uuid(),
});

export const RecordBillingNioInvoicePaymentInputSchema = z.object({
  invoiceId: nonEmptyString.uuid(),
  amountInCents: z.number().int().positive(),
  paymentMethod: z.enum(BILLING_INVOICE_PAYMENT_METHODS),
  paymentDate: z.string().date(),
  reference: nonEmptyString.max(BILLING_INVOICE_LIMITS.paymentReferenceLength).optional(),
  attachment: z
    .object({
      path: nonEmptyString,
      fileName: nonEmptyString.max(255),
      mimeType: nonEmptyString.optional(),
    })
    .optional(),
  idempotencyKey,
});

export const PresignBillingInvoicePaymentAttachmentInputSchema = z.object({
  invoiceId: nonEmptyString.uuid(),
  fileName: nonEmptyString.max(255),
});

export const ChargeBillingNioInvoiceCardInputSchema = z.object({
  invoiceId: nonEmptyString.uuid(),
  amountInCents: z.number().int().positive(),
  paymentMethodId: nonEmptyString,
  idempotencyKey,
});

export const VoidBillingInvoiceInputSchema = z.object({
  invoiceId: nonEmptyString.uuid(),
  reason: nonEmptyString.max(BILLING_INVOICE_LIMITS.voidReasonLength),
});

export const BillingInvoiceStatementInputSchema = z.object({
  invoiceId: nonEmptyString,
});

// EHR-facing patient payment endpoints owned by the billing app.
export const ListBillingPatientPaymentsInputSchema = z.object({
  patientId: nonEmptyString.uuid(),
  encounterId: nonEmptyString.uuid(),
});

// every payment on a billing patient's account, across their visits
export const ListBillingPatientAccountPaymentsInputSchema = z.object({
  patientId: nonEmptyString,
});

// the billing patient's saved cards usable to pay for one of their visits: cards live on the Stripe
// account the visit takes payments on
export const ListBillingPatientPaymentMethodsInputSchema = z.object({
  patientId: nonEmptyString,
  encounterId: nonEmptyString.uuid(),
});

export const GetBillingPatientAccountPaymentInputSchema = z.object({
  patientId: nonEmptyString,
  // the visit the payment was taken on
  encounterId: nonEmptyString,
  // the payment's PaymentNotice id (BillingPatientAccountPayment.fhirPaymentNotificationId)
  paymentId: nonEmptyString,
});

// client key, stable across retries of one logical payment
const patientPaymentIdempotencyKey = idempotencyKey.optional();
// blank free text is treated as absent
const blankableText = z
  .string()
  .optional()
  .transform((value) => value || undefined);

export const PostBillingPatientPaymentInputSchema = z.object({
  patientId: nonEmptyString.uuid(),
  encounterId: nonEmptyString.uuid(),
  paymentDetails: z.discriminatedUnion('paymentMethod', [
    z.object({
      paymentMethod: z.literal('card'),
      amountInCents: z.number().int().positive(),
      paymentMethodId: nonEmptyString,
      description: blankableText,
      idempotencyKey: patientPaymentIdempotencyKey,
    }),
    z.object({
      // terminal fallback external card reader payments have no processor link, like cash/check
      paymentMethod: z.enum(['cash', 'check', 'card-reader', 'external-card-reader']),
      amountInCents: z.number().int().positive(),
      description: blankableText,
      idempotencyKey: patientPaymentIdempotencyKey,
    }),
  ]),
});

export const RefundBillingPatientPaymentInputSchema = z
  .object({
    encounterId: nonEmptyString.uuid(),
    paymentNoticeId: nonEmptyString.uuid(),
    reason: z.enum(PAYMENT_REFUND_VOID_REASONS),
    notes: blankableText,
    // defaults to the full remaining (un-refunded) amount
    amountInCents: z.number().int().positive().optional(),
    external: z
      .boolean()
      .optional()
      .transform((value) => value || undefined),
    medium: z.enum(PAYMENT_REFUND_MEDIUMS).optional(),
    idempotencyKey: z.string().uuid().optional(),
  })
  .superRefine((input, ctx) => {
    if (input.external && !input.medium) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['medium'],
        message: 'medium is required for external refunds',
      });
    }
    if (!input.external && input.medium) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['medium'],
        message: 'medium only applies to external refunds',
      });
    }
  });

export const VoidBillingPatientPaymentInputSchema = z.object({
  encounterId: nonEmptyString.uuid(),
  paymentNoticeId: nonEmptyString.uuid(),
  reason: z.enum(PAYMENT_REFUND_VOID_REASONS),
  notes: blankableText,
});

export const AddClaimWriteOffInputSchema = z
  .object({
    claimId: nonEmptyString,
    amount: z.number().nonnegative(),
    date: z.string().date(),
    party: z.enum(['insurance', 'nio', 'patient']),
    payer: nonEmptyString.optional(),
    reason: nonEmptyString,
    note: nonEmptyString.optional(),
  })
  .superRefine((args, ctx) => {
    if (args.party === 'insurance' && !args.payer) {
      ctx.addIssue({ code: 'custom', path: ['payer'], message: '"payer" is required when "party" is "insurance"' });
    }
  });

export const VoidClaimWriteOffInputSchema = z.object({
  writeOffId: nonEmptyString,
});

export const AddClaimAttachmentInputSchema = z.object({
  claimId: nonEmptyString,
  name: nonEmptyString,
  fileName: nonEmptyString,
  reportTypeCode: nonEmptyString.optional(),
  // the browser's File.type; guessed from fileName when absent. Not named contentType: the Oystehr SDK
  // reads a zambda.execute argument with a MIME-shaped contentType as request options, and drops the id.
  mimeType: nonEmptyString.optional(),
});

export const RenameClaimAttachmentInputSchema = z.object({
  documentReferenceId: nonEmptyString,
  name: nonEmptyString,
});

export const DeleteClaimAttachmentInputSchema = z.object({
  claimId: nonEmptyString,
  documentReferenceId: nonEmptyString,
});

export const DownloadClaimAttachmentInputSchema = z.object({
  claimId: nonEmptyString,
  documentReferenceId: nonEmptyString,
});

export const CreateTimelyFilingReportInputSchema = z.object({
  claimId: nonEmptyString.uuid(),
});

// --- Manually keyed ERAs (paper / PDF remits) ---

// Money travels as integer cents (like record-billing-manual-payment); remit lines may be negative
// (reversals), the check itself may not.
const cents = z.number().int();
const optionalText = (max: number): z.ZodOptional<z.ZodString> => z.string().trim().max(max).optional();

export const ManualEraHeaderSchema = z.object({
  // what PayerSelect stores: an Oystehr RCM payer id, or a custom insurance organization's id
  payerId: nonEmptyString,
  // the billing provider the check pays
  billingProviderRef: z
    .string()
    .regex(/^(Organization|Practitioner)\/[A-Za-z0-9.-]{1,64}$/, 'Expected Organization/<id> or Practitioner/<id>'),
  checkNumber: nonEmptyString.max(MANUAL_ERA_LIMITS.checkNumberLength),
  checkAmountCents: cents.nonnegative(),
  paymentMethod: z.enum(ERA_PAYMENT_METHOD_CODES).optional(),
  remitDate: isoDate,
  checkDate: isoDate,
  // when the check reached the bank, if the biller knows it
  depositDate: isoDate.optional(),
  notes: optionalText(MANUAL_ERA_LIMITS.notesLength),
});

export const ManualEraAdjustmentSchema = z.object({
  groupCode: z.enum(X12_ADJUSTMENT_GROUP_CODES),
  reasonCode: z
    .string()
    .trim()
    .regex(/^[A-Z]{0,2}\d{1,4}$/, 'Expected a CARC'),
  amountCents: cents,
});

export const ManualEraServiceLineSchema = z.object({
  // ClaimResponse.item.itemSequence; for a line of a claim the remit was associated with, that
  // claim line's sequence. Assigned by the server when absent.
  itemSequence: z.number().int().positive().optional(),
  serviceDate: isoDate,
  procedureCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{5}$/, 'Expected a 5-character CPT/HCPCS code'),
  billedCents: cents,
  // null when the remit doesn't report an allowed amount
  allowedCents: cents.nullable(),
  paidCents: cents,
  adjustments: z.array(ManualEraAdjustmentSchema).max(MANUAL_ERA_LIMITS.adjustmentsPerLine),
  remarkCodes: z
    .array(
      z
        .string()
        .trim()
        .regex(/^(M|MA|N)\d{1,4}$/, 'Expected a RARC')
    )
    .max(MANUAL_ERA_LIMITS.remarkCodesPerLine),
});

export const ManualEraClaimSchema = z.object({
  // echoed back in the save response so the client can pair new claims with their ids
  clientKey: z.string().max(64).optional(),
  // an existing claim of this remit; absent for a claim being added
  claimResponseId: nonEmptyString.optional(),
  // new claims only: the existing Claim this remit claim adjudicates (it is added matched)
  matchedClaimId: nonEmptyString.optional(),
  // CLP02
  statusCode: z.enum(ERA_CLAIM_STATUS_CODES),
  patientName: nonEmptyString.max(MANUAL_ERA_LIMITS.patientNameLength),
  memberId: optionalText(MANUAL_ERA_LIMITS.memberIdLength),
  patientAccountNumber: optionalText(MANUAL_ERA_LIMITS.patientAccountNumberLength),
  payerClaimControlNumber: optionalText(MANUAL_ERA_LIMITS.payerClaimControlNumberLength),
  serviceDate: isoDate.optional(),
  serviceLines: z.array(ManualEraServiceLineSchema).min(1).max(MANUAL_ERA_LIMITS.serviceLinesPerClaim),
});

// Create (no eraId: header required) or update a manual ERA. Updates are
// operations: header when it changed, claims to add or change, and claims to remove by id.
export const SaveManualEraInputSchema = z
  .object({
    eraId: nonEmptyString.optional(),
    // the PaymentReconciliation version the editor loaded; required on update
    expectedVersionId: nonEmptyString.optional(),
    header: ManualEraHeaderSchema.optional(),
    claims: z.array(ManualEraClaimSchema).max(MANUAL_ERA_LIMITS.claimsPerRemit).default([]),
    deleteClaimResponseIds: z.array(nonEmptyString).max(MANUAL_ERA_LIMITS.claimsPerRemit).default([]),
  })
  .superRefine((input, ctx) => {
    if (!input.eraId) {
      if (!input.header) ctx.addIssue({ code: 'custom', path: ['header'], message: 'Required to create a remit' });
      if (input.deleteClaimResponseIds.length > 0)
        ctx.addIssue({ code: 'custom', path: ['deleteClaimResponseIds'], message: 'Nothing to delete on a new remit' });
    } else if (!input.expectedVersionId) {
      ctx.addIssue({ code: 'custom', path: ['expectedVersionId'], message: 'Required to update a remit' });
    }
    const seenIds = new Set<string>();
    const seenClaims = new Set<string>();
    input.claims.forEach((claim, index) => {
      if (claim.claimResponseId) {
        if (!input.eraId)
          ctx.addIssue({
            code: 'custom',
            path: ['claims', index, 'claimResponseId'],
            message: 'Unknown on a new remit',
          });
        if (claim.matchedClaimId)
          ctx.addIssue({
            code: 'custom',
            path: ['claims', index, 'matchedClaimId'],
            message: 'Only a claim being added can be associated; match existing ones from the ERA',
          });
        if (seenIds.has(claim.claimResponseId) || input.deleteClaimResponseIds.includes(claim.claimResponseId))
          ctx.addIssue({
            code: 'custom',
            path: ['claims', index, 'claimResponseId'],
            message: 'Listed more than once',
          });
        seenIds.add(claim.claimResponseId);
      }
      if (claim.matchedClaimId) {
        if (seenClaims.has(claim.matchedClaimId))
          ctx.addIssue({ code: 'custom', path: ['claims', index, 'matchedClaimId'], message: 'Claim added twice' });
        seenClaims.add(claim.matchedClaimId);
      }
    });
  });

export const AddEraAttachmentInputSchema = z.object({
  eraId: nonEmptyString,
  // the title billers see and can rename
  name: nonEmptyString.max(MANUAL_ERA_LIMITS.attachmentNameLength),
  // the uploaded file's own name, which names the stored object
  fileName: nonEmptyString.max(255),
  // the browser's File.type (empty for types it doesn't know), else guessed from fileName; checked
  // against the allowed types. Not named contentType, as for claim attachments.
  mimeType: z.string().trim().optional(),
});

export const RenameEraAttachmentInputSchema = z.object({
  eraId: nonEmptyString,
  documentReferenceId: nonEmptyString,
  name: nonEmptyString.max(MANUAL_ERA_LIMITS.attachmentNameLength),
});

export const DeleteEraAttachmentInputSchema = z.object({
  eraId: nonEmptyString,
  documentReferenceId: nonEmptyString,
});

export const DownloadEraAttachmentInputSchema = z.object({
  eraId: nonEmptyString,
  documentReferenceId: nonEmptyString,
});

export const CheckEligibilityInputSchema = z
  .object({
    patientId: z.string().uuid(),
    coverageType: insuranceTypeSchema.optional(),
    coverageId: z.string().uuid().optional(),
    billingProviderRef: nonEmptyString.optional(),
    servicedDate: isoDate.optional(),
  })
  .refine((data) => (!data.coverageType || !data.coverageId) && !data.coverageType !== !data.coverageId, {
    message: 'either "coverageType" or "coverageId" must be defined, but not both',
    path: ['coverageId'],
  });

export const GetEligibilityChecksSchema = z.object({
  patientId: z.string().uuid(),
});

export const GetEligibilityChecksDetailsSchema = z.object({
  responseId: z.string().uuid(),
});

export type GetClaimDetailInput = z.output<typeof GetClaimDetailInputSchema>;
export type GetClaimHistoryInput = z.output<typeof GetClaimHistoryInputSchema>;
export type AddClaimNoteInput = z.output<typeof AddClaimNoteInputSchema>;
export type ExportClaimX12Input = z.output<typeof ExportClaimX12InputSchema>;
export type GetClaimCms1500Input = z.output<typeof GetClaimCms1500InputSchema>;
export type GetEraDetailInput = z.output<typeof GetEraDetailInputSchema>;
export type VoidEraInput = z.output<typeof VoidEraInputSchema>;
export type SearchErasInput = z.output<typeof SearchErasInputSchema>;
export type SaveBillingTagInput = z.output<typeof SaveBillingTagInputSchema>;
export type DeleteBillingTagInput = z.output<typeof DeleteBillingTagInputSchema>;
export type TagBillingClaimInput = z.output<typeof TagBillingClaimInputSchema>;
export type TagBillingEraInput = z.output<typeof TagBillingEraInputSchema>;
export type SetClaimStatusInput = z.output<typeof SetClaimStatusInputSchema>;
export type GetPatientDetailInput = z.output<typeof GetPatientDetailInputSchema>;
export type GetPatientCoveragesInput = z.output<typeof GetPatientCoveragesInputSchema>;
export type GetBillingBillingProviderInput = z.output<typeof GetBillingProviderInputSchema>;
export type SearchBillingClaimsInput = z.output<typeof SearchBillingClaimsInputSchema>;
export type SearchBillingClaimsInputV2 = z.output<typeof SearchBillingClaimsInputV2Schema>;
export type SearchBillingClaimsRequest = SearchBillingClaimsInput | SearchBillingClaimsInputV2;
export type ClaimSort = z.output<typeof ClaimSortSchema>;
export type ClaimSortField = ClaimSort['field'];
export type GetBillingReportInput = z.output<typeof GetBillingReportInputSchema>;
export type ReportDateWindowParams = z.output<typeof ReportDateWindowParamsSchema>;
export type GetBillingPaymentsReportDrilldownInput = z.output<typeof GetBillingPaymentsReportDrilldownInputSchema>;
export type PatientPaymentsDrilldownParams = z.output<typeof PatientPaymentsDrilldownParamsSchema>;
export type NetCollectionsDrilldownParams = z.output<typeof NetCollectionsDrilldownParamsSchema>;
export type ExportBillingClaimsInput = z.output<typeof ExportBillingClaimsInputSchema>;
export type ExportBillingClaimsInputV2 = z.output<typeof ExportBillingClaimsInputV2Schema>;
export type ExportBillingClaimsRequest = ExportBillingClaimsInput | ExportBillingClaimsInputV2;
export type GetBillingClaimsExportStatusInput = z.output<typeof GetBillingClaimsExportStatusInputSchema>;
export type SearchBillingPatientARClaimsInput = z.output<typeof SearchBillingPatientARClaimsInputSchema>;
export type GetBillingPatientBalanceInput = z.output<typeof GetBillingPatientBalanceInputSchema>;
export type SearchBillingProvidersInput = z.output<typeof SearchBillingProvidersInputSchema>;
export type SearchBillingPatientsInput = z.output<typeof SearchBillingPatientsInputSchema>;
export type SearchBillingLocationsInput = z.output<typeof SearchBillingLocationsInputSchema>;
export type SearchBillingServicesInput = z.output<typeof SearchBillingServicesInputSchema>;
export type SearchBillingPayersInput = z.output<typeof SearchBillingPayersInputSchema>;
export type CreateBillingClaimInput = z.output<typeof CreateBillingClaimInputSchema>;
export type CreateBillingProviderInput = z.output<typeof CreateBillingProviderInputSchema>;
export type DeleteBillingProviderInput = z.output<typeof DeleteBillingProviderInputSchema>;
export type CreateBillingPatientInput = z.output<typeof CreateBillingPatientInputSchema>;
export type UpdateBillingPatientInput = z.output<typeof UpdateBillingPatientInputSchema>;
export type CreateBillingCoverageInput = z.output<typeof CreateBillingCoverageInputSchema>;
export type UpdateBillingCoverageInput = z.output<typeof UpdateBillingCoverageInputSchema>;
export type GetBillingCoverageInput = z.output<typeof GetBillingCoverageInputSchema>;
export type DeleteBillingCoverageInput = z.output<typeof DeleteBillingCoverageInputSchema>;
export type BillingSubscriberRelationship = z.output<typeof subscriberRelationshipSchema>;
export type BillingInsuranceType = z.output<typeof insuranceTypeSchema>;
export type BillingPolicyHolder = z.input<typeof BillingPolicyHolderSchema>;
export type BillingPolicyHolderInput = z.output<typeof BillingPolicyHolderSchema>;
export type UpdateBillingProviderInput = z.output<typeof UpdateBillingProviderInputSchema>;
export type CreateBillingWorkingCopyInput = z.output<typeof CreateBillingWorkingCopyInputSchema>;
export type CreateBillingClaimFromEncounterInput = z.output<typeof CreateBillingClaimFromEncounterInputSchema>;
export type CreateBillingClaimTaskInput = z.output<typeof CreateBillingClaimTaskInputSchema>;
export type UpdateBillingClaimTaskInput = z.output<typeof UpdateBillingClaimTaskInputSchema>;
export type SearchBillingClaimTasksInput = z.output<typeof SearchBillingClaimTasksInputSchema>;
export type UpdateBillingResourceInput = z.output<typeof UpdateBillingResourceInputSchema>;
export type BillingResourceType = (typeof ALLOWED_BILLING_RESOURCE_TYPES)[number];
export type SearchChargeItemDefinitionsInput = z.output<typeof SearchChargeItemDefinitionsInputSchema>;
export type CreateChargeItemDefinitionInput = z.output<typeof CreateChargeItemDefinitionInputSchema>;
export type GetChargeItemDefinitionInput = z.output<typeof GetChargeItemDefinitionInputSchema>;
export type UpdateChargeItemDefinitionInput = z.output<typeof UpdateChargeItemDefinitionInputSchema>;
export type DeleteChargeItemDefinitionInput = z.output<typeof DeleteChargeItemDefinitionInputSchema>;
export type BulkAddChargeItemDefinitionProcedureCodesInput = z.output<
  typeof BulkAddChargeItemDefinitionProcedureCodesInputSchema
>;
export type GetServiceFacilityInput = z.output<typeof GetServiceFacilityInputSchema>;
export type SearchServiceFacilitiesInput = z.output<typeof SearchServiceFacilitiesInputSchema>;
export type SaveServiceFacilityInput = z.output<typeof SaveServiceFacilityInputSchema>;
export type DeleteServiceFacilityInput = z.output<typeof DeleteServiceFacilityInputSchema>;
export type ImportEraInput = z.output<typeof ImportEraInputSchema>;
export type GenderOption = z.input<typeof gender>;
export type MatchClaimResponseToClaimInput = z.output<typeof MatchClaimResponseToClaimInputSchema>;
export type UnmatchClaimResponseInput = z.output<typeof UnmatchClaimResponseInputSchema>;
export type RecordBillingManualPaymentInput = z.output<typeof RecordBillingManualPaymentInputSchema>;
export type ListBillingPatientPaymentMethodsInput = z.output<typeof ListBillingPatientPaymentMethodsInputSchema>;
export type CreateBillingInvoiceInput = z.output<typeof CreateBillingInvoiceInputSchema>;
export type PreviewBillingNioInvoiceInput = z.output<typeof PreviewBillingNioInvoiceInputSchema>;
export type CreateBillingNioInvoiceInput = z.output<typeof CreateBillingNioInvoiceInputSchema>;
export type AddClaimAttachmentInput = z.output<typeof AddClaimAttachmentInputSchema>;
export type SearchBillingInvoicesInput = z.output<typeof SearchBillingInvoicesInputSchema>;
export type GetBillingInvoiceInput = z.output<typeof GetBillingInvoiceInputSchema>;
export type RecordBillingNioInvoicePaymentInput = z.output<typeof RecordBillingNioInvoicePaymentInputSchema>;
export type PresignBillingInvoicePaymentAttachmentInput = z.output<
  typeof PresignBillingInvoicePaymentAttachmentInputSchema
>;
export type ChargeBillingNioInvoiceCardInput = z.output<typeof ChargeBillingNioInvoiceCardInputSchema>;
export type VoidBillingInvoiceInput = z.output<typeof VoidBillingInvoiceInputSchema>;
export type AddClaimWriteOffInput = z.output<typeof AddClaimWriteOffInputSchema>;
export type VoidClaimWriteOffInput = z.output<typeof VoidClaimWriteOffInputSchema>;
export type RenameClaimAttachmentInput = z.output<typeof RenameClaimAttachmentInputSchema>;
export type DeleteClaimAttachmentInput = z.output<typeof DeleteClaimAttachmentInputSchema>;
export type DownloadClaimAttachmentInput = z.output<typeof DownloadClaimAttachmentInputSchema>;
export type CreateTimelyFilingReportInput = z.output<typeof CreateTimelyFilingReportInputSchema>;
export type ManualEraHeader = z.output<typeof ManualEraHeaderSchema>;
export type ManualEraAdjustment = z.output<typeof ManualEraAdjustmentSchema>;
export type ManualEraServiceLine = z.output<typeof ManualEraServiceLineSchema>;
export type ManualEraClaim = z.output<typeof ManualEraClaimSchema>;
export type SaveManualEraInput = z.output<typeof SaveManualEraInputSchema>;
export type AddEraAttachmentInput = z.output<typeof AddEraAttachmentInputSchema>;
export type RenameEraAttachmentInput = z.output<typeof RenameEraAttachmentInputSchema>;
export type DeleteEraAttachmentInput = z.output<typeof DeleteEraAttachmentInputSchema>;
export type DownloadEraAttachmentInput = z.output<typeof DownloadEraAttachmentInputSchema>;
export type CheckEligibilityInput = z.output<typeof CheckEligibilityInputSchema>;
export type GetEligibilityChecksInput = z.output<typeof GetEligibilityChecksSchema>;
export type GetEligibilityCheckDetailsInput = z.output<typeof GetEligibilityChecksDetailsSchema>;

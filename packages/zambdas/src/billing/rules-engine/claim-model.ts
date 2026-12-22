import { randomUUID } from 'crypto';
import {
  Address,
  ChargeItemDefinition,
  Claim,
  ClaimInsurance,
  ClaimResponse,
  ClaimResponseItem,
  ClaimResponseItemAdjudication,
  Coverage,
  HumanName,
  Location,
  Organization,
  Patient,
  Practitioner,
  RelatedPerson,
} from 'fhir/r4b';
import { isDeepStrictEqual } from 'util';
import {
  applyClaimNonInsurancePayerTag,
  claimNonInsurancePayerExtension,
  getClaimNonInsurancePayer,
  getCoveragePlanType,
  setCoveragePlanType,
} from 'utils/lib/fhir/billing';
import { SUBSCRIBER_RELATIONSHIP_CODE_MAP } from 'utils/lib/fhir/constants';
import {
  codeableConcept,
  getCoding,
  getExtension,
  getExtensionValue,
  getNPI,
  getTaxID,
  setNpi,
} from 'utils/lib/fhir/helpers';
import { INSURANCE_CANDID_PLAN_TYPE_CODES } from 'utils/lib/fhir/insurance';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import {
  extractPayerIdFromUrl,
  getPayerUrl,
  isCLIAValid,
  isNPIValidWithChecksum,
  isPayerUrl,
} from 'utils/lib/helpers/helpers';
import {
  CLAIM_ACCIDENT_STATE_EXTENSION_URL,
  CLAIM_ACCIDENT_TYPE_EXTENSION_URLS,
  CLAIM_ACCIDENT_TYPES,
  CMS_PLACE_OF_SERVICE_CODE_SET,
  CODE_SYSTEM_CLAIM_ACCIDENT_DATE,
  CODE_SYSTEM_CLAIM_ACCIDENT_DATE_CODE,
  CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY,
  CODE_SYSTEM_CLAIM_TYPE,
  CODE_SYSTEM_CLAIM_TYPE_CODES,
  CODE_SYSTEM_CMS_PLACE_OF_SERVICE,
  CODE_SYSTEM_COVERAGE_CLASS,
  CODE_SYSTEM_HL7_HCPCS,
  CODE_SYSTEM_OYSTEHR_CLAIM_PROCEDURE_MODIFIER,
  CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM,
} from 'utils/lib/helpers/rcm/constants';
import { STATE_CODES } from 'utils/lib/types/common';
import {
  CLAIM_TAG_SYSTEM,
  PERSON_GENDER_OPTIONS,
  X12_ADJUSTMENT_GROUP_CODE,
} from 'utils/lib/types/data/billing/billing.constants';
import { BillingInsuranceType } from 'utils/lib/types/data/billing/billing.schemas';
import {
  BILLING_INSURANCE_TYPE_OPTIONS,
  BillingProviderLicense,
  ClaimCoverageType,
} from 'utils/lib/types/data/billing/billing.types';
import { PATIENT_RESP_CARC } from 'utils/lib/types/data/billing/carc';
import {
  CLAIM_STATUS_FIELD_KEYS,
  CLAIM_STATUS_FIELDS_BY_KEY,
  ClaimStatusFieldKey,
  getClaimStatusFieldValue,
  isValidClaimStatusValue,
} from 'utils/lib/types/data/billing/claim-status';
import { CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL } from 'utils/lib/types/data/billing/non-insurance-org.types';
import { RULES_ENGINE_INSURANCES, RulesEngineInsurance } from 'utils/lib/types/data/billing/rules-engine.constants';
import {
  CareTeamProviderFieldId,
  FieldCatalogType,
  getServiceLinePropertyDef,
} from 'utils/lib/types/data/billing/rules-engine.field-catalog';
import {
  DerivedProviderSource,
  PROVIDER_SOURCE_KIND,
  ServiceLineSetOperation,
  ServiceLineSetValue,
  SetFieldValue,
} from 'utils/lib/types/data/billing/rules-engine.schemas';
import { isoDateRegex, taxIdRegex, zipRegex } from 'utils/lib/validation/regex';
import { removeExtension, updateExtension } from '../../shared/helpers';
import {
  claimResponseClaimLevelAdjudications,
  claimResponseRemarkCodes,
  extractClaimResponseAmounts,
  OYSTEHR_ADJUDICATION_SYSTEM,
  X12_ADJUSTMENT_GROUP_SYSTEM,
} from '../claim-amounts';
import { CARC_REASON_SYSTEM } from '../manual-era';
import { getCLIA, getPlaceOfServiceCode } from '../service-facility.helpers';
import {
  attachCoverageToClaim,
  buildClaimCoverageCopies,
  buildUpdatedClaimStatusTags,
  ClaimCareTeamRole,
  claimHasRealCoverage,
  CODE_SYSTEM_NUBC_REVENUE,
  copySourceId,
  copySourceRef,
  ERA_ITEM_REMARK_CODE_EXTENSION,
  ERA_STATUS_CODE_EXTENSION,
  EXTENSION_CLAIM_ADMISSION_TYPE_CODE,
  EXTENSION_CLAIM_FACILITY_TYPE_CODE,
  EXTENSION_CLAIM_FREQUENCY_CODE,
  EXTENSION_CLAIM_PATIENT_DISCHARGE_STATUS,
  EXTENSION_CLAIM_POINT_OF_ORIGIN_CODE,
  getClaimBillType,
  getClaimCareTeamRoleMember,
  getClaimRenderingCareTeamMember,
  getClaimService,
  getClaimSupportingInfo,
  getClaimType,
  getClaimTypeCoding,
  getPayerClaimControlNumber,
  getProviderLicense,
  getTaxonomy,
  prepareCopy,
  prepareWorkingCopy,
  removeClaimSupportingInfo,
  resourceDisplayName,
  setClaimCareTeamRoleProvider,
  setClaimRenderingProviderCareTeam,
  setClia,
  setCoverageRelationship,
  setStateLicense,
  setTaxId,
  setTaxonomy,
  updateClaimSupportingInfo,
} from '../shared';

// The rules' view of a claim: the working-copy Claim plus the working-copy resources its rules can
// read and write. Field ids map to readers and, for settable fields, writers over this model; the
// id set must stay in sync with RULE_FIELD_CATALOG in utils (which drives the rule-builder UI and
// the generated documentation) — there's a unit test guarding the pairing.

export interface RulesEngineClaimModel {
  claim: Claim;
  patient?: Patient;
  // Working-copy coverages ordered so that coverages[0] is the primary (focal) coverage.
  coverages: Coverage[];
  renderingProvider?: Practitioner | Organization;
  billingProvider?: Practitioner | Organization;
  serviceFacility?: Location;
  // Working-copy subscriber RelatedPersons of the coverages (the policy holders).
  subscribers: RelatedPerson[];
  // The working copies that referring / ordering / supervising care team members point at: snapshots
  // of the rendering provider taken by "claim's rendering provider" actions, loaded with the claim
  // and minted by those writers. A role picked from the provider list points at the provider page's
  // Practitioner instead and has no entry here.
  careTeamRoleProviders?: Partial<Record<ClaimCareTeamRole, Practitioner>>;
  // The reference resources (provider/facility page originals) named by the rule set's
  // "set provider/facility from list" actions, prefetched by the engine so the synchronous
  // writers can copy them. Keyed "ResourceType/id".
  referenceResources?: Map<string, Practitioner | Organization | Location>;
  // The candidate charge masters (active billing ChargeItemDefinitions carrying an insurance or
  // self-pay default tag), prefetched by the engine when the rule set applies charge master prices.
  // Read-only reference data like referenceResources: shared resources, never persisted with the
  // model — the applyChargeMasterPrices action only reads prices out of them.
  chargeMasters?: ChargeItemDefinition[];
  // The reference patient's active coverages by insurance-type slot (primary / secondary / workers
  // comp, read from the patient's billing accounts), prefetched by the engine when the rule set
  // references the "Coverage (from patient)" field. Read-only reference data like
  // referenceResources: the writer copies out of it, never mutates or persists it.
  patientCoverageContext?: PatientCoverageContext;
  // The non-insurance organizations named by the rule set's "set non-insurance organization"
  // actions, keyed by id, prefetched by the engine so the synchronous writer can stamp the claim
  // with the payer's name. Read-only reference data like referenceResources — claims reference
  // these masters directly, so no working copy is made.
  nioOrganizations?: Map<string, Organization>;
  // The billing-app custom insurance organizations (plain FHIR Organizations, not RCM payers) named
  // as a literal value by the rule set's payer-field setField actions, keyed by id, prefetched by the
  // engine so the synchronous payerId writer can tell them apart from an RCM payer id and stamp the
  // claim's coverage with the right reference form (Organization/{id} rather than an RCM payer URL).
  // Inactive (soft-deleted) organizations are kept, so the writer can fail the action instead of
  // mistaking the id for an RCM payer.
  customInsuranceOrganizations?: Map<string, Organization>;
  // ERAs for the claim.
  claimResponses?: ClaimResponse[];
  // Local placeholder ids of working copies minted by writers during this run. persistModel
  // POSTs them (fullUrl urn:uuid:<id>) in the same transaction as the claim's update; the
  // server resolves the claim's temporary urn references to the created ids, and the model
  // keeps the placeholder ids afterwards.
  createdCopyIds?: Set<string>;
}

// The reference patient's coverages, resolved to their insurance-type slots via the patient's
// billing accounts (the same signal get-patient-coverages and the claim editor's coverage dialog
// read). Assembled by the engine's loadPatientCoverageContext.
export interface PatientCoverageContext {
  // The active occupant of each slot, with its standalone policy-holder RelatedPerson when it has
  // one (relationship not Self).
  byType: Partial<Record<BillingInsuranceType, { coverage: Coverage; subscriber?: RelatedPerson }>>;
  // "Coverage/<original id>" -> slot, for the insurance.coverageFromPatient reader.
  typeByCoverageRef: Map<string, BillingInsuranceType>;
}

// --- shared accessors ---

const primaryCoverage = (m: RulesEngineClaimModel): Coverage | undefined => m.coverages[0];
const secondaryCoverage = (m: RulesEngineClaimModel): Coverage | undefined => m.coverages[1];
const tertiaryCoverage = (m: RulesEngineClaimModel): Coverage | undefined => m.coverages[2];
const quaternaryCoverage = (m: RulesEngineClaimModel): Coverage | undefined => m.coverages[3];

// The policy holder: the coverage's subscriber when it is a standalone
// RelatedPerson (i.e. the relationship is not Self). A subscriber copy minted by this run's
// writers is referenced by its urn:uuid placeholder until persisted, so resolve that form too.
const policyHolder = (
  resolveCoverage: (m: RulesEngineClaimModel) => Coverage | undefined
): ((m: RulesEngineClaimModel) => RelatedPerson | undefined) => {
  return (m: RulesEngineClaimModel): RelatedPerson | undefined => {
    const ref = resolveCoverage(m)?.subscriber?.reference;
    const id = ref?.startsWith('RelatedPerson/')
      ? ref.slice('RelatedPerson/'.length)
      : ref?.startsWith('urn:uuid:')
      ? ref.slice('urn:uuid:'.length)
      : undefined;
    return id ? m.subscribers.find((s) => s.id === id) : undefined;
  };
};

type Provider = Practitioner | Organization;
type NamedResource = Patient | RelatedPerson | Practitioner;

const getProviderFamily = (p?: Provider): string | undefined => {
  if (!p) return undefined;
  if (p.resourceType === 'Organization') return p.name;
  return p.name?.[0]?.family;
};

const getClaimTagCodes = (claim: Claim): string[] =>
  (claim.meta?.tag ?? [])
    .filter((t) => t.system === CLAIM_TAG_SYSTEM)
    .map((t) => t.code)
    .filter((c): c is string => !!c);

// --- service lines ---
//
// Service lines are an array, so their properties are not model fields: the updateServiceLines /
// removeServiceLines actions match and mutate them per line via these readers/writers, which pair
// with SERVICE_LINE_PROPERTY_CATALOG in utils (guarded by a unit test like the main catalog).

export type ClaimServiceLine = NonNullable<Claim['item']>[number];

const lineCptCode = (line: ClaimServiceLine): string | undefined => line.productOrService?.coding?.[0]?.code;

const lineModifiers = (line: ClaimServiceLine): string[] =>
  (line.modifier ?? []).map((mod) => mod.coding?.[0]?.code).filter((c): c is string => !!c);

const claimCptCodes = (claim: Claim): string[] => (claim.item ?? []).map(lineCptCode).filter((c): c is string => !!c);

// CPT codes billed on more than one service line (duplicate-billing detection).
const claimDuplicateCptCodes = (claim: Claim): string[] => {
  const counts = new Map<string, number>();
  for (const code of claimCptCodes(claim)) counts.set(code, (counts.get(code) ?? 0) + 1);
  return [...counts.entries()].filter(([, count]) => count > 1).map(([code]) => code);
};

type ServiceLineReader = (line: ClaimServiceLine) => string | string[] | undefined;

const SERVICE_LINE_READERS: Record<string, ServiceLineReader> = {
  cptCode: lineCptCode,
  modifiers: lineModifiers,
  units: (line) => (line.quantity?.value != null ? String(line.quantity.value) : undefined),
  charges: (line) => (line.net?.value != null ? String(line.net.value) : undefined),
  placeOfService: (line) => line.locationCodeableConcept?.coding?.[0]?.code,
  serviceDate: (line) => line.servicedPeriod?.start ?? line.servicedDate,
  revenueCode: (line) => getCoding(line.revenue, CODE_SYSTEM_NUBC_REVENUE)?.code,
};

export const readServiceLineProperty = (line: ClaimServiceLine, propertyId: string): string | string[] | undefined =>
  SERVICE_LINE_READERS[propertyId]?.(line);

type ServiceLineWriter = (line: ClaimServiceLine, value: string, operation: ServiceLineSetOperation) => boolean;

const SERVICE_LINE_WRITERS: Record<string, ServiceLineWriter> = {
  cptCode: (line, value) => {
    if (!value) return false;
    // Same shape the claim editor writes: a fresh HCPCS coding (any stale display is dropped).
    line.productOrService = { coding: [{ system: CODE_SYSTEM_HL7_HCPCS, code: value }] };
    return true;
  },
  modifiers: (line, value, operation) => {
    const current = lineModifiers(line);
    let next: string[];
    if (operation === 'add') {
      if (!value) return false;
      next = current.includes(value) ? current : [...current, value];
    } else if (operation === 'remove') {
      if (!value) return false;
      next = current.filter((mod) => mod !== value);
    } else {
      // set: replace the whole list from comma-separated input; empty clears it.
      next = value
        .split(',')
        .map((mod) => mod.trim())
        .filter(Boolean);
    }
    line.modifier = next.length
      ? next.map((code) => ({ coding: [{ system: CODE_SYSTEM_OYSTEHR_CLAIM_PROCEDURE_MODIFIER, code }] }))
      : undefined;
    return true;
  },
  units: (line, value) => {
    const units = Number(value);
    if (!value || !Number.isFinite(units) || units <= 0) return false;
    line.quantity = { value: units, unit: 'UN' };
    return true;
  },
  charges: (line, value) => {
    const charges = Number(value);
    if (!value || !Number.isFinite(charges) || charges < 0) return false;
    line.net = { value: charges, currency: 'USD' };
    return true;
  },
  placeOfService: (line, value) => {
    if (value && !CMS_PLACE_OF_SERVICE_CODE_SET.has(value)) return false;
    line.locationCodeableConcept = value
      ? { coding: [{ system: CODE_SYSTEM_CMS_PLACE_OF_SERVICE, code: value }] }
      : undefined;
    return true;
  },
  serviceDate: (line, value) => {
    if (!value || !isoDateRegex.test(value)) return false;
    delete line.servicedDate;
    line.servicedPeriod = { ...line.servicedPeriod, start: value };
    return true;
  },
  revenueCode: (line, value) => {
    if (!value) return false;
    line.revenue = codeableConcept(value, CODE_SYSTEM_NUBC_REVENUE);
    return true;
  },
};

// Property ids the engine can read/write per line; used by the catalog-pairing test.
export const SERVICE_LINE_READABLE_PROPERTY_IDS: string[] = Object.keys(SERVICE_LINE_READERS);
export const SERVICE_LINE_WRITABLE_PROPERTY_IDS: string[] = Object.keys(SERVICE_LINE_WRITERS);

// Apply an updateServiceLines set to one line. Returns false for an unknown property, an operation
// that doesn't apply to the property (add/remove is list-only), or an invalid value — the engine
// treats that as a rule failure and holds the claim.
export const writeServiceLineProperty = (
  line: ClaimServiceLine,
  propertyId: string,
  value: string,
  operation: ServiceLineSetOperation
): boolean => {
  const writer = SERVICE_LINE_WRITERS[propertyId];
  if (!writer) return false;
  if (operation !== 'set' && getServiceLinePropertyDef(propertyId)?.valueType !== 'list') return false;
  return writer(line, value.trim(), operation);
};

export type DateValueResolution = { value: string } | { error: string };

const resolveFirstServiceLineDate = (model: RulesEngineClaimModel): DateValueResolution => {
  const first = model.claim.item?.[0];
  const date = first?.servicedPeriod?.start ?? first?.servicedDate;
  return date
    ? { value: date }
    : { error: 'no service date could be resolved — the claim has no existing service lines to inherit one from' };
};

// Resolve a serviceDate-shaped rule value to a concrete date string. A literal string is returned
// as-is (unvalidated — the writer's isoDateRegex check produces the usual "invalid service date"
// error for a bad literal). Blank/omitted, and the explicit firstServiceLineDate source, both fall
// back to the claim's first service line's date — addServiceLine's long-standing implicit behavior,
// now this resolver's single definition of it.
//
// Takes ServiceLineSetValue (not the narrower DateValue) because updateServiceLines' set.value is
// shared across every settable property — the caller only reaches here once it knows the target
// property is date-typed, but the value's static type still carries the other derived-source shapes,
// which fall through to the "Unknown date source" error below like any other bad source.
export const resolveDateValue = (
  value: ServiceLineSetValue | undefined,
  model: RulesEngineClaimModel
): DateValueResolution => {
  if (value != null && typeof value === 'object') {
    return value.source === 'firstServiceLineDate'
      ? resolveFirstServiceLineDate(model)
      : { error: 'Unknown date source' };
  }
  const literal = value?.trim();
  return literal ? { value: literal } : resolveFirstServiceLineDate(model);
};

// --- ERAs ---

// ERA-level readers
const eraReaders = (
  resolve: (m: RulesEngineClaimModel) => { claim: Claim; coverages: Coverage[]; cr: ClaimResponse | undefined }
): Record<string, FieldReader> => ({
  'era.claimStatusCode': (m) => {
    const { cr } = resolve(m);
    if (!cr) return undefined;
    return getExtensionValue(cr, ERA_STATUS_CODE_EXTENSION, 'valueString');
  },
  'era.paid': (m) => {
    const { cr } = resolve(m);
    if (!cr) return undefined;
    const amounts = extractClaimResponseAmounts(cr);
    return String(amounts.paid);
  },
  'era.allowed': (m) => {
    const { cr } = resolve(m);
    if (!cr) return undefined;
    const amounts = extractClaimResponseAmounts(cr);
    return String(amounts.allowed ?? '');
  },
  // top-level remark codes, e.g. M18
  'era.rarcs': (m) => {
    const { cr } = resolve(m);
    if (!cr) return undefined;
    return claimResponseRemarkCodes(cr);
  },
  // the payer id
  'era.payerId': (m) => {
    const { cr } = resolve(m);
    if (!cr) return undefined;
    return extractPayerIdFromCoverageRef(cr.insurer.reference);
  },
  // the insurance ordinal, e.g. `tertiary`
  'era.insurance': (m) => {
    const { claim, coverages, cr } = resolve(m);
    if (!cr) return undefined;
    const matchingInsurances = claim.insurance
      .map<[ClaimInsurance, Coverage | undefined]>((ins) => {
        return [ins, coverages.find((cov) => cov.id === getIdFromReference(ins.coverage.reference))];
      })
      .filter(
        (rec): rec is [ClaimInsurance, Coverage] => !!rec[1] && rec[1].payor[0].reference === cr.insurer.reference
      );
    if (matchingInsurances.length === 0) {
      return undefined;
    }
    let match: [ClaimInsurance, Coverage] | undefined = matchingInsurances[0];
    if (matchingInsurances.length > 1) {
      // Dig into the only place RCM service saves subscriberId to disambiguate multiple coverages with the same payer
      const crCoverage = cr.contained?.find(
        (res): res is Coverage => res.resourceType === 'Coverage' && res.id === 'coverage'
      );
      match = matchingInsurances.find(([_, cov]) => cov.subscriberId === crCoverage?.subscriberId);
    }
    if (!match) {
      return undefined;
    }
    const [ins] = match;
    return ins.sequence === 1
      ? 'primary'
      : ins.sequence === 2
      ? 'secondary'
      : ins.sequence === 3
      ? 'tertiary'
      : 'quaternary';
  },
});

// -- ERA CARCs --
export type EraCarc = ClaimResponseItemAdjudication;

type EraCarcReader = (carc: EraCarc) => string | string[] | undefined;

const ERA_CARC_READERS: Record<string, EraCarcReader> = {
  groupCode: (adj) => adj.category.coding?.find((cod) => cod.system === X12_ADJUSTMENT_GROUP_SYSTEM)?.code,
  reasonCode: (adj) => adj.reason?.coding?.find((cod) => cod.system === CARC_REASON_SYSTEM)?.code,
  amount: (adj) => String(adj.amount?.value),
};

export const readEraCarcProperty = (line: EraCarc, propertyId: string): string | string[] | undefined =>
  ERA_CARC_READERS[propertyId]?.(line);

export const ERA_CARC_READABLE_PROPERTY_IDS: string[] = Object.keys(ERA_CARC_READERS);

// -- ERA Service Lines --
export type EraServiceLine = ClaimResponseItem & { claimLine?: ClaimServiceLine };

type EraServiceLineReader = (line: EraServiceLine) => string | string[] | undefined;

const ERA_SERVICE_LINE_READERS: Record<string, EraServiceLineReader> = {
  cptCode: (line) => {
    return line.claimLine ? lineCptCode(line.claimLine) : undefined;
  },
  modifiers: (line) => {
    return line.claimLine ? lineModifiers(line.claimLine) : undefined;
  },
  units: (line) => {
    return line.claimLine
      ? line.claimLine.quantity?.value != null
        ? String(line.claimLine.quantity.value)
        : undefined
      : undefined;
  },
  charges: (line) => {
    return line.claimLine
      ? line.claimLine.net?.value != null
        ? String(line.claimLine.net.value)
        : undefined
      : undefined;
  },
  placeOfService: (line) => {
    return line.claimLine ? line.claimLine.locationCodeableConcept?.coding?.[0]?.code : undefined;
  },
  serviceDate: (line) => {
    return line.claimLine ? line.claimLine.servicedPeriod?.start ?? line.claimLine.servicedDate : undefined;
  },
  revenueCode: (line) => {
    return line.claimLine ? getCoding(line.claimLine.revenue, CODE_SYSTEM_NUBC_REVENUE)?.code : undefined;
  },
  allowed: (line) => {
    const value = line
      ? line.adjudication.find((adj) => getCoding(adj.category, OYSTEHR_ADJUDICATION_SYSTEM)?.code === 'allowed')
          ?.amount?.value
      : undefined;
    return value != null ? String(value) : undefined;
  },
  coinsurance: (line) => {
    const value = line
      ? line.adjudication.find(
          (adj) =>
            getCoding(adj.category, X12_ADJUSTMENT_GROUP_SYSTEM)?.code ===
              X12_ADJUSTMENT_GROUP_CODE.patientResponsibility &&
            getCoding(adj.reason, CARC_REASON_SYSTEM)?.code === PATIENT_RESP_CARC.coinsurance
        )?.amount?.value
      : undefined;
    return value != null ? String(value) : undefined;
  },
  copay: (line) => {
    const value = line
      ? line.adjudication.find(
          (adj) =>
            getCoding(adj.category, X12_ADJUSTMENT_GROUP_SYSTEM)?.code ===
              X12_ADJUSTMENT_GROUP_CODE.patientResponsibility &&
            getCoding(adj.reason, CARC_REASON_SYSTEM)?.code === PATIENT_RESP_CARC.copay
        )?.amount?.value
      : undefined;
    return value != null ? String(value) : undefined;
  },
  deductible: (line) => {
    const value = line
      ? line.adjudication.find(
          (adj) =>
            getCoding(adj.category, X12_ADJUSTMENT_GROUP_SYSTEM)?.code ===
              X12_ADJUSTMENT_GROUP_CODE.patientResponsibility &&
            getCoding(adj.reason, CARC_REASON_SYSTEM)?.code === PATIENT_RESP_CARC.deductible
        )?.amount?.value
      : undefined;
    return value != null ? String(value) : undefined;
  },
  paid: (line) => {
    const value = line
      ? line.adjudication.find((adj) => getCoding(adj.category, OYSTEHR_ADJUDICATION_SYSTEM)?.code === 'paid')?.amount
          ?.value
      : undefined;
    return value != null ? String(value) : undefined;
  },
  patientResponsibility: (line) => {
    const prAdjudications = line.adjudication.filter(
      (adj) =>
        getCoding(adj.category, X12_ADJUSTMENT_GROUP_SYSTEM)?.code === X12_ADJUSTMENT_GROUP_CODE.patientResponsibility
    );
    if (!prAdjudications.length) {
      return undefined;
    }
    const value = prAdjudications.reduce((sum, line) => (sum += line.amount?.value ?? 0), 0);
    return value != null ? String(value) : undefined;
  },
  rarc: (line) => {
    return getExtensionValue(line, ERA_ITEM_REMARK_CODE_EXTENSION, 'valueString');
  },
};

export const readEraServiceLineProperty = (line: EraServiceLine, propertyId: string): string | string[] | undefined =>
  ERA_SERVICE_LINE_READERS[propertyId]?.(line);

export const ERA_SERVICE_LINE_READABLE_PROPERTY_IDS: string[] = Object.keys(ERA_SERVICE_LINE_READERS);

// Resolve the facilityPlaceOfService derived source: the CMS place-of-service code configured on the
// claim's service facility (model.serviceFacility, prefetched from Claim.facility). Unlike
// resolveDateValue there is no blank-fallback — a claim without a service facility, or a facility
// without a place-of-service code set, is a rule failure rather than a silent no-op.
export const resolveFacilityPlaceOfService = (model: RulesEngineClaimModel): { value: string } | { error: string } => {
  if (!model.serviceFacility) {
    return {
      error: 'The claim has no service facility set',
    };
  }
  const code = getPlaceOfServiceCode(model.serviceFacility);
  return code ? { value: code } : { error: "Claim's facility has no place-of-service code configured" };
};

// The claim's billed total is the sum of line charges (the invariant the claim editor maintains);
// call after any rule action that changes line charges or removes lines.
export const recomputeClaimTotal = (claim: Claim): void => {
  claim.total = {
    value: (claim.item ?? []).reduce((sum, line) => sum + (line.net?.value ?? 0), 0),
    currency: 'USD',
  };
};

const readRelationship = (coverage?: Coverage): string | undefined => {
  const coding = coverage?.relationship?.coding?.[0];
  if (!coding) return undefined;
  if (coding.display) return coding.display;
  const entry = Object.entries(SUBSCRIBER_RELATIONSHIP_CODE_MAP).find(([, code]) => code === coding.code);
  return entry?.[0] ?? coding.code;
};

type FieldReader = (m: RulesEngineClaimModel) => string | string[] | undefined;

// A coverage's payor reference is either an RCM payer URL or, for a billing-app custom insurance
// organization, a direct Organization/{id} reference (same convention as
// getClaimNonInsurancePayer's reference and buildPayorReference in shared.ts).
const extractPayerIdFromCoverageRef = (reference?: string): string | undefined =>
  isPayerUrl(reference) ? extractPayerIdFromUrl(reference) : reference?.replace('Organization/', '');

// Readers for the name / birth date / gender / address fields a person-shaped resource (patient or
// policy holder) contributes; ids mirror the personFields entries in RULE_FIELD_CATALOG.
const personReaders = (
  prefix: string,
  resolve: (m: RulesEngineClaimModel) => Patient | RelatedPerson | undefined
): Record<string, FieldReader> => ({
  [`${prefix}.firstName`]: (m) => resolve(m)?.name?.[0]?.given?.[0],
  [`${prefix}.middleName`]: (m) => resolve(m)?.name?.[0]?.given?.[1],
  [`${prefix}.lastName`]: (m) => resolve(m)?.name?.[0]?.family,
  [`${prefix}.birthDate`]: (m) => resolve(m)?.birthDate,
  [`${prefix}.gender`]: (m) => resolve(m)?.gender,
  [`${prefix}.addressLine1`]: (m) => resolve(m)?.address?.[0]?.line?.[0],
  [`${prefix}.addressLine2`]: (m) => resolve(m)?.address?.[0]?.line?.[1],
  [`${prefix}.city`]: (m) => resolve(m)?.address?.[0]?.city,
  [`${prefix}.state`]: (m) => resolve(m)?.address?.[0]?.state,
  [`${prefix}.zip`]: (m) => resolve(m)?.address?.[0]?.postalCode,
});

// Readers for insurance coverages
const coverageReaders = (
  prefix: string,
  resolve: (m: RulesEngineClaimModel) => Coverage | undefined
): Record<string, FieldReader> => ({
  [`${prefix}.coverageFromPatient`]: (m) => {
    const source = copySourceRef(resolve(m));
    return source ? m.patientCoverageContext?.typeByCoverageRef.get(source) : undefined;
  },
  [`${prefix}.payerId`]: (m) => extractPayerIdFromCoverageRef(resolve(m)?.payor?.[0]?.reference),
  [`${prefix}.memberId`]: (m) => resolve(m)?.subscriberId,
  [`${prefix}.planType`]: (m) => getCoveragePlanType(resolve(m)),
  [`${prefix}.relationship`]: (m) => readRelationship(resolve(m)),
});

// Readers for a provider (rendering or billing): Practitioner or Organization working copy.
// "lastName" doubles as the organization name; "firstName" only exists on individuals.
const providerReaders = (
  prefix: string,
  resolve: (m: RulesEngineClaimModel) => Provider | undefined
): Record<string, FieldReader> => ({
  [`${prefix}.npi`]: (m) => {
    const p = resolve(m);
    return p ? getNPI(p) : undefined;
  },
  [`${prefix}.firstName`]: (m) => {
    const p = resolve(m);
    return p?.resourceType === 'Practitioner' ? p.name?.[0]?.given?.[0] : undefined;
  },
  [`${prefix}.lastName`]: (m) => getProviderFamily(resolve(m)),
  [`${prefix}.taxonomy`]: (m) => {
    const p = resolve(m);
    return p ? getTaxonomy(p) || undefined : undefined;
  },
});

const CARE_TEAM_FIELD_ROLES: Record<CareTeamProviderFieldId, ClaimCareTeamRole> = {
  'referringProvider.ref': 'referring',
  'orderingProvider.ref': 'ordering',
  'supervisingProvider.ref': 'supervising',
};
const careTeamFieldEntries = Object.entries(CARE_TEAM_FIELD_ROLES) as [CareTeamProviderFieldId, ClaimCareTeamRole][];

const readCareTeamRoleRef = (m: RulesEngineClaimModel, role: ClaimCareTeamRole): string | undefined => {
  const ref = getClaimCareTeamRoleMember(m.claim, role)?.provider?.reference;
  if (!ref) return undefined;
  const copy = m.careTeamRoleProviders?.[role];
  if (copy?.id && (ref === `urn:uuid:${copy.id}` || ref === `Practitioner/${copy.id}`)) {
    return copySourceRef(copy) ?? ref;
  }
  return ref;
};

const careTeamRoleReaders = (): Record<string, FieldReader> =>
  Object.fromEntries(careTeamFieldEntries.map(([fieldId, role]) => [fieldId, (m) => readCareTeamRoleRef(m, role)]));

// The license lives only on individual (Practitioner) providers.
const readLicense = (p: Provider | undefined): BillingProviderLicense | undefined =>
  p?.resourceType === 'Practitioner' ? getProviderLicense(p) : undefined;

// The accident date is a supportingInfo entry (date type 439), the same one the claim editor writes.
const ACCIDENT_DATE_INFO = [
  CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY,
  'info',
  CODE_SYSTEM_CLAIM_ACCIDENT_DATE,
  CODE_SYSTEM_CLAIM_ACCIDENT_DATE_CODE,
] as const;

// Each accident type is a valueBoolean extension present only when the claim is flagged with it.
const accidentReaders = (): Record<string, FieldReader> => ({
  ...Object.fromEntries(
    CLAIM_ACCIDENT_TYPES.map((type) => [
      `accident.${type}`,
      (m: RulesEngineClaimModel): string =>
        String(getExtension(m.claim, CLAIM_ACCIDENT_TYPE_EXTENSION_URLS[type])?.valueBoolean === true),
    ])
  ),
  'accident.state': (m) => getExtension(m.claim, CLAIM_ACCIDENT_STATE_EXTENSION_URL)?.valueString,
  'accident.date': (m) => getClaimSupportingInfo(m.claim, ...ACCIDENT_DATE_INFO)?.timingDate,
});

// The claim's accident details in the claim editor's shape (see claimAccidentProblems).
export const readAccidentInfo = (
  model: RulesEngineClaimModel
): { accidentType: string[]; accidentState?: string; accidentDate?: string } => ({
  accidentType: CLAIM_ACCIDENT_TYPES.filter((type) => readField(model, `accident.${type}`, 'claim') === 'true'),
  accidentState: readField(model, 'accident.state', 'claim') as string | undefined,
  accidentDate: readField(model, 'accident.date', 'claim') as string | undefined,
});

const statusFieldReaders = (): Record<string, FieldReader> =>
  Object.fromEntries(
    CLAIM_STATUS_FIELD_KEYS.map((key) => [
      `status.${key}`,
      (m: RulesEngineClaimModel): string | undefined =>
        getClaimStatusFieldValue(m.claim, CLAIM_STATUS_FIELDS_BY_KEY[key]) || undefined,
    ])
  );

const READERS: Record<string, FieldReader> = {
  // The payer is the payor reference on the working-copy Coverage — either an Oystehr payer URL, or
  // for a custom insurance organization, a direct Organization/{id} reference.
  payerId: (m) => extractPayerIdFromCoverageRef(primaryCoverage(m)?.payor?.[0]?.reference),
  nonInsurancePayerId: (m) => getClaimNonInsurancePayer(m.claim)?.reference?.replace('Organization/', ''),
  type: (m) => getClaimType(m.claim),
  service: (m) => getClaimService(m.claim),
  serviceDate: (m) => m.claim.item?.[0]?.servicedPeriod?.start ?? m.claim.item?.[0]?.servicedDate,
  created: (m) => m.claim.created,
  billingType: (m) => (claimHasRealCoverage(m.claim.insurance) ? 'Insurance Pay' : 'Self Pay'),
  billed: (m) => (m.claim.total?.value != null ? String(m.claim.total.value) : undefined),
  diagnosisCodes: (m) =>
    (m.claim.diagnosis ?? [])
      .map((dx) => dx.diagnosisCodeableConcept?.coding?.[0]?.code)
      .filter((c): c is string => !!c),
  cptCodes: (m) => claimCptCodes(m.claim),
  duplicateCptCodes: (m) => claimDuplicateCptCodes(m.claim),
  placeOfServiceCodes: (m) =>
    (m.claim.item ?? []).map((item) => item.locationCodeableConcept?.coding?.[0]?.code).filter((c): c is string => !!c),
  serviceLineCount: (m) => String(m.claim.item?.length ?? 0),
  billType: (m) => getClaimBillType(m.claim),
  patientDischargeStatusCode: (m) => getExtension(m.claim, EXTENSION_CLAIM_PATIENT_DISCHARGE_STATUS)?.valueString ?? '',
  admissionType: (m) => getExtension(m.claim, EXTENSION_CLAIM_ADMISSION_TYPE_CODE)?.valueString ?? '',
  admissionSource: (m) => getExtension(m.claim, EXTENSION_CLAIM_POINT_OF_ORIGIN_CODE)?.valueString ?? '',

  ...accidentReaders(),

  ...statusFieldReaders(),

  ...personReaders('patient', (m) => m.patient),

  ...coverageReaders('insurance', primaryCoverage),
  ...personReaders('policyHolder', policyHolder(primaryCoverage)),
  'insurance.pccn': (m) => getPayerClaimControlNumber(m.claim, 'primary'),

  ...coverageReaders('secondaryInsurance', secondaryCoverage),
  ...personReaders('secondaryPolicyHolder', policyHolder(secondaryCoverage)),
  'secondaryInsurance.pccn': (m) => getPayerClaimControlNumber(m.claim, 'secondary'),

  ...coverageReaders('tertiaryInsurance', tertiaryCoverage),
  ...personReaders('tertiaryPolicyHolder', policyHolder(tertiaryCoverage)),
  'tertiaryInsurance.pccn': (m) => getPayerClaimControlNumber(m.claim, 'tertiary'),

  ...coverageReaders('quaternaryInsurance', quaternaryCoverage),
  ...personReaders('quaternaryPolicyHolder', policyHolder(quaternaryCoverage)),
  'quaternaryInsurance.pccn': (m) => getPayerClaimControlNumber(m.claim, 'quaternary'),

  'renderingProvider.ref': (m) => copySourceRef(m.renderingProvider),
  ...providerReaders('renderingProvider', (m) => m.renderingProvider),
  'renderingProvider.licenseNumber': (m) => readLicense(m.renderingProvider)?.number || undefined,
  'renderingProvider.licenseState': (m) => readLicense(m.renderingProvider)?.state || undefined,
  ...careTeamRoleReaders(),
  'billingProvider.ref': (m) => copySourceRef(m.billingProvider),
  ...providerReaders('billingProvider', (m) => m.billingProvider),
  'billingProvider.taxId': (m) => (m.billingProvider ? getTaxID(m.billingProvider) : undefined),

  'serviceFacility.ref': (m) => copySourceRef(m.serviceFacility),
  'serviceFacility.name': (m) => m.serviceFacility?.name,
  'serviceFacility.npi': (m) => (m.serviceFacility ? getNPI(m.serviceFacility) : undefined),
  'serviceFacility.clia': (m) => (m.serviceFacility ? getCLIA(m.serviceFacility) : undefined),
  'serviceFacility.posCode': (m) => (m.serviceFacility ? getPlaceOfServiceCode(m.serviceFacility) : undefined),
  'serviceFacility.addressLine1': (m) => m.serviceFacility?.address?.line?.[0],
  'serviceFacility.addressLine2': (m) => m.serviceFacility?.address?.line?.[1],
  'serviceFacility.city': (m) => m.serviceFacility?.address?.city,
  'serviceFacility.state': (m) => m.serviceFacility?.address?.state,
  'serviceFacility.zip': (m) => m.serviceFacility?.address?.postalCode,

  tags: (m) => getClaimTagCodes(m.claim),

  // Newest ERA
  ...eraReaders((m) => ({ claim: m.claim, coverages: m.coverages, cr: m.claimResponses?.reverse()?.[0] })),
  eraCount: (m) => {
    return String((m.claimResponses ?? []).length);
  },
  eraCountForLatestPayer: (m) => {
    const insRef = m.claimResponses?.[0]?.insurer.reference;
    if (!insRef) return String(0);
    return String((m.claimResponses ?? []).filter((cr) => cr.insurer.reference === insRef).length);
  },
};

export const readField = (model: any, fieldId: string, catalog: FieldCatalogType): string | string[] | undefined =>
  FIELD_CATALOG_TO_READERS[catalog][fieldId]?.(model);

// --- writers ---
//
// Every writer returns whether the value was actually applied. A write can fail because the target
// resource is missing from the model (e.g. no rendering provider on the claim) or the value is
// invalid — the engine must treat that as a rule failure, never a silent no-op, because nobody
// reviews the claim between the rules run and submission. Writers accept an empty value as "clear
// the property" wherever the underlying resource allows it.

const PERSON_GENDERS = PERSON_GENDER_OPTIONS.map((option) => option.value);

const ensureName = (resource: NamedResource): HumanName => {
  if (!resource.name || resource.name.length === 0) resource.name = [{}];
  return resource.name[0];
};

// Compute a positional given/line array update. Returns undefined when the result would keep a
// leading empty slot (a middle name with no first name, or clearing address line 1 while line 2
// remains) — empty strings are invalid FHIR, so such writes must fail the rule instead. Validates
// before any mutation so a failed write leaves the resource untouched.
const positionalEntries = (
  current: readonly string[] | undefined,
  index: number,
  value: string | null
): string[] | undefined => {
  const entries = [...(current ?? [])];
  while (entries.length <= index) entries.push('');
  entries[index] = value ?? '';
  while (entries.length > 0 && entries[entries.length - 1] === '') entries.pop();
  return entries.some((entry) => entry === '') ? undefined : entries;
};

const setGivenAt = (resource: NamedResource, index: number, value: string | null): boolean => {
  const entries = positionalEntries(resource.name?.[0]?.given, index, value);
  if (!entries) return false;
  if (entries.length === 0) {
    if (resource.name?.[0]) resource.name[0].given = undefined;
    return true;
  }
  ensureName(resource).given = entries;
  return true;
};

const ensurePersonAddress = (person: Patient | RelatedPerson): Address => {
  if (!person.address || person.address.length === 0) person.address = [{}];
  return person.address[0];
};

const setPersonAddressLine = (person: Patient | RelatedPerson, index: number, value: string | null): boolean => {
  const entries = positionalEntries(person.address?.[0]?.line, index, value);
  if (!entries) return false;
  if (entries.length === 0) {
    if (person.address?.[0]) person.address[0].line = undefined;
    return true;
  }
  ensurePersonAddress(person).line = entries;
  return true;
};

const setPersonGender = (person: Patient | RelatedPerson | undefined, value: string | null): boolean => {
  if (!person) return false;
  if (!value) {
    person.gender = undefined;
    return true;
  }
  const match = PERSON_GENDERS.find((g) => g === value);
  if (!match) return false;
  person.gender = match;
  return true;
};

// The payor/insurer reference for a chosen payer id: Organization/{id} when it names one of the
// engine's prefetched custom insurance organizations (see loadCustomInsuranceOrganizations), else the
// existing RCM payer URL form — no RCM lookup is needed there, getPayerUrl builds it from the id alone.
// Undefined when the id is blank or names a deleted (inactive) custom insurance organization, which
// fails the rule and holds the claim.
const payerReferenceForId = (model: RulesEngineClaimModel, value: string | null): string | undefined => {
  const id = value?.trim();
  if (!id) return undefined;
  const customOrg = model.customInsuranceOrganizations?.get(id);
  if (!customOrg) return getPayerUrl(id);
  return customOrg.active === false ? undefined : `Organization/${customOrg.id}`;
};

// Re-point the primary coverage's payor and the claim's insurer.
const setPayerId = (model: RulesEngineClaimModel, value: string | null): boolean => {
  const coverage = primaryCoverage(model);
  const payerRef = payerReferenceForId(model, value);
  if (!coverage || !payerRef) return false;
  coverage.payor = [{ reference: payerRef }];
  model.claim.insurer = { reference: payerRef };
  return true;
};

// Register a writer-minted working copy: give it a local placeholder id (persistModel POSTs it
// under fullUrl urn:uuid:<id> and the server resolves the claim's urn references to the created
// id), and drop a pending copy it supersedes (a second swap of the same slot in one run) so the
// superseded copy is never created. Returns the temporary urn reference.
const registerCreatedCopy = (
  model: RulesEngineClaimModel,
  replaced: { id?: string } | undefined,
  copy: { id?: string }
): string => {
  copy.id = randomUUID();
  const created = (model.createdCopyIds ??= new Set<string>());
  if (replaced?.id && created.has(replaced.id)) created.delete(replaced.id);
  created.add(copy.id);
  return `urn:uuid:${copy.id}`;
};

// Replace the claim's rendering/billing provider or service facility with a fresh working copy of a
// reference resource picked from the provider/facility pages — the same swap update-billing-claim
// performs. Writers are synchronous, so the original must have been prefetched into
// model.referenceResources (the engine collects the rule set's refs up front); a missing or
// type-mismatched ref fails the rule. The model slot is replaced so later rules read and edit the
// new copy, and the copy is persisted with those later edits already applied.
const setClaimResourceRef = (
  model: RulesEngineClaimModel,
  slot: 'renderingProvider' | 'billingProvider' | 'serviceFacility',
  value: string | null
): boolean => {
  const original = value ? model.referenceResources?.get(value) : undefined;
  if (!original?.id) return false;

  if (slot === 'serviceFacility') {
    if (original.resourceType !== 'Location') return false;
    const copy = prepareWorkingCopy<Location>(original, original.id);
    const reference = registerCreatedCopy(model, model.serviceFacility, copy);
    model.serviceFacility = copy;
    model.claim.facility = { reference, display: resourceDisplayName(copy) };
    return true;
  }

  if (original.resourceType === 'Location') return false;
  const copy =
    original.resourceType === 'Practitioner'
      ? prepareWorkingCopy<Practitioner>(original, original.id)
      : prepareWorkingCopy<Organization>(original, original.id);
  const reference = registerCreatedCopy(model, model[slot], copy);
  model[slot] = copy;
  if (slot === 'billingProvider') {
    model.claim.provider = { reference, display: resourceDisplayName(copy) };
    return true;
  }
  // The rendering provider rides on careTeam sequence 1, and every item must point at it.
  setClaimRenderingProviderCareTeam(model.claim, { reference, display: resourceDisplayName(copy) });
  return true;
};

// The role no longer points at its working copy: drop it from the model, so a copy minted earlier in
// this run is never created. A persisted copy is left orphaned, like a swapped-out rendering copy.
const releaseCareTeamRoleCopy = (model: RulesEngineClaimModel, role: ClaimCareTeamRole): void => {
  const copy = model.careTeamRoleProviders?.[role];
  if (!copy) return;
  if (copy.id) model.createdCopyIds?.delete(copy.id);
  delete model.careTeamRoleProviders?.[role];
};

const setCareTeamRoleRef = (model: RulesEngineClaimModel, role: ClaimCareTeamRole, value: string | null): boolean => {
  if (!value) {
    releaseCareTeamRoleCopy(model, role);
    setClaimCareTeamRoleProvider(model.claim, role, undefined);
    return true;
  }
  const original = model.referenceResources?.get(value);
  if (original?.resourceType !== 'Practitioner' || !original.id) return false;
  releaseCareTeamRoleCopy(model, role);
  setClaimCareTeamRoleProvider(model.claim, role, {
    reference: `Practitioner/${original.id}`,
    display: resourceDisplayName(original),
  });
  return true;
};

// The role's current working copy and the reference its member points at it by, when that copy
// snapshots the practitioner with the given source id — the one a "claim's rendering provider"
// action would copy again.
const sameSourceRoleCopy = (
  model: RulesEngineClaimModel,
  role: ClaimCareTeamRole,
  sourceId: string | undefined
): { copy: Practitioner; reference: string } | undefined => {
  const copy = model.careTeamRoleProviders?.[role];
  if (!copy?.id || !sourceId || copySourceId(copy) !== sourceId) return undefined;
  const reference = getClaimCareTeamRoleMember(model.claim, role)?.provider?.reference;
  if (reference !== `urn:uuid:${copy.id}` && reference !== `Practitioner/${copy.id}`) return undefined;
  return { copy, reference };
};

// Refresh a role's snapshot from the rendering provider in place, keeping its id (and server meta),
// so persistModel PUTs it rather than POSTing a new copy. Untouched when the snapshot already matches,
// so a run over an unchanged claim writes nothing. Compared by the copyable content alone, ignoring
// key order and the meta the server stamps.
const refreshRoleCopy = (copy: Practitioner, rendering: Practitioner, sourceId: string): boolean => {
  if (isDeepStrictEqual(prepareCopy<Practitioner>(copy, sourceId), prepareCopy<Practitioner>(rendering, sourceId))) {
    return false;
  }
  const fresh = prepareWorkingCopy<Practitioner>(rendering, sourceId);
  const target = copy as unknown as Record<string, unknown>;
  for (const key of Object.keys(target)) {
    if (key !== 'id' && key !== 'meta' && key !== 'resourceType') delete target[key];
  }
  const { meta: freshMeta, ...content } = fresh;
  Object.assign(copy, content);
  copy.meta = { ...copy.meta, tag: freshMeta?.tag };
  return true;
};

// Point a role at a snapshot of the claim's rendering provider. A role already pointing at a
// snapshot of the same practitioner (loaded with the claim, or minted earlier in this run) keeps it,
// refreshed in place, so re-running the engine does not mint a new copy and orphan the old one.
const setCareTeamRoleFromRendering = (model: RulesEngineClaimModel, role: ClaimCareTeamRole): boolean => {
  const rendering = model.renderingProvider;
  if (!getClaimRenderingCareTeamMember(model.claim)?.provider?.reference) return false;
  if (rendering?.resourceType !== 'Practitioner') return false;
  const sourceId = copySourceId(rendering) ?? rendering.id;
  const existing = sameSourceRoleCopy(model, role, sourceId);
  if (existing && sourceId) {
    if (refreshRoleCopy(existing.copy, rendering, sourceId)) {
      setClaimCareTeamRoleProvider(model.claim, role, {
        reference: existing.reference,
        display: resourceDisplayName(existing.copy),
      });
    }
    return true;
  }
  const copy = prepareWorkingCopy<Practitioner>(rendering, sourceId);
  const reference = registerCreatedCopy(model, model.careTeamRoleProviders?.[role], copy);
  (model.careTeamRoleProviders ??= {})[role] = copy;
  setClaimCareTeamRoleProvider(model.claim, role, { reference, display: resourceDisplayName(copy) });
  return true;
};

// "Name (Payer ID)" like payerDisplay, derived synchronously from the coverage's plan class slice
// (the writer cannot call RCM to resolve the payor); undefined when the coverage carries no class.
const coveragePayerDisplay = (coverage: Coverage): string | undefined => {
  const plan = coverage.class?.find((entry) => entry.type?.coding?.some((coding) => coding.code === 'plan'));
  const name = plan?.name?.trim();
  const payerId = plan?.value?.trim();
  if (name && payerId) return `${name} (${payerId})`;
  return name || payerId || undefined;
};

// Replace the claim's primary (focal) coverage with a fresh working copy of one of the reference
// patient's coverages — the same attach the claim editor performs when picking a coverage from the
// patient (update-billing-claim), driven by the slot the value names on the patient's billing
// accounts (primary / secondary / workers comp). The writer is synchronous, so the engine must have
// prefetched the patient coverage context; a missing context, an unpopulated slot, or a claim
// without a working-copy patient fails the rule. The model's primary slot (and its policy holder)
// is replaced so later rules read and edit the new copies, which persistModel POSTs alongside the
// claim's update.
const setCoverageFromPatient = (
  model: RulesEngineClaimModel,
  value: string | null,
  coverageType: ClaimCoverageType,
  resolve: (m: RulesEngineClaimModel) => Coverage | undefined
): boolean => {
  const slot = BILLING_INSURANCE_TYPE_OPTIONS.find((option) => option.value === value)?.value;
  const entry = slot ? model.patientCoverageContext?.byType[slot] : undefined;
  const patientRef = model.claim.patient?.reference;
  if (!entry?.coverage.id || !patientRef) return false;
  // Validate before any mutation: a standalone policy holder named by the coverage must have been
  // resolved into the context, or the copied coverage's subscriber would dangle.
  const holdsRelatedPerson = entry.coverage.subscriber?.reference?.startsWith('RelatedPerson/') ?? false;
  if (holdsRelatedPerson && !entry.subscriber?.id) return false;

  const replacedPrimary = resolve(model);
  const replacedSubscriber = policyHolder(resolve)(model);
  // The swapped-out primary's policy-holder copy leaves the model with it: pending edits to it are
  // discarded (as with a swapped-out provider), and a subscriber copy minted earlier in this run is
  // never POSTed as an orphan.
  if (replacedSubscriber?.id) {
    model.subscribers = model.subscribers.filter((s) => s.id !== replacedSubscriber.id);
    model.createdCopyIds?.delete(replacedSubscriber.id);
  }

  // The same copies the claim editor builds when a coverage is picked from the patient; here they
  // are linked by urn placeholder, which persistModel resolves inside the run's transaction.
  const { coverage: copy, subscriber: subscriberCopy } = buildClaimCoverageCopies({
    coverage: entry.coverage,
    subscriber: entry.subscriber,
    patientReference: patientRef,
  });
  if (subscriberCopy) {
    copy.subscriber = { reference: registerCreatedCopy(model, undefined, subscriberCopy) };
    model.subscribers = [...model.subscribers, subscriberCopy];
  }

  const reference = registerCreatedCopy(model, replacedPrimary, copy);
  model.coverages = [copy, ...model.coverages.slice(1)];

  const payorRef = copy.payor?.[0]?.reference;
  const payerLabel = coveragePayerDisplay(copy) ?? extractPayerIdFromUrl(payorRef);
  const attachedIsFocal = attachCoverageToClaim({
    claim: model.claim,
    coverageReference: reference,
    type: coverageType,
    // The display must always be present: claim-history diffs fall back to the raw reference when
    // it is missing, and this entry's reference is a transient urn that must never be recorded.
    // The stable source coverage reference is the fallback of last resort.
    display: payerLabel ?? `Coverage/${entry.coverage.id}`,
    payerReference: payorRef,
  });
  // The insurer carries the payer label alone — never the coverage-reference fallback — and names
  // the focal payer only, so a coverage attached behind an existing primary leaves it alone.
  if (attachedIsFocal && payorRef) model.claim.insurer = { reference: payorRef, display: payerLabel };
  return true;
};

// Make the patient the coverage's subscriber — the claim editor's "Self" relationship edit
// (update-billing-claim). Only Self is writable: any other relationship needs a policy-holder record
// rules cannot create. The coverage's standalone policy-holder copy leaves the model (pending edits to
// it are discarded, a copy minted earlier in this run is never POSTed), so later rules read the
// policy-holder fields as empty; unlike the editor the now-unreferenced copy is not deleted.
const setRelationshipSelf = (
  model: RulesEngineClaimModel,
  value: string | null,
  resolve: (m: RulesEngineClaimModel) => Coverage | undefined
): boolean => {
  const coverage = resolve(model);
  const patientRef = coverage?.beneficiary?.reference;
  if (!coverage || value !== 'Self' || !patientRef) return false;
  const replacedSubscriber = policyHolder(resolve)(model);
  const sharedWithOtherCoverage = model.coverages.some(
    (other) => other !== coverage && other.subscriber?.reference === coverage.subscriber?.reference
  );
  if (replacedSubscriber?.id && !sharedWithOtherCoverage) {
    model.subscribers = model.subscribers.filter((s) => s.id !== replacedSubscriber.id);
    model.createdCopyIds?.delete(replacedSubscriber.id);
  }
  setCoverageRelationship(coverage, 'Self');
  coverage.subscriber = { reference: patientRef };
  return true;
};

const setProviderFamily = (p: Provider | undefined, value: string | null): boolean => {
  if (!p) return false;
  // `|| undefined`: an empty value clears the field — a literal '' is invalid FHIR.
  if (p.resourceType === 'Organization') {
    p.name = value || undefined;
    return true;
  }
  ensureName(p).family = value || undefined;
  return true;
};

const setClaimType = (claim: Claim, value: string | null): boolean => {
  if (value !== CODE_SYSTEM_CLAIM_TYPE_CODES.professional && value !== CODE_SYSTEM_CLAIM_TYPE_CODES.institutional) {
    return false;
  }
  // Mirror update-billing-claim: the type lives both on Claim.type and as a meta tag.
  const coding = getClaimTypeCoding(value);
  claim.type = { coding: [coding] };
  claim.meta = claim.meta ?? {};
  claim.meta.tag = [...(claim.meta.tag ?? []).filter((t) => t.system !== CODE_SYSTEM_CLAIM_TYPE), coding];
  return true;
};

const setClaimService = (claim: Claim, value: string | null): boolean => {
  claim.meta = claim.meta ?? {};
  const rest = (claim.meta.tag ?? []).filter((t) => t.system !== CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM);
  claim.meta.tag = value ? [...rest, { system: CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM, code: value }] : rest;
  return true;
};

// Claim-level DOS: the one date applies to every service line (matches the claim editor's
// one-DOS-per-claim model). Fails when the claim has no service lines to date.
const setServiceDate = (claim: Claim, value: string | null): boolean => {
  if (!value || !isoDateRegex.test(value)) return false;
  if (!claim.item?.length) return false;
  claim.item = claim.item.map(({ servicedDate: _replacedByPeriod, ...item }) => ({
    ...item,
    servicedPeriod: { ...item.servicedPeriod, start: value },
  }));
  return true;
};

const setBillType = (claim: Claim, value: string | null): boolean => {
  if (!value || value.length !== 4) return false;
  updateExtension(claim, {
    url: EXTENSION_CLAIM_FACILITY_TYPE_CODE,
    valueString: value.substring(1, 3),
  });
  updateExtension(claim, {
    url: EXTENSION_CLAIM_FREQUENCY_CODE,
    valueString: value.substring(3, 4),
  });
  return true;
};

const setPatientDischargeStatusCode = (claim: Claim, value: string | null): boolean => {
  if (!value) return false;
  updateExtension(claim, {
    url: EXTENSION_CLAIM_PATIENT_DISCHARGE_STATUS,
    valueString: value,
  });
  return true;
};

const setAdmissionType = (claim: Claim, value: string | null): boolean => {
  if (!value) return false;
  updateExtension(claim, {
    url: EXTENSION_CLAIM_ADMISSION_TYPE_CODE,
    valueString: value,
  });
  return true;
};

const setAdmissionSource = (claim: Claim, value: string | null): boolean => {
  if (!value) return false;
  updateExtension(claim, {
    url: EXTENSION_CLAIM_POINT_OF_ORIGIN_CODE,
    valueString: value,
  });
  return true;
};

const setAccidentType = (claim: Claim, url: string, value: string | null): boolean => {
  if (value === 'true') updateExtension(claim, { url, valueBoolean: true });
  else if (value === 'false') removeExtension(claim, url);
  else return false;
  return true;
};

const setAccidentDate = (claim: Claim, value: string | null): boolean => {
  if (!value) {
    removeClaimSupportingInfo(claim, ...ACCIDENT_DATE_INFO);
    return true;
  }
  if (!isoDateRegex.test(value)) return false;
  updateClaimSupportingInfo(claim, ...ACCIDENT_DATE_INFO, { timingDate: value });
  return true;
};

// Edit one part of the rendering provider's license, keeping the others. Individual providers only.
const setLicensePart = (p: Provider | undefined, part: 'number' | 'state', value: string | null): boolean => {
  if (p?.resourceType !== 'Practitioner') return false;
  const license = { ...(getProviderLicense(p) ?? { type: '', number: '', state: '' }), [part]: value ?? '' };
  if (license.number && !license.state) return false;
  setStateLicense(p, license.type || license.number || license.state ? license : undefined);
  return true;
};

const writeStatusField = (claim: Claim, key: ClaimStatusFieldKey, value: string | null): boolean => {
  const code = value ?? '';
  if (!isValidClaimStatusValue(CLAIM_STATUS_FIELDS_BY_KEY[key], code)) return false;
  claim.meta = claim.meta ?? {};
  claim.meta.tag = buildUpdatedClaimStatusTags(claim, key, code);
  return true;
};

const writePlanType = (
  model: RulesEngineClaimModel,
  value: string | null,
  resolve: (m: RulesEngineClaimModel) => Coverage | undefined
): boolean => {
  const coverage = resolve(model);
  if (!coverage || !value || !INSURANCE_CANDID_PLAN_TYPE_CODES.includes(value)) return false;
  // setCoveragePlanType returns an updated copy; swap it into the slot it came from (same resource
  // id, so the engine's snapshot/dirty check still pairs it with the original).
  model.coverages[model.coverages.indexOf(coverage)] = setCoveragePlanType(coverage, value);
  return true;
};

type FieldWriter = (m: RulesEngineClaimModel, value: string | null) => boolean;

// Writer-side value guard: a non-empty value must pass the same check save-time validation runs
// (empty keeps each writer's own clear/reject semantics). The engine holds the claim on failure.
const validOrEmpty = (value: string | null | undefined, check: (v: string) => boolean): boolean =>
  !value || check(value);

// Writers for the person-shaped fields (patient / policy holder), paired with personReaders.
const personWriters = (
  prefix: string,
  resolve: (m: RulesEngineClaimModel) => Patient | RelatedPerson | undefined
): Record<string, FieldWriter> => {
  const withPerson =
    (write: (person: Patient | RelatedPerson, value: string | null) => boolean | void): FieldWriter =>
    (m, value) => {
      const person = resolve(m);
      if (!person) return false;
      return write(person, value) ?? true;
    };
  return {
    [`${prefix}.firstName`]: withPerson((p, v) => setGivenAt(p, 0, v)),
    [`${prefix}.middleName`]: withPerson((p, v) => setGivenAt(p, 1, v)),
    [`${prefix}.lastName`]: withPerson((p, v) => {
      ensureName(p).family = v || undefined;
    }),
    [`${prefix}.birthDate`]: withPerson((p, v) => {
      if (!validOrEmpty(v, (d) => isoDateRegex.test(d))) return false;
      p.birthDate = v || undefined;
      return true;
    }),
    [`${prefix}.gender`]: (m, v) => setPersonGender(resolve(m), v),
    [`${prefix}.addressLine1`]: withPerson((p, v) => setPersonAddressLine(p, 0, v)),
    [`${prefix}.addressLine2`]: withPerson((p, v) => setPersonAddressLine(p, 1, v)),
    [`${prefix}.city`]: withPerson((p, v) => {
      ensurePersonAddress(p).city = v || undefined;
    }),
    [`${prefix}.state`]: withPerson((p, v) => {
      if (!validOrEmpty(v, (s) => STATE_CODES.has(s))) return false;
      ensurePersonAddress(p).state = v || undefined;
      return true;
    }),
    [`${prefix}.zip`]: withPerson((p, v) => {
      if (!validOrEmpty(v, (z) => zipRegex.test(z))) return false;
      ensurePersonAddress(p).postalCode = v || undefined;
      return true;
    }),
  };
};

// Writers for insurance coverage
const coverageWriters = (
  prefix: string,
  coverageType: ClaimCoverageType,
  resolve: (m: RulesEngineClaimModel) => Coverage | undefined
): Record<string, FieldWriter> => ({
  [`${prefix}.coverageFromPatient`]: (m, v) => setCoverageFromPatient(m, v, coverageType, resolve),
  [`${prefix}.payerId`]: (m, v) => {
    const coverage = resolve(m);
    const payerRef = payerReferenceForId(m, v);
    if (!coverage || !payerRef) return false;
    coverage.payor = [{ reference: payerRef }];
    if (m.claim.insurance.find((ins) => ins.coverage.reference?.replace('Coverage/', '') === coverage.id)?.focal) {
      m.claim.insurer = { reference: payerRef };
    }
    return true;
  },
  [`${prefix}.memberId`]: (m, v) => {
    const coverage = resolve(m);
    if (!coverage) return false;
    coverage.subscriberId = v || undefined;
    return true;
  },
  [`${prefix}.planType`]: (m, v) => writePlanType(m, v, resolve),
  [`${prefix}.relationship`]: (m, v) => setRelationshipSelf(m, v, resolve),
});

// Copy a coverage's member ID (subscriberId) into its group number — the value of the coverage's
// first class entry, which is where the billing app stores the group number and the CMS-1500 / claim
// submission read it from (see setCoveragePayer). Used for worker's comp claims, where front desk
// records the WC claim number as the member ID but payers expect it as the group number. When the
// coverage carries no class entry yet, a plan class entry is created to hold the value. Returns an
// error (failing the rule) when the claim has no coverage at that position or the coverage has no
// member ID to copy — a WC claim must not go out without its claim number.
export const copyMemberIdToGroupNumber = (
  model: RulesEngineClaimModel,
  insurance: RulesEngineInsurance
): string | undefined => {
  const coverage = model.coverages[RULES_ENGINE_INSURANCES.indexOf(insurance)];
  if (!coverage) return `the claim has no ${insurance} insurance coverage`;
  const memberId = coverage.subscriberId?.trim();
  if (!memberId) return `the ${insurance} insurance coverage has no member ID`;
  const [first, ...rest] = coverage.class ?? [];
  coverage.class = [
    first
      ? { ...first, value: memberId }
      : { type: { coding: [{ system: CODE_SYSTEM_COVERAGE_CLASS, code: 'plan' }] }, value: memberId },
    ...rest,
  ];
  return undefined;
};

// Writers for a provider (rendering or billing), paired with providerReaders.
const providerWriters = (
  prefix: string,
  resolve: (m: RulesEngineClaimModel) => Provider | undefined
): Record<string, FieldWriter> => ({
  [`${prefix}.npi`]: (m, v) => {
    const p = resolve(m);
    if (!p || !validOrEmpty(v, isNPIValidWithChecksum)) return false;
    setNpi(p, v);
    return true;
  },
  [`${prefix}.firstName`]: (m, v) => {
    const p = resolve(m);
    // Only individual providers have a first name; setting one on an organization fails the rule.
    if (!p || p.resourceType !== 'Practitioner') return false;
    return setGivenAt(p, 0, v);
  },
  [`${prefix}.lastName`]: (m, v) => setProviderFamily(resolve(m), v),
  [`${prefix}.taxonomy`]: (m, v) => {
    const p = resolve(m);
    if (!p || !validOrEmpty(v, (t) => t.trim().length === 10)) return false;
    setTaxonomy(p, v ?? '');
    return true;
  },
});

const statusFieldWriters = (): Record<string, FieldWriter> =>
  Object.fromEntries(
    CLAIM_STATUS_FIELD_KEYS.map((key) => [
      `status.${key}`,
      (m: RulesEngineClaimModel, v: string | null): boolean => writeStatusField(m.claim, key, v),
    ])
  );

// A facility writer: fails when the claim has no service facility, then applies the edit.
const withFacility =
  (write: (facility: Location, value: string | null) => boolean | void): FieldWriter =>
  (m, value) => {
    if (!m.serviceFacility) return false;
    return write(m.serviceFacility, value) ?? true;
  };

const ensureFacilityAddress = (facility: Location): Address => {
  facility.address = facility.address ?? {};
  return facility.address;
};

const setFacilityAddressLine = (facility: Location, index: number, value: string | null): boolean => {
  const entries = positionalEntries(facility.address?.line, index, value);
  if (!entries) return false;
  if (entries.length === 0) {
    if (facility.address) facility.address.line = undefined;
    return true;
  }
  ensureFacilityAddress(facility).line = entries;
  return true;
};

const setFacilityPosCode = (facility: Location, value: string | null): void => {
  const rest = (facility.extension ?? []).filter((ext) => ext.url !== CODE_SYSTEM_CMS_PLACE_OF_SERVICE);
  facility.extension = value ? [...rest, { url: CODE_SYSTEM_CMS_PLACE_OF_SERVICE, valueString: value }] : rest;
  if (facility.extension.length === 0) facility.extension = undefined;
};

// Stamp or clear the claim's non-insurance payer — the same extension + searchable meta.tag pair
// update-billing-claim writes. The claim references the NIO master directly (no working copy), so
// setting only needs the prefetched organization for its name; an id missing from the prefetch
// (deleted, or not a non-insurance organization) fails the rule.
const setNonInsurancePayer = (model: RulesEngineClaimModel, value: string | null): boolean => {
  const id = value?.trim();
  const rest = (model.claim.extension ?? []).filter((ext) => ext.url !== CLAIM_NON_INSURANCE_PAYER_EXTENSION_URL);
  if (!id) {
    model.claim.extension = rest.length ? rest : undefined;
    applyClaimNonInsurancePayerTag(model.claim, null);
    return true;
  }
  const org = model.nioOrganizations?.get(id);
  if (!org?.id) return false;
  model.claim.extension = [
    ...rest,
    claimNonInsurancePayerExtension({ reference: `Organization/${org.id}`, display: org.name }),
  ];
  applyClaimNonInsurancePayerTag(model.claim, org.id);
  return true;
};

const WRITERS: Record<string, FieldWriter> = {
  payerId: (m, v) => setPayerId(m, v),
  nonInsurancePayerId: (m, v) => setNonInsurancePayer(m, v),
  type: (m, v) => setClaimType(m.claim, v),
  service: (m, v) => setClaimService(m.claim, v),
  serviceDate: (m, v) => setServiceDate(m.claim, v),
  billType: (m, v) => setBillType(m.claim, v),
  patientDischargeStatusCode: (m, v) => setPatientDischargeStatusCode(m.claim, v),
  admissionType: (m, v) => setAdmissionType(m.claim, v),
  admissionSource: (m, v) => setAdmissionSource(m.claim, v),

  ...Object.fromEntries(
    CLAIM_ACCIDENT_TYPES.map((type) => [
      `accident.${type}`,
      (m: RulesEngineClaimModel, v: string | null): boolean =>
        setAccidentType(m.claim, CLAIM_ACCIDENT_TYPE_EXTENSION_URLS[type], v),
    ])
  ),
  'accident.state': (m, v) => {
    if (!validOrEmpty(v, (s) => STATE_CODES.has(s))) return false;
    if (v) updateExtension(m.claim, { url: CLAIM_ACCIDENT_STATE_EXTENSION_URL, valueString: v });
    else removeExtension(m.claim, CLAIM_ACCIDENT_STATE_EXTENSION_URL);
    return true;
  },
  'accident.date': (m, v) => setAccidentDate(m.claim, v),

  ...statusFieldWriters(),

  ...personWriters('patient', (m) => m.patient),

  ...coverageWriters('insurance', 'primary', primaryCoverage),
  ...personWriters('policyHolder', policyHolder(primaryCoverage)),

  ...coverageWriters('secondaryInsurance', 'secondary', secondaryCoverage),
  ...personWriters('secondaryPolicyHolder', policyHolder(secondaryCoverage)),

  ...coverageWriters('tertiaryInsurance', 'tertiary', tertiaryCoverage),
  ...personWriters('tertiaryPolicyHolder', policyHolder(tertiaryCoverage)),

  ...coverageWriters('quaternaryInsurance', 'quaternary', quaternaryCoverage),
  ...personWriters('quaternaryPolicyHolder', policyHolder(quaternaryCoverage)),

  'renderingProvider.ref': (m, v) => setClaimResourceRef(m, 'renderingProvider', v),
  ...providerWriters('renderingProvider', (m) => m.renderingProvider),
  'renderingProvider.licenseNumber': (m, v) => setLicensePart(m.renderingProvider, 'number', v?.trim() || null),
  'renderingProvider.licenseState': (m, v) => {
    if (!validOrEmpty(v, (s) => STATE_CODES.has(s))) return false;
    return setLicensePart(m.renderingProvider, 'state', v);
  },
  ...Object.fromEntries(
    careTeamFieldEntries.map(([fieldId, role]): [string, FieldWriter] => [
      fieldId,
      (m, v) => setCareTeamRoleRef(m, role, v),
    ])
  ),
  'billingProvider.ref': (m, v) => setClaimResourceRef(m, 'billingProvider', v),
  ...providerWriters('billingProvider', (m) => m.billingProvider),
  'billingProvider.taxId': (m, v) => {
    if (!m.billingProvider || !validOrEmpty(v, (t) => taxIdRegex.test(t))) return false;
    setTaxId(m.billingProvider, v ?? '');
    return true;
  },

  'serviceFacility.ref': (m, v) => setClaimResourceRef(m, 'serviceFacility', v),
  'serviceFacility.name': withFacility((f, v) => {
    f.name = v || undefined;
  }),
  'serviceFacility.npi': withFacility((f, v) => {
    if (!validOrEmpty(v, isNPIValidWithChecksum)) return false;
    setNpi(f, v);
    return true;
  }),
  'serviceFacility.clia': withFacility((f, v) => {
    if (!validOrEmpty(v, isCLIAValid)) return false;
    setClia(f, v || null);
    return true;
  }),
  'serviceFacility.posCode': withFacility((f, v) => {
    if (!validOrEmpty(v, (code) => CMS_PLACE_OF_SERVICE_CODE_SET.has(code))) return false;
    setFacilityPosCode(f, v);
    return true;
  }),
  'serviceFacility.addressLine1': withFacility((f, v) => setFacilityAddressLine(f, 0, v)),
  'serviceFacility.addressLine2': withFacility((f, v) => setFacilityAddressLine(f, 1, v)),
  'serviceFacility.city': withFacility((f, v) => {
    ensureFacilityAddress(f).city = v || undefined;
  }),
  'serviceFacility.state': withFacility((f, v) => {
    if (!validOrEmpty(v, (s) => STATE_CODES.has(s))) return false;
    ensureFacilityAddress(f).state = v || undefined;
    return true;
  }),
  'serviceFacility.zip': withFacility((f, v) => {
    if (!validOrEmpty(v, (z) => zipRegex.test(z))) return false;
    ensureFacilityAddress(f).postalCode = v || undefined;
    return true;
  }),
};

// Field ids the engine can read/write; used by the catalog-pairing test.
export const READABLE_FIELD_IDS: string[] = Object.keys(READERS);
export const WRITABLE_FIELD_IDS: string[] = Object.keys(WRITERS);

const DERIVED_SOURCE_WRITERS: Record<string, (m: RulesEngineClaimModel, value: DerivedProviderSource) => boolean> =
  Object.fromEntries(
    careTeamFieldEntries.map(([fieldId, role]) => [
      fieldId,
      (m: RulesEngineClaimModel, value: DerivedProviderSource) =>
        value.source === PROVIDER_SOURCE_KIND.renderingProvider && setCareTeamRoleFromRendering(m, role),
    ])
  );

export const DERIVED_SOURCE_WRITABLE_FIELD_IDS: string[] = Object.keys(DERIVED_SOURCE_WRITERS);

// Apply a setField value to the model. Returns false when the field has no writer (unknown or
// read-only field, or a derived source the field doesn't accept) or the writer could not apply the
// value; the engine holds the claim in that case.
export const writeField = (model: RulesEngineClaimModel, fieldId: string, value: SetFieldValue): boolean => {
  if (value != null && typeof value === 'object') return DERIVED_SOURCE_WRITERS[fieldId]?.(model, value) ?? false;
  const writer = WRITERS[fieldId];
  if (!writer) return false;
  return writer(model, value?.trim() ?? null);
};

const FIELD_CATALOG_TO_READERS: Record<
  FieldCatalogType,
  Record<string, (...m: any[]) => string | string[] | undefined>
> = {
  claim: READERS,
  serviceLine: SERVICE_LINE_READERS,
  eraCarc: ERA_CARC_READERS,
  eraServiceLine: ERA_SERVICE_LINE_READERS,
  eraServiceLineCarc: ERA_CARC_READERS,
} as const;

export type ValidCatalogSubModel = ClaimResponseItem;
export type ValidCatalogModel = RulesEngineClaimModel | ValidCatalogSubModel;

/**
 * For `itemMatches` comparisons, the claim model matches if any of the items match, so this function
 * needs to return an array of items.
 * @param model full model
 * @param catalog chosen catalog
 * @returns
 */
export function getCatalogModel(catalog: FieldCatalogType, model: ValidCatalogModel): any[] {
  switch (catalog) {
    case 'claim':
      // top-level catalog readers actually consume the whole claim model
      return [model];
    case 'serviceLine':
      if (!('claim' in model)) throw new Error(`Internal Error: getting ${catalog} model from wrong base model`);
      return model.claim.item ?? [];
    case 'eraCarc':
      if (!('claim' in model)) throw new Error(`Internal Error: getting ${catalog} model from wrong base model`);
      return model.claimResponses?.[0] ? claimResponseClaimLevelAdjudications(model.claimResponses[0]) : [];
    case 'eraServiceLine':
      if (!('claim' in model)) throw new Error(`Internal Error: getting ${catalog} model from wrong base model`);
      return model.claimResponses?.[0]
        ? (model.claimResponses[0].item ?? []).map((cri) => {
            const claimLine = (model.claim.item ?? []).find((item) => item.sequence === cri.itemSequence);
            return { ...cri, claimLine };
          })
        : [];
    case 'eraServiceLineCarc':
      // this case runs from the context of the service line
      if (!('adjudication' in model)) throw new Error(`Internal Error: getting ${catalog} model from wrong base model`);
      // filtered to adjustments with a CARC category
      return model
        ? (model.adjudication ?? []).filter(
            (adj) => adj.category.coding?.some((cod) => cod.system === X12_ADJUSTMENT_GROUP_SYSTEM)
          )
        : [];
    default:
      throw catalog satisfies never;
  }
}

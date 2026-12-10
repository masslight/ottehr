import Oystehr, { FhirResourceReturnValue } from '@oystehr/sdk';
import {
  Claim,
  ClaimItem,
  CodeableConcept,
  Coverage,
  FhirResource,
  HumanName,
  Location,
  Organization,
  Practitioner,
  Resource,
} from 'fhir/r4b';
import { getCoveragePlanType } from 'utils/lib/fhir/billing';
import { FHIR_IDENTIFIER_NPI } from 'utils/lib/fhir/constants';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getNPI } from 'utils/lib/fhir/helpers';
import { isResponseSizeExceededError } from 'utils/lib/fhir/responseSize';
import { getPayerId, getPayerUrl } from 'utils/lib/helpers/helpers';
import {
  CODE_SYSTEM_CLAIM_TYPE,
  CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE,
  CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM,
} from 'utils/lib/helpers/rcm/constants';
import { CLAIM_SCAN_MATCH_LIMIT, CLAIM_TAG_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import {
  ClaimSort,
  SearchBillingClaimsInput,
  SearchBillingClaimsInputV2,
} from 'utils/lib/types/data/billing/billing.schemas';
import {
  CLAIM_SINGLE_VALUED_FILTER_FIELDS,
  ClaimAmountFilterField,
  ClaimComparisonCondition,
  ClaimComparisonFilterOp,
  ClaimDateCondition,
  ClaimFilterCondition,
  ClaimSelectionCondition,
  ClaimSelectionFilterField,
  ClaimSelectionFilterOp,
  isClaimComparisonCondition,
  isClaimSelectionCondition,
  legacyClaimSearchParamsToConditions,
} from 'utils/lib/types/data/billing/claim-filters.schemas';
import { AR_STAGE, AR_STAGE_NONE, CLAIM_STATUS_TAG_SYSTEMS } from 'utils/lib/types/data/billing/claim-status';
import { CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM } from 'utils/lib/types/data/billing/non-insurance-org.types';
import { CLAIM_SEARCH_TOO_BROAD_ERROR, INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { mapWithConcurrency } from '../shared/concurrency';
import {
  fetchClaimResponsesByClaimIds,
  fetchNioPaidByClaimId,
  fetchPatientPaidByClaimId,
  summarizeClaimPayments,
} from './claim-amounts';
import {
  CLAIM_LIST_PARAMS,
  CLAIM_SERVICE_DATE_ELEMENTS,
  claimMatchesServiceDateRange,
  COVERAGE_PLAN_TYPE_ELEMENTS,
  fetchClaimsPageByIds,
  fetchPrimaryCoverages,
  getClaimServiceDay,
  scanClaimIds,
  searchClaimsBySearchText,
  sortScannedClaims,
  toServiceDay,
  unionClaimsNewestFirst,
} from './claim-search';
import { resolvePayerIssuerFilter } from './custom-insurance-org.helpers';
import {
  ClaimSearchParam,
  copySourceId,
  EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER,
  patientSearchParam,
  readClaimItemDrug,
  resolveLinkedPatientIds,
} from './shared';
import { fetchWriteOffsByClaimIds, sumWriteOffs } from './write-offs';

// Compiles claim filter conditions (and the flat filter params they replace) into the cheapest plan
// that applies them, in stages:
//   1. FHIR search params, which the server applies and can page;
//   2. matchers over the scanned claims' own elements (service lines, diagnoses, dates, billed, ...);
//   3. async stages that read other resources for the claims left: the working copies a claim's
//      providers and facility point at, the primary coverage's plan type, then the payment amounts.
// Only when every condition lands in stage 1 can a search be paged by the server; otherwise the
// matches are scanned (see scanMatchingClaims), filtered here, then sorted and paged in memory.

// V1's flat filters, or V2's filters list (see SearchBillingClaimsInputV2Schema).
export type ClaimFilterInput =
  | Pick<
      SearchBillingClaimsInput,
      | 'type'
      | 'status'
      | 'arStage'
      | 'createdFrom'
      | 'createdTo'
      | 'updatedBefore'
      | 'serviceDateFrom'
      | 'serviceDateTo'
      | 'patientId'
      | 'service'
      | 'payerId'
      | 'payerName'
      | 'nonInsurancePayerId'
      | 'tag'
      | 'tagMatch'
      | 'excludeTag'
      | 'planType'
      | 'cptCode'
      | 'modifier'
      | 'placeOfService'
    >
  | Pick<SearchBillingClaimsInputV2, 'filters'>;

type ClaimMatcher = (claim: Claim) => boolean;
type LineMatcher = (line: ClaimItem) => boolean;

// Conditions on a claim field that points at a billing working copy, matched by the copy's source.
export type ClaimSourceReferenceField = Extract<
  ClaimSelectionFilterField,
  'billingProvider' | 'renderingProvider' | 'facility'
>;
export interface ClaimSourceReferenceCondition extends ClaimSelectionCondition {
  field: ClaimSourceReferenceField;
}

export type ClaimPaymentAmountField = Exclude<ClaimAmountFilterField, 'billed'>;
export interface ClaimPaymentAmountCondition extends ClaimComparisonCondition {
  field: ClaimPaymentAmountField;
}

export interface CompiledClaimFilters {
  // Stage 1: the search params (the sort first) every claim search with these filters starts from.
  searchParams: ClaimSearchParam[];
  // Stage 1 too, for a condition one search can't express: each entry is a choice of param sets, one
  // search per set, whose matches are merged (see claimSearchBranches). E.g. billing providers picked
  // as both Practitioners and Organizations: separate params AND together, so they need a search each.
  searchAlternatives: ClaimSearchParam[][][];
  // The Claim elements stages 2 and 3 read, beyond id and meta.
  elements: string[];
  // Stage 2.
  claimMatchers: ClaimMatcher[];
  // Stage 3, cheapest first.
  sourceReferenceConditions: ClaimSourceReferenceCondition[];
  // Both read the claim's primary coverage.
  planTypeConditions: ClaimSelectionCondition[];
  responsiblePartyConditions: ClaimSelectionCondition[];
  paymentAmountConditions: ClaimPaymentAmountCondition[];
}

// The status systems a status filter value can match in.
const STATUS_FILTER_TAG_SYSTEMS = [
  CLAIM_STATUS_TAG_SYSTEMS.insuranceArStatus,
  CLAIM_STATUS_TAG_SYSTEMS.insurancePaidStatus,
  CLAIM_STATUS_TAG_SYSTEMS.adjudicationStatus,
  CLAIM_STATUS_TAG_SYSTEMS.patientArStatus,
  CLAIM_STATUS_TAG_SYSTEMS.patientPaidStatus,
  CLAIM_STATUS_TAG_SYSTEMS.nonInsuranceArStatus,
  CLAIM_STATUS_TAG_SYSTEMS.nonInsurancePaidStatus,
];

// A tag code no claim carries: ANDed into a search, it matches nothing (e.g. "AR stage is none of
// every stage, nor none").
const IMPOSSIBLE_TAG_CODE = 'ottehr-no-claim-matches';

const FIELD_LABELS: Record<ClaimSelectionFilterField, string> = {
  payer: 'Payer',
  tag: 'Tags',
  arStage: 'AR Stage',
  status: 'Status',
  claimType: 'Claim Type',
  insuranceType: 'Insurance Type',
  service: 'Service',
  patient: 'Patient',
  nonInsuranceOrg: 'Non-insurance Organization',
  renderingProvider: 'Rendering Provider',
  billingProvider: 'Billing Provider',
  facility: 'Facility',
  responsibleParty: 'Responsible Party',
  cptCode: 'CPT/HCPCS Code',
  diagnosisCode: 'Diagnosis Code',
  modifier: 'Modifier',
  orderingProvider: 'Ordering Provider',
  ndcCode: 'NDC Code',
  placeOfService: 'Place of Service',
};

export function matchesSelection(have: Iterable<string>, op: ClaimSelectionFilterOp, wanted: string[]): boolean {
  const values = new Set(have);
  switch (op) {
    case 'anyOf':
      return wanted.some((value) => values.has(value));
    case 'allOf':
      return wanted.every((value) => values.has(value));
    case 'noneOf':
      return !wanted.some((value) => values.has(value));
  }
}

export function compareNumber(actual: number, op: ClaimComparisonFilterOp, expected: number): boolean {
  switch (op) {
    case 'eq':
      return actual === expected;
    case 'ne':
      return actual !== expected;
    case 'lt':
      return actual < expected;
    case 'lte':
      return actual <= expected;
    case 'gt':
      return actual > expected;
    case 'gte':
      return actual >= expected;
  }
}

// Dollars compare in whole cents, so 0.1 + 0.2 equals 0.30.
const toCents = (amount: number): number => Math.round(amount * 100);
const compareAmount = (actual: number, op: ClaimComparisonFilterOp, expected: number): boolean =>
  compareNumber(toCents(actual), op, toCents(expected));
// Quantities may be fractional (e.g. 0.5 ML); compare them to a thousandth.
const compareQuantity = (actual: number, op: ClaimComparisonFilterOp, expected: number): boolean =>
  compareNumber(Math.round(actual * 1000), op, Math.round(expected * 1000));

const normalizeCode = (code: string | undefined): string => (code ?? '').trim().toUpperCase();
// ICD-10 codes are stored without the dot; accept them typed either way.
const normalizeDiagnosisCode = (code: string | undefined): string => normalizeCode(code).replace(/[.\s]/g, '');
// NDCs are stored as 11 plain digits; accept them typed with dashes.
const normalizeNdc = (code: string | undefined): string => (code ?? '').replace(/\D/g, '');
const referenceId = (reference: string | undefined): string | undefined =>
  reference ? reference.slice(reference.lastIndexOf('/') + 1) : undefined;

const codesOf = (concept: CodeableConcept | undefined, normalize = normalizeCode): string[] =>
  (concept?.coding ?? []).map((coding) => normalize(coding.code)).filter(Boolean);

// The value(s) a code-like condition matches: the picked option's code, or the typed text itself.
const conditionCodes = (condition: ClaimSelectionCondition, normalize: (code: string) => string): string[] => [
  ...new Set(condition.values.map((value) => normalize(value.id ?? value.label)).filter(Boolean)),
];

// The ids an entity condition matches: its values must be chosen from the list (the schema refuses
// typed ones; see CLAIM_PICK_ONLY_FILTER_FIELDS).
const conditionIds = (condition: ClaimSelectionCondition): string[] => {
  const typed = condition.values.find((value) => !value.id);
  if (typed) {
    throw INVALID_INPUT_ERROR(
      `${FIELD_LABELS[condition.field]} must be chosen from the list, not typed ("${typed.label}")`
    );
  }
  return [...new Set(condition.values.map((value) => referenceId(value.id) as string))];
};

const lineCodes: Partial<Record<ClaimSelectionFilterField, (line: ClaimItem) => string[]>> = {
  cptCode: (line) => codesOf(line.productOrService),
  modifier: (line) => (line.modifier ?? []).flatMap((modifier) => codesOf(modifier)),
  placeOfService: (line) => codesOf(line.locationCodeableConcept),
  ndcCode: (line) => {
    const ndc = readClaimItemDrug(line)?.ndc;
    return ndc ? [normalizeNdc(ndc)] : [];
  },
  orderingProvider: (line) => {
    const reference = line.extension?.find((ext) => ext.url === EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER)?.valueReference
      ?.reference;
    // A manually entered ordering provider is contained in the claim ("#..."), with no id to pick.
    return reference && !reference.startsWith('#') ? [referenceId(reference) as string] : [];
  },
};

const lineValueNormalizers: Partial<Record<ClaimSelectionFilterField, (code: string) => string>> = {
  ndcCode: normalizeNdc,
};

// The rendering provider is the care team member in the rendering role (82); claims written before
// roles were set have it first.
export const claimRenderingProviderReference = (claim: Pick<Claim, 'careTeam'>): string | undefined =>
  (
    claim.careTeam?.find(
      (member) =>
        member.role?.coding?.some(
          (coding) => coding.system === CODE_SYSTEM_OYSTEHR_CLAIM_REFERRING_PROVIDER_TYPE && coding.code === '82'
        )
    ) ?? claim.careTeam?.[0]
  )?.provider?.reference;

const sourceReferenceOf: Record<ClaimSourceReferenceField, (claim: Claim) => string | undefined> = {
  billingProvider: (claim) => claim.provider?.reference,
  renderingProvider: claimRenderingProviderReference,
  facility: (claim) => claim.facility?.reference,
};
// The Claim search parameter each field's reference is searched by, and the types it may point at.
const SOURCE_REFERENCE_SEARCH_PARAMS: Record<ClaimSourceReferenceField, string> = {
  billingProvider: 'provider',
  renderingProvider: 'care-team',
  facility: 'facility',
};
const SOURCE_REFERENCE_TYPES: Record<ClaimSourceReferenceField, ('Practitioner' | 'Organization' | 'Location')[]> = {
  billingProvider: ['Practitioner', 'Organization'],
  renderingProvider: ['Practitioner', 'Organization'],
  facility: ['Location'],
};
const SOURCE_REFERENCE_ELEMENTS: Record<ClaimSourceReferenceField, string> = {
  billingProvider: 'provider',
  renderingProvider: 'careTeam',
  facility: 'facility',
};

export async function compileClaimFilters({
  oystehr,
  params,
  sort = '-_lastUpdated',
}: {
  oystehr: Oystehr;
  params: ClaimFilterInput;
  // Unset leaves the server's order (the search text clauses keep their own).
  sort?: string;
}): Promise<CompiledClaimFilters> {
  const compiled: CompiledClaimFilters = {
    searchParams: sort ? [{ name: '_sort', value: sort }] : [],
    searchAlternatives: [],
    elements: [],
    claimMatchers: [],
    sourceReferenceConditions: [],
    planTypeConditions: [],
    responsiblePartyConditions: [],
    paymentAmountConditions: [],
  };
  const elements = new Set<string>();
  // The service line conditions that pick lines ("any of", and the drug quantity), which must all
  // hold on one line: "99213 with modifier 25" doesn't match a claim whose 25 is on another line.
  const lineMatchers: LineMatcher[] = [];
  const pushParam = (name: string, value: string): void => {
    compiled.searchParams.push({ name, value });
  };

  // Values within one _tag param are ORed; separate _tag params AND together, and so do :not params.
  const pushTagCondition = (systems: string[], op: ClaimSelectionFilterOp, codes: string[]): void => {
    const tagValues = (values: string[]): string =>
      systems.flatMap((system) => values.map((code) => `${system}|${code}`)).join(',');
    if (op === 'anyOf') pushParam('_tag', tagValues(codes));
    else if (op === 'allOf') codes.forEach((code) => pushParam('_tag', tagValues([code])));
    else codes.forEach((code) => systems.forEach((system) => pushParam('_tag:not', `${system}|${code}`)));
  };

  const pushArStageCondition = (op: ClaimSelectionFilterOp, codes: string[]): void => {
    const system = CLAIM_STATUS_TAG_SYSTEMS.arStage;
    const allStages: string[] = Object.values(AR_STAGE);
    const stages = codes.filter((code) => code !== AR_STAGE_NONE);
    const wantsNone = codes.includes(AR_STAGE_NONE);
    if (op === 'anyOf') {
      if (wantsNone) {
        // "no AR stage" = no stage tag at all, which can't be ORed with a stage tag. A claim carries
        // at most one stage, so "none or any of the chosen stages" is "none of the other stages".
        allStages
          .filter((code) => !stages.includes(code))
          .forEach((code) => pushParam('_tag:not', `${system}|${code}`));
      } else {
        pushTagCondition([system], 'anyOf', stages);
      }
    } else {
      stages.forEach((code) => pushParam('_tag:not', `${system}|${code}`));
      if (wantsNone) {
        // Excluding "no AR stage" keeps only the claims in one of the stages not excluded.
        const remaining = allStages.filter((code) => !stages.includes(code));
        pushParam(
          '_tag',
          remaining.length ? remaining.map((code) => `${system}|${code}`).join(',') : `${system}|${IMPOSSIBLE_TAG_CODE}`
        );
      }
    }
  };

  let conditions: ClaimFilterCondition[];
  if ('filters' in params) {
    conditions = params.filters;
  } else {
    // V1: every flat filter has a condition it stands for, except these two.
    conditions = legacyClaimSearchParamsToConditions(params);
    if (params.payerName && !params.payerId?.length) {
      const result = await oystehr.rcm.listPayers({ name: params.payerName, limit: 50 });
      const payerIds = result.data.map((p) => getPayerId(p)).filter(Boolean) as string[];
      if (payerIds.length === 0) throw INVALID_INPUT_ERROR(`No payer matches the payer name "${params.payerName}"`);
      pushParam('insurer', payerIds.map((id) => getPayerUrl(id)).join(','));
    }
    if (params.updatedBefore) pushParam('_lastUpdated', `le${params.updatedBefore}`);
  }

  for (const condition of conditions) {
    if (isClaimSelectionCondition(condition)) {
      await compileSelection(condition);
    } else if (isClaimComparisonCondition(condition)) {
      compileComparison(condition);
    } else {
      compileDate(condition);
    }
  }

  if (lineMatchers.length) {
    elements.add('item');
    compiled.claimMatchers.push((claim) =>
      (claim.item ?? []).some((line) => lineMatchers.every((matches) => matches(line)))
    );
  }
  compiled.elements = [...elements];
  return compiled;

  async function compileSelection(condition: ClaimSelectionCondition): Promise<void> {
    const { field, op } = condition;
    // The schema refuses this; a caller that skipped it mustn't get the "any of" branches below.
    if (op === 'allOf' && SINGLE_VALUED_FIELDS.has(field)) {
      throw INVALID_INPUT_ERROR(`${FIELD_LABELS[field]} holds one value per claim, so it can't take "includes all of"`);
    }
    switch (field) {
      case 'tag':
        return pushTagCondition(
          [CLAIM_TAG_SYSTEM],
          op,
          conditionCodes(condition, (code) => code.trim())
        );
      case 'status':
        return pushTagCondition(
          STATUS_FILTER_TAG_SYSTEMS,
          op,
          conditionCodes(condition, (code) => code.trim())
        );
      case 'claimType':
        return pushTagCondition(
          [CODE_SYSTEM_CLAIM_TYPE],
          op,
          conditionCodes(condition, (code) => code.trim())
        );
      case 'service':
        return pushTagCondition(
          [CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM],
          op,
          conditionCodes(condition, (code) => code.trim())
        );
      case 'nonInsuranceOrg':
        return pushTagCondition([CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM], op, conditionIds(condition));
      case 'arStage':
        return pushArStageCondition(
          op,
          conditionCodes(condition, (code) => code.trim())
        );
      case 'payer': {
        // A business-id-shaped payer id ("OTR-...") names a custom insurance organization rather than
        // an RCM payer — see resolvePayerIssuerFilter.
        const issuers = [
          ...new Set(await Promise.all(conditionIds(condition).map((id) => resolvePayerIssuerFilter(oystehr, id)))),
        ];
        if (op === 'anyOf') pushParam('insurer', issuers.join(','));
        else {
          // Not relying on insurer:not; the claim's insurer reference is the issuer filter value.
          elements.add('insurer');
          compiled.claimMatchers.push((claim) => !issuers.includes(claim.insurer?.reference ?? ''));
        }
        return;
      }
      case 'patient': {
        // A picked patient matches by id, and stands for every record linked to it; a typed name
        // matches the claim patient's name as the patient.name search does (a name part starting with
        // it, case ignored), as the claim match search in the ERA dialogs always has.
        const ids = [...new Set(condition.values.flatMap((v) => (v.id ? [referenceId(v.id) as string] : [])))];
        const names = [...new Set(condition.values.flatMap((v) => (v.id ? [] : [v.label])))];
        if (names.length && op === 'noneOf') {
          throw INVALID_INPUT_ERROR(
            `Excluding patients by a typed name ("${names[0]}") is not supported yet; choose one from the list`
          );
        }
        if (names.length && ids.length && op === 'anyOf') {
          // A claim's patient can't be ORed across patient and patient.name in one search.
          throw INVALID_INPUT_ERROR(
            'Patient "includes any of" cannot mix patients chosen from the list with typed names yet'
          );
        }
        const linked = await Promise.all(ids.map((patientId) => resolveLinkedPatientIds({ oystehr, patientId })));
        if (op === 'anyOf') {
          if (ids.length) compiled.searchParams.push(patientSearchParam([...new Set(linked.flat())]));
          if (names.length) pushParam('patient.name', names.join(','));
        } else {
          const excluded = new Set(linked.flat());
          elements.add('patient');
          compiled.claimMatchers.push((claim) => !excluded.has(referenceId(claim.patient?.reference) ?? ''));
        }
        return;
      }
      case 'billingProvider':
      case 'renderingProvider':
      case 'facility': {
        const ids = conditionIds(condition);
        // Always checked in memory, by the working copy's source: an NPI may be shared (several sites
        // billed under one NPI), so the narrowing below can only shrink the scan.
        elements.add(SOURCE_REFERENCE_ELEMENTS[field]);
        compiled.sourceReferenceConditions.push(condition as ClaimSourceReferenceCondition);
        if (op === 'anyOf') await narrowBySourceNpi(field, ids);
        return;
      }
      case 'insuranceType':
        elements.add('insurance');
        compiled.planTypeConditions.push(condition);
        return;
      case 'responsibleParty':
        // The subscriber on the claim's primary coverage, read in stage 3.
        elements.add('insurance');
        compiled.responsiblePartyConditions.push(condition);
        return;
      case 'diagnosisCode': {
        const wanted = conditionCodes(condition, normalizeDiagnosisCode);
        elements.add('diagnosis');
        compiled.claimMatchers.push((claim) =>
          matchesSelection(
            (claim.diagnosis ?? []).flatMap((dx) => codesOf(dx.diagnosisCodeableConcept, normalizeDiagnosisCode)),
            op,
            wanted
          )
        );
        return;
      }
      case 'cptCode':
      case 'modifier':
      case 'placeOfService':
      case 'ndcCode':
      case 'orderingProvider': {
        const valuesOf = lineCodes[field] as (line: ClaimItem) => string[];
        const wanted =
          field === 'orderingProvider'
            ? conditionIds(condition)
            : conditionCodes(condition, lineValueNormalizers[field] ?? normalizeCode);
        if (op === 'anyOf') {
          lineMatchers.push((line) => matchesSelection(valuesOf(line), 'anyOf', wanted));
        } else {
          // "All of" may be spread over the lines; "none of" holds when no line has any.
          elements.add('item');
          compiled.claimMatchers.push((claim) => matchesSelection((claim.item ?? []).flatMap(valuesOf), op, wanted));
        }
        return;
      }
    }
  }

  // Narrows a provider or facility search to the claims whose copy carries a picked source's NPI
  // (copies keep their source's identifiers). Skipped when a picked source has no NPI: narrowing by
  // name instead could miss claims whose copy kept a name since changed.
  async function narrowBySourceNpi(field: ClaimSourceReferenceField, ids: string[]): Promise<void> {
    const sources = (
      await Promise.all(
        SOURCE_REFERENCE_TYPES[field].map((resourceType) =>
          getAllFhirSearchPages<Practitioner | Organization | Location>(
            {
              resourceType,
              params: [
                { name: '_id', value: ids.join(',') },
                { name: '_elements', value: 'id,identifier' },
              ],
            },
            oystehr,
            ids.length
          )
        )
      )
    ).flat();
    const sourceById = new Map(sources.map((source) => [source.id, source]));
    const npisByType = new Map<string, Set<string>>();
    for (const id of ids) {
      const source = sourceById.get(id);
      const npi = source ? getNPI(source) : undefined;
      if (!source || !npi) return;
      npisByType.set(source.resourceType, (npisByType.get(source.resourceType) ?? new Set()).add(npi));
    }
    const alternatives = [...npisByType].map(([resourceType, npis]) => [
      {
        name: `${SOURCE_REFERENCE_SEARCH_PARAMS[field]}:${resourceType}.identifier`,
        value: [...npis].map((npi) => `${FHIR_IDENTIFIER_NPI}|${npi}`).join(','),
      },
    ]);
    if (alternatives.length === 1) compiled.searchParams.push(...alternatives[0]);
    else if (alternatives.length > 1) compiled.searchAlternatives.push(alternatives);
  }

  function compileComparison(condition: ClaimComparisonCondition): void {
    const { field, op, value } = condition;
    if (field === 'billed') {
      elements.add('total');
      compiled.claimMatchers.push((claim) => compareAmount(claim.total?.value ?? 0, op, value));
    } else if (field === 'drugQuantity') {
      lineMatchers.push((line) => {
        const drug = readClaimItemDrug(line);
        return !!drug && compareQuantity(drug.quantity, op, value);
      });
    } else {
      // The payment amounts need the claim's billed total and its encounter identifier (patient
      // payments are keyed by it).
      elements.add('total');
      elements.add('identifier');
      compiled.paymentAmountConditions.push(condition as ClaimPaymentAmountCondition);
    }
  }

  function compileDate(condition: ClaimDateCondition): void {
    const { field, op, date, from, to } = condition;
    if (field === 'createdDate') {
      if (op === 'on') pushParam('created', `eq${date}`);
      else if (op === 'before') pushParam('created', `lt${date}`);
      else if (op === 'after') pushParam('created', `gt${date}`);
      else {
        if (from) pushParam('created', `ge${from}`);
        if (to) pushParam('created', `le${to}`);
      }
      return;
    }
    // Claim has no search parameter for its service date.
    CLAIM_SERVICE_DATE_ELEMENTS.forEach((element) => elements.add(element));
    if (op === 'between') {
      compiled.claimMatchers.push((claim) => claimMatchesServiceDateRange(claim, from, to));
      return;
    }
    const day = toServiceDay(date);
    if (!day) throw INVALID_INPUT_ERROR(`"${date}" is not a valid service date`);
    compiled.claimMatchers.push((claim) => {
      const serviceDay = toServiceDay(getClaimServiceDay(claim));
      if (!serviceDay) return false;
      if (op === 'on') return serviceDay === day;
      return op === 'before' ? serviceDay < day : serviceDay > day;
    });
  }
}

// Whether the filters need the matches scanned rather than paged by the server.
export const hasInMemoryClaimFilters = (compiled: CompiledClaimFilters): boolean =>
  compiled.searchAlternatives.length > 0 ||
  compiled.claimMatchers.length > 0 ||
  compiled.sourceReferenceConditions.length > 0 ||
  compiled.planTypeConditions.length > 0 ||
  compiled.responsiblePartyConditions.length > 0 ||
  compiled.paymentAmountConditions.length > 0;

export const claimMatchesCompiledFilters = (claim: Claim, compiled: CompiledClaimFilters): boolean =>
  compiled.claimMatchers.every((matches) => matches(claim));

const SINGLE_VALUED_FIELDS: ReadonlySet<string> = new Set(CLAIM_SINGLE_VALUED_FILTER_FIELDS);

const SOURCE_REFERENCE_CHUNK_SIZE = 100;
const SOURCE_REFERENCE_CONCURRENCY = 4;

/**
 * For each reference ("Practitioner/abc"), the ids it stands for: its own, and when it points at a
 * billing working copy, the id of the resource it was copied from. Claims snapshot their providers
 * and facility into working copies, so a provider picked from the list matches through its copies.
 */
export async function resolveReferenceSourceIds(
  oystehr: Oystehr,
  references: string[]
): Promise<Map<string, string[]>> {
  const idsByType = new Map<string, Set<string>>();
  references.forEach((reference) => {
    const [type, id] = reference.split('/');
    if (!type || !id || reference.split('/').length !== 2) return;
    idsByType.set(type, (idsByType.get(type) ?? new Set()).add(id));
  });

  const chunks: { type: string; ids: string[] }[] = [];
  idsByType.forEach((ids, type) => {
    const list = [...ids];
    for (let start = 0; start < list.length; start += SOURCE_REFERENCE_CHUNK_SIZE) {
      chunks.push({ type, ids: list.slice(start, start + SOURCE_REFERENCE_CHUNK_SIZE) });
    }
  });
  const resources = (
    await mapWithConcurrency(chunks, SOURCE_REFERENCE_CONCURRENCY, ({ type, ids }) =>
      getAllFhirSearchPages<FhirResource>(
        {
          resourceType: type as FhirResource['resourceType'],
          params: [
            { name: '_id', value: ids.join(',') },
            { name: '_elements', value: 'id,extension' },
          ],
        },
        oystehr,
        ids.length
      )
    )
  ).flat();

  const sourceIdByReference = new Map<string, string | undefined>(
    resources.map((resource) => [
      `${resource.resourceType}/${resource.id}`,
      'extension' in resource ? copySourceId(resource) : undefined,
    ])
  );
  return new Map(
    references.map((reference) => {
      const ownId = referenceId(reference) as string;
      const sourceId = sourceIdByReference.get(reference);
      return [reference, sourceId ? [ownId, sourceId] : [ownId]];
    })
  );
}

// The most claims the payment amount conditions read payments for. Each claim takes a share of four
// batched searches; matches beyond this are dropped and the result is flagged incomplete.
export const CLAIM_PAYMENT_FILTER_LIMIT = 2000;
const PAYMENT_FILTER_CHUNK_SIZE = 200;
const PAYMENT_FILTER_CONCURRENCY = 2;

type PaymentAmounts = Record<ClaimPaymentAmountField, number | null>;

async function fetchClaimPaymentAmounts(oystehr: Oystehr, claims: Claim[]): Promise<Map<string, PaymentAmounts>> {
  const claimIds = claims.map((claim) => claim.id).filter((id): id is string => !!id);
  const [claimResponsesByClaimId, patientPaidByClaimId, writeOffs, nioPaidByClaimId] = await Promise.all([
    fetchClaimResponsesByClaimIds(oystehr, claimIds),
    fetchPatientPaidByClaimId({ oystehr, claims }),
    fetchWriteOffsByClaimIds(oystehr, claimIds),
    fetchNioPaidByClaimId(oystehr, claimIds),
  ]);
  return new Map(
    claims.map((claim) => {
      const id = claim.id ?? '';
      const payments = summarizeClaimPayments(
        claimResponsesByClaimId.get(id) ?? [],
        claim.total?.value ?? 0,
        patientPaidByClaimId.get(id) ?? 0,
        sumWriteOffs(writeOffs.get(id) ?? []),
        nioPaidByClaimId.get(id) ?? 0
      );
      return [
        id,
        {
          allowed: payments.allowed,
          insurancePaid: payments.insurancePaid,
          patientPaid: payments.patientPaid,
          // Unknown until a remit reports it; an unknown amount matches no comparison.
          patientResponsibility: payments.patientResp,
          claimBalance: payments.balance,
        },
      ];
    })
  );
}

// The Coverage elements the responsible party is read from: its subscriber, which may be contained.
const RESPONSIBLE_PARTY_COVERAGE_ELEMENTS = ['subscriber', 'contained'];

// A coverage's subscriber (the responsible party): who it is, and the words of their names.
interface CoverageSubscriber {
  // "Patient/abc" or "RelatedPerson/abc"; unset for a subscriber contained in the coverage.
  reference?: string;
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

// A picked value matches the subscriber by id; a typed one by name, case ignored, every typed word
// starting a word of one of the subscriber's names ("jon al" matches "Alex Jones").
export function subscriberMatches(
  subscriber: CoverageSubscriber | undefined,
  value: { id?: string; label: string }
): boolean {
  if (!subscriber) return false;
  if (value.id) return !!subscriber.reference && referenceId(subscriber.reference) === referenceId(value.id);
  const typed = nameWordsOf(value.label);
  return typed.length > 0 && typed.every((word) => subscriber.nameWords.some((name) => name.startsWith(word)));
}

/**
 * The subscriber of each coverage (which must carry subscriber and contained): the patient themself
 * or a RelatedPerson, read for their names, or one contained in the coverage. A coverage whose
 * subscriber can't be read is left out.
 */
export async function resolveCoverageSubscribers(
  oystehr: Oystehr,
  coverages: Coverage[]
): Promise<Map<Coverage, CoverageSubscriber>> {
  const idsByType = new Map<'Patient' | 'RelatedPerson', Set<string>>();
  coverages.forEach((coverage) => {
    const [type, id, ...rest] = (coverage.subscriber?.reference ?? '').split('/');
    if ((type === 'Patient' || type === 'RelatedPerson') && id && rest.length === 0) {
      idsByType.set(type, (idsByType.get(type) ?? new Set()).add(id));
    }
  });

  const chunks: { type: 'Patient' | 'RelatedPerson'; ids: string[] }[] = [];
  idsByType.forEach((ids, type) => {
    const list = [...ids];
    for (let start = 0; start < list.length; start += SOURCE_REFERENCE_CHUNK_SIZE) {
      chunks.push({ type, ids: list.slice(start, start + SOURCE_REFERENCE_CHUNK_SIZE) });
    }
  });
  const people = (
    await mapWithConcurrency(chunks, SOURCE_REFERENCE_CONCURRENCY, ({ type, ids }) =>
      getAllFhirSearchPages<FhirResource>(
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
  const namesByReference = new Map(
    people.map((person) => [
      `${person.resourceType}/${person.id}`,
      humanNameWords('name' in person ? (person.name as HumanName[] | undefined) : undefined),
    ])
  );

  const subscribers = new Map<Coverage, CoverageSubscriber>();
  coverages.forEach((coverage) => {
    const reference = coverage.subscriber?.reference;
    if (!reference) return;
    if (reference.startsWith('#')) {
      const contained = coverage.contained?.find((resource) => resource.id === reference.slice(1));
      if (contained && 'name' in contained) {
        subscribers.set(coverage, { nameWords: humanNameWords(contained.name as HumanName[] | undefined) });
      }
      return;
    }
    const nameWords = namesByReference.get(reference);
    if (nameWords) subscribers.set(coverage, { reference, nameWords });
  });
  return subscribers;
}

/**
 * Applies the stage 2 matchers and the stage 3 lookups to scanned claims (which must carry
 * `compiled.elements`), keeping their order. `incomplete` reports claims left unchecked because the
 * payment amount conditions hit CLAIM_PAYMENT_FILTER_LIMIT.
 */
export async function applyInMemoryClaimFilters<T extends Claim>({
  oystehr,
  claims,
  compiled,
}: {
  oystehr: Oystehr;
  claims: T[];
  compiled: CompiledClaimFilters;
}): Promise<{ claims: T[]; incomplete: boolean }> {
  let kept = claims.filter((claim) => claimMatchesCompiledFilters(claim, compiled));
  let incomplete = false;

  if (kept.length && compiled.sourceReferenceConditions.length) {
    const references = new Set<string>();
    kept.forEach((claim) =>
      compiled.sourceReferenceConditions.forEach((condition) => {
        const reference = sourceReferenceOf[condition.field](claim);
        if (reference) references.add(reference);
      })
    );
    const idsByReference = await resolveReferenceSourceIds(oystehr, [...references]);
    kept = kept.filter((claim) =>
      compiled.sourceReferenceConditions.every((condition) => {
        const reference = sourceReferenceOf[condition.field](claim);
        const have = reference ? idsByReference.get(reference) ?? [] : [];
        return matchesSelection(have, condition.op, conditionIds(condition));
      })
    );
  }

  if (kept.length && (compiled.planTypeConditions.length || compiled.responsiblePartyConditions.length)) {
    const coverageByClaim = await fetchPrimaryCoverages({
      oystehr,
      claims: kept,
      elements: [
        ...(compiled.planTypeConditions.length ? COVERAGE_PLAN_TYPE_ELEMENTS : []),
        ...(compiled.responsiblePartyConditions.length ? RESPONSIBLE_PARTY_COVERAGE_ELEMENTS : []),
      ],
    });
    const subscribers = compiled.responsiblePartyConditions.length
      ? await resolveCoverageSubscribers(oystehr, [...coverageByClaim.values()])
      : new Map<Coverage, CoverageSubscriber>();
    kept = kept.filter((claim) => {
      const coverage = coverageByClaim.get(claim);
      const planType = coverage ? getCoveragePlanType(coverage) : undefined;
      const subscriber = coverage ? subscribers.get(coverage) : undefined;
      return (
        compiled.planTypeConditions.every((condition) =>
          matchesSelection(
            planType ? [planType] : [],
            condition.op,
            conditionCodes(condition, (code) => code.trim())
          )
        ) &&
        compiled.responsiblePartyConditions.every((condition) => {
          const matched = condition.values.some((value) => subscriberMatches(subscriber, value));
          return condition.op === 'noneOf' ? !matched : matched;
        })
      );
    });
  }

  if (kept.length && compiled.paymentAmountConditions.length) {
    if (kept.length > CLAIM_PAYMENT_FILTER_LIMIT) {
      console.warn(
        `Claim payment amount filters hit the ${CLAIM_PAYMENT_FILTER_LIMIT} claim limit; ` +
          `${kept.length - CLAIM_PAYMENT_FILTER_LIMIT} claim(s) left unchecked`
      );
      kept = kept.slice(0, CLAIM_PAYMENT_FILTER_LIMIT);
      incomplete = true;
    }
    const chunks: T[][] = [];
    for (let start = 0; start < kept.length; start += PAYMENT_FILTER_CHUNK_SIZE) {
      chunks.push(kept.slice(start, start + PAYMENT_FILTER_CHUNK_SIZE));
    }
    const amountMaps = await mapWithConcurrency(chunks, PAYMENT_FILTER_CONCURRENCY, (chunk) =>
      fetchClaimPaymentAmounts(oystehr, chunk)
    );
    const amountsByClaimId = new Map(amountMaps.flatMap((map) => [...map]));
    kept = kept.filter((claim) => {
      const amounts = amountsByClaimId.get(claim.id ?? '');
      return compiled.paymentAmountConditions.every((condition) => {
        const actual = amounts?.[condition.field];
        return actual !== null && actual !== undefined && compareAmount(actual, condition.op, condition.value);
      });
    });
  }

  return { claims: kept, incomplete };
}

// The searches stage 1 takes: one per combination of the search alternatives, each starting from the
// common search params. Usually just the one.
export const claimSearchBranches = (compiled: CompiledClaimFilters): ClaimSearchParam[][] =>
  compiled.searchAlternatives.reduce<ClaimSearchParam[][]>(
    (branches, alternatives) => branches.flatMap((branch) => alternatives.map((params) => [...branch, ...params])),
    [compiled.searchParams]
  );

const SEARCH_BRANCH_CONCURRENCY = 2;

// What a claims list search takes: the filters, plus a search text (patientNameOnly is V1's: V2
// searches a patient name with a patient filter instead) and a sort.
export type ClaimSearchInput = ClaimFilterInput & {
  searchText?: string;
  patientNameOnly?: boolean;
  sort?: ClaimSort;
};

interface ClaimSearchOptions {
  oystehr: Oystehr;
  params: ClaimSearchInput;
  // Pages by a sort an edit can't shift mid-walk, for a caller walking every match rather than
  // showing the newest. The search text clauses still keep the list's order, as they truncate at a
  // match limit and should keep the newest.
  stableOrder?: boolean;
}

const compileClaimSearch = ({ oystehr, params, stableOrder }: ClaimSearchOptions): Promise<CompiledClaimFilters> =>
  compileClaimFilters({
    oystehr,
    params,
    ...(stableOrder && { sort: params.searchText ? undefined : '_id' }),
  });

/**
 * Every claim a claims list search matches, as the scan fields only (id, meta, plus what the
 * in-memory filters read, and dates and total when asked for) — for when the matches can't be paged
 * by the server: a search text, an in-memory filter, a sort with no search parameter, or a sum across
 * all matches. Bounded by the scan limits, so `incomplete` reports whether claims were left out.
 */
export async function scanMatchingClaims({
  withServiceDate,
  withTotal,
  ...options
}: ClaimSearchOptions & {
  withServiceDate?: boolean;
  withTotal?: boolean;
}): Promise<ScannedClaims> {
  const compiled = await compileClaimSearch(options);
  return scanCompiledClaims({ oystehr: options.oystehr, params: options.params, compiled, withServiceDate, withTotal });
}

interface ScannedClaims {
  claims: FhirResourceReturnValue<Claim>[];
  incomplete: boolean;
}

export interface ClaimSearchPage {
  // The page's claims, with the resources the claims list reads (CLAIM_LIST_PARAMS) alongside.
  claims: FhirResourceReturnValue<Claim>[];
  includedResources: Resource[];
  // How many claims match in all, and whether the scan limits left some out.
  total: number;
  incomplete: boolean;
}

interface ClaimSearch {
  page: (offset: number, count: number) => Promise<ClaimSearchPage>;
}

/**
 * One page of a claims list search, hydrated for the claims list. A response too large for the FHIR
 * server while reading the page is refused as too broad a search (a failure while resolving the
 * filters is not: it isn't the page's).
 */
export async function searchClaims({
  offset,
  count,
  ...options
}: Omit<ClaimSearchOptions, 'stableOrder'> & { offset: number; count: number }): Promise<ClaimSearchPage> {
  const search = await openClaimSearch(options);
  try {
    return await search.page(offset, count);
  } catch (error) {
    if (isResponseSizeExceededError(error)) {
      console.error('Claim search exceeded the FHIR response size limit:', error);
      throw CLAIM_SEARCH_TOO_BROAD_ERROR;
    }
    throw error;
  }
}

/**
 * Every page of a claims list search, in an order an edit can't shift mid-walk, for a caller reading
 * all the matches (the CSV export). When the matches have to be scanned, they're scanned once and the
 * pages cut from the scan; otherwise each page is one server search. Stops at the last page, or at an
 * empty one (claims deleted mid-walk).
 */
export async function* walkClaims({
  pageSize,
  ...options
}: Omit<ClaimSearchOptions, 'stableOrder'> & { pageSize: number }): AsyncGenerator<ClaimSearchPage> {
  const search = await openClaimSearch({ ...options, stableOrder: true });
  let offset = 0;
  for (;;) {
    const page = await search.page(offset, pageSize);
    if (page.claims.length === 0) return;
    yield page;
    offset += page.claims.length;
    if (offset >= page.total) return;
  }
}

// Compiles a claims list search and reads it a page at a time. When the server can page the matches,
// each page is one search; otherwise (a search text, an in-memory filter, or a sort with no search
// parameter) the matches are scanned once, on the first page asked for, sorted and paged in memory,
// and only the page asked for is hydrated.
async function openClaimSearch(options: ClaimSearchOptions): Promise<ClaimSearch> {
  const { oystehr, params } = options;
  const compiled = await compileClaimSearch(options);

  // A search text can't be paginated by the server: FHIR ANDs separate search parameters and only
  // ORs within one, so searching several fields at once means several searches whose union only
  // exists here (_filter would express it as one paginated search, but Oystehr discards _filter).
  // Neither can the in-memory filters nor either sort field (service date, billed).
  if (params.searchText || hasInMemoryClaimFilters(compiled) || params.sort) {
    let scan: Promise<ScannedClaims> | undefined;
    const scanSorted = async (): Promise<ScannedClaims> => {
      const matched = await scanCompiledClaims({
        oystehr,
        params,
        compiled,
        // A sort reads the dates or the total; the in-memory filters ask for their own elements.
        withServiceDate: params.sort?.field === 'serviceDate',
        withTotal: params.sort?.field === 'billed',
      });
      // A search text's union comes back newest first whatever the requested order, so re-sort it.
      return params.sort ? { ...matched, claims: sortScannedClaims(matched.claims, params.sort) } : matched;
    };
    return {
      page: async (offset, count) => {
        scan ??= scanSorted();
        const { claims: matching, incomplete } = await scan;
        const page = await fetchClaimsPageByIds({
          oystehr,
          claimIds: matching.slice(offset, offset + count).map((claim) => claim.id),
        });
        return { ...page, total: matching.length, incomplete };
      },
    };
  }

  return {
    page: async (offset, count) => {
      const bundle = await oystehr.fhir.search<Claim>({
        resourceType: 'Claim',
        params: [
          ...CLAIM_LIST_PARAMS,
          ...compiled.searchParams,
          { name: '_count', value: String(count) },
          { name: '_offset', value: String(offset) },
          { name: '_total', value: 'accurate' },
        ],
      });
      const entries = bundle.entry ?? [];
      return {
        claims: entries
          .filter((entry) => entry.search?.mode !== 'include')
          .map((entry) => entry.resource)
          .filter(
            (resource): resource is FhirResourceReturnValue<Claim> =>
              resource?.resourceType === 'Claim' && !!resource.id
          ),
        includedResources: entries.map((entry) => entry.resource).filter(Boolean) as Resource[],
        total: bundle.total ?? 0,
        incomplete: false,
      };
    },
  };
}

async function scanCompiledClaims({
  oystehr,
  params,
  compiled,
  withServiceDate,
  withTotal,
}: {
  oystehr: Oystehr;
  params: ClaimSearchInput;
  compiled: CompiledClaimFilters;
  withServiceDate?: boolean;
  withTotal?: boolean;
}): Promise<ScannedClaims> {
  const scanBranch = (filterParams: ClaimSearchParam[]): ReturnType<typeof scanClaimIds> =>
    params.searchText
      ? searchClaimsBySearchText({
          oystehr,
          searchText: params.searchText,
          filterParams,
          withServiceDateElements: Boolean(withServiceDate),
          withTotalElements: withTotal,
          extraElements: compiled.elements,
          patientNameOnly: params.patientNameOnly,
        })
      : scanClaimIds({
          oystehr,
          params: filterParams,
          maxMatches: CLAIM_SCAN_MATCH_LIMIT,
          withServiceDate: Boolean(withServiceDate),
          withTotal,
          extraElements: compiled.elements,
        });
  const branches = claimSearchBranches(compiled);
  const scans = await mapWithConcurrency(branches, SEARCH_BRANCH_CONCURRENCY, scanBranch);
  // Each branch is capped on its own, so a truncated branch makes the whole result incomplete.
  const matched =
    scans.length === 1
      ? scans[0]
      : {
          claims: unionClaimsNewestFirst(scans.flatMap((scan) => scan.claims)),
          incomplete: scans.some((scan) => scan.incomplete),
        };
  const filtered = await applyInMemoryClaimFilters({ oystehr, claims: matched.claims, compiled });
  return {
    claims: filtered.claims,
    incomplete: matched.incomplete || filtered.incomplete,
  };
}

import Oystehr, { FhirResourceReturnValue } from '@oystehr/sdk';
import { Claim, ClaimItem, CodeableConcept, Coverage, FhirResource, HumanName, Resource } from 'fhir/r4b';
import { getCoveragePlanType } from 'utils/lib/fhir/billing';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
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
  ClaimComparisonFilterField,
  ClaimComparisonFilterOp,
  ClaimDateCondition,
  ClaimDateFilterField,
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
import { mapWithConcurrency } from 'utils/lib/utils/concurrency';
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
  EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER,
  patientSearchParam,
  readClaimItemDrug,
  resolveLinkedPatientIds,
} from './shared';
import { fetchWriteOffsByClaimIds, sumWriteOffs } from './write-offs';

// Claim filters, compiled. Each condition compiles on its own to a ClaimFilterPlan: search params the
// FHIR server applies, an in-memory check over the scanned claims, or both (the params narrowing the
// scan, the check deciding). The field tables below (SELECTION_FILTERS, COMPARISON_FILTERS,
// DATE_FILTERS) say how each field is applied; compileClaimFilters merges the plans into one
// CompiledClaimFilters.
//
// Only when every plan is search params alone can the server page the matches; otherwise they are
// scanned (see scanMatchingClaims), checked here, then sorted and paged in memory.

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

// ---------------------------------------------------------------------------------------------------
// What a condition compiles to
// ---------------------------------------------------------------------------------------------------

type ClaimMatcher = (claim: Claim) => boolean;
type LineMatcher = (line: ClaimItem) => boolean;

export interface ClaimFilterPlan {
  // ANDed into every search.
  searchParams?: ClaimSearchParam[];
  // A choice one search can't express: one search per alternative, whose matches are merged (see
  // claimSearchBranches). E.g. a billing provider name, which may be a Practitioner's or an
  // Organization's: separate params AND together, so they need a search each.
  searchAlternatives?: SearchAlternatives;
  inMemory?: InMemoryClaimFilter;
}

// The alternatives of a plan, by key (a resource type), and the group whose plans choose together: a
// claim's billing provider is one resource, so every billing provider condition's Practitioner params
// go in one search and their Organization params in another. A search per combination would mostly
// mix types no claim can match, and would double with each condition. An alternative not every plan
// of its group has can match no claim, so it's dropped (see mergeClaimFilterPlans).
export interface SearchAlternatives {
  group: string;
  byKey: Record<string, ClaimSearchParam[]>;
}

export type InMemoryClaimFilter =
  // A check over the claim's own elements (which it names, for the scan to read).
  | { kind: 'claim'; elements: string[]; matches: ClaimMatcher }
  // A check over one service line. A claim matches when one of its lines passes every line check of
  // the search: "99213 with modifier 25" doesn't match a claim whose 25 is on another line.
  | { kind: 'line'; matches: LineMatcher }
  // A check over resources the claim points at, read for all the claims left at once (see CLAIM_LOOKUPS).
  | LookupClaimFilter;

// ---------------------------------------------------------------------------------------------------
// Lookups: what the in-memory checks read beyond the claim, batched over every claim left
// ---------------------------------------------------------------------------------------------------

// Conditions on a provider or facility the claim points at, matched by the name on the working copy
// the claim holds (not by the resource it was copied from: a copy may since have been edited into a
// different provider).
export type ClaimNamedReferenceField = Extract<
  ClaimSelectionFilterField,
  'billingProvider' | 'renderingProvider' | 'facility'
>;
export type ClaimPaymentAmountField = Exclude<ClaimAmountFilterField, 'billed'>;
type PaymentAmounts = Record<ClaimPaymentAmountField, number | null>;
// What a primary coverage filter reads from the coverage: its plan type, or its subscriber.
type PrimaryCoverageNeed = 'planType' | 'subscriber';

// Per lookup: what each filter asks it for (`need`), and what it hands the filters' checks (`data`).
interface ClaimLookupTypes {
  // How each provider or facility reference matches a typed name (see referenceNameMatcher).
  referenceNames: { need: ClaimNamedReferenceField; data: Map<string, NameMatcher> };
  // The claim's primary coverage, and (when a filter needs it) the coverage's subscriber.
  primaryCoverage: {
    need: PrimaryCoverageNeed;
    data: { coverageByClaim: Map<Claim, Coverage>; subscriberByCoverage: Map<Coverage, CoverageSubscriber> };
  };
  // The claim's payment amounts, by claim id.
  paymentAmounts: { need: never; data: Map<string, PaymentAmounts> };
}
type ClaimLookupName = keyof ClaimLookupTypes;

interface LookupClaimFilterOf<L extends ClaimLookupName> {
  kind: 'lookup';
  lookup: L;
  need?: ClaimLookupTypes[L]['need'];
  // The Claim elements the lookup and the check read.
  elements: string[];
  matches: (claim: Claim, data: ClaimLookupTypes[L]['data']) => boolean;
}
export type LookupClaimFilter = { [L in ClaimLookupName]: LookupClaimFilterOf<L> }[ClaimLookupName];

interface ClaimLookup<L extends ClaimLookupName> {
  // The most claims it reads for: the rest are dropped and the result flagged incomplete.
  limit?: number;
  read: (args: {
    oystehr: Oystehr;
    claims: Claim[];
    needs: ClaimLookupTypes[L]['need'][];
  }) => Promise<ClaimLookupTypes[L]['data']>;
}

// The most claims the payment amount filters read payments for. Each claim takes a share of four
// batched searches; matches beyond this are dropped and the result is flagged incomplete.
export const CLAIM_PAYMENT_FILTER_LIMIT = 2000;
const PAYMENT_FILTER_CHUNK_SIZE = 200;
const PAYMENT_FILTER_CONCURRENCY = 2;

// The Coverage elements each primary coverage need reads (the subscriber may be contained).
const PRIMARY_COVERAGE_ELEMENTS: Record<PrimaryCoverageNeed, string[]> = {
  planType: COVERAGE_PLAN_TYPE_ELEMENTS,
  subscriber: ['subscriber', 'contained'],
};

const CLAIM_LOOKUPS: { [L in ClaimLookupName]: ClaimLookup<L> } = {
  referenceNames: {
    read: ({ oystehr, claims, needs }) => {
      const fields = [...new Set(needs)];
      const references = new Set(
        claims.flatMap((claim) => fields.flatMap((field) => namedReferenceOf[field](claim) ?? []))
      );
      return resolveReferenceNames(oystehr, [...references]);
    },
  },
  primaryCoverage: {
    read: async ({ oystehr, claims, needs }) => {
      const wanted = (Object.keys(PRIMARY_COVERAGE_ELEMENTS) as PrimaryCoverageNeed[]).filter((need) =>
        needs.includes(need)
      );
      const coverageByClaim = await fetchPrimaryCoverages({
        oystehr,
        claims,
        elements: wanted.flatMap((need) => PRIMARY_COVERAGE_ELEMENTS[need]),
      });
      const subscriberByCoverage = wanted.includes('subscriber')
        ? await resolveCoverageSubscribers(oystehr, [...coverageByClaim.values()])
        : new Map<Coverage, CoverageSubscriber>();
      return { coverageByClaim, subscriberByCoverage };
    },
  },
  paymentAmounts: {
    limit: CLAIM_PAYMENT_FILTER_LIMIT,
    read: async ({ oystehr, claims }) => {
      const chunks: Claim[][] = [];
      for (let start = 0; start < claims.length; start += PAYMENT_FILTER_CHUNK_SIZE) {
        chunks.push(claims.slice(start, start + PAYMENT_FILTER_CHUNK_SIZE));
      }
      const amountMaps = await mapWithConcurrency(chunks, PAYMENT_FILTER_CONCURRENCY, (chunk) =>
        fetchClaimPaymentAmounts(oystehr, chunk)
      );
      return new Map(amountMaps.flatMap((map) => [...map]));
    },
  },
};
// Cheapest first: each lookup reads for the claims the checks before it kept.
const CLAIM_LOOKUP_ORDER: ClaimLookupName[] = ['referenceNames', 'primaryCoverage', 'paymentAmounts'];

// ---------------------------------------------------------------------------------------------------
// Matching helpers
// ---------------------------------------------------------------------------------------------------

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
const trimCode = (code: string): string => code.trim();
// ICD-10 codes are stored without the dot; accept them typed either way.
const normalizeDiagnosisCode = (code: string | undefined): string => normalizeCode(code).replace(/[.\s]/g, '');
// NDCs are stored as 11 plain digits; accept them typed with dashes.
const normalizeNdc = (code: string | undefined): string => (code ?? '').replace(/\D/g, '');
const referenceId = (reference: string | undefined): string | undefined =>
  reference ? reference.slice(reference.lastIndexOf('/') + 1) : undefined;

const codesOf = (concept: CodeableConcept | undefined, normalize = normalizeCode): string[] =>
  (concept?.coding ?? []).map((coding) => normalize(coding.code)).filter(Boolean);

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

// The value(s) a code-like condition matches: the picked option's code, or the typed text itself. One
// with nothing left to match (an NDC typed as "abc") is refused: dropping it would widen the filter,
// and an "all of" left with no codes matches every claim.
const conditionCodes = (condition: ClaimSelectionCondition, normalize: (code: string) => string): string[] => [
  ...new Set(
    condition.values.map((value) => {
      const typed = value.id ?? value.label;
      const code = normalize(typed);
      if (!code) throw INVALID_INPUT_ERROR(`"${typed}" is not a valid ${FIELD_LABELS[condition.field]}`);
      return code;
    })
  ),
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

const namedReferenceOf: Record<ClaimNamedReferenceField, (claim: Claim) => string | undefined> = {
  billingProvider: (claim) => claim.provider?.reference,
  renderingProvider: claimRenderingProviderReference,
  facility: (claim) => claim.facility?.reference,
};
// The Claim search parameter each field's reference is searched by, the types it may point at, and
// the Claim element it's read from.
const NAMED_REFERENCE_SEARCH_PARAMS: Record<ClaimNamedReferenceField, string> = {
  billingProvider: 'provider',
  renderingProvider: 'care-team',
  facility: 'facility',
};
const NAMED_REFERENCE_TYPES: Record<ClaimNamedReferenceField, ('Practitioner' | 'Organization' | 'Location')[]> = {
  billingProvider: ['Practitioner', 'Organization'],
  renderingProvider: ['Practitioner', 'Organization'],
  facility: ['Location'],
};
const NAMED_REFERENCE_ELEMENTS: Record<ClaimNamedReferenceField, string> = {
  billingProvider: 'provider',
  renderingProvider: 'careTeam',
  facility: 'facility',
};

// ---------------------------------------------------------------------------------------------------
// Search params
// ---------------------------------------------------------------------------------------------------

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

const param = (name: string, value: string): ClaimSearchParam => ({ name, value });

// A tag code in a token search: , $ and | escaped, so "A,B" stays one code rather than two ORed ones. A
// backslash is left as it is: Oystehr fails to match an escaped one in a token search.
const escapeTagCode = (code: string): string => code.replace(/[,$|]/g, (char) => `\\${char}`);

// Values within one _tag param are ORed; separate _tag params AND together, and so do :not params.
function tagParams(systems: string[], op: ClaimSelectionFilterOp, codes: string[]): ClaimSearchParam[] {
  const tagValue = (system: string, code: string): string => `${system}|${escapeTagCode(code)}`;
  const tagValues = (values: string[]): string =>
    systems.flatMap((system) => values.map((code) => tagValue(system, code))).join(',');
  if (op === 'anyOf') return [param('_tag', tagValues(codes))];
  if (op === 'allOf') return codes.map((code) => param('_tag', tagValues([code])));
  return codes.flatMap((code) => systems.map((system) => param('_tag:not', tagValue(system, code))));
}

function arStageParams(op: ClaimSelectionFilterOp, codes: string[]): ClaimSearchParam[] {
  const system = CLAIM_STATUS_TAG_SYSTEMS.arStage;
  const allStages: string[] = Object.values(AR_STAGE);
  const stages = codes.filter((code) => code !== AR_STAGE_NONE);
  const otherStages = allStages.filter((code) => !stages.includes(code));
  const wantsNone = codes.includes(AR_STAGE_NONE);
  const notStage = (code: string): ClaimSearchParam => param('_tag:not', `${system}|${code}`);
  if (op === 'anyOf') {
    // "no AR stage" = no stage tag at all, which can't be ORed with a stage tag. A claim carries at
    // most one stage, so "none or any of the chosen stages" is "none of the other stages".
    return wantsNone ? otherStages.map(notStage) : tagParams([system], 'anyOf', stages);
  }
  const params = stages.map(notStage);
  if (wantsNone) {
    // Excluding "no AR stage" keeps only the claims in one of the stages not excluded.
    params.push(
      param(
        '_tag',
        otherStages.length
          ? otherStages.map((code) => `${system}|${code}`).join(',')
          : `${system}|${IMPOSSIBLE_TAG_CODE}`
      )
    );
  }
  return params;
}

// A condition on claim tags in the given systems, matched by code.
const tagFilter =
  (systems: string[]) =>
  (condition: ClaimSelectionCondition): ClaimFilterPlan => ({
    searchParams: tagParams(systems, condition.op, conditionCodes(condition, trimCode)),
  });

// A FHIR search string value: \, $, | and , escaped, so a typed "Smith, John" stays one value rather
// than two ORed ones.
const escapeSearchValue = (value: string): string => value.replace(/[\\,$|]/g, (char) => `\\${char}`);

// The names a provider, facility or responsible party condition matches: what was typed (or a picked option's label),
// never an id.
const conditionNames = (condition: ClaimSelectionCondition): string[] => [
  ...new Set(condition.values.map((value) => value.label.trim()).filter(Boolean)),
];

// Whether a provider or facility answers to a typed name.
type NameMatcher = (typed: string) => boolean;

// The words of a typed or written name, lowercased: "Smith, John" is ["smith", "john"].
const nameWords = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);

// A person's name, given in parts (family, given names, ...): every typed word starts a word of one of
// the parts, case ignored, in any order, so "Smith, John", "John Smith" and "jo smi" all match John
// Smith. A part may hold several words (a given name stored as "Ann Marie", a family name as "Van Der
// Berg"), so "Smith, Ann Marie" matches too. The search can't express this, so it finds more and this
// decides (see namedReferenceSearch).
const personNameMatcher =
  (parts: string[]): NameMatcher =>
  (typed) => {
    const stored = parts.flatMap(nameWords);
    const words = nameWords(typed);
    return words.length > 0 && words.every((word) => stored.some((part) => part.startsWith(word)));
  };

// An organization's or a place's name, one string: it starts with the typed name, case ignored, as
// the FHIR search does ("Midtown" matches "Midtown Clinic", "Clinic" doesn't).
const wholeNameMatcher =
  (names: string[]): NameMatcher =>
  (typed) => {
    const wanted = typed.trim().toLowerCase();
    return !!wanted && names.some((name) => name.toLowerCase().startsWith(wanted));
  };

const noNameMatches: NameMatcher = () => false;

// How a Practitioner, Organization or Location matches a typed name.
function referenceNameMatcher(resource: FhirResource): NameMatcher {
  const present = (values: (string | undefined)[]): string[] =>
    values.flatMap((value) => (value?.trim() ? [value.trim()] : []));
  if (resource.resourceType === 'Practitioner') {
    return personNameMatcher(
      present(
        (resource.name ?? []).flatMap((name) => [
          name.text,
          name.family,
          ...(name.given ?? []),
          ...(name.prefix ?? []),
          ...(name.suffix ?? []),
        ])
      )
    );
  }
  if (resource.resourceType === 'Organization' || resource.resourceType === 'Location') {
    return wholeNameMatcher(present([resource.name, ...(resource.alias ?? [])]));
  }
  return noNameMatches;
}

// The search for the claims whose reference has one of the names: one param set per resource type the
// reference may point at (see SearchAlternatives), whatever the names. An Organization's or a
// Location's name is searched whole, any of the names in one param, exactly as wholeNameMatcher
// matches it. A Practitioner's is searched a word at a time, anywhere in a name part (:contains): a
// plain search matches only the start of a part, so "marie" would miss a given name stored as "Ann
// Marie". One typed name is a param per word, ANDed; several share one param, with the longest word of
// each (a search per multi-word name instead would multiply with each condition's). Either finds every
// claim the names match but may find others ("ann" is in "Joanna"), so `exact` is false and the
// in-memory check narrows them.
function namedReferenceSearch(
  field: ClaimNamedReferenceField,
  names: string[]
): { byType: Record<string, ClaimSearchParam[]>; exact: boolean } {
  const byType: Record<string, ClaimSearchParam[]> = {};
  let exact = true;
  NAMED_REFERENCE_TYPES[field].forEach((resourceType) => {
    const chain = `${NAMED_REFERENCE_SEARCH_PARAMS[field]}:${resourceType}.name`;
    if (resourceType !== 'Practitioner') {
      byType[resourceType] = [param(chain, names.map(escapeSearchValue).join(','))];
      return;
    }
    const wordsOfNames = names.map(nameWords).filter((words) => words.length > 0);
    if (wordsOfNames.length === 0) return;
    exact = false;
    const longest = (words: string[]): string => words.reduce((a, b) => (b.length > a.length ? b : a));
    byType[resourceType] =
      wordsOfNames.length === 1
        ? wordsOfNames[0].map((word) => param(`${chain}:contains`, escapeSearchValue(word)))
        : [param(`${chain}:contains`, [...new Set(wordsOfNames.map(longest))].map(escapeSearchValue).join(','))];
  });
  return { byType, exact };
}

// ---------------------------------------------------------------------------------------------------
// How each field is applied
// ---------------------------------------------------------------------------------------------------

type ConditionCompiler<C> = (condition: C, oystehr: Oystehr) => ClaimFilterPlan | Promise<ClaimFilterPlan>;

const payerFilter: ConditionCompiler<ClaimSelectionCondition> = async (condition, oystehr) => {
  // A business-id-shaped payer id ("OTR-...") names a custom insurance organization rather than an
  // RCM payer — see resolvePayerIssuerFilter. Either way it's the claim's insurer reference.
  const issuers = [
    ...new Set(await Promise.all(conditionIds(condition).map((id) => resolvePayerIssuerFilter(oystehr, id)))),
  ];
  if (condition.op === 'anyOf') return { searchParams: [param('insurer', issuers.join(','))] };
  // Not relying on insurer:not.
  return {
    inMemory: {
      kind: 'claim',
      elements: ['insurer'],
      matches: (claim) => !issuers.includes(claim.insurer?.reference ?? ''),
    },
  };
};

// A picked patient matches by id, and stands for every record linked to it; a typed name matches the
// claim patient's name as the patient.name search does (a name part starting with it, case ignored),
// as the claim match search in the ERA dialogs always has.
const patientFilter: ConditionCompiler<ClaimSelectionCondition> = async (condition, oystehr) => {
  const { op } = condition;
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
  const linked = new Set(
    (await Promise.all(ids.map((patientId) => resolveLinkedPatientIds({ oystehr, patientId })))).flat()
  );
  if (op === 'anyOf') {
    return {
      searchParams: [
        ...(ids.length ? [patientSearchParam([...linked])] : []),
        ...(names.length ? [param('patient.name', names.map(escapeSearchValue).join(','))] : []),
      ],
    };
  }
  return {
    inMemory: {
      kind: 'claim',
      elements: ['patient'],
      matches: (claim) => !linked.has(referenceId(claim.patient?.reference) ?? ''),
    },
  };
};

// A provider or facility matches by the name on the working copy the claim points at (a person's by
// every typed word, an organization's or place's whole; see referenceNameMatcher). Including is a
// FHIR search, checked again in memory when the search is wider than the names (see
// namedReferenceSearch), and always for the rendering provider: `care-team` matches any care team
// member. Excluding is in memory (FHIR has no :not on a chain).
const namedReferenceFilter: ConditionCompiler<ClaimSelectionCondition> = (condition) => {
  const field = condition.field as ClaimNamedReferenceField;
  const names = conditionNames(condition);
  const included = condition.op === 'anyOf';
  const inMemory: InMemoryClaimFilter = {
    kind: 'lookup',
    lookup: 'referenceNames',
    need: field,
    elements: [NAMED_REFERENCE_ELEMENTS[field]],
    matches: (claim, matcherByReference) => {
      const reference = namedReferenceOf[field](claim);
      const matcher = (reference && matcherByReference.get(reference)) || noNameMatches;
      const matched = names.some(matcher);
      return included ? matched : !matched;
    },
  };
  if (!included) return { inMemory };
  const { byType, exact } = namedReferenceSearch(field, names);
  return {
    searchAlternatives: { group: field, byKey: byType },
    ...(field === 'renderingProvider' || !exact ? { inMemory } : {}),
  };
};

// How a service line's ordering provider matches a typed name: by the name written on the claim with
// it (the reference's display, "Family, Given Middle", set for referenced and manually entered
// providers alike), as a person's name.
function orderingProviderMatcher(line: ClaimItem): NameMatcher {
  const display = line.extension?.find((ext) => ext.url === EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER)?.valueReference
    ?.display;
  return display ? personNameMatcher(nameWords(display)) : noNameMatches;
}

// An ordering provider matches by name, as the other providers do. "Any of" holds on one line, with
// the search's other line checks; "all of" may be spread over the lines; "none of" holds when no
// line's ordering provider has any of the names.
const orderingProviderFilter: ConditionCompiler<ClaimSelectionCondition> = (condition) => {
  const names = conditionNames(condition);
  const lineHas = (line: ClaimItem, name: string): boolean => orderingProviderMatcher(line)(name);
  if (condition.op === 'anyOf') {
    return { inMemory: { kind: 'line', matches: (line) => names.some((name) => lineHas(line, name)) } };
  }
  const claimHas = (claim: Claim, name: string): boolean => (claim.item ?? []).some((line) => lineHas(line, name));
  return {
    inMemory: {
      kind: 'claim',
      elements: ['item'],
      matches: (claim) =>
        condition.op === 'allOf'
          ? names.every((name) => claimHas(claim, name))
          : !names.some((name) => claimHas(claim, name)),
    },
  };
};

const insuranceTypeFilter: ConditionCompiler<ClaimSelectionCondition> = (condition) => {
  const wanted = conditionCodes(condition, trimCode);
  return {
    inMemory: {
      kind: 'lookup',
      lookup: 'primaryCoverage',
      need: 'planType',
      elements: ['insurance'],
      matches: (claim, { coverageByClaim }) => {
        const coverage = coverageByClaim.get(claim);
        const planType = coverage ? getCoveragePlanType(coverage) : undefined;
        return matchesSelection(planType ? [planType] : [], condition.op, wanted);
      },
    },
  };
};

// The subscriber on the claim's primary coverage, matched by name (see subscriberMatches).
const responsiblePartyFilter: ConditionCompiler<ClaimSelectionCondition> = (condition) => {
  const names = conditionNames(condition);
  return {
    inMemory: {
      kind: 'lookup',
      lookup: 'primaryCoverage',
      need: 'subscriber',
      elements: ['insurance'],
      matches: (claim, { coverageByClaim, subscriberByCoverage }) => {
        const coverage = coverageByClaim.get(claim);
        const subscriber = coverage ? subscriberByCoverage.get(coverage) : undefined;
        const matched = names.some((name) => subscriberMatches(subscriber, name));
        return condition.op === 'noneOf' ? !matched : matched;
      },
    },
  };
};

const diagnosisCodeFilter: ConditionCompiler<ClaimSelectionCondition> = (condition) => {
  const wanted = conditionCodes(condition, normalizeDiagnosisCode);
  return {
    inMemory: {
      kind: 'claim',
      elements: ['diagnosis'],
      matches: (claim) =>
        matchesSelection(
          (claim.diagnosis ?? []).flatMap((dx) => codesOf(dx.diagnosisCodeableConcept, normalizeDiagnosisCode)),
          condition.op,
          wanted
        ),
    },
  };
};

// A condition on the service lines' values. "Any of" picks a line, so it must hold on the same line
// as the search's other line checks; "all of" may be spread over the lines, and "none of" holds when
// no line has any.
const serviceLineFilter =
  (valuesOf: (line: ClaimItem) => string[], wantedOf: (condition: ClaimSelectionCondition) => string[]) =>
  (condition: ClaimSelectionCondition): ClaimFilterPlan => {
    const wanted = wantedOf(condition);
    if (condition.op === 'anyOf') {
      return { inMemory: { kind: 'line', matches: (line) => matchesSelection(valuesOf(line), 'anyOf', wanted) } };
    }
    return {
      inMemory: {
        kind: 'claim',
        elements: ['item'],
        matches: (claim) => matchesSelection((claim.item ?? []).flatMap(valuesOf), condition.op, wanted),
      },
    };
  };
const lineCodes =
  (normalize: (code: string) => string = normalizeCode) =>
  (condition: ClaimSelectionCondition): string[] =>
    conditionCodes(condition, normalize);

const SELECTION_FILTERS: Record<ClaimSelectionFilterField, ConditionCompiler<ClaimSelectionCondition>> = {
  // Search params.
  tag: tagFilter([CLAIM_TAG_SYSTEM]),
  status: tagFilter(STATUS_FILTER_TAG_SYSTEMS),
  claimType: tagFilter([CODE_SYSTEM_CLAIM_TYPE]),
  service: tagFilter([CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM]),
  nonInsuranceOrg: (condition) => ({
    searchParams: tagParams([CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM], condition.op, conditionIds(condition)),
  }),
  arStage: (condition) => ({ searchParams: arStageParams(condition.op, conditionCodes(condition, trimCode)) }),
  // Search params when including, a claim check when excluding.
  payer: payerFilter,
  patient: patientFilter,
  // Name search params when including, a lookup of the referenced copies' names when excluding (and
  // for the rendering provider, to tell it from the rest of the care team).
  billingProvider: namedReferenceFilter,
  renderingProvider: namedReferenceFilter,
  facility: namedReferenceFilter,
  // A lookup of the primary coverage.
  insuranceType: insuranceTypeFilter,
  responsibleParty: responsiblePartyFilter,
  // Claim and service line checks.
  diagnosisCode: diagnosisCodeFilter,
  cptCode: serviceLineFilter((line) => codesOf(line.productOrService), lineCodes()),
  modifier: serviceLineFilter((line) => (line.modifier ?? []).flatMap((modifier) => codesOf(modifier)), lineCodes()),
  placeOfService: serviceLineFilter((line) => codesOf(line.locationCodeableConcept), lineCodes()),
  ndcCode: serviceLineFilter((line) => {
    const ndc = readClaimItemDrug(line)?.ndc;
    return ndc ? [normalizeNdc(ndc)] : [];
  }, lineCodes(normalizeNdc)),
  orderingProvider: orderingProviderFilter,
};

// A comparison with one of the claim's payment amounts. An amount still unknown (the patient
// responsibility, until a remit reports it) matches no comparison.
const paymentAmountFilter = (condition: ClaimComparisonCondition): ClaimFilterPlan => {
  const field = condition.field as ClaimPaymentAmountField;
  return {
    inMemory: {
      kind: 'lookup',
      lookup: 'paymentAmounts',
      // The payment amounts need the claim's billed total and its encounter identifier (patient
      // payments are keyed by it).
      elements: ['total', 'identifier'],
      matches: (claim, amountsByClaimId) => {
        const actual = amountsByClaimId.get(claim.id ?? '')?.[field];
        return actual !== null && actual !== undefined && compareAmount(actual, condition.op, condition.value);
      },
    },
  };
};

const COMPARISON_FILTERS: Record<ClaimComparisonFilterField, ConditionCompiler<ClaimComparisonCondition>> = {
  billed: ({ op, value }) => ({
    inMemory: {
      kind: 'claim',
      elements: ['total'],
      matches: (claim) => compareAmount(claim.total?.value ?? 0, op, value),
    },
  }),
  // Must hold on the same line as the search's other line checks.
  drugQuantity: ({ op, value }) => ({
    inMemory: {
      kind: 'line',
      matches: (line) => {
        const drug = readClaimItemDrug(line);
        return !!drug && compareQuantity(drug.quantity, op, value);
      },
    },
  }),
  allowed: paymentAmountFilter,
  insurancePaid: paymentAmountFilter,
  patientPaid: paymentAmountFilter,
  patientResponsibility: paymentAmountFilter,
  claimBalance: paymentAmountFilter,
};

// A date or timestamp as the FHIR search takes one. Luxon reads more than that (20260701, 2026-W27, a
// bare time), so being readable isn't enough.
const SEARCH_DATE_FORMAT = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

// A date search param, its value sent as given; a value the FHIR search can't take is refused.
function dateParam(name: string, prefix: string, value: string | undefined, label: string): ClaimSearchParam {
  if (!value || !SEARCH_DATE_FORMAT.test(value) || !toServiceDay(value)) {
    throw INVALID_INPUT_ERROR(`"${value}" is not a valid ${label}`);
  }
  return param(name, `${prefix}${value}`);
}

const DATE_FILTERS: Record<ClaimDateFilterField, ConditionCompiler<ClaimDateCondition>> = {
  createdDate: ({ op, date, from, to }) => {
    const created = (prefix: string, value: string | undefined): ClaimSearchParam =>
      dateParam('created', prefix, value, 'created date');
    if (op === 'on') return { searchParams: [created('eq', date)] };
    if (op === 'before') return { searchParams: [created('lt', date)] };
    if (op === 'after') return { searchParams: [created('gt', date)] };
    return { searchParams: [...(from ? [created('ge', from)] : []), ...(to ? [created('le', to)] : [])] };
  },
  // Claim has no search parameter for its service date.
  serviceDate: ({ op, date, from, to }) => {
    const elements = [...CLAIM_SERVICE_DATE_ELEMENTS];
    if (op === 'between') {
      // The range check skips a bound it can't read, which would widen the range unnoticed.
      for (const bound of [from, to]) {
        if (bound && !toServiceDay(bound)) throw INVALID_INPUT_ERROR(`"${bound}" is not a valid service date`);
      }
      return {
        inMemory: { kind: 'claim', elements, matches: (claim) => claimMatchesServiceDateRange(claim, from, to) },
      };
    }
    const day = toServiceDay(date);
    if (!day) throw INVALID_INPUT_ERROR(`"${date}" is not a valid service date`);
    return {
      inMemory: {
        kind: 'claim',
        elements,
        matches: (claim) => {
          const serviceDay = toServiceDay(getClaimServiceDay(claim));
          if (!serviceDay) return false;
          if (op === 'on') return serviceDay === day;
          return op === 'before' ? serviceDay < day : serviceDay > day;
        },
      },
    };
  },
};

const SINGLE_VALUED_FIELDS: ReadonlySet<string> = new Set(CLAIM_SINGLE_VALUED_FILTER_FIELDS);

// How one condition is applied. Async, so a refused condition is a rejection like a failed read.
export async function compileClaimCondition(
  condition: ClaimFilterCondition,
  oystehr: Oystehr
): Promise<ClaimFilterPlan> {
  if (isClaimSelectionCondition(condition)) {
    // The schema refuses this; a caller that skipped it mustn't get an "any of" match instead.
    if (condition.op === 'allOf' && SINGLE_VALUED_FIELDS.has(condition.field)) {
      throw INVALID_INPUT_ERROR(
        `${FIELD_LABELS[condition.field]} holds one value per claim, so it can't take "includes all of"`
      );
    }
    return SELECTION_FILTERS[condition.field](condition, oystehr);
  }
  if (isClaimComparisonCondition(condition)) return COMPARISON_FILTERS[condition.field](condition, oystehr);
  return DATE_FILTERS[condition.field](condition, oystehr);
}

// V1's flat filters that stand for no condition.
async function legacyOnlyFilterPlans(
  oystehr: Oystehr,
  params: Exclude<ClaimFilterInput, { filters: unknown }>
): Promise<ClaimFilterPlan[]> {
  const plans: ClaimFilterPlan[] = [];
  if (params.payerName && !params.payerId?.length) {
    const result = await oystehr.rcm.listPayers({ name: params.payerName, limit: 50 });
    const payerIds = result.data.map((p) => getPayerId(p)).filter(Boolean) as string[];
    if (payerIds.length === 0) throw INVALID_INPUT_ERROR(`No payer matches the payer name "${params.payerName}"`);
    plans.push({ searchParams: [param('insurer', payerIds.map((id) => getPayerUrl(id)).join(','))] });
  }
  if (params.updatedBefore) {
    plans.push({ searchParams: [dateParam('_lastUpdated', 'le', params.updatedBefore, 'last updated date')] });
  }
  return plans;
}

// ---------------------------------------------------------------------------------------------------
// Merging the plans
// ---------------------------------------------------------------------------------------------------

export interface CompiledClaimFilters {
  // The search params (the sort first) every claim search with these filters starts from.
  searchParams: ClaimSearchParam[];
  // Each entry is one group's choice of param sets (see SearchAlternatives): at most one per resource
  // type a field may point at, however many conditions the group has.
  searchAlternatives: ClaimSearchParam[][][];
  // The Claim elements the in-memory checks read, beyond id and meta.
  elements: string[];
  // The checks over the claims' own elements, the line checks merged into one.
  claimMatchers: ClaimMatcher[];
  // The checks that read other resources, run after the claim checks (see CLAIM_LOOKUP_ORDER).
  lookups: LookupClaimFilter[];
}

export function mergeClaimFilterPlans(plans: ClaimFilterPlan[], sort?: string): CompiledClaimFilters {
  const compiled: CompiledClaimFilters = {
    searchParams: sort ? [param('_sort', sort)] : [],
    searchAlternatives: [],
    elements: [],
    claimMatchers: [],
    lookups: [],
  };
  const elements = new Set<string>();
  const lineMatchers: LineMatcher[] = [];
  const alternativesByGroup = new Map<string, Record<string, ClaimSearchParam[]>[]>();
  for (const { searchParams = [], searchAlternatives, inMemory } of plans) {
    compiled.searchParams.push(...searchParams);
    if (searchAlternatives) {
      const { group, byKey } = searchAlternatives;
      alternativesByGroup.set(group, [...(alternativesByGroup.get(group) ?? []), byKey]);
    }
    switch (inMemory?.kind) {
      case 'claim':
        inMemory.elements.forEach((element) => elements.add(element));
        compiled.claimMatchers.push(inMemory.matches);
        break;
      case 'line':
        lineMatchers.push(inMemory.matches);
        break;
      case 'lookup':
        inMemory.elements.forEach((element) => elements.add(element));
        compiled.lookups.push(inMemory);
        break;
    }
  }
  // A group's plans AND together within each key; a key some plan lacks matches nothing. With no key
  // left the group matches no claim, so it leaves no search (claimSearchBranches gives none).
  alternativesByGroup.forEach((groupPlans) => {
    const keys = Object.keys(groupPlans[0]).filter((key) => groupPlans.every((byKey) => key in byKey));
    const alternatives = keys.map((key) => groupPlans.flatMap((byKey) => byKey[key]));
    if (alternatives.length === 1) compiled.searchParams.push(...alternatives[0]);
    else compiled.searchAlternatives.push(alternatives);
  });
  if (lineMatchers.length) {
    elements.add('item');
    compiled.claimMatchers.push((claim) =>
      (claim.item ?? []).some((line) => lineMatchers.every((matches) => matches(line)))
    );
  }
  compiled.elements = [...elements];
  return compiled;
}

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
  const plans: ClaimFilterPlan[] = [];
  let conditions: ClaimFilterCondition[];
  if ('filters' in params) {
    conditions = params.filters;
  } else {
    conditions = legacyClaimSearchParamsToConditions(params);
    plans.push(...(await legacyOnlyFilterPlans(oystehr, params)));
  }
  // One at a time, so a refused condition stops the reads the later ones would make.
  for (const condition of conditions) plans.push(await compileClaimCondition(condition, oystehr));
  return mergeClaimFilterPlans(plans, sort);
}

// Whether the filters need the matches scanned rather than paged by the server.
export const hasInMemoryClaimFilters = (compiled: CompiledClaimFilters): boolean =>
  compiled.searchAlternatives.length > 0 || compiled.claimMatchers.length > 0 || compiled.lookups.length > 0;

export const claimMatchesCompiledFilters = (claim: Claim, compiled: CompiledClaimFilters): boolean =>
  compiled.claimMatchers.every((matches) => matches(claim));

// ---------------------------------------------------------------------------------------------------
// Applying the in-memory checks
// ---------------------------------------------------------------------------------------------------

/**
 * Applies the claim checks, then the lookup checks, cheapest first, to scanned claims (which must
 * carry `compiled.elements`), keeping their order. `incomplete` reports claims left unchecked because
 * a lookup hit its limit (see CLAIM_PAYMENT_FILTER_LIMIT).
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
  for (const name of CLAIM_LOOKUP_ORDER) {
    const filters = compiled.lookups.filter((filter) => filter.lookup === name);
    if (!kept.length || !filters.length) continue;
    const result = await runLookup(oystehr, name, filters as LookupClaimFilterOf<typeof name>[], kept);
    kept = result.claims;
    incomplete ||= result.incomplete;
  }
  return { claims: kept, incomplete };
}

async function runLookup<L extends ClaimLookupName, T extends Claim>(
  oystehr: Oystehr,
  name: L,
  filters: LookupClaimFilterOf<L>[],
  claims: T[]
): Promise<{ claims: T[]; incomplete: boolean }> {
  const lookup: ClaimLookup<L> = CLAIM_LOOKUPS[name];
  let checked = claims;
  let incomplete = false;
  if (lookup.limit !== undefined && claims.length > lookup.limit) {
    console.warn(
      `Claim ${name} filters hit the ${lookup.limit} claim limit; ${
        claims.length - lookup.limit
      } claim(s) left unchecked`
    );
    checked = claims.slice(0, lookup.limit);
    incomplete = true;
  }
  const needs = filters.flatMap((filter) => (filter.need === undefined ? [] : [filter.need]));
  const data = await lookup.read({ oystehr, claims: checked, needs });
  return { claims: checked.filter((claim) => filters.every((filter) => filter.matches(claim, data))), incomplete };
}

const REFERENCE_READ_CHUNK_SIZE = 100;
const REFERENCE_READ_CONCURRENCY = 4;

/**
 * For each reference ("Practitioner/abc"), how the resource it points at matches a typed name (see
 * referenceNameMatcher). A reference that can't be read matches none.
 */
export async function resolveReferenceNames(oystehr: Oystehr, references: string[]): Promise<Map<string, NameMatcher>> {
  const idsByType = new Map<string, Set<string>>();
  references.forEach((reference) => {
    const [type, id] = reference.split('/');
    if (!type || !id || reference.split('/').length !== 2) return;
    idsByType.set(type, (idsByType.get(type) ?? new Set()).add(id));
  });

  const chunks: { type: string; ids: string[] }[] = [];
  idsByType.forEach((ids, type) => {
    const list = [...ids];
    for (let start = 0; start < list.length; start += REFERENCE_READ_CHUNK_SIZE) {
      chunks.push({ type, ids: list.slice(start, start + REFERENCE_READ_CHUNK_SIZE) });
    }
  });
  const resources = (
    await mapWithConcurrency(chunks, REFERENCE_READ_CONCURRENCY, ({ type, ids }) =>
      getAllFhirSearchPages<FhirResource>(
        {
          resourceType: type as FhirResource['resourceType'],
          params: [
            { name: '_id', value: ids.join(',') },
            { name: '_elements', value: type === 'Practitioner' ? 'id,name' : 'id,name,alias' },
          ],
        },
        oystehr,
        ids.length
      )
    )
  ).flat();

  const matcherByReference = new Map(
    resources.map((resource) => [`${resource.resourceType}/${resource.id}`, referenceNameMatcher(resource)])
  );
  return new Map(references.map((reference) => [reference, matcherByReference.get(reference) ?? noNameMatches]));
}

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

// A coverage's subscriber (the responsible party): the words of their names.
interface CoverageSubscriber {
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
    for (let start = 0; start < list.length; start += REFERENCE_READ_CHUNK_SIZE) {
      chunks.push({ type, ids: list.slice(start, start + REFERENCE_READ_CHUNK_SIZE) });
    }
  });
  const people = (
    await mapWithConcurrency(chunks, REFERENCE_READ_CONCURRENCY, ({ type, ids }) =>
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
    if (nameWords) subscribers.set(coverage, { nameWords });
  });
  return subscribers;
}

// ---------------------------------------------------------------------------------------------------
// Searching
// ---------------------------------------------------------------------------------------------------

// The searches the search params take: one per combination of the search alternatives, each starting
// from the common search params. Usually just the one.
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
  // How far the page moved through the matches: the next page starts this far on. Usually the
  // claims' count, but a scanned page counts the scanned matches it was cut from, claims deleted
  // since the scan among them, so a page of deleted claims is passed rather than read as the end.
  consumed: number;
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
 * pages cut from the scan; otherwise each page is one server search. Stops at the last page, or at one
 * that moves no further (no matches left). A scanned page whose claims were all deleted since the
 * scan is empty but moves on, so the walk goes on past it. An empty page is yielded too: a capped
 * scan can find no matches among the claims it checked yet leave others unchecked, and its
 * `incomplete` must reach the caller.
 */
export async function* walkClaims({
  pageSize,
  ...options
}: Omit<ClaimSearchOptions, 'stableOrder'> & { pageSize: number }): AsyncGenerator<ClaimSearchPage> {
  const search = await openClaimSearch({ ...options, stableOrder: true });
  let offset = 0;
  for (;;) {
    const page = await search.page(offset, pageSize);
    yield page;
    if (page.consumed === 0) return;
    offset += page.consumed;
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
        const claimIds = matching.slice(offset, offset + count).map((claim) => claim.id);
        const page = await fetchClaimsPageByIds({ oystehr, claimIds });
        return { ...page, total: matching.length, incomplete, consumed: claimIds.length };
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
      const claims = entries
        .filter((entry) => entry.search?.mode !== 'include')
        .map((entry) => entry.resource)
        .filter(
          (resource): resource is FhirResourceReturnValue<Claim> => resource?.resourceType === 'Claim' && !!resource.id
        );
      return {
        claims,
        includedResources: entries.map((entry) => entry.resource).filter(Boolean) as Resource[],
        total: bundle.total ?? 0,
        incomplete: false,
        consumed: claims.length,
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

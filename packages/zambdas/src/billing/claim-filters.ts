import Oystehr, { FhirResourceReturnValue } from '@oystehr/sdk';
import { Claim, ClaimItem, Coverage, FhirResource, Resource } from 'fhir/r4b';
import { getCoveragePlanType } from 'utils/lib/fhir/billing';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { CODE_SYSTEM_CLAIM_TYPE, CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM } from 'utils/lib/helpers/rcm/constants';
import { CLAIM_SCAN_MATCH_LIMIT, CLAIM_TAG_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import { SearchBillingClaimsInputV2 } from 'utils/lib/types/data/billing/billing.schemas';
import {
  isClaimFilterDate,
  normalizeClaimCode,
  normalizeDiagnosisCode,
  normalizeNdc,
} from 'utils/lib/types/data/billing/claim-filter-values';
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
} from 'utils/lib/types/data/billing/claim-filters.schemas';
import { AR_STAGE, AR_STAGE_NONE, CLAIM_STATUS_TAG_SYSTEMS } from 'utils/lib/types/data/billing/claim-status';
import { CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM } from 'utils/lib/types/data/billing/non-insurance-org.types';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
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
  codesOf,
  COVERAGE_PLAN_TYPE_ELEMENTS,
  fetchClaimsPageByIds,
  fetchPrimaryCoverages,
  getClaimServiceDay,
  refuseOversizedClaimRead,
  scanClaimIds,
  searchClaimsBySearchText,
  sortScannedClaims,
  STATUS_FILTER_TAG_SYSTEMS,
  toServiceDay,
  unionClaimsNewestFirst,
} from './claim-search';
import {
  COVERAGE_SUBSCRIBER_ELEMENTS,
  CoverageSubscriber,
  resolveCoverageSubscribers,
  subscriberMatches,
} from './coverage-subscribers';
import { resolvePayerIssuerFilter } from './custom-insurance-org.helpers';
import {
  ClaimSearchParam,
  EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER,
  getClaimRenderingProvider,
  patientSearchParam,
  readClaimItemDrug,
  resolveLinkedPatientIds,
} from './shared';
import { fetchWriteOffsByClaimIds, sumWriteOffs } from './write-offs';

type ClaimMatcher = (claim: Claim) => boolean;
type LineMatcher = (line: ClaimItem) => boolean;

export interface ClaimFilterPlan {
  searchParams?: ClaimSearchParam[];
  searchAlternatives?: SearchAlternatives;
  inMemory?: InMemoryClaimFilter;
}

export interface SearchAlternatives {
  group: string;
  byKey: Record<string, ClaimSearchParam[]>;
}

export type InMemoryClaimFilter =
  | { kind: 'claim'; elements: string[]; matches: ClaimMatcher }
  | { kind: 'line'; matches: LineMatcher }
  | LookupClaimFilter;

export type ClaimNamedReferenceField = Extract<
  ClaimSelectionFilterField,
  'billingProvider' | 'renderingProvider' | 'facility'
>;
export type ClaimPaymentAmountField = Exclude<ClaimAmountFilterField, 'billed'>;
type PaymentAmounts = Record<ClaimPaymentAmountField, number | null>;
type PrimaryCoverageNeed = 'planType' | 'subscriber';

interface ClaimLookupTypes {
  referenceNames: { need: ClaimNamedReferenceField; data: Map<string, NameMatcher> };
  primaryCoverage: {
    need: PrimaryCoverageNeed;
    data: { coverageByClaim: Map<Claim, Coverage>; subscriberByCoverage: Map<Coverage, CoverageSubscriber> };
  };
  paymentAmounts: { need: never; data: Map<string, PaymentAmounts> };
}
type ClaimLookupName = keyof ClaimLookupTypes;

interface LookupClaimFilterOf<L extends ClaimLookupName> {
  kind: 'lookup';
  lookup: L;
  need?: ClaimLookupTypes[L]['need'];
  elements: string[];
  matches: (claim: Claim, data: ClaimLookupTypes[L]['data']) => boolean;
}
export type LookupClaimFilter = { [L in ClaimLookupName]: LookupClaimFilterOf<L> }[ClaimLookupName];

interface ClaimLookup<L extends ClaimLookupName> {
  limit?: number;
  read: (args: {
    oystehr: Oystehr;
    claims: Claim[];
    needs: ClaimLookupTypes[L]['need'][];
  }) => Promise<ClaimLookupTypes[L]['data']>;
}

export const CLAIM_PAYMENT_FILTER_LIMIT = 2000;
const PAYMENT_FILTER_CHUNK_SIZE = 200;
const PAYMENT_FILTER_CONCURRENCY = 2;

const PRIMARY_COVERAGE_ELEMENTS: Record<PrimaryCoverageNeed, string[]> = {
  planType: COVERAGE_PLAN_TYPE_ELEMENTS,
  subscriber: COVERAGE_SUBSCRIBER_ELEMENTS,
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

const CLAIM_LOOKUP_ORDER: ClaimLookupName[] = ['referenceNames', 'primaryCoverage', 'paymentAmounts'];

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

const toCents = (amount: number): number => Math.round(amount * 100);
const compareAmount = (actual: number, op: ClaimComparisonFilterOp, expected: number): boolean =>
  compareNumber(toCents(actual), op, toCents(expected));
const compareQuantity = (actual: number, op: ClaimComparisonFilterOp, expected: number): boolean =>
  compareNumber(Math.round(actual * 1000), op, Math.round(expected * 1000));

const trimCode = (code: string): string => code.trim();
const referenceId = (reference: string | undefined): string | undefined =>
  reference ? reference.slice(reference.lastIndexOf('/') + 1) : undefined;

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

const conditionIds = (condition: ClaimSelectionCondition): string[] => {
  const typed = condition.values.find((value) => !value.id);
  if (typed) {
    throw INVALID_INPUT_ERROR(
      `${FIELD_LABELS[condition.field]} must be chosen from the list, not typed ("${typed.label}")`
    );
  }
  return [...new Set(condition.values.map((value) => referenceId(value.id) as string))];
};

const namedReferenceOf: Record<ClaimNamedReferenceField, (claim: Claim) => string | undefined> = {
  billingProvider: (claim) => claim.provider?.reference,
  renderingProvider: (claim) => getClaimRenderingProvider(claim)?.reference,
  facility: (claim) => claim.facility?.reference,
};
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

const IMPOSSIBLE_TAG_CODE = 'ottehr-no-claim-matches';

const param = (name: string, value: string): ClaimSearchParam => ({ name, value });

const escapeTagCode = (code: string): string => code.replace(/[,$|]/g, (char) => `\\${char}`);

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
    return wantsNone ? otherStages.map(notStage) : tagParams([system], 'anyOf', stages);
  }
  const params = stages.map(notStage);
  if (wantsNone) {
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

const tagFilter =
  (systems: string[]) =>
  (condition: ClaimSelectionCondition): ClaimFilterPlan => ({
    searchParams: tagParams(systems, condition.op, conditionCodes(condition, trimCode)),
  });

const escapeSearchValue = (value: string): string => value.replace(/[\\,$|]/g, (char) => `\\${char}`);

const conditionNames = (condition: ClaimSelectionCondition): string[] => [
  ...new Set(condition.values.map((value) => value.label.trim()).filter(Boolean)),
];

type NameMatcher = (typed: string) => boolean;

const nameWords = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);

const personNameMatcher =
  (parts: string[]): NameMatcher =>
  (typed) => {
    const stored = parts.flatMap(nameWords);
    const words = nameWords(typed);
    return words.length > 0 && words.every((word) => stored.some((part) => part.startsWith(word)));
  };

const wholeNameMatcher =
  (names: string[]): NameMatcher =>
  (typed) => {
    const wanted = typed.trim().toLowerCase();
    return !!wanted && names.some((name) => name.toLowerCase().startsWith(wanted));
  };

const noNameMatches: NameMatcher = () => false;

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

type ConditionCompiler<C> = (condition: C, oystehr: Oystehr) => ClaimFilterPlan | Promise<ClaimFilterPlan>;

const payerFilter: ConditionCompiler<ClaimSelectionCondition> = async (condition, oystehr) => {
  const issuers = [
    ...new Set(await Promise.all(conditionIds(condition).map((id) => resolvePayerIssuerFilter(oystehr, id)))),
  ];
  if (condition.op === 'anyOf') return { searchParams: [param('insurer', issuers.join(','))] };
  return {
    inMemory: {
      kind: 'claim',
      elements: ['insurer'],
      matches: (claim) => !issuers.includes(claim.insurer?.reference ?? ''),
    },
  };
};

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

function orderingProviderMatcher(line: ClaimItem): NameMatcher {
  const display = line.extension?.find((ext) => ext.url === EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER)?.valueReference
    ?.display;
  return display ? personNameMatcher(nameWords(display)) : noNameMatches;
}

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
  (normalize: (code: string) => string = normalizeClaimCode) =>
  (condition: ClaimSelectionCondition): string[] =>
    conditionCodes(condition, normalize);

const SELECTION_FILTERS: Record<ClaimSelectionFilterField, ConditionCompiler<ClaimSelectionCondition>> = {
  tag: tagFilter([CLAIM_TAG_SYSTEM]),
  status: tagFilter(STATUS_FILTER_TAG_SYSTEMS),
  claimType: tagFilter([CODE_SYSTEM_CLAIM_TYPE]),
  service: tagFilter([CODE_SYSTEM_SERVICE_CATEGORY_TAG_SYSTEM]),
  nonInsuranceOrg: (condition) => ({
    searchParams: tagParams([CLAIM_NON_INSURANCE_PAYER_TAG_SYSTEM], condition.op, conditionIds(condition)),
  }),
  arStage: (condition) => ({ searchParams: arStageParams(condition.op, conditionCodes(condition, trimCode)) }),
  payer: payerFilter,
  patient: patientFilter,
  billingProvider: namedReferenceFilter,
  renderingProvider: namedReferenceFilter,
  facility: namedReferenceFilter,
  insuranceType: insuranceTypeFilter,
  responsibleParty: responsiblePartyFilter,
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

const paymentAmountFilter = (condition: ClaimComparisonCondition): ClaimFilterPlan => {
  const field = condition.field as ClaimPaymentAmountField;
  return {
    inMemory: {
      kind: 'lookup',
      lookup: 'paymentAmounts',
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

function dateParam(name: string, prefix: string, value: string | undefined, label: string): ClaimSearchParam {
  if (!value || !isClaimFilterDate(value)) {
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
  serviceDate: ({ op, date, from, to }) => {
    const elements = [...CLAIM_SERVICE_DATE_ELEMENTS];
    if (op === 'between') {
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

export async function compileClaimCondition(
  condition: ClaimFilterCondition,
  oystehr: Oystehr
): Promise<ClaimFilterPlan> {
  if (isClaimSelectionCondition(condition)) {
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

export interface CompiledClaimFilters {
  searchParams: ClaimSearchParam[];
  searchAlternatives: ClaimSearchParam[][][];
  elements: string[];
  claimMatchers: ClaimMatcher[];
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
  params: Pick<SearchBillingClaimsInputV2, 'filters'>;
  sort?: string;
}): Promise<CompiledClaimFilters> {
  const plans: ClaimFilterPlan[] = [];
  for (const condition of params.filters) plans.push(await compileClaimCondition(condition, oystehr));
  return mergeClaimFilterPlans(plans, sort);
}

export const hasInMemoryClaimFilters = (compiled: CompiledClaimFilters): boolean =>
  compiled.searchAlternatives.length > 0 || compiled.claimMatchers.length > 0 || compiled.lookups.length > 0;

export const claimMatchesCompiledFilters = (claim: Claim, compiled: CompiledClaimFilters): boolean =>
  compiled.claimMatchers.every((matches) => matches(claim));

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
          patientResponsibility: payments.patientResp,
          claimBalance: payments.balance,
        },
      ];
    })
  );
}

export const claimSearchBranches = (compiled: CompiledClaimFilters): ClaimSearchParam[][] =>
  compiled.searchAlternatives.reduce<ClaimSearchParam[][]>(
    (branches, alternatives) => branches.flatMap((branch) => alternatives.map((params) => [...branch, ...params])),
    [compiled.searchParams]
  );

const SEARCH_BRANCH_CONCURRENCY = 2;

export type ClaimSearchInput = Pick<SearchBillingClaimsInputV2, 'filters' | 'searchText' | 'sort'>;

interface ClaimSearchOptions {
  oystehr: Oystehr;
  params: ClaimSearchInput;
  stableOrder?: boolean;
}

const compileClaimSearch = ({ oystehr, params, stableOrder }: ClaimSearchOptions): Promise<CompiledClaimFilters> =>
  compileClaimFilters({
    oystehr,
    params,
    ...(stableOrder && { sort: params.searchText ? undefined : '_id' }),
  });

export async function scanClaimsByFilters({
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
  claims: FhirResourceReturnValue<Claim>[];
  includedResources: Resource[];
  total: number;
  incomplete: boolean;
  consumed: number;
}

interface ClaimSearch {
  page: (offset: number, count: number) => Promise<ClaimSearchPage>;
}

export async function searchClaimsByFilters({
  offset,
  count,
  ...options
}: Omit<ClaimSearchOptions, 'stableOrder'> & { offset: number; count: number }): Promise<ClaimSearchPage> {
  const search = await openClaimSearch(options);
  return refuseOversizedClaimRead(() => search.page(offset, count));
}

export async function* walkClaimsByFilters({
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

async function openClaimSearch(options: ClaimSearchOptions): Promise<ClaimSearch> {
  const { oystehr, params } = options;
  const compiled = await compileClaimSearch(options);

  if (params.searchText || hasInMemoryClaimFilters(compiled) || params.sort) {
    let scan: Promise<ScannedClaims> | undefined;
    const scanSorted = async (): Promise<ScannedClaims> => {
      const matched = await scanCompiledClaims({
        oystehr,
        params,
        compiled,
        withServiceDate: params.sort?.field === 'serviceDate',
        withTotal: params.sort?.field === 'billed',
      });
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

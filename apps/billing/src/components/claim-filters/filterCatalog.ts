import {
  CLAIM_SINGLE_VALUED_FILTER_FIELDS,
  ClaimComparisonFilterOp,
  ClaimDateFilterOp,
  ClaimFilterCondition,
  ClaimSelectionFilterOp,
} from 'utils/lib/types/data/billing/claim-filters.schemas';

// The claims list / work queue filter catalog: every filter the "Add filter" picker offers, in picker
// order, plus the condition vocabularies each kind of filter shares. What each field accepts is set by
// the claim search (see claim-filters.schemas.ts).

// The claim search also takes place of service, which isn't offered as a filter here.
export type FilterField = Exclude<ClaimFilterCondition['field'], 'placeOfService'>;

export type FilterKind = 'selection' | 'amount' | 'quantity' | 'date';

export type FilterGroup = 'claim' | 'serviceLine' | 'balances';

export const FILTER_GROUP_LABELS: Record<FilterGroup, string> = {
  claim: 'Claim',
  serviceLine: 'Service Line',
  balances: 'Balances',
};

const SELECTION_OPS: { value: ClaimSelectionFilterOp; label: string }[] = [
  { value: 'anyOf', label: 'includes any of' },
  { value: 'allOf', label: 'includes all of' },
  { value: 'noneOf', label: 'does not include' },
];

const SINGLE_VALUED_FIELDS: ReadonlySet<string> = new Set(CLAIM_SINGLE_VALUED_FILTER_FIELDS);

// A claim has at most one value for some fields, so "includes all of" isn't offered for them.
export const selectionOpsFor = (field: FilterField): { value: ClaimSelectionFilterOp; label: string }[] =>
  SINGLE_VALUED_FIELDS.has(field) ? SELECTION_OPS.filter((op) => op.value !== 'allOf') : SELECTION_OPS;

export const selectionOpLabel = (op: ClaimSelectionFilterOp): string =>
  SELECTION_OPS.find((candidate) => candidate.value === op)?.label ?? '';

// `spoken` reads the symbol out for screen readers, tooltips and the sentence under the input.
export const COMPARISON_OPS: { value: ClaimComparisonFilterOp; label: string; spoken: string }[] = [
  { value: 'eq', label: '=', spoken: 'is equal to' },
  { value: 'ne', label: '≠', spoken: 'is not equal to' },
  { value: 'lt', label: '<', spoken: 'is less than' },
  { value: 'lte', label: '≤', spoken: 'is at most' },
  { value: 'gt', label: '>', spoken: 'is more than' },
  { value: 'gte', label: '≥', spoken: 'is at least' },
];

export const DATE_OPS: { value: ClaimDateFilterOp; label: string }[] = [
  { value: 'on', label: 'on' },
  { value: 'before', label: 'before' },
  { value: 'after', label: 'after' },
  { value: 'between', label: 'between' },
];

interface FilterDefBase {
  field: FilterField;
  label: string;
  group: FilterGroup;
}

export interface SelectionFilterDef extends FilterDefBase {
  kind: 'selection';
  // Where the suggestions come from: a fixed list, a list loaded whole, a search by what's typed, or
  // none (typed in only).
  suggestions: 'fixed' | 'loaded' | 'searched' | 'none';
  // Entries that aren't among the suggestions can be typed in.
  freeTyped?: boolean;
  // The entries are codes: upper-cased, and a pasted list adds them all at once.
  codes?: boolean;
  // What one entry is called, for placeholders: "Type a code, press Enter".
  noun: string;
}

export interface ValueFilterDef extends FilterDefBase {
  kind: 'amount' | 'quantity' | 'date';
}

export type FilterDef = SelectionFilterDef | ValueFilterDef;

type SelectionOptions = Omit<SelectionFilterDef, 'field' | 'label' | 'group' | 'kind'>;

const selection = (
  group: FilterGroup,
  field: FilterField,
  label: string,
  options: SelectionOptions
): SelectionFilterDef => ({ field, label, group, kind: 'selection', ...options });

// In picker order.
export const FILTER_CATALOG: FilterDef[] = [
  selection('claim', 'payer', 'Payer', { suggestions: 'searched', noun: 'payer' }),
  selection('claim', 'tag', 'Tags', { suggestions: 'loaded', freeTyped: true, noun: 'tag' }),
  selection('claim', 'arStage', 'AR Stage', { suggestions: 'fixed', noun: 'AR stage' }),
  selection('claim', 'status', 'Status', { suggestions: 'fixed', noun: 'status' }),
  selection('claim', 'claimType', 'Claim Type', { suggestions: 'fixed', noun: 'claim type' }),
  selection('claim', 'insuranceType', 'Insurance Type', { suggestions: 'fixed', noun: 'insurance type' }),
  selection('claim', 'service', 'Service', { suggestions: 'loaded', noun: 'service' }),
  { field: 'serviceDate', label: 'Service Date', group: 'claim', kind: 'date' },
  selection('claim', 'patient', 'Patient', { suggestions: 'searched', noun: 'patient' }),
  selection('claim', 'nonInsuranceOrg', 'Non-insurance Organization', {
    suggestions: 'searched',
    noun: 'organization',
  }),
  selection('claim', 'renderingProvider', 'Rendering Provider', {
    suggestions: 'searched',
    freeTyped: true,
    noun: 'provider',
  }),
  selection('claim', 'billingProvider', 'Billing Provider', {
    suggestions: 'searched',
    freeTyped: true,
    noun: 'provider',
  }),
  selection('claim', 'facility', 'Facility', { suggestions: 'searched', freeTyped: true, noun: 'facility' }),
  selection('claim', 'responsibleParty', 'Responsible Party', { suggestions: 'none', freeTyped: true, noun: 'name' }),
  { field: 'createdDate', label: 'Claim Creation Date', group: 'claim', kind: 'date' },

  selection('serviceLine', 'cptCode', 'CPT/HCPCS Code', {
    suggestions: 'searched',
    freeTyped: true,
    codes: true,
    noun: 'code',
  }),
  selection('serviceLine', 'diagnosisCode', 'Diagnosis Code', {
    suggestions: 'searched',
    freeTyped: true,
    codes: true,
    noun: 'code',
  }),
  selection('serviceLine', 'modifier', 'Modifier', {
    suggestions: 'fixed',
    freeTyped: true,
    codes: true,
    noun: 'modifier',
  }),
  selection('serviceLine', 'orderingProvider', 'Ordering Provider', {
    suggestions: 'none',
    freeTyped: true,
    noun: 'name',
  }),
  selection('serviceLine', 'ndcCode', 'NDC Code', { suggestions: 'none', freeTyped: true, codes: true, noun: 'code' }),
  { field: 'drugQuantity', label: 'Drug Quantity', group: 'serviceLine', kind: 'quantity' },

  { field: 'billed', label: 'Billed', group: 'balances', kind: 'amount' },
  { field: 'allowed', label: 'Allowed', group: 'balances', kind: 'amount' },
  { field: 'insurancePaid', label: 'Paid by Insurance', group: 'balances', kind: 'amount' },
  { field: 'patientPaid', label: 'Paid by Patient', group: 'balances', kind: 'amount' },
  { field: 'patientResponsibility', label: 'Patient Responsibility', group: 'balances', kind: 'amount' },
  { field: 'claimBalance', label: 'Claim Balance', group: 'balances', kind: 'amount' },
];

export const FILTER_DEFS = Object.fromEntries(FILTER_CATALOG.map((def) => [def.field, def])) as Record<
  FilterField,
  FilterDef
>;

export const isFilterField = (field: ClaimFilterCondition['field']): field is FilterField => field in FILTER_DEFS;

// Always on a fresh list, in this order; removable like any other.
export const DEFAULT_FILTER_FIELDS: FilterField[] = ['arStage', 'status', 'service', 'serviceDate', 'payer'];

// The claims list / work queue filter catalog: every filter the "Add filter" picker offers, in picker
// order, plus the condition vocabularies each kind of filter shares.
//
// DESIGN PROTOTYPE — nothing here is wired to the claim search yet.

export type FilterKind = 'selection' | 'amount' | 'quantity' | 'date';

export type FilterGroup = 'claim' | 'serviceLine' | 'balances';

export const FILTER_GROUPS: { id: FilterGroup; label: string }[] = [
  { id: 'claim', label: 'Claim' },
  { id: 'serviceLine', label: 'Service Line' },
  { id: 'balances', label: 'Balances' },
];

export const FILTER_GROUP_LABELS: Record<FilterGroup, string> = {
  claim: 'Claim',
  serviceLine: 'Service Line',
  balances: 'Balances',
};

export type SelectionCondition = 'anyOf' | 'allOf' | 'noneOf';
export type NumberCondition = 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte';
export type DateCondition = 'on' | 'before' | 'after' | 'between';

export const SELECTION_CONDITIONS: { value: SelectionCondition; label: string }[] = [
  { value: 'anyOf', label: 'includes any of' },
  { value: 'allOf', label: 'includes all of' },
  { value: 'noneOf', label: 'does not include' },
];

// `spoken` reads the symbol out for screen readers, tooltips and the sentence under the input.
export const NUMBER_CONDITIONS: { value: NumberCondition; label: string; spoken: string }[] = [
  { value: 'eq', label: '=', spoken: 'is equal to' },
  { value: 'ne', label: '≠', spoken: 'is not equal to' },
  { value: 'lt', label: '<', spoken: 'is less than' },
  { value: 'lte', label: '≤', spoken: 'is at most' },
  { value: 'gt', label: '>', spoken: 'is more than' },
  { value: 'gte', label: '≥', spoken: 'is at least' },
];

export const DATE_CONDITIONS: { value: DateCondition; label: string }[] = [
  { value: 'on', label: 'on' },
  { value: 'before', label: 'before' },
  { value: 'after', label: 'after' },
  { value: 'between', label: 'between' },
];

export const FILTER_IDS = [
  'payer',
  'tags',
  'arStage',
  'status',
  'claimType',
  'insuranceType',
  'service',
  'serviceDate',
  'patient',
  'nonInsuranceOrg',
  'renderingProvider',
  'billingProvider',
  'facility',
  'responsibleParty',
  'createdDate',
  'cptCode',
  'diagnosisCode',
  'modifier',
  'orderingProvider',
  'ndcCode',
  'drugQuantity',
  'billed',
  'allowed',
  'insurancePaid',
  'patientPaid',
  'patientResp',
  'claimBalance',
] as const;

export type FilterId = (typeof FILTER_IDS)[number];

export interface FilterDef {
  id: FilterId;
  label: string;
  group: FilterGroup;
  kind: FilterKind;
  // Selection filters only, below.
  // Where the suggestions come from: a fixed list, a list the app loads, or none (typed in only).
  suggestions?: 'fixed' | 'loaded' | 'none';
  // Entries that aren't among the suggestions can be typed in.
  freeTyped?: boolean;
  // The entries are codes: upper-cased, and a pasted list adds them all at once.
  codes?: boolean;
  // What one entry is called, for placeholders: "Search payers", "Type a code".
  noun?: string;
}

// Picker order, as numbered in the spec.
export const FILTER_CATALOG: FilterDef[] = [
  // Claim
  {
    id: 'payer',
    label: 'Payer',
    group: 'claim',
    kind: 'selection',
    suggestions: 'loaded',
    freeTyped: true,
    noun: 'payer',
  },
  { id: 'tags', label: 'Tags', group: 'claim', kind: 'selection', suggestions: 'loaded', freeTyped: true, noun: 'tag' },
  { id: 'arStage', label: 'AR Stage', group: 'claim', kind: 'selection', suggestions: 'fixed', noun: 'AR stage' },
  { id: 'status', label: 'Status', group: 'claim', kind: 'selection', suggestions: 'fixed', noun: 'status' },
  { id: 'claimType', label: 'Claim Type', group: 'claim', kind: 'selection', suggestions: 'fixed', noun: 'claim type' },
  {
    id: 'insuranceType',
    label: 'Insurance Type',
    group: 'claim',
    kind: 'selection',
    suggestions: 'fixed',
    noun: 'insurance type',
  },
  { id: 'service', label: 'Service', group: 'claim', kind: 'selection', suggestions: 'loaded', noun: 'service' },
  { id: 'serviceDate', label: 'Service Date', group: 'claim', kind: 'date' },
  {
    id: 'patient',
    label: 'Patient',
    group: 'claim',
    kind: 'selection',
    suggestions: 'loaded',
    freeTyped: true,
    noun: 'patient',
  },
  {
    id: 'nonInsuranceOrg',
    label: 'Non-insurance Organization',
    group: 'claim',
    kind: 'selection',
    suggestions: 'loaded',
    freeTyped: true,
    noun: 'organization',
  },
  {
    id: 'renderingProvider',
    label: 'Rendering Provider',
    group: 'claim',
    kind: 'selection',
    suggestions: 'loaded',
    freeTyped: true,
    noun: 'provider',
  },
  {
    id: 'billingProvider',
    label: 'Billing Provider',
    group: 'claim',
    kind: 'selection',
    suggestions: 'loaded',
    freeTyped: true,
    noun: 'provider',
  },
  {
    id: 'facility',
    label: 'Facility',
    group: 'claim',
    kind: 'selection',
    suggestions: 'loaded',
    freeTyped: true,
    noun: 'facility',
  },
  {
    id: 'responsibleParty',
    label: 'Responsible Party',
    group: 'claim',
    kind: 'selection',
    suggestions: 'none',
    freeTyped: true,
    noun: 'name',
  },
  { id: 'createdDate', label: 'Claim Creation Date', group: 'claim', kind: 'date' },

  // Service Line
  {
    id: 'cptCode',
    label: 'CPT/HCPCS Code',
    group: 'serviceLine',
    kind: 'selection',
    suggestions: 'none',
    freeTyped: true,
    codes: true,
    noun: 'code',
  },
  {
    id: 'diagnosisCode',
    label: 'Diagnosis Code',
    group: 'serviceLine',
    kind: 'selection',
    suggestions: 'none',
    freeTyped: true,
    codes: true,
    noun: 'code',
  },
  {
    id: 'modifier',
    label: 'Modifier',
    group: 'serviceLine',
    kind: 'selection',
    suggestions: 'fixed',
    freeTyped: true,
    codes: true,
    noun: 'modifier',
  },
  {
    id: 'orderingProvider',
    label: 'Ordering Provider',
    group: 'serviceLine',
    kind: 'selection',
    suggestions: 'none',
    freeTyped: true,
    noun: 'name',
  },
  {
    id: 'ndcCode',
    label: 'NDC Code',
    group: 'serviceLine',
    kind: 'selection',
    suggestions: 'none',
    freeTyped: true,
    codes: true,
    noun: 'code',
  },
  { id: 'drugQuantity', label: 'Drug Quantity', group: 'serviceLine', kind: 'quantity' },

  // Balances
  { id: 'billed', label: 'Billed', group: 'balances', kind: 'amount' },
  { id: 'allowed', label: 'Allowed', group: 'balances', kind: 'amount' },
  { id: 'insurancePaid', label: 'Paid by Insurance', group: 'balances', kind: 'amount' },
  { id: 'patientPaid', label: 'Paid by Patient', group: 'balances', kind: 'amount' },
  { id: 'patientResp', label: 'Patient Responsibility', group: 'balances', kind: 'amount' },
  { id: 'claimBalance', label: 'Claim Balance', group: 'balances', kind: 'amount' },
];

export const FILTER_DEFS: Record<FilterId, FilterDef> = Object.fromEntries(
  FILTER_CATALOG.map((def) => [def.id, def])
) as Record<FilterId, FilterDef>;

// Always on a fresh list, in this order; removable like any other.
export const DEFAULT_FILTER_IDS: FilterId[] = ['arStage', 'status', 'service', 'serviceDate', 'payer'];

export const COMMON_MODIFIERS = [
  '24',
  '25',
  '26',
  '50',
  '59',
  '76',
  '77',
  '91',
  '95',
  'GT',
  'LT',
  'RT',
  'TC',
  'XE',
  'XS',
];

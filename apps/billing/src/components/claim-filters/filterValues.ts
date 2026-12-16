import { DateTime } from 'luxon';
import {
  CLAIM_COMPARISON_FILTER_FIELDS,
  CLAIM_DATE_FILTER_FIELDS,
  CLAIM_SELECTION_FILTER_FIELDS,
  ClaimComparisonCondition,
  ClaimComparisonFilterOp,
  ClaimDateCondition,
  ClaimDateFilterOp,
  ClaimFilterCondition,
  ClaimFilterConditionSchema,
  ClaimFilterValue,
  ClaimSelectionCondition,
  ClaimSelectionFilterOp,
  isClaimComparisonCondition,
  isClaimSelectionCondition,
} from 'utils/lib/types/data/billing/claim-filters.schemas';
import { formatCurrency } from 'utils/lib/utils/convert';
import { DISPLAY_DATE_FORMAT } from 'utils/lib/utils/dateUtils';
import { z } from 'zod';
import {
  COMPARISON_OPS,
  DATE_OPS,
  DEFAULT_FILTER_FIELDS,
  FILTER_DEFS,
  FilterDef,
  FilterField,
  isFilterField,
  selectionOpLabel,
} from './filterCatalog';
import { filterValueLabel } from './filterOptions';

// What a filter is set to while it's on the bar: a ClaimFilterCondition that may still be unfilled. One
// shape per kind of filter; amount and quantity share the number shape.
export interface SelectionFilterValue {
  kind: 'selection';
  op: ClaimSelectionFilterOp;
  values: ClaimFilterValue[];
}

export interface NumberFilterValue {
  kind: 'number';
  op: ClaimComparisonFilterOp;
  // null until a number is entered.
  amount: number | null;
}

export interface DateFilterValue {
  kind: 'date';
  op: ClaimDateFilterOp;
  // ISO dates, '' while unset. `from` is the one date of on / before / after; `to` only with between.
  from: string;
  to: string;
}

export type FilterValue = SelectionFilterValue | NumberFilterValue | DateFilterValue;

// One chip on the filter bar. The same filter can be on the bar more than once (Billed ≥ $100 and
// Billed < $500), so chips are told apart by key rather than by field.
export interface ActiveFilter {
  key: string;
  field: FilterField;
  value: FilterValue;
}

export function emptyFilterValue(def: FilterDef): FilterValue {
  if (def.kind === 'selection') return { kind: 'selection', op: 'anyOf', values: [] };
  if (def.kind === 'date') return { kind: 'date', op: 'on', from: '', to: '' };
  return { kind: 'number', op: def.kind === 'amount' ? 'gte' : 'eq', amount: null };
}

// Back to "All", keeping the chosen condition.
export function clearedFilterValue(value: FilterValue): FilterValue {
  if (value.kind === 'selection') return { ...value, values: [] };
  if (value.kind === 'date') return { ...value, from: '', to: '' };
  return { ...value, amount: null };
}

// A filter with nothing chosen shows as "All" and doesn't narrow the list. A "between" may have one
// end only.
export function isFilterSet(value: FilterValue): boolean {
  if (value.kind === 'selection') return value.values.length > 0;
  if (value.kind === 'number') return value.amount !== null;
  return Boolean(value.from || (value.op === 'between' && value.to));
}

// Whether the editor can apply what it holds: only a range that ends before it starts can't be.
export function isFilterApplicable(value: FilterValue): boolean {
  if (value.kind !== 'date' || value.op !== 'between') return true;
  return !value.from || !value.to || value.from <= value.to;
}

let nextKey = 0;

export const newActiveFilter = (
  field: FilterField,
  value: FilterValue = emptyFilterValue(FILTER_DEFS[field])
): ActiveFilter => ({ key: `filter-${++nextKey}`, field, value });

// ---------------------------------------------------------------------------------------------------
// The bar and the claim search's conditions
// ---------------------------------------------------------------------------------------------------

function toCondition({ field, value }: ActiveFilter): ClaimFilterCondition | null {
  if (!isFilterSet(value)) return null;
  if (value.kind === 'selection') {
    return { field: field as ClaimSelectionCondition['field'], op: value.op, values: value.values };
  }
  if (value.kind === 'number') {
    return { field: field as ClaimComparisonCondition['field'], op: value.op, value: value.amount ?? 0 };
  }
  const dateField = field as ClaimDateCondition['field'];
  if (value.op !== 'between') return { field: dateField, op: value.op, date: value.from };
  return {
    field: dateField,
    op: 'between',
    ...(value.from ? { from: value.from } : {}),
    ...(value.to ? { to: value.to } : {}),
  };
}

function conditionValue(condition: ClaimFilterCondition): FilterValue {
  if (isClaimSelectionCondition(condition)) {
    return { kind: 'selection', op: condition.op, values: condition.values };
  }
  if (isClaimComparisonCondition(condition)) {
    return { kind: 'number', op: condition.op, amount: condition.value };
  }
  return {
    kind: 'date',
    op: condition.op,
    from: (condition.op === 'between' ? condition.from : condition.date) ?? '',
    to: (condition.op === 'between' && condition.to) || '',
  };
}

// Nothing for a condition on a field that isn't offered as a filter.
const fromCondition = (condition: ClaimFilterCondition): ActiveFilter[] =>
  isFilterField(condition.field) ? [newActiveFilter(condition.field, conditionValue(condition))] : [];

export const filterConditions = (filters: ActiveFilter[]): ClaimFilterCondition[] =>
  filters.map(toCondition).filter((condition): condition is ClaimFilterCondition => condition !== null);

// The bar for a view kept as conditions only: the default filters in their places, set where the view
// sets them, then the view's other conditions.
export function filterBarFromConditions(conditions: ClaimFilterCondition[]): ActiveFilter[] {
  const defaults = DEFAULT_FILTER_FIELDS.flatMap((field) => {
    const set = conditions.filter((condition) => condition.field === field).flatMap(fromCondition);
    return set.length ? set : [newActiveFilter(field)];
  });
  const others = conditions
    .filter(({ field }) => !DEFAULT_FILTER_FIELDS.some((defaultField) => defaultField === field))
    .flatMap(fromCondition);
  return [...defaults, ...others];
}

// The bar as kept for the session: every chip, the unset ones included, so it comes back as it was.
export const StoredFilterBarSchema = z.array(
  z.object({
    field: z.enum([...CLAIM_SELECTION_FILTER_FIELDS, ...CLAIM_COMPARISON_FILTER_FIELDS, ...CLAIM_DATE_FILTER_FIELDS]),
    condition: ClaimFilterConditionSchema.nullable(),
  })
);
export type StoredFilterBar = z.output<typeof StoredFilterBarSchema>;

export const toStoredFilterBar = (filters: ActiveFilter[]): StoredFilterBar =>
  filters.map((filter) => ({ field: filter.field, condition: toCondition(filter) }));

export const fromStoredFilterBar = (stored: StoredFilterBar): ActiveFilter[] =>
  stored.flatMap(({ field, condition }) => {
    if (condition) return fromCondition(condition);
    return isFilterField(field) ? [newActiveFilter(field)] : [];
  });

// ---------------------------------------------------------------------------------------------------
// What a chip says
// ---------------------------------------------------------------------------------------------------

const formatDate = (iso: string): string => {
  const date = DateTime.fromISO(iso);
  return date.isValid ? date.toFormat(DISPLAY_DATE_FORMAT) : iso;
};

// "$100" rather than "$100.00": the chip is a summary, and whole dollars are the common case.
export const formatAmount = (amount: number): string =>
  Number.isInteger(amount) ? formatCurrency(amount).replace(/\.00$/, '') : formatCurrency(amount);

export const formatQuantity = (amount: number): string => amount.toLocaleString('en-US', { maximumFractionDigits: 3 });

// How many chosen entries a chip spells out before it counts the rest ("Aetna, Cigna +3").
const CHIP_VALUE_LIMIT = 2;

export interface FilterSummary {
  // "includes any of", "≥", "between"
  condition: string;
  // The chosen values as the chip shows them, shortened when there are many.
  operand: string;
  // The same without shortening, for the chip's tooltip.
  fullOperand: string;
  // The filter leaves claims out rather than keeping them.
  excludes: boolean;
}

function summarizeDate({ op, from, to }: DateFilterValue): { condition: string; operand: string } {
  if (op !== 'between') {
    return { condition: DATE_OPS.find((candidate) => candidate.value === op)?.label ?? '', operand: formatDate(from) };
  }
  // Both ends count, so a range with one end only is "on or after" / "on or before" it.
  if (!to) return { condition: 'on or after', operand: formatDate(from) };
  if (!from) return { condition: 'on or before', operand: formatDate(to) };
  return { condition: 'between', operand: `${formatDate(from)} – ${formatDate(to)}` };
}

// The words of a set filter's expression: "Tags includes any of urgent, on-hold", "Allowed ≥ $100".
// Null when the filter isn't set.
export function summarizeFilter(def: FilterDef, value: FilterValue): FilterSummary | null {
  if (!isFilterSet(value)) return null;

  if (value.kind === 'selection') {
    const labels = value.values.map((entry) => filterValueLabel(def.field, entry));
    const shown = labels.slice(0, CHIP_VALUE_LIMIT).join(', ');
    const rest = labels.length - CHIP_VALUE_LIMIT;
    return {
      condition: selectionOpLabel(value.op),
      operand: rest > 0 ? `${shown} +${rest}` : shown,
      fullOperand: labels.join(', '),
      excludes: value.op === 'noneOf',
    };
  }

  if (value.kind === 'number') {
    const amount = value.amount ?? 0;
    const operand = def.kind === 'amount' ? formatAmount(amount) : formatQuantity(amount);
    const condition = COMPARISON_OPS.find((candidate) => candidate.value === value.op)?.label ?? '';
    return { condition, operand, fullOperand: operand, excludes: false };
  }

  const { condition, operand } = summarizeDate(value);
  return { condition, operand, fullOperand: operand, excludes: false };
}

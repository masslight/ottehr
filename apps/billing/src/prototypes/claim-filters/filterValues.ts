import { DateTime } from 'luxon';
import { formatCurrency } from 'utils/lib/utils/convert';
import { DISPLAY_DATE_FORMAT } from 'utils/lib/utils/dateUtils';
import {
  DATE_CONDITIONS,
  DateCondition,
  DEFAULT_FILTER_IDS,
  FILTER_DEFS,
  FilterDef,
  FilterId,
  NUMBER_CONDITIONS,
  NumberCondition,
  SELECTION_CONDITIONS,
  SelectionCondition,
} from './filterCatalog';

// What a filter is set to. One shape per kind of filter; amount and quantity share the number shape.
export interface SelectionFilterValue {
  kind: 'selection';
  condition: SelectionCondition;
  values: string[];
}

export interface NumberFilterValue {
  kind: 'number';
  condition: NumberCondition;
  // null until a number is entered.
  amount: number | null;
}

export interface DateFilterValue {
  kind: 'date';
  condition: DateCondition;
  // ISO dates, '' while unset. `from` is the one date of on / before / after; `to` only with between.
  from: string;
  to: string;
}

export type FilterValue = SelectionFilterValue | NumberFilterValue | DateFilterValue;

// One chip on the filter bar. The same filter can be on the bar more than once (Billed ≥ $100 and
// Billed < $500), so chips are told apart by key rather than by filter.
export interface ActiveFilter {
  key: string;
  filterId: FilterId;
  value: FilterValue;
}

export function emptyFilterValue(def: FilterDef): FilterValue {
  if (def.kind === 'selection') return { kind: 'selection', condition: 'anyOf', values: [] };
  if (def.kind === 'date') return { kind: 'date', condition: 'on', from: '', to: '' };
  return { kind: 'number', condition: def.kind === 'amount' ? 'gte' : 'eq', amount: null };
}

// A filter with nothing chosen shows as "All" and doesn't narrow the list.
export function isFilterSet(value: FilterValue): boolean {
  if (value.kind === 'selection') return value.values.length > 0;
  if (value.kind === 'number') return value.amount !== null;
  return value.condition === 'between' ? Boolean(value.from && value.to) : Boolean(value.from);
}

// Whether the editor can apply what it holds: either nothing at all (back to "All") or a whole
// condition. A between with one end missing is neither.
export function isFilterApplicable(value: FilterValue): boolean {
  if (value.kind !== 'date' || value.condition !== 'between') return true;
  if (!value.from && !value.to) return true;
  return Boolean(value.from && value.to && value.from <= value.to);
}

let nextKey = 0;
export const newFilterKey = (): string => `filter-${++nextKey}`;

export const newActiveFilter = (def: FilterDef): ActiveFilter => ({
  key: newFilterKey(),
  filterId: def.id,
  value: emptyFilterValue(def),
});

export const defaultActiveFilters = (): ActiveFilter[] =>
  DEFAULT_FILTER_IDS.map((id) => newActiveFilter(FILTER_DEFS[id]));

const formatDate = (iso: string): string => {
  const date = DateTime.fromISO(iso);
  return date.isValid ? date.toFormat(DISPLAY_DATE_FORMAT) : '';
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

// The words of a set filter's expression: "Tags includes any of urgent, on-hold", "Allowed ≥ $100".
// Null when the filter isn't set.
export function summarizeFilter(def: FilterDef, value: FilterValue): FilterSummary | null {
  if (!isFilterSet(value)) return null;

  if (value.kind === 'selection') {
    const condition = SELECTION_CONDITIONS.find((c) => c.value === value.condition)?.label ?? '';
    const shown = value.values.slice(0, CHIP_VALUE_LIMIT).join(', ');
    const rest = value.values.length - CHIP_VALUE_LIMIT;
    return {
      condition,
      operand: rest > 0 ? `${shown} +${rest}` : shown,
      fullOperand: value.values.join(', '),
      excludes: value.condition === 'noneOf',
    };
  }

  if (value.kind === 'number') {
    const condition = NUMBER_CONDITIONS.find((c) => c.value === value.condition)?.label ?? '';
    const amount = value.amount ?? 0;
    const operand = def.kind === 'amount' ? formatAmount(amount) : formatQuantity(amount);
    return { condition, operand, fullOperand: operand, excludes: false };
  }

  const condition = DATE_CONDITIONS.find((c) => c.value === value.condition)?.label ?? '';
  const operand =
    value.condition === 'between' ? `${formatDate(value.from)} – ${formatDate(value.to)}` : formatDate(value.from);
  return { condition, operand, fullOperand: operand, excludes: false };
}

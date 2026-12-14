import { DataTableColumn } from './types';

const collator = new Intl.Collator();

const isNil = (value: unknown): value is null | undefined => value === null || value === undefined;

// Ascending order for the values a column can hold: empty values first, numbers and dates by
// magnitude, everything else as text in the user's locale.
export function compareValues(a: unknown, b: unknown): number {
  if (isNil(a) || isNil(b)) {
    if (isNil(a) && isNil(b)) return 0;
    return isNil(a) ? -1 : 1;
  }
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return collator.compare(String(a), String(b));
}

function compareNumbers(a: unknown, b: unknown): number {
  if (isNil(a) || isNil(b)) return compareValues(a, b);
  return Number(a) - Number(b);
}

function compareDates(a: unknown, b: unknown): number {
  if (isNil(a) || isNil(b)) return compareValues(a, b);
  return new Date(a as string | number | Date).getTime() - new Date(b as string | number | Date).getTime();
}

export function comparatorFor(column: DataTableColumn): (a: unknown, b: unknown) => number {
  if (column.sortComparator) return column.sortComparator;
  if (column.type === 'number') return compareNumbers;
  if (column.type === 'date' || column.type === 'dateTime') return compareDates;
  return compareValues;
}

import { MenuItem, TextField } from '@mui/material';
import { ReactElement } from 'react';
import {
  DataTableColumn,
  DataTableFilterInputProps,
  DataTableFilterItem,
  DataTableFilterModel,
  DataTableFilterOperator,
} from './types';

const isEmpty = (value: unknown): boolean => value === null || value === undefined || value === '';

function inputOfType(type: 'text' | 'number' | 'date'): (props: DataTableFilterInputProps) => ReactElement {
  return function FilterValueInput({ item, applyValue }: DataTableFilterInputProps): ReactElement {
    return (
      <TextField
        type={type}
        size="small"
        label="Value"
        value={item.value ?? ''}
        onChange={(event) => applyValue({ ...item, value: event.target.value })}
        slotProps={{ inputLabel: { shrink: true } }}
        fullWidth
      />
    );
  };
}

const TextInput = inputOfType('text');
const NumberInput = inputOfType('number');
const DateInput = inputOfType('date');

function BooleanInput({ item, applyValue }: DataTableFilterInputProps): ReactElement {
  return (
    <TextField
      select
      size="small"
      label="Value"
      value={item.value ?? ''}
      onChange={(event) => applyValue({ ...item, value: event.target.value })}
      slotProps={{ inputLabel: { shrink: true } }}
      fullWidth
    >
      <MenuItem value="">any</MenuItem>
      <MenuItem value="true">true</MenuItem>
      <MenuItem value="false">false</MenuItem>
    </TextField>
  );
}

const emptinessOperators: DataTableFilterOperator[] = [
  { label: 'is empty', value: 'isEmpty', getApplyFilterFn: () => (value) => isEmpty(value) },
  { label: 'is not empty', value: 'isNotEmpty', getApplyFilterFn: () => (value) => !isEmpty(value) },
];

function textOperator(
  label: string,
  value: string,
  test: (cell: string, wanted: string) => boolean
): DataTableFilterOperator {
  return {
    label,
    value,
    InputComponent: TextInput,
    getApplyFilterFn: (item) => {
      if (isEmpty(item.value)) return null;
      const wanted = String(item.value).trim().toLowerCase();
      return (cell) => test(isEmpty(cell) ? '' : String(cell).toLowerCase(), wanted);
    },
  };
}

export const stringFilterOperators: DataTableFilterOperator[] = [
  textOperator('contains', 'contains', (cell, wanted) => cell.includes(wanted)),
  textOperator('does not contain', 'doesNotContain', (cell, wanted) => !cell.includes(wanted)),
  textOperator('equals', 'equals', (cell, wanted) => cell === wanted),
  textOperator('does not equal', 'doesNotEqual', (cell, wanted) => cell !== wanted),
  textOperator('starts with', 'startsWith', (cell, wanted) => cell.startsWith(wanted)),
  textOperator('ends with', 'endsWith', (cell, wanted) => cell.endsWith(wanted)),
  ...emptinessOperators,
];

function numberOperator(
  label: string,
  value: string,
  test: (cell: number, wanted: number) => boolean
): DataTableFilterOperator {
  return {
    label,
    value,
    InputComponent: NumberInput,
    getApplyFilterFn: (item) => {
      if (isEmpty(item.value) || Number.isNaN(Number(item.value))) return null;
      const wanted = Number(item.value);
      return (cell) => !isEmpty(cell) && test(Number(cell), wanted);
    },
  };
}

export const numberFilterOperators: DataTableFilterOperator[] = [
  numberOperator('=', '=', (cell, wanted) => cell === wanted),
  numberOperator('≠', '!=', (cell, wanted) => cell !== wanted),
  numberOperator('>', '>', (cell, wanted) => cell > wanted),
  numberOperator('≥', '>=', (cell, wanted) => cell >= wanted),
  numberOperator('<', '<', (cell, wanted) => cell < wanted),
  numberOperator('≤', '<=', (cell, wanted) => cell <= wanted),
  ...emptinessOperators,
];

// A date's calendar day in local time, as yyyy-MM-dd, which is also what a date input holds.
function dayOf(value: unknown): string | undefined {
  if (isEmpty(value)) return undefined;
  const date = value instanceof Date ? value : new Date(value as string | number);
  if (Number.isNaN(date.getTime())) return undefined;
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function dateOperator(
  label: string,
  value: string,
  test: (cell: string, wanted: string) => boolean
): DataTableFilterOperator {
  return {
    label,
    value,
    InputComponent: DateInput,
    getApplyFilterFn: (item) => {
      if (isEmpty(item.value)) return null;
      const wanted = String(item.value);
      return (cell) => {
        const day = dayOf(cell);
        return day !== undefined && test(day, wanted);
      };
    },
  };
}

export const dateFilterOperators: DataTableFilterOperator[] = [
  dateOperator('is', 'is', (cell, wanted) => cell === wanted),
  dateOperator('is not', 'not', (cell, wanted) => cell !== wanted),
  dateOperator('is after', 'after', (cell, wanted) => cell > wanted),
  dateOperator('is on or after', 'onOrAfter', (cell, wanted) => cell >= wanted),
  dateOperator('is before', 'before', (cell, wanted) => cell < wanted),
  dateOperator('is on or before', 'onOrBefore', (cell, wanted) => cell <= wanted),
  ...emptinessOperators,
];

export const booleanFilterOperators: DataTableFilterOperator[] = [
  {
    label: 'is',
    value: 'is',
    InputComponent: BooleanInput,
    getApplyFilterFn: (item) => {
      if (isEmpty(item.value)) return null;
      const wanted = String(item.value) === 'true';
      return (cell) => Boolean(cell) === wanted;
    },
  },
];

export function filterOperatorsFor(column: DataTableColumn): DataTableFilterOperator[] {
  if (column.filterOperators) return column.filterOperators;
  if (column.type === 'number') return numberFilterOperators;
  if (column.type === 'date' || column.type === 'dateTime') return dateFilterOperators;
  if (column.type === 'boolean') return booleanFilterOperators;
  return stringFilterOperators;
}

export type RowPredicate = (value: unknown, row: unknown) => boolean;

// The tests a column's filter items put a row through. Incomplete items are left out.
export function predicatesFor(column: DataTableColumn, items: DataTableFilterItem[]): RowPredicate[] {
  const operators = filterOperatorsFor(column);
  return items.flatMap((item) => {
    const predicate = operators.find((operator) => operator.value === item.operator)?.getApplyFilterFn(item);
    return predicate ? [predicate] : [];
  });
}

export function itemsByField(model: DataTableFilterModel): Map<string, DataTableFilterItem[]> {
  const byField = new Map<string, DataTableFilterItem[]>();
  model.items.forEach((item) => byField.set(item.field, [...(byField.get(item.field) ?? []), item]));
  return byField;
}

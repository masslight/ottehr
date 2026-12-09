import { Add as AddIcon, Close as CloseIcon } from '@mui/icons-material';
import { Box, Button, IconButton, MenuItem, TextField, Typography } from '@mui/material';
import { ReactElement, useEffect, useRef } from 'react';
import { filterOperatorsFor } from './filterOperators';
import { DataTableColumn, DataTableFilterItem, DataTableFilterModel } from './types';

interface DataTableFilterPanelProps {
  columns: readonly DataTableColumn[];
  filterModel: DataTableFilterModel;
  onFilterModelChange: (model: DataTableFilterModel) => void;
  // put the cursor in the value of this column's filter when the panel opens
  focusField?: string;
}

export const nextItemId = (items: DataTableFilterItem[]): number =>
  items.reduce((highest, item) => (typeof item.id === 'number' && item.id > highest ? item.id : highest), 0) + 1;

// One line per filter: column, operator, value. A row has to pass all of them.
export function DataTableFilterPanel({
  columns,
  filterModel,
  onFilterModelChange,
  focusField,
}: DataTableFilterPanelProps): ReactElement {
  const filterable = columns.filter((column) => column.filterable !== false);
  const { items } = filterModel;
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focusField) return;
    const values = Array.from(panelRef.current?.querySelectorAll<HTMLElement>('[data-filter-field]') ?? []);
    const value = values.reverse().find((candidate) => candidate.dataset.filterField === focusField);
    value?.querySelector<HTMLElement>('input:not([aria-hidden="true"]), textarea')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- later edits must not move the cursor
  }, []);

  const replaceItem = (index: number, item: DataTableFilterItem): void =>
    onFilterModelChange({ ...filterModel, items: items.map((existing, i) => (i === index ? item : existing)) });

  const addItem = (): void => {
    const column = filterable[0];
    if (!column) return;
    onFilterModelChange({
      ...filterModel,
      items: [...items, { id: nextItemId(items), field: column.field, operator: filterOperatorsFor(column)[0].value }],
    });
  };

  return (
    <Box ref={panelRef} sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1.5, minWidth: 520 }}>
      {items.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          No filters applied.
        </Typography>
      )}
      {items.map((item, index) => {
        const column = filterable.find((candidate) => candidate.field === item.field) ?? filterable[0];
        if (!column) return null;
        const operators = filterOperatorsFor(column);
        const operator = operators.find((candidate) => candidate.value === item.operator) ?? operators[0];
        const ValueInput = operator.InputComponent;
        return (
          <Box key={item.id ?? index} sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
            <IconButton
              size="small"
              aria-label="Remove filter"
              sx={{ mt: 0.5 }}
              onClick={() => onFilterModelChange({ ...filterModel, items: items.filter((_item, i) => i !== index) })}
            >
              <CloseIcon fontSize="small" />
            </IconButton>
            <TextField
              select
              size="small"
              label="Column"
              value={column.field}
              sx={{ width: 170 }}
              onChange={(event) => {
                const next = filterable.find((candidate) => candidate.field === event.target.value)!;
                // operators belong to a column type, so a new column starts from its first one
                replaceItem(index, { id: item.id, field: next.field, operator: filterOperatorsFor(next)[0].value });
              }}
            >
              {filterable.map((candidate) => (
                <MenuItem key={candidate.field} value={candidate.field}>
                  {candidate.headerName ?? candidate.field}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label="Operator"
              value={operator.value}
              sx={{ width: 150 }}
              onChange={(event) => replaceItem(index, { ...item, operator: event.target.value, value: undefined })}
            >
              {operators.map((candidate) => (
                <MenuItem key={candidate.value} value={candidate.value}>
                  {candidate.label}
                </MenuItem>
              ))}
            </TextField>
            <Box sx={{ flex: 1, minWidth: 150 }} data-filter-field={item.field}>
              {ValueInput && <ValueInput item={item} applyValue={(next) => replaceItem(index, next)} />}
            </Box>
          </Box>
        );
      })}
      <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
        <Button size="small" startIcon={<AddIcon />} onClick={addItem} disabled={filterable.length === 0}>
          Add filter
        </Button>
        <Button
          size="small"
          color="inherit"
          disabled={items.length === 0}
          onClick={() => onFilterModelChange({ ...filterModel, items: [] })}
        >
          Remove all
        </Button>
      </Box>
    </Box>
  );
}

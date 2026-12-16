import { Clear as ClearIcon, Tune as TuneIcon } from '@mui/icons-material';
import { Box, Button, IconButton, Tooltip } from '@mui/material';
import { ReactElement, ReactNode, useCallback, useState } from 'react';
import { AddFilterPicker } from './AddFilterPicker';
import { DEFAULT_FILTER_FIELDS, FILTER_DEFS, FilterField } from './filterCatalog';
import { FilterChip } from './FilterChip';
import { ActiveFilter, newActiveFilter } from './filterValues';
import { ManageFiltersDialog } from './ManageFiltersDialog';

interface ClaimFilterBarProps {
  filters: ActiveFilter[];
  onChange: (filters: ActiveFilter[]) => void;
  // Shows "Clear filters" when given.
  onClear?: () => void;
  // Further controls for the far end of the bar.
  actions?: ReactNode;
}

// The claims list / work queue filter bar: one chip per filter in the order they were added, an
// "Add filter" chip after them, and at the far end "Clear filters" and the button for the dialog
// that sets which filters are shown.
export function ClaimFilterBar({ filters, onChange, onClear, actions }: ClaimFilterBarProps): ReactElement {
  // The chip just added from the picker, whose editor opens straight away.
  const [justAdded, setJustAdded] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState(false);

  const clearJustAdded = useCallback((): void => setJustAdded(null), []);

  const counts: Partial<Record<FilterField, number>> = {};
  for (const filter of filters) counts[filter.field] = (counts[filter.field] ?? 0) + 1;

  const add = (field: FilterField): void => {
    const added = newActiveFilter(field);
    setJustAdded(added.key);
    onChange([...filters, added]);
  };

  const applyShown = (shown: FilterField[], resetOrder: boolean): void => {
    // Filters that stay keep their chips, values and places; newly checked ones join at the end.
    const kept = filters.filter((filter) => shown.includes(filter.field));
    const added = shown
      .filter((field) => !kept.some((filter) => filter.field === field))
      .map((field) => newActiveFilter(field));
    const next = [...kept, ...added];
    if (resetOrder) {
      next.sort((a, b) => DEFAULT_FILTER_FIELDS.indexOf(a.field) - DEFAULT_FILTER_FIELDS.indexOf(b.field));
    }
    onChange(next);
    setManageOpen(false);
  };

  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, mb: 2 }}>
      <Box
        role="group"
        aria-label="Filters"
        sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, flex: 1, minWidth: 0 }}
      >
        {filters.map((filter) => (
          <FilterChip
            key={filter.key}
            def={FILTER_DEFS[filter.field]}
            filter={filter}
            openOnMount={filter.key === justAdded}
            onOpened={clearJustAdded}
            onChange={(value) =>
              onChange(filters.map((other) => (other.key === filter.key ? { ...other, value } : other)))
            }
            onRemove={() => onChange(filters.filter((other) => other.key !== filter.key))}
          />
        ))}
        <AddFilterPicker counts={counts} onAdd={add} onManage={() => setManageOpen(true)} />
      </Box>

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0, height: 32 }}>
        {onClear && (
          <Button variant="text" size="small" startIcon={<ClearIcon />} onClick={onClear}>
            Clear filters
          </Button>
        )}
        <Tooltip title="Choose filters shown">
          <IconButton size="small" onClick={() => setManageOpen(true)} aria-label="Choose filters shown">
            <TuneIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        {actions}
      </Box>

      <ManageFiltersDialog
        open={manageOpen}
        filters={filters}
        onClose={() => setManageOpen(false)}
        onApply={applyShown}
      />
    </Box>
  );
}

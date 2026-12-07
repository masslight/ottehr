import { Clear as ClearIcon, Tune as TuneIcon } from '@mui/icons-material';
import { Box, Button, IconButton, Tooltip } from '@mui/material';
import { ReactElement, useCallback, useState } from 'react';
import { AddFilterPicker } from './AddFilterPicker';
import { DEFAULT_FILTER_IDS, FILTER_DEFS, FilterId } from './filterCatalog';
import { FilterChip } from './FilterChip';
import { ActiveFilter, emptyFilterValue, isFilterSet, newActiveFilter } from './filterValues';
import { ManageFiltersDialog } from './ManageFiltersDialog';

interface ClaimFilterBarProps {
  filters: ActiveFilter[];
  onChange: (filters: ActiveFilter[]) => void;
}

// The claims list / work queue filter bar: one chip per filter in the order they were added, an
// "Add filter" chip after them, and at the far end "Clear filters" and the button for the dialog
// that sets which filters are shown.
export function ClaimFilterBar({ filters, onChange }: ClaimFilterBarProps): ReactElement {
  // The chip just added from the picker, whose editor opens straight away.
  const [justAdded, setJustAdded] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState(false);

  const clearJustAdded = useCallback((): void => setJustAdded(null), []);

  const counts: Partial<Record<FilterId, number>> = {};
  for (const filter of filters) counts[filter.filterId] = (counts[filter.filterId] ?? 0) + 1;

  const add = (filterId: FilterId): void => {
    const added = newActiveFilter(FILTER_DEFS[filterId]);
    setJustAdded(added.key);
    onChange([...filters, added]);
  };

  const applyShown = (shown: FilterId[], resetOrder: boolean): void => {
    // Filters that stay keep their chips, values and places; newly checked ones join at the end.
    const kept = filters.filter((filter) => shown.includes(filter.filterId));
    const added = shown
      .filter((id) => !kept.some((filter) => filter.filterId === id))
      .map((id) => newActiveFilter(FILTER_DEFS[id]));
    const next = [...kept, ...added];
    if (resetOrder) {
      next.sort((a, b) => DEFAULT_FILTER_IDS.indexOf(a.filterId) - DEFAULT_FILTER_IDS.indexOf(b.filterId));
    }
    onChange(next);
    setManageOpen(false);
  };

  const setCount = filters.filter((filter) => isFilterSet(filter.value)).length;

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
            def={FILTER_DEFS[filter.filterId]}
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
        {setCount > 0 && (
          <Button
            variant="text"
            size="small"
            startIcon={<ClearIcon />}
            // Every filter goes back to "All"; the chips stay where they are.
            onClick={() =>
              onChange(filters.map((filter) => ({ ...filter, value: emptyFilterValue(FILTER_DEFS[filter.filterId]) })))
            }
          >
            Clear filters
          </Button>
        )}
        <Tooltip title="Choose filters shown">
          <IconButton size="small" onClick={() => setManageOpen(true)} aria-label="Choose filters shown">
            <TuneIcon fontSize="small" />
          </IconButton>
        </Tooltip>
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

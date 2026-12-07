import { Add as AddIcon, Search as SearchIcon, Tune as TuneIcon } from '@mui/icons-material';
import {
  Autocomplete,
  Box,
  Button,
  Chip,
  Divider,
  InputAdornment,
  ListSubheader,
  Popover,
  TextField,
  Typography,
} from '@mui/material';
import { ReactElement, useState } from 'react';
import { FILTER_CATALOG, FILTER_GROUP_LABELS, FilterDef, FilterGroup, FilterId } from './filterCatalog';
import { FilterKindIcon } from './FilterKindIcon';
import { InlineOptions } from './InlineOptions';
import { useFocusOnMount } from './useFocusOnMount';

// How many chips each filter has on the bar already.
type FilterCounts = Partial<Record<FilterId, number>>;

interface AddFilterPickerProps {
  counts: FilterCounts;
  onAdd: (filterId: FilterId) => void;
  // Open the dialog that sets which filters are shown.
  onManage: () => void;
}

// "Add filter": a dashed chip at the end of the bar that opens the whole catalog, grouped as Claim /
// Service Line / Balances and searchable. Picking a filter adds its chip and opens its editor. A
// filter already on the bar can be picked again for a second condition.
export function AddFilterPicker({ counts, onAdd, onManage }: AddFilterPickerProps): ReactElement {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const close = (): void => setAnchorEl(null);

  return (
    <>
      <Chip
        icon={<AddIcon />}
        label="Add filter"
        variant="outlined"
        onClick={(event) => setAnchorEl(event.currentTarget)}
        aria-haspopup="dialog"
        aria-expanded={Boolean(anchorEl)}
        data-testid="add-filter"
        sx={{
          fontSize: 13,
          fontWeight: 500,
          color: 'primary.main',
          borderStyle: 'dashed',
          borderColor: 'primary.main',
          bgcolor: 'transparent',
          '& .MuiChip-icon': { color: 'primary.main', fontSize: 18 },
        }}
      />
      <Popover
        open={Boolean(anchorEl)}
        anchorEl={anchorEl}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{
          paper: { sx: { mt: 0.75, width: 520, maxWidth: 'calc(100vw - 32px)' }, 'aria-label': 'Add filter' },
        }}
      >
        <Box sx={{ p: 2, pb: 1 }}>
          <FilterCatalogSearch
            counts={counts}
            onCancel={close}
            onPick={(filterId) => {
              close();
              onAdd(filterId);
            }}
          />
        </Box>
        <Divider />
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', px: 1.5, py: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ pl: 0.5 }}>
            The same filter can be added more than once.
          </Typography>
          <Button
            size="small"
            startIcon={<TuneIcon />}
            onClick={() => {
              close();
              onManage();
            }}
          >
            Choose filters shown
          </Button>
        </Box>
      </Popover>
    </>
  );
}

interface FilterCatalogSearchProps {
  counts: FilterCounts;
  onPick: (filterId: FilterId) => void;
  onCancel: () => void;
}

// The catalog itself: a stock Autocomplete with `groupBy`, its options drawn in place and laid out in
// two columns so all 27 filters are in view without scrolling.
function FilterCatalogSearch({ counts, onPick, onCancel }: FilterCatalogSearchProps): ReactElement {
  const inputRef = useFocusOnMount();
  const [inputValue, setInputValue] = useState('');

  return (
    <Autocomplete<FilterDef>
      open
      disablePortal
      autoHighlight
      forcePopupIcon={false}
      clearIcon={null}
      size="small"
      options={FILTER_CATALOG}
      value={null}
      inputValue={inputValue}
      onInputChange={(_, next, reason) => {
        if (reason !== 'reset') setInputValue(next);
      }}
      onChange={(_, def) => {
        if (def) onPick(def.id);
      }}
      onClose={(_, reason) => {
        if (reason === 'escape') onCancel();
      }}
      groupBy={(def) => def.group}
      getOptionLabel={(def) => def.label}
      noOptionsText="No filter by that name"
      renderGroup={(params) => (
        <Box component="li" key={params.key} sx={{ breakInside: 'avoid', pb: 0.5 }}>
          <ListSubheader
            component="div"
            disableSticky
            sx={{
              px: 1,
              lineHeight: '28px',
              fontSize: 11.5,
              fontWeight: 600,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              bgcolor: 'transparent',
            }}
          >
            {FILTER_GROUP_LABELS[params.group as FilterGroup]}
          </ListSubheader>
          <Box component="ul" sx={{ p: 0 }}>
            {params.children}
          </Box>
        </Box>
      )}
      renderOption={(props, def) => {
        const { key, ...optionProps } = props as typeof props & { key: string };
        const count = counts[def.id] ?? 0;
        return (
          <Box component="li" key={key} {...optionProps} sx={{ gap: 1, fontSize: 14, minHeight: '30px !important' }}>
            <FilterKindIcon kind={def.kind} sx={{ fontSize: 16, color: 'action.active' }} />
            <Box component="span" sx={{ flex: 1, minWidth: 0 }}>
              {def.label}
            </Box>
            {count > 0 && (
              <Typography component="span" variant="caption" color="text.secondary">
                {count > 1 ? `on bar ×${count}` : 'on bar'}
              </Typography>
            )}
          </Box>
        );
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          inputRef={inputRef}
          placeholder="Search filters"
          aria-label="Search filters"
          slotProps={{
            input: {
              ...params.InputProps,
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" color="action" />
                </InputAdornment>
              ),
            },
          }}
        />
      )}
      slots={{ popper: InlineOptions }}
      slotProps={{
        paper: { elevation: 0, square: true, sx: { mt: 1, mx: -1, bgcolor: 'transparent' } },
        listbox: {
          sx: {
            maxHeight: 'none',
            p: 0,
            columnCount: 2,
            columnGap: 1,
            '& .MuiAutocomplete-option': { borderRadius: 1, px: 1, py: 0 },
          },
        },
      }}
    />
  );
}

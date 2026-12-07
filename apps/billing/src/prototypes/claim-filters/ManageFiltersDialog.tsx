import { Close as CloseIcon, RestartAlt as ResetIcon, Search as SearchIcon } from '@mui/icons-material';
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  TextField,
  Typography,
} from '@mui/material';
import { ReactElement, useState } from 'react';
import { DEFAULT_FILTER_IDS, FILTER_CATALOG, FILTER_DEFS, FILTER_GROUPS, FilterGroup, FilterId } from './filterCatalog';
import { FilterKindIcon } from './FilterKindIcon';
import { ActiveFilter, summarizeFilter } from './filterValues';
import { useFocusOnMount } from './useFocusOnMount';

// The dialog's two columns: Claim is as long as the other two groups together.
const COLUMNS: FilterGroup[][] = [['claim'], ['serviceLine', 'balances']];

const sameIds = (a: FilterId[], b: FilterId[]): boolean => a.length === b.length && a.every((id) => b.includes(id));

interface ManageFiltersDialogProps {
  open: boolean;
  filters: ActiveFilter[];
  onClose: () => void;
  // The filters to show, in catalog order; `resetOrder` asks for the default order back as well.
  onApply: (shown: FilterId[], resetOrder: boolean) => void;
}

// "Filters shown": the whole catalog as checkboxes, grouped like the Add filter picker, to set which
// filters sit on the bar in one go. It follows the shape of the Data Grid's stock "Manage columns"
// panel (search, a checkbox per entry, reset), built from Dialog, List and Checkbox because that
// panel only knows about grid columns.
//
// Changes are staged and take effect on Apply. Unchecking a filter that is set removes its condition,
// so each row shows what the filter is set to.
export function ManageFiltersDialog({ open, filters, onClose, onApply }: ManageFiltersDialogProps): ReactElement {
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="manage-filters-title">
      {/* Mounted per opening, so the staged choices always start from the bar as it is. */}
      {open && <ManageFiltersContent filters={filters} onClose={onClose} onApply={onApply} />}
    </Dialog>
  );
}

function ManageFiltersContent({ filters, onClose, onApply }: Omit<ManageFiltersDialogProps, 'open'>): ReactElement {
  const onBar = [...new Set(filters.map((filter) => filter.filterId))];
  const [shown, setShown] = useState<FilterId[]>(onBar);
  const [resetOrder, setResetOrder] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useFocusOnMount();

  const toggle = (id: FilterId): void => {
    setShown((current) => (current.includes(id) ? current.filter((other) => other !== id) : [...current, id]));
    setResetOrder(false);
  };

  const needle = query.trim().toLowerCase();
  const matches = FILTER_CATALOG.filter((def) => !needle || def.label.toLowerCase().includes(needle));
  const isDefault = sameIds(shown, DEFAULT_FILTER_IDS);
  const changed = !sameIds(shown, onBar) || resetOrder;

  // What each filter on the bar is set to, to show beside its checkbox.
  const expressions = (id: FilterId): string[] =>
    filters
      .filter((filter) => filter.filterId === id)
      .map((filter) => summarizeFilter(FILTER_DEFS[id], filter.value))
      .filter((summary) => summary !== null)
      .map((summary) => `${summary.condition} ${summary.operand}`);

  return (
    <>
      <DialogTitle
        id="manage-filters-title"
        sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', px: 3, pt: 2.5, pb: 1 }}
      >
        <Box>
          Filters shown
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, fontWeight: 400 }}>
            Checked filters sit above the list. One left on “All” doesn’t narrow the results.
          </Typography>
        </Box>
        <IconButton size="small" onClick={onClose} aria-label="Close" sx={{ mt: -0.5, mr: -1 }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>

      <DialogContent sx={{ px: 3, pb: 1, overflowX: 'hidden' }}>
        <TextField
          inputRef={searchRef}
          fullWidth
          size="small"
          placeholder="Search filters"
          aria-label="Search filters"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" color="action" />
                </InputAdornment>
              ),
            },
          }}
          sx={{ mt: 0.5, mb: 1.5 }}
        />

        {matches.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
            No filter by that name.
          </Typography>
        )}

        <Box
          sx={{
            display: 'grid',
            // minmax(0, …) lets a column shrink below its longest line, which then ends in an ellipsis.
            gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'minmax(0, 1fr) minmax(0, 1fr)' },
            columnGap: 2,
            mx: -1,
          }}
        >
          {COLUMNS.map((groups) => (
            <Box key={groups.join()}>
              {groups.map((groupId) => {
                const group = FILTER_GROUPS.find((candidate) => candidate.id === groupId)!;
                const defs = matches.filter((def) => def.group === groupId);
                if (!defs.length) return null;
                return (
                  <List
                    key={groupId}
                    dense
                    disablePadding
                    sx={{ mb: 1 }}
                    subheader={
                      <ListSubheader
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
                        {group.label}
                      </ListSubheader>
                    }
                  >
                    {defs.map((def) => {
                      const checked = shown.includes(def.id);
                      const set = expressions(def.id);
                      return (
                        <ListItemButton
                          key={def.id}
                          onClick={() => toggle(def.id)}
                          sx={{ borderRadius: 1, px: 1, py: 0, minHeight: 34 }}
                          data-testid={`manage-filter-${def.id}`}
                        >
                          <ListItemIcon sx={{ minWidth: 34 }}>
                            <Checkbox
                              edge="start"
                              size="small"
                              checked={checked}
                              tabIndex={-1}
                              disableRipple
                              sx={{ p: 0.5, ml: 0 }}
                              slotProps={{ input: { 'aria-label': def.label } }}
                            />
                          </ListItemIcon>
                          <ListItemText
                            primary={def.label}
                            // A set filter says what it's set to; unchecked, that condition is about to go.
                            secondary={
                              set.length ? (checked ? set.join(' · ') : `Removes: ${set.join(' · ')}`) : undefined
                            }
                            slotProps={{
                              primary: { fontSize: 14 },
                              secondary: {
                                noWrap: true,
                                fontSize: 12,
                                color: checked ? 'primary.main' : 'warning.dark',
                              },
                            }}
                            sx={{ my: set.length ? 0.25 : 0 }}
                          />
                          <FilterKindIcon kind={def.kind} sx={{ fontSize: 16, color: 'action.disabled', ml: 1 }} />
                        </ListItemButton>
                      );
                    })}
                  </List>
                );
              })}
            </Box>
          ))}
        </Box>
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 2.5, pt: 1.5, gap: 1 }}>
        <Button
          size="small"
          startIcon={<ResetIcon />}
          disabled={isDefault && resetOrder}
          onClick={() => {
            setShown(DEFAULT_FILTER_IDS);
            setResetOrder(true);
          }}
        >
          Reset to defaults
        </Button>
        <Typography variant="caption" color="text.secondary" sx={{ mr: 'auto' }}>
          {shown.length} of {FILTER_CATALOG.length} shown
        </Typography>
        <Button size="small" onClick={onClose}>
          Cancel
        </Button>
        <Button
          size="small"
          variant="contained"
          disabled={!changed}
          onClick={() =>
            // Catalog order, so newly checked filters join the bar the way the picker lists them.
            onApply(
              FILTER_CATALOG.map((def) => def.id).filter((id) => shown.includes(id)),
              resetOrder
            )
          }
        >
          Apply
        </Button>
      </DialogActions>
    </>
  );
}

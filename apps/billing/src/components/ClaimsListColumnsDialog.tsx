import { Search as SearchIcon } from '@mui/icons-material';
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  InputAdornment,
  TextField,
  Typography,
} from '@mui/material';
import { ReactElement, useMemo, useState } from 'react';
import { otherColors } from 'utils/lib/theme/billing-palette';
import {
  CLAIMS_LIST_COLUMN_GROUPS,
  CLAIMS_LIST_COLUMNS,
  ClaimsListColumn,
  ClaimsListColumnId,
  ClaimsListColumnVisibility,
  isClaimsListColumnVisible,
  normalizeClaimsListColumnVisibility,
} from 'utils/lib/types/data/billing/claims-list-columns';

interface ClaimsListColumnsDialogProps {
  // The list's current choice. The dialog edits a copy, and hands it back only on Apply.
  visibility: ClaimsListColumnVisibility;
  onApply: (visibility: ClaimsListColumnVisibility) => void;
  onClose: () => void;
}

const shownColumnIds = (visibility: ClaimsListColumnVisibility): Set<ClaimsListColumnId> =>
  new Set(
    CLAIMS_LIST_COLUMNS.filter((column) => isClaimsListColumnVisible(column, visibility)).map((column) => column.id)
  );

const toVisibility = (shown: Set<ClaimsListColumnId>): ClaimsListColumnVisibility =>
  normalizeClaimsListColumnVisibility(
    Object.fromEntries(CLAIMS_LIST_COLUMNS.map((column) => [column.id, shown.has(column.id)]))
  );

// Picks which columns the claims list shows, grouped by what they describe. Mount it only while
// it's open: each opening starts from the list's current columns.
export function ClaimsListColumnsDialog({ visibility, onApply, onClose }: ClaimsListColumnsDialogProps): ReactElement {
  const [shown, setShown] = useState(() => shownColumnIds(visibility));
  const [query, setQuery] = useState('');

  const needle = query.trim().toLowerCase();
  const groups = useMemo(
    () =>
      CLAIMS_LIST_COLUMN_GROUPS.map((group) => ({
        ...group,
        columns: CLAIMS_LIST_COLUMNS.filter(
          (column) => column.group === group.id && (!needle || column.label.toLowerCase().includes(needle))
        ),
      })).filter((group) => group.columns.length > 0),
    [needle]
  );

  const setColumnsShown = (columns: ClaimsListColumn[], visible: boolean): void => {
    setShown((previous) => {
      const next = new Set(previous);
      for (const column of columns) {
        if (column.alwaysVisible) continue;
        if (visible) next.add(column.id);
        else next.delete(column.id);
      }
      return next;
    });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      maxWidth="md"
      fullWidth
      aria-labelledby="claims-list-columns-title"
      // A fixed height, so the dialog doesn't jump about as a search narrows the list.
      PaperProps={{ sx: { height: { sm: 'min(760px, calc(100% - 64px))' } } }}
    >
      <DialogTitle id="claims-list-columns-title" sx={{ px: 3, pt: 3, pb: 0.5 }}>
        Columns
      </DialogTitle>
      <DialogContent sx={{ px: 3 }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Choose the columns the claims list shows. Exports include the same columns, in the same order.
        </Typography>
        <TextField
          fullWidth
          size="small"
          placeholder="Find a column"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          inputProps={{ 'aria-label': 'Find a column' }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon fontSize="small" color="action" />
              </InputAdornment>
            ),
          }}
          sx={{ mb: 2 }}
        />
        {groups.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            No columns match “{query.trim()}”.
          </Typography>
        ) : (
          groups.map((group) => {
            const hideable = group.columns.filter((column) => !column.alwaysVisible);
            const shownCount = group.columns.filter((column) => shown.has(column.id)).length;
            const allShown = hideable.every((column) => shown.has(column.id));
            const someShown = hideable.some((column) => shown.has(column.id));
            return (
              <Box key={group.id} role="group" aria-label={group.label} sx={{ mb: 2 }}>
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    borderBottom: `1px solid ${otherColors.lightDivider}`,
                    mb: 0.5,
                  }}
                >
                  <Checkbox
                    size="small"
                    checked={hideable.length > 0 && allShown}
                    indeterminate={someShown && !allShown}
                    disabled={hideable.length === 0}
                    onChange={(event) => setColumnsShown(group.columns, event.target.checked)}
                    inputProps={{ 'aria-label': `All ${group.label} columns` }}
                  />
                  <Typography variant="subtitle2" fontWeight={600}>
                    {group.label}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                    {shownCount} of {group.columns.length}
                  </Typography>
                </Box>
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)' },
                    columnGap: 2,
                    pl: 1,
                  }}
                >
                  {group.columns.map((column) => (
                    <FormControlLabel
                      key={column.id}
                      control={
                        <Checkbox
                          size="small"
                          checked={shown.has(column.id)}
                          disabled={column.alwaysVisible}
                          onChange={(event) => setColumnsShown([column], event.target.checked)}
                        />
                      }
                      label={
                        <Typography variant="body2" component="span">
                          {column.label}
                          {column.alwaysVisible && (
                            <Typography variant="caption" component="span" color="text.secondary">
                              {' '}
                              (always shown)
                            </Typography>
                          )}
                        </Typography>
                      }
                    />
                  ))}
                </Box>
              </Box>
            );
          })
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, pt: 1 }}>
        <Button size="small" onClick={() => setShown(shownColumnIds({}))} sx={{ mr: 'auto', whiteSpace: 'nowrap' }}>
          Reset to defaults
        </Button>
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ mr: 1, display: { xs: 'none', sm: 'block' }, whiteSpace: 'nowrap' }}
        >
          {shown.size} of {CLAIMS_LIST_COLUMNS.length} columns shown
        </Typography>
        <Button size="small" onClick={onClose}>
          Cancel
        </Button>
        <Button size="small" variant="contained" onClick={() => onApply(toVisibility(shown))}>
          Apply
        </Button>
      </DialogActions>
    </Dialog>
  );
}

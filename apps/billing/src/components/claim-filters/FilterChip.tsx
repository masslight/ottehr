import { alpha, Box, Button, Chip, Divider, Popover, Tooltip } from '@mui/material';
import { ReactElement, useEffect, useRef, useState } from 'react';
import { DateFilterEditor } from './DateFilterEditor';
import { FilterDef, FilterKind } from './filterCatalog';
import {
  ActiveFilter,
  clearedFilterValue,
  FilterValue,
  isFilterApplicable,
  isFilterSet,
  SelectionFilterValue,
  summarizeFilter,
} from './filterValues';
import { NumberFilterEditor } from './NumberFilterEditor';
import { SelectionFilterEditor } from './SelectionFilterEditor';

// The date editor is exactly as wide as the calendar plus padding; the others are sized to
// their condition row.
const POPOVER_WIDTH: Record<FilterKind, number> = { selection: 380, amount: 300, quantity: 300, date: 336 };

interface FilterChipProps {
  def: FilterDef;
  filter: ActiveFilter;
  onChange: (value: FilterValue) => void;
  onRemove: () => void;
  // Open the editor as soon as the chip appears — it was just added from the picker.
  openOnMount?: boolean;
  onOpened?: () => void;
}

// One filter on the bar: a stock Chip that shows "<Filter>: All" in grey while unset and the
// filter's expression in blue once set. Clicking it opens the editor for its kind in a Popover;
// its delete icon takes the filter off the bar.
//
// Edits are held as a draft and applied on Apply, Enter or a click outside; Escape discards them.
// The search then runs once per edit, not once per checkbox.
export function FilterChip({ def, filter, onChange, onRemove, openOnMount, onOpened }: FilterChipProps): ReactElement {
  const chipRef = useRef<HTMLDivElement | null>(null);
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [draft, setDraft] = useState<FilterValue>(filter.value);
  // The editors keep what's being typed to themselves; a new key starts them over from the draft.
  const [editorKey, setEditorKey] = useState(0);
  const settledRef = useRef<(() => SelectionFilterValue) | null>(null);

  const open = (): void => {
    setDraft(filter.value);
    setEditorKey((key) => key + 1);
    setAnchorEl(chipRef.current);
  };

  const clear = (): void => {
    setDraft(clearedFilterValue(draft));
    setEditorKey((key) => key + 1);
  };

  useEffect(() => {
    if (!openOnMount) return;
    setAnchorEl(chipRef.current);
    onOpened?.();
  }, [openOnMount, onOpened]);

  const cancel = (): void => setAnchorEl(null);

  const apply = (): void => {
    if (!isFilterApplicable(draft)) return;
    onChange(settledRef.current?.() ?? draft);
    setAnchorEl(null);
  };

  const summary = summarizeFilter(def, filter.value);
  const isOpen = Boolean(anchorEl);
  const tone = summary?.excludes ? 'error' : 'primary';

  const label = summary ? (
    <>
      <Box component="span" sx={{ fontWeight: 500 }}>
        {def.label}
      </Box>{' '}
      <Box component="span" sx={{ opacity: 0.85 }}>
        {summary.condition}
      </Box>{' '}
      <Box component="span" sx={{ fontWeight: 500 }}>
        {summary.operand}
      </Box>
    </>
  ) : (
    <>
      <Box component="span" sx={{ fontWeight: 500, color: 'text.primary' }}>
        {def.label}:
      </Box>{' '}
      All
    </>
  );

  return (
    <>
      <Tooltip
        // Only chips that shorten their value list need the whole expression spelled out.
        title={summary && summary.operand !== summary.fullOperand ? summary.fullOperand : ''}
        // As a description: by default it would replace the chip's own text as its name.
        describeChild
        disableInteractive
      >
        <Chip
          ref={chipRef}
          label={label}
          variant="outlined"
          color={summary ? tone : 'default'}
          onClick={open}
          onDelete={onRemove}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          data-testid={`filter-chip-${def.field}`}
          sx={(theme) => ({
            maxWidth: 420,
            fontSize: 13,
            color: summary ? `${tone}.dark` : 'text.secondary',
            bgcolor: summary ? alpha(theme.palette[tone].main, 0.07) : 'background.paper',
            borderColor: summary ? alpha(theme.palette[tone].main, 0.5) : '#D8DCE3',
            // The chip being edited keeps a ring, so it's clear which filter the popover belongs to.
            ...(isOpen && {
              borderColor: summary ? `${tone}.main` : 'text.secondary',
              boxShadow: `0 0 0 3px ${alpha(summary ? theme.palette[tone].main : theme.palette.text.secondary, 0.16)}`,
            }),
            '&.MuiChip-clickable:hover': {
              bgcolor: summary ? alpha(theme.palette[tone].main, 0.12) : theme.palette.action.hover,
            },
            '& .MuiChip-deleteIcon': {
              fontSize: 18,
              color: summary ? alpha(theme.palette[tone].main, 0.6) : 'action.disabled',
              '&:hover': { color: summary ? `${tone}.main` : 'text.secondary' },
            },
          })}
        />
      </Tooltip>

      <Popover
        open={isOpen}
        anchorEl={anchorEl}
        // A click outside applies a finished edit, as closing a select would. Escape discards it.
        onClose={(_, reason) => (reason === 'backdropClick' && isFilterApplicable(draft) ? apply() : cancel())}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{
          paper: {
            sx: { mt: 0.75, width: POPOVER_WIDTH[def.kind], maxWidth: 'calc(100vw - 32px)' },
            'aria-label': `${def.label} filter`,
          },
        }}
      >
        <Box sx={{ p: 2, pb: 1.5 }}>
          {draft.kind === 'selection' && def.kind === 'selection' && (
            <SelectionFilterEditor
              key={editorKey}
              def={def}
              value={draft}
              onChange={setDraft}
              onCancel={cancel}
              settledRef={settledRef}
            />
          )}
          {draft.kind === 'number' && (
            <NumberFilterEditor key={editorKey} def={def} value={draft} onChange={setDraft} onSubmit={apply} />
          )}
          {draft.kind === 'date' && (
            <DateFilterEditor key={editorKey} def={def} value={draft} onChange={setDraft} onSubmit={apply} />
          )}
        </Box>
        <Divider />
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', px: 1.5, py: 1 }}>
          <Button
            size="small"
            color="inherit"
            disabled={!isFilterSet(draft)}
            onClick={clear}
            sx={{ color: 'text.secondary' }}
          >
            Clear
          </Button>
          <Button size="small" variant="contained" disabled={!isFilterApplicable(draft)} onClick={apply}>
            Apply
          </Button>
        </Box>
      </Popover>
    </>
  );
}

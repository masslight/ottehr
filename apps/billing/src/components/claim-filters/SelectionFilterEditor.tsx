import { Add as AddIcon } from '@mui/icons-material';
import { Autocomplete, Box, Checkbox, Chip, createFilterOptions, Stack, TextField, Typography } from '@mui/material';
import { ClipboardEvent, ReactElement, Ref, useImperativeHandle, useState } from 'react';
import { ClaimFilterValue } from 'utils/lib/types/data/billing/claim-filters.schemas';
import { ConditionToggle } from './ConditionToggle';
import { SelectionFilterDef, selectionOpsFor } from './filterCatalog';
import {
  CODE_SEARCH_MIN_LENGTH,
  FilterOption,
  filterValueKey,
  filterValueLabel,
  filterValueText,
} from './filterOptions';
import { SelectionFilterValue } from './filterValues';
import { InlineOptions } from './InlineOptions';
import { useFilterOptions } from './useFilterOptions';
import { useFocusOnMount } from './useFocusOnMount';

interface SelectionOption extends FilterOption {
  // Stands for the typed text, which isn't among the suggestions: choosing it adds that text.
  add?: boolean;
}

const filterByText = createFilterOptions<SelectionOption>({ stringify: (option) => option.text });

// Pasted code lists come separated by commas, semicolons or white space.
const splitCodes = (text: string): string[] => text.split(/[\s,;]+/).filter(Boolean);

const sameText = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const uniqueValues = (values: ClaimFilterValue[]): ClaimFilterValue[] => [
  ...new Map(values.map((value) => [filterValueKey(value), value])).values(),
];

interface SelectionFilterEditorProps {
  def: SelectionFilterDef;
  value: SelectionFilterValue;
  onChange: (value: SelectionFilterValue) => void;
  // Escape, pressed in the input.
  onCancel: () => void;
  // Given the value with what's typed but not entered taken in, for applying the filter.
  settledRef: Ref<() => SelectionFilterValue>;
}

// Editor for a Selection filter: a condition and a multi-select Autocomplete whose chips are blue
// while the condition keeps claims and red while it leaves them out.
export function SelectionFilterEditor({
  def,
  value,
  onChange,
  onCancel,
  settledRef,
}: SelectionFilterEditorProps): ReactElement {
  const inputRef = useFocusOnMount();
  const [inputValue, setInputValue] = useState('');
  const { options: suggested, loading, failed } = useFilterOptions(def, inputValue);

  const typedValue = (text: string): ClaimFilterValue => {
    const label = def.codes ? text.trim().toUpperCase() : text.trim();
    return def.codes ? { id: label, label } : { label };
  };
  const matchesTyped = (option: FilterOption, text: string): boolean =>
    sameText(filterValueKey(option.value), text) || sameText(option.value.label, text);

  // A chosen entry may not be among the suggestions (typed in, from another search, or since removed);
  // keep it listed so it can be unchecked from the list as well as from its chip. A filter with no
  // suggestions lists nothing: its chips are the whole of what's chosen.
  const selected: SelectionOption[] = value.values.map((entry) => ({
    value: entry,
    text: filterValueText(def.field, entry),
  }));
  const unlisted = selected.filter(
    (entry) => !suggested.some((option) => filterValueKey(option.value) === filterValueKey(entry.value))
  );
  const options: SelectionOption[] = def.suggestions === 'none' ? [] : [...suggested, ...unlisted];

  const setValues = (values: ClaimFilterValue[]): void => onChange({ ...value, values: uniqueValues(values) });

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>): void => {
    if (!def.codes) return;
    const codes = splitCodes(event.clipboardData.getData('text'));
    if (codes.length < 2) return;
    event.preventDefault();
    setValues([...value.values, ...codes.map(typedValue)]);
    setInputValue('');
  };

  // Text typed but not entered counts when the filter is applied, rather than being quietly lost.
  useImperativeHandle(settledRef, () => (): SelectionFilterValue => {
    const typed = inputValue.trim();
    if (!typed) return value;
    const match = options.find((option) => matchesTyped(option, typed));
    if (!match && !def.freeTyped) return value;
    return { ...value, values: uniqueValues([...value.values, match?.value ?? typedValue(typed)]) };
  });

  const filterOptions: typeof filterByText = (all, state) => {
    const typed = state.inputValue.trim();
    // The server already matched what it was searched for; only the entries added here need matching.
    const matches =
      def.suggestions === 'searched'
        ? [...suggested, ...filterByText(unlisted, state)]
        : filterByText(all as SelectionOption[], state);
    if (!typed) return matches;
    const exact = matches.filter((option) => matchesTyped(option, typed));
    const others = matches.filter((option) => !exact.includes(option));
    const add: SelectionOption[] =
      def.freeTyped && !exact.length ? [{ value: typedValue(typed), text: typed, add: true }] : [];
    // Enter takes the first option: for a code, the one typed; for a name, the best match.
    return def.codes ? [...exact, ...add, ...others] : [...exact, ...others, ...add];
  };

  const excludes = value.op === 'noneOf';
  const tone = excludes ? 'error' : 'primary';
  const placeholder =
    def.suggestions === 'none' ? `Type a ${def.noun}, press Enter` : `Search ${def.label.toLowerCase()}`;

  return (
    <Stack spacing={1.5}>
      <ConditionToggle
        label={`${def.label} condition`}
        value={value.op}
        options={selectionOpsFor(def.field).map((op) => ({
          ...op,
          color: op.value === 'noneOf' ? ('error' as const) : ('primary' as const),
        }))}
        onChange={(op) => onChange({ ...value, op })}
      />

      <Autocomplete<SelectionOption, true, true, boolean>
        open
        multiple
        disableClearable
        disablePortal
        disableCloseOnSelect
        autoHighlight
        forcePopupIcon={false}
        freeSolo={Boolean(def.freeTyped)}
        size="small"
        options={options}
        value={selected}
        loading={loading}
        loadingText={`Loading ${def.label.toLowerCase()}…`}
        noOptionsText={failed ? null : `No matching ${def.noun}`}
        inputValue={inputValue}
        // Only typing changes the text: after an option is chosen what was typed stays, so several
        // matches of one search can be checked in a row.
        onInputChange={(_, next, reason) => {
          if (reason === 'input') setInputValue(next);
        }}
        onChange={(_, next, reason) => {
          setValues(next.map((entry) => (typeof entry === 'string' ? typedValue(entry) : entry.value)));
          // Typed text that became an entry is done with; clear it for the next one.
          const last = next[next.length - 1];
          if (reason === 'createOption' || (typeof last !== 'string' && last?.add)) setInputValue('');
        }}
        // The popover owns closing: Escape cancels the edit, and nothing else closes the options.
        onClose={(_, reason) => {
          if (reason === 'escape') onCancel();
        }}
        getOptionLabel={(option) => (typeof option === 'string' ? option : option.text)}
        getOptionKey={(option) => (typeof option === 'string' ? option : filterValueKey(option.value))}
        isOptionEqualToValue={(option, chosen) => filterValueKey(option.value) === filterValueKey(chosen.value)}
        filterOptions={filterOptions}
        renderOption={({ key, ...optionProps }, option, { selected: checked }) => (
          <Box component="li" key={key} {...optionProps} sx={{ gap: 0.5, fontSize: 14, minHeight: '34px !important' }}>
            {option.add ? (
              <>
                <AddIcon sx={{ fontSize: 18, mx: '7px', color: 'primary.main' }} />
                <span>
                  Add <b>“{option.value.label}”</b>
                </span>
              </>
            ) : (
              <>
                <Checkbox checked={checked} size="small" color={tone} tabIndex={-1} disableRipple sx={{ p: 0.5 }} />
                {option.text}
              </>
            )}
          </Box>
        )}
        renderValue={(chosen, getItemProps) =>
          chosen.map((entry, index) => {
            const { key, ...chipProps } = getItemProps({ index });
            return (
              <Chip
                key={key}
                {...chipProps}
                size="small"
                variant="outlined"
                color={tone}
                label={typeof entry === 'string' ? entry : filterValueLabel(def.field, entry.value)}
              />
            );
          })
        }
        renderInput={(params) => (
          <TextField
            {...params}
            inputRef={inputRef}
            placeholder={value.values.length ? undefined : placeholder}
            onPaste={handlePaste}
            slotProps={{ htmlInput: { ...params.inputProps, 'aria-label': `${def.label} values` } }}
          />
        )}
        slots={{ popper: InlineOptions }}
        slotProps={{
          paper: { elevation: 0, square: true, sx: { mt: 0.5, mx: -2, bgcolor: 'transparent' } },
          listbox: {
            sx: {
              maxHeight: 238,
              px: 1,
              py: 0,
              '& .MuiAutocomplete-option': { borderRadius: 1, px: 1, py: 0.25 },
              // The checkbox already says an option is chosen; keep the row tint for the keyboard's place.
              '& .MuiAutocomplete-option[aria-selected="true"]:not(.Mui-focused)': { bgcolor: 'transparent' },
              '& .MuiAutocomplete-option[aria-selected="true"].Mui-focused': { bgcolor: 'action.hover' },
            },
          },
        }}
        // Many chosen entries would push the options out of view; let the chips scroll instead.
        sx={{ '& .MuiAutocomplete-inputRoot': { maxHeight: 108, overflowY: 'auto' } }}
      />

      {failed ? (
        <Typography variant="caption" color="error">
          Couldn’t load the options. Close this filter and open it again to retry.
        </Typography>
      ) : (
        <EditorHint def={def} />
      )}
    </Stack>
  );
}

function EditorHint({ def }: { def: SelectionFilterDef }): ReactElement | null {
  let hint: string;
  if (def.codes) {
    hint = 'Press Enter after each code, or paste a list to add several at once.';
    if (def.suggestions === 'searched') {
      hint = `Type at least ${CODE_SEARCH_MIN_LENGTH} characters to search. ${hint}`;
    }
  } else if (def.suggestions === 'none') {
    hint = `Press Enter after each ${def.noun}. The start of a name matches too.`;
  } else if (def.suggestions === 'searched' && def.freeTyped) {
    hint = `Matches the name on the claim. You can also type the start of a name and add it.`;
  } else {
    return null;
  }
  return (
    <Typography variant="caption" color="text.secondary">
      {hint}
    </Typography>
  );
}

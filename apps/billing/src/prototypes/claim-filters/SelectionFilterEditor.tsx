import { Add as AddIcon } from '@mui/icons-material';
import { Autocomplete, Box, Checkbox, Chip, createFilterOptions, Stack, TextField, Typography } from '@mui/material';
import { ClipboardEvent, ReactElement, useEffect, useState } from 'react';
import { ConditionToggle } from './ConditionToggle';
import { FilterDef, SELECTION_CONDITIONS } from './filterCatalog';
import { SelectionFilterValue } from './filterValues';
import { InlineOptions } from './InlineOptions';
import { getFilterOptions } from './mockData';
import { useFocusOnMount } from './useFocusOnMount';

interface SelectionOption {
  value: string;
  // Stands for the typed text, which isn't among the suggestions: choosing it adds that text.
  add?: boolean;
}

const filterSuggestions = createFilterOptions<SelectionOption>({ stringify: (option) => option.value });

// Pasted code lists come separated by commas, semicolons or white space.
const splitCodes = (text: string): string[] => text.split(/[\s,;]+/).filter(Boolean);

// How long the prototype pretends a loaded list takes to arrive, to show the loading state.
const MOCK_LOAD_MS = 350;
const loadedOnce = new Set<string>();

interface SelectionFilterEditorProps {
  def: FilterDef;
  value: SelectionFilterValue;
  onChange: (value: SelectionFilterValue) => void;
  // Escape, pressed in the input.
  onCancel: () => void;
}

// Editor for a Selection filter: a condition and a multi-select Autocomplete whose chips are blue
// while the condition keeps claims and red while it leaves them out.
export function SelectionFilterEditor({ def, value, onChange, onCancel }: SelectionFilterEditorProps): ReactElement {
  const inputRef = useFocusOnMount();
  const [inputValue, setInputValue] = useState('');
  const [loading, setLoading] = useState(def.suggestions === 'loaded' && !loadedOnce.has(def.id));

  useEffect(() => {
    if (!loading) return;
    const timer = window.setTimeout(() => {
      loadedOnce.add(def.id);
      setLoading(false);
    }, MOCK_LOAD_MS);
    return () => window.clearTimeout(timer);
  }, [loading, def.id]);

  const normalize = (entry: string): string => (def.codes ? entry.trim().toUpperCase() : entry.trim());

  // A chosen entry may not be among the suggestions (typed in, or since removed); keep it listed so
  // it can be unchecked from the list as well as from its chip. A filter with no suggestions lists
  // nothing: its chips are the whole of what's chosen.
  const suggested = loading ? [] : getFilterOptions(def.id);
  const listed = def.suggestions === 'none' ? [] : [...new Set([...suggested, ...value.values])];
  const options: SelectionOption[] = listed.map((entry) => ({ value: entry }));
  const selected = value.values.map((entry) => ({ value: entry }));

  const setValues = (entries: string[]): void =>
    onChange({ ...value, values: [...new Set(entries.map(normalize).filter(Boolean))] });

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>): void => {
    if (!def.codes) return;
    const codes = splitCodes(event.clipboardData.getData('text'));
    if (codes.length < 2) return;
    event.preventDefault();
    setValues([...value.values, ...codes]);
    setInputValue('');
  };

  const excludes = value.condition === 'noneOf';
  const noun = def.noun ?? 'value';
  const placeholder = def.suggestions === 'none' ? `Type a ${noun}, press Enter` : `Search ${def.label.toLowerCase()}`;

  return (
    <Stack spacing={1.5}>
      <ConditionToggle
        label={`${def.label} condition`}
        value={value.condition}
        options={SELECTION_CONDITIONS.map((condition) => ({
          ...condition,
          color: condition.value === 'noneOf' ? ('error' as const) : ('primary' as const),
        }))}
        onChange={(condition) => onChange({ ...value, condition })}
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
        noOptionsText={`No matching ${noun}`}
        inputValue={inputValue}
        // Choosing an option resets the input; keep what was typed so several matches of one
        // search can be checked in a row.
        onInputChange={(_, next, reason) => {
          if (reason !== 'reset') setInputValue(next);
        }}
        onChange={(_, next, reason) => {
          const entries = next.map((entry) => (typeof entry === 'string' ? entry : entry.value));
          setValues(entries);
          // Typed text that became an entry is done with; clear it for the next one.
          const last = next[next.length - 1];
          if (reason === 'createOption' || (typeof last !== 'string' && last?.add)) setInputValue('');
        }}
        // The popover owns closing: Escape cancels the edit, and nothing else closes the options.
        onClose={(_, reason) => {
          if (reason === 'escape') onCancel();
        }}
        getOptionLabel={(option) => (typeof option === 'string' ? option : option.value)}
        isOptionEqualToValue={(option, chosen) => option.value === chosen.value}
        filterOptions={(all, state) => {
          const matches = filterSuggestions(all, state);
          const typed = normalize(state.inputValue);
          const known = all.some((option) => option.value.toLowerCase() === typed.toLowerCase());
          if (def.freeTyped && typed && !known) matches.push({ value: typed, add: true });
          return matches;
        }}
        renderOption={(props, option, { selected: checked }) => {
          const { key, ...optionProps } = props as typeof props & { key: string };
          return (
            <Box
              component="li"
              key={key}
              {...optionProps}
              sx={{ gap: 0.5, fontSize: 14, minHeight: '34px !important' }}
            >
              {option.add ? (
                <>
                  <AddIcon sx={{ fontSize: 18, mx: '7px', color: 'primary.main' }} />
                  <span>
                    Add <b>“{option.value}”</b>
                  </span>
                </>
              ) : (
                <>
                  <Checkbox
                    checked={checked}
                    size="small"
                    color={excludes ? 'error' : 'primary'}
                    tabIndex={-1}
                    disableRipple
                    sx={{ p: 0.5 }}
                  />
                  {option.value}
                </>
              )}
            </Box>
          );
        }}
        renderValue={(chosen, getItemProps) =>
          chosen.map((entry, index) => {
            const { key, ...chipProps } = getItemProps({ index });
            return (
              <Chip
                key={key}
                {...chipProps}
                size="small"
                variant="outlined"
                color={excludes ? 'error' : 'primary'}
                label={typeof entry === 'string' ? entry : entry.value}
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
            aria-label={`${def.label} values`}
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

      {def.suggestions === 'none' && (
        <Typography variant="caption" color="text.secondary">
          {def.codes
            ? 'Press Enter after each code, or paste a list to add several at once.'
            : `Press Enter after each ${noun}. Part of a name matches too.`}
        </Typography>
      )}
    </Stack>
  );
}

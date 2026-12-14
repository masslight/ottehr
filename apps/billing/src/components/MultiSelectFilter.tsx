import { Autocomplete, AutocompleteRenderValueGetItemProps, TextField } from '@mui/material';
import { Fragment, ReactElement } from 'react';

interface FilterOption<T extends string> {
  value: T;
  label: string;
}

type FilterTagProps = Omit<ReturnType<AutocompleteRenderValueGetItemProps<true>>, 'key'>;

interface MultiSelectFilterProps<T extends string> {
  label: string;
  options: FilterOption<T>[];
  value: T[];
  onChange: (value: T[]) => void;
  minWidth: number;
  maxWidth?: number;
  disabled?: boolean;
  // Draws an option in the list and, when given tagProps, as a selected tag.
  renderChip?: (option: FilterOption<T>, tagProps?: FilterTagProps) => ReactElement;
}

// An empty selection means "All". Styled like the searchable filters (Service, Payer, ...).
export function MultiSelectFilter<T extends string>({
  label,
  options,
  value,
  onChange,
  minWidth,
  maxWidth = 300,
  disabled,
  renderChip,
}: MultiSelectFilterProps<T>): ReactElement {
  // A chosen value can be missing from the options (e.g. a restored tag before the tags load), so
  // fall back to showing the raw value rather than dropping it.
  const selected = value.map((v) => options.find((o) => o.value === v) ?? { value: v, label: v });
  return (
    <Autocomplete
      multiple
      disableCloseOnSelect
      limitTags={1}
      size="small"
      options={options}
      getOptionLabel={(o) => o.label}
      value={selected}
      onChange={(_, v) => onChange(v.map((o) => o.value))}
      renderInput={(params) => <TextField {...params} label={label} />}
      isOptionEqualToValue={(o, v) => o.value === v.value}
      renderValue={
        renderChip &&
        ((selectedOptions, getItemProps) =>
          selectedOptions.map((option, index) => {
            const { key, ...tagProps } = getItemProps({ index });
            return <Fragment key={key}>{renderChip(option, tagProps)}</Fragment>;
          }))
      }
      renderOption={
        renderChip &&
        (({ key, ...optionProps }, option) => (
          <li key={key} {...optionProps}>
            {renderChip(option)}
          </li>
        ))
      }
      disabled={disabled}
      sx={{ minWidth, maxWidth }}
    />
  );
}

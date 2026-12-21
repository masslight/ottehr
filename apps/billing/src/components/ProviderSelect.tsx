import { Autocomplete, AutocompleteInputChangeReason, AutocompleteRenderInputParams, TextField } from '@mui/material';
import {
  HTMLAttributes,
  ReactElement,
  ReactNode,
  Ref,
  SyntheticEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { BillingProviderOption } from 'utils/lib/types/data/billing/billing.types';
import { formatTaxId } from 'utils/lib/utils/convert';
import { searchBillingProviders } from '../api/api';
import { useApiClients } from '../hooks/useAppClients';
import { useProviderOptionsSearch } from '../hooks/useOptionSearch';

// Searchable provider picker over the rendering/billing provider reference resources (the ones the
// provider management pages list). It stores the encoded FHIR reference "Practitioner/<id>" /
// "Organization/<id>" — the value the rules engine's provider readers/writers round-trip — while
// displaying the provider's name and NPI. Selecting only real reference resources (no free text)
// is the point; a stored ref whose resource has been deleted renders as the raw reference and the
// server rejects it with a clear message on the next save.

interface ProviderRefOption {
  ref: string;
  name: string;
  npi?: string;
  taxId?: string;
}

interface ProviderSelectProps {
  // Which provider list to search: the same role tag the save-time check enforces.
  providerRole: 'rendering' | 'billing';
  individualsOnly?: boolean;
  multiple: boolean;
  value: string | string[] | null | undefined;
  onChange: (value: string | string[]) => void;
  label?: string;
  required?: boolean;
  // Validation display + react-hook-form focus ref, for use inside Controller-registered forms.
  error?: boolean;
  helperText?: ReactNode;
  inputRef?: Ref<HTMLInputElement>;
  // label providers "Name (Tax ID 12-3456789, NPI 1234567890)" — how a remit names its payee
  showTaxId?: boolean;
  fullWidth?: boolean;
}

const toRef = (provider: BillingProviderOption): string =>
  `${provider.kind === 'organization' ? 'Organization' : 'Practitioner'}/${provider.id}`;

const toOption = (provider: BillingProviderOption): ProviderRefOption => ({
  ref: toRef(provider),
  name: provider.name,
  npi: provider.npi || undefined,
  taxId: provider.taxId || undefined,
});

const optionLabel = (option: ProviderRefOption, showTaxId?: boolean): string => {
  if (!option.name) return option.ref;
  const ids = [
    showTaxId && option.taxId ? `Tax ID ${formatTaxId(option.taxId)}` : '',
    option.npi ? `NPI ${option.npi}` : '',
  ].filter(Boolean);
  return ids.length ? `${option.name} (${ids.join(', ')})` : option.name;
};

// The shared debounced provider search plus a memory of providers we've seen, so a selected
// provider keeps its label after the option list changes. Stored refs the search hasn't surfaced
// (an edited rule) are resolved by id once, so they render readably instead of as a bare reference.
function useProviderSearch(
  providerRole: 'rendering' | 'billing',
  value: string | string[] | null | undefined,
  individualsOnly?: boolean
): {
  options: ProviderRefOption[];
  known: Record<string, ProviderRefOption>;
  search: (query?: string) => void;
} {
  const { oystehrZambda } = useApiClients();
  const { options: searched, search } = useProviderOptionsSearch(providerRole);
  const [known, setKnown] = useState<Record<string, ProviderRefOption>>({});
  // Refs we've already tried to resolve by id — a deleted resource must not be re-fetched forever.
  const attempted = useRef(new Set<string>());

  const options = useMemo(
    () => searched.filter((provider) => !individualsOnly || provider.kind === 'individual').map(toOption),
    [searched, individualsOnly]
  );

  useEffect(() => {
    if (options.length === 0) return;
    setKnown((prev) => {
      const next = { ...prev };
      options.forEach((option) => (next[option.ref] = option));
      return next;
    });
  }, [options]);

  useEffect(() => {
    if (!oystehrZambda) return;
    const stored = Array.isArray(value) ? value : value ? [value] : [];
    for (const ref of stored) {
      if (known[ref] || attempted.current.has(ref)) continue;
      attempted.current.add(ref);
      const id = getIdFromReference(ref);
      if (!id) continue;
      searchBillingProviders(oystehrZambda, { providerType: providerRole, providerId: id })
        .then((res) => {
          const match = (res.providers ?? []).find((provider) => toRef(provider) === ref);
          if (match) setKnown((prev) => ({ ...prev, [toRef(match)]: toOption(match) }));
        })
        .catch(() => undefined);
    }
  }, [value, known, oystehrZambda, providerRole]);

  return { options, known, search };
}

// Resolve a stored ref to a display option, falling back to a synthetic option showing the raw ref.
const resolve = (
  ref: string,
  known: Record<string, ProviderRefOption>,
  options: ProviderRefOption[]
): ProviderRefOption => known[ref] ?? options.find((option) => option.ref === ref) ?? { ref, name: '' };

export function ProviderSelect({
  providerRole,
  individualsOnly,
  multiple,
  value,
  onChange,
  label = 'Provider',
  required,
  error,
  helperText,
  inputRef,
  showTaxId,
  fullWidth,
}: ProviderSelectProps): ReactElement {
  const { options, known, search } = useProviderSearch(providerRole, value, individualsOnly);
  const labelOf = (option: ProviderRefOption): string => optionLabel(option, showTaxId);

  // Props shared by the single- and multi-select variants (the PayerSelect pattern).
  const shared = {
    size: 'small' as const,
    fullWidth,
    filterOptions: (x: ProviderRefOption[]): ProviderRefOption[] => x,
    isOptionEqualToValue: (option: ProviderRefOption, v: ProviderRefOption): boolean => option.ref === v.ref,
    getOptionLabel: labelOf,
    renderOption: (props: HTMLAttributes<HTMLLIElement>, option: ProviderRefOption): ReactElement => (
      <li {...props} key={option.ref}>
        {labelOf(option)}
      </li>
    ),
    onOpen: () => search(),
    onInputChange: (_: SyntheticEvent, v: string, reason: AutocompleteInputChangeReason): void => {
      if (reason === 'input') search(v || undefined);
    },
    renderInput: (params: AutocompleteRenderInputParams): ReactElement => (
      <TextField
        {...params}
        label={label}
        placeholder="Search providers…"
        required={required}
        error={error}
        helperText={helperText}
        inputRef={inputRef}
      />
    ),
  };

  if (multiple) {
    const refs = Array.isArray(value) ? value : value ? [value] : [];
    const selected = refs.map((ref) => resolve(ref, known, options));
    const merged = [...selected.filter((s) => !options.some((option) => option.ref === s.ref)), ...options];
    return (
      <Autocomplete<ProviderRefOption, true, false, false>
        {...shared}
        multiple
        options={merged}
        value={selected}
        onChange={(_, opts) => onChange(opts.map((option) => option.ref))}
        sx={{ minWidth: 280 }}
      />
    );
  }

  const ref = typeof value === 'string' ? value : '';
  const selected = ref ? resolve(ref, known, options) : null;
  const merged = selected && !options.some((option) => option.ref === selected.ref) ? [selected, ...options] : options;
  return (
    <Autocomplete<ProviderRefOption, false, false, false>
      {...shared}
      options={merged}
      value={selected}
      onChange={(_, option) => onChange(option?.ref ?? '')}
      sx={{ minWidth: 260 }}
    />
  );
}

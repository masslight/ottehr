import { Autocomplete, AutocompleteRenderInputParams, Box, TextField, Typography } from '@mui/material';
import { HTMLAttributes, ReactElement, ReactNode, Ref, useCallback, useEffect, useState } from 'react';
import { SYSTEM_MANAGED_TAGS } from 'utils/lib/types/data/billing/system-tags';
import { searchBillingTags } from '../api/api';
import { useApiClients } from '../hooks/useAppClients';

// Tag picker for the rules builder: only tags that exist in the tags feature can be chosen (no free
// text), matching save-billing-rules' server-side check. The tag list is small and loads once on
// first open (the Tags page precedent) with MUI's client-side filtering. System-managed tags are
// always offered even while the tag list is unavailable (they are built into the system), and a
// stored-but-deleted tag stays visible so an existing rule renders faithfully — the server rejects
// it with a clear message on the next save.

interface TagOption {
  name: string;
  description: string;
  isSystemTag?: boolean;
}

interface TagSelectProps {
  value: string | null | undefined;
  onChange: (value: string) => void;
  label?: string;
  required?: boolean;
  error?: boolean;
  helperText?: ReactNode;
  // react-hook-form field ref, so shouldFocusError can focus this input on a failed submit.
  inputRef?: Ref<HTMLInputElement>;
  // System-managed tags describe claims; a picker for another kind of record leaves them out.
  includeSystemTags?: boolean;
  // Names offered besides the defined tags, e.g. the tags applied to the records being edited, so
  // one whose definition was renamed or deleted can still be picked.
  extraTagNames?: string[];
}

const SYSTEM_TAG_FALLBACK_OPTIONS: TagOption[] = SYSTEM_MANAGED_TAGS.map((tag) => ({
  name: tag.name,
  description: tag.description,
  isSystemTag: true,
}));

export function TagSelect({
  value,
  onChange,
  label = 'Tag',
  required,
  error,
  helperText,
  inputRef,
  includeSystemTags = true,
  extraTagNames,
}: TagSelectProps): ReactElement {
  const { oystehrZambda } = useApiClients();
  const [fetched, setFetched] = useState<TagOption[] | undefined>(undefined);

  const load = useCallback(async (): Promise<void> => {
    if (fetched || !oystehrZambda) return;
    try {
      const res = await searchBillingTags(oystehrZambda);
      setFetched(
        (res.tags ?? []).map((tag) => ({ name: tag.name, description: tag.description, isSystemTag: tag.isSystemTag }))
      );
    } catch {
      setFetched([]);
    }
  }, [fetched, oystehrZambda]);

  // Load once on component mount
  useEffect(() => {
    void load();
  }, [load]);

  // Fetched tags win the dedupe (a stored system tag carries its stored description); the stored
  // value is appended last so it renders even when its definition has been deleted.
  const stored = value?.trim();
  const seen = new Set<string>();
  const options = [
    ...(fetched ?? []),
    ...SYSTEM_TAG_FALLBACK_OPTIONS,
    ...(extraTagNames ?? []).map((name) => ({ name, description: '' })),
    ...(stored ? [{ name: stored, description: '' }] : []),
  ].filter((option: TagOption) => {
    if (!includeSystemTags && option.isSystemTag) return false;
    if (seen.has(option.name)) return false;
    seen.add(option.name);
    return true;
  });

  const selected = stored ? options.find((option) => option.name === stored) ?? null : null;

  return (
    <Autocomplete<TagOption, false, false, false>
      size="small"
      options={options}
      value={selected}
      onOpen={() => void load()}
      onChange={(_, option) => onChange(option?.name ?? '')}
      isOptionEqualToValue={(option, v) => option.name === v.name}
      getOptionLabel={(option) => option.name}
      renderOption={(props: HTMLAttributes<HTMLLIElement>, option) => (
        <li {...props} key={option.name}>
          <Box>
            <Typography variant="body2">{option.name}</Typography>
            {option.description && (
              <Typography variant="caption" color="text.secondary" display="block">
                {option.description}
              </Typography>
            )}
          </Box>
        </li>
      )}
      renderInput={(params: AutocompleteRenderInputParams) => (
        <TextField
          {...params}
          label={label}
          placeholder="Select a tag…"
          required={required}
          error={error}
          helperText={helperText}
          inputRef={inputRef}
        />
      )}
      sx={{ minWidth: 240 }}
    />
  );
}

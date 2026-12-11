import { Autocomplete, Box, PopperProps, TextField } from '@mui/material';
import { FC, HTMLAttributes, ReactNode, useState } from 'react';
import { useDebounce } from 'src/shared/hooks/useDebounce';
import { formatPharmacyAddress } from 'utils/lib/helpers/erx-pharmacy';
import { ErxPharmacy } from 'utils/lib/types/api/erx-search.types';
import { usePharmaciesByNcpdpId, usePharmacyDirectory } from '../../../shared/hooks/useErxPharmacies';

/** A row in the list: a pharmacy a prescription can be sent to, under its group. */
interface PharmacyOption {
  group: string;
  pharmacy: ErxPharmacy;
}

// The directory is searched from the third character.
const MIN_QUERY_LENGTH = 3;

/** The list sits in the popover under the field, as in the mockup, rather than floating: so not in MUI's popper
 * class, which positions it absolutely. */
const InlineList: FC<PopperProps> = ({ open, children }) =>
  open ? <Box sx={{ mt: '6px' }}>{children as ReactNode}</Box> : null;

const ListPaper: FC<HTMLAttributes<HTMLElement>> = ({ children, className }) => (
  <Box
    className={className}
    sx={{
      fontSize: '14px',
      '& .MuiAutocomplete-noOptions': { padding: '8px 12px' },
      '& .MuiAutocomplete-noOptions:empty': { display: 'none' },
    }}
  >
    {children}
  </Box>
);

/** The patient's saved pharmacy, as the directory pharmacy with its NCPDP ID. */
export interface OnFilePharmacy {
  firstName?: string;
  pharmacy: ErxPharmacy;
}

export const PharmacySearch: FC<{
  onPick: (pharmacy: ErxPharmacy) => void;
  /** Before anything is typed: the patient's saved pharmacy, when it can be e-prescribed to... */
  onFile?: OnFilePharmacy;
  /** ...and the pharmacies this visit's prescriptions went to, by NCPDP ID, those that can still be e-prescribed to. */
  sentBefore?: { ncpdpId: string; name?: string }[];
  /** What's typed lists the pharmacies nearest this zip first. */
  nearZipCode?: string;
}> = ({ onPick, onFile, sentBefore = [], nearZipCode }) => {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const { debounce } = useDebounce(450);
  const typed = query.trim();
  const searched = debouncedQuery.trim();
  const directoryResults = usePharmacyDirectory(
    searched.length >= MIN_QUERY_LENGTH ? { query: searched, nearZipCode } : undefined
  );
  const sent = usePharmaciesByNcpdpId(
    sentBefore.map(({ ncpdpId }) => ncpdpId).filter((ncpdpId) => ncpdpId !== onFile?.pharmacy.ncpdpId)
  );

  const beforeTyping: PharmacyOption[] = [
    ...(onFile ? [{ group: `On file for ${onFile.firstName ?? 'the patient'}`, pharmacy: onFile.pharmacy }] : []),
    ...sent.map((pharmacy) => ({ group: 'Sent to before', pharmacy })),
  ];

  const options: PharmacyOption[] = !typed
    ? beforeTyping
    : typed.length < MIN_QUERY_LENGTH
    ? []
    : (directoryResults.data ?? []).map((pharmacy) => ({ group: 'Pharmacies', pharmacy }));
  const error = directoryResults.error?.message;
  // Why the list is empty.
  const status = error ? (
    <Box component="span" sx={{ color: 'error.main' }}>
      {error}
    </Box>
  ) : typed.length < MIN_QUERY_LENGTH ? null : debouncedQuery !== query || directoryResults.isFetching ? (
    'Searching…'
  ) : (
    'Nothing found for this search criteria'
  );

  return (
    <Box sx={{ width: 360, pt: 0.5 }}>
      <Autocomplete<PharmacyOption>
        open
        disablePortal
        autoHighlight
        // The list is always open, so there is nothing to toggle.
        forcePopupIcon={false}
        PopperComponent={InlineList}
        PaperComponent={ListPaper}
        options={options}
        filterOptions={(items) => items}
        groupBy={(option) => option.group}
        getOptionLabel={(option) => `${option.pharmacy.name} - ${formatPharmacyAddress(option.pharmacy)}`}
        renderOption={(props, option) => (
          <li {...props} key={option.pharmacy.ncpdpId}>
            <span>{option.pharmacy.name}</span>
            <Box component="span" sx={{ fontSize: '12.5px', color: 'text.secondary' }}>
              {formatPharmacyAddress(option.pharmacy)}
            </Box>
          </li>
        )}
        ListboxProps={{
          sx: {
            p: 0,
            // Short enough to fit the 360px popup card under the field, so only the list scrolls.
            maxHeight: 240,
            '& .MuiAutocomplete-option': {
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: '2px',
              padding: '6px 12px',
              minHeight: 'auto',
              fontWeight: 400,
            },
            '& .MuiAutocomplete-groupLabel': {
              backgroundColor: 'background.default',
              color: 'primary.dark',
              fontSize: '11.5px',
              fontWeight: 700,
              letterSpacing: '.03em',
              textTransform: 'uppercase',
              lineHeight: 'normal',
              padding: '4px 12px',
            },
          },
        }}
        inputValue={query}
        onInputChange={(_event, value, reason) => {
          // A pick, or leaving the field, keeps what was typed (MUI reports them as selectOption and blur).
          if (reason === 'reset' || reason === 'selectOption' || reason === 'blur') return;
          setQuery(value);
          debounce(() => setDebouncedQuery(value));
        }}
        value={null}
        onChange={(_event, option) => {
          if (option) onPick(option.pharmacy);
        }}
        noOptionsText={status}
        renderInput={(params) => (
          <TextField
            {...params}
            size="small"
            label="Pharmacy"
            placeholder="Search by name, zip, phone or NCPDP ID"
            sx={{ '& .MuiInputBase-input': { fontSize: '14px' } }}
          />
        )}
      />
    </Box>
  );
};

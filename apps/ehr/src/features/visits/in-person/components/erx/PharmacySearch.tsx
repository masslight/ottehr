import { Autocomplete, Box, PopperProps, TextField, Tooltip } from '@mui/material';
import { createContext, FC, HTMLAttributes, ReactNode, useContext, useState } from 'react';
import { useDebounce } from 'src/shared/hooks/useDebounce';
import { directoryPharmacyToResult } from 'utils/lib/helpers/erx-pharmacy-match';
import { formatPhoneNumberDisplay } from 'utils/lib/helpers/helpers';
import { PharmacyDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import { PharmacySearchResult } from 'utils/lib/types/api/erx-search.types';
import { usePharmaciesByNcpdpId, usePharmacyDirectory } from '../../../shared/hooks/useErxPharmacies';

// The mockup's colors (erx-pharmacy-picker.html).
const COLORS = {
  label: '#0F347C',
  tint: '#F3F6FA',
  faint: 'rgba(0,0,0,.45)',
  muted: 'rgba(0,0,0,.6)',
  on: 'rgba(25,118,210,.06)',
  okBg: '#EDF7ED',
  ok: '#2E7D32',
  warnBg: '#FFF4E5',
  no: '#B26A00',
  warnText: '#5F2B00',
};

/** A row in the list: a directory pharmacy, with whether it can e-prescribe before anything is typed. */
interface PharmacyOption {
  key: string;
  name: string;
  address: string;
  group: string;
  /** Undefined when it can't be e-prescribed to. */
  pharmacy?: PharmacySearchResult;
  /** The eRx chip: shown once known. */
  erx?: boolean;
}

// The directory is searched from the third character.
const MIN_QUERY_LENGTH = 3;

const SEARCHING = 'Searching…';

/** Warning shown between the field and the list. */
const NoticeContext = createContext<ReactNode>(null);

/** The list sits in the popover under the field, as in the mockup, rather than floating: so not in MUI's popper
 * class, which positions it absolutely. */
const InlineList: FC<PopperProps> = ({ open, children }) =>
  open ? <Box sx={{ mt: '6px' }}>{children as ReactNode}</Box> : null;

const ListPaper: FC<HTMLAttributes<HTMLElement>> = ({ children, className }) => {
  const notice = useContext(NoticeContext);
  return (
    <Box
      className={className}
      sx={{
        fontSize: '14px',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        '& .MuiAutocomplete-noOptions, & .MuiAutocomplete-loading': { padding: '8px 12px' },
        '& .MuiAutocomplete-noOptions:empty': { display: 'none' },
      }}
    >
      {notice}
      <div>{children}</div>
    </Box>
  );
};

const Chip: FC<{ erx: boolean }> = ({ erx }) => (
  <Box
    component="span"
    sx={{
      fontSize: '11.5px',
      fontWeight: 500,
      borderRadius: '10px',
      padding: '1px 8px',
      whiteSpace: 'nowrap',
      gridRow: 1,
      gridColumn: 2,
      ...(erx
        ? { backgroundColor: COLORS.okBg, color: COLORS.ok }
        : { backgroundColor: COLORS.warnBg, color: COLORS.no }),
    }}
  >
    {erx ? 'eRx ✓' : "Can't e-prescribe"}
  </Box>
);

export interface OnFilePharmacy {
  firstName?: string;
  saved: PharmacyDTO;
  /** Its directory match: null when there is none, undefined while it's being looked up. */
  pharmacy: PharmacySearchResult | null | undefined;
  /** More than one directory pharmacy matches it: its zip, and the matches an order can go to. */
  several?: { zipCode?: string; matches: PharmacySearchResult[] };
}

/** The saved pharmacy matches more than one directory pharmacy: those matches, then those in its zip. */
interface Notice {
  text: string;
  zipCode?: string;
  matches: { name: string; pharmacies: PharmacySearchResult[] };
}

const severalNotice = (name: string, zipCode: string | undefined, pharmacies: PharmacySearchResult[]): Notice => ({
  text: `More than one pharmacy matches ${name}. Pick the right one below.`,
  zipCode,
  matches: { name, pharmacies },
});

export const PharmacySearch: FC<{
  onPick: (pharmacy: PharmacySearchResult) => void;
  /** Why a pharmacy can't be picked, if it can't: it shows disabled, saying why on hover. */
  unavailable?: (pharmacy: PharmacySearchResult) => string | undefined;
  /** Before anything is typed: the patient's saved pharmacy... */
  onFile?: OnFilePharmacy;
  /** ...and the pharmacies this visit's prescriptions went to, by NCPDP ID. */
  sentBefore?: { ncpdpId: string; name?: string }[];
  /** What's typed lists the pharmacies nearest this zip first. */
  nearZipCode?: string;
}> = ({ onPick, unavailable, onFile, sentBefore = [], nearZipCode }) => {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const { debounce } = useDebounce(450);
  const typed = query.trim();
  const searched = debouncedQuery.trim();
  // Before anything is typed, a saved pharmacy matching more than one lists its matches.
  const notice =
    onFile?.several && !typed
      ? severalNotice(onFile.saved.name, onFile.several.zipCode, onFile.several.matches)
      : undefined;
  const sameZip = usePharmacyDirectory(notice?.zipCode ? { zipCode: notice.zipCode } : undefined);
  const directoryResults = usePharmacyDirectory(
    searched.length >= MIN_QUERY_LENGTH ? { query: searched, nearZipCode } : undefined
  );
  const sent = usePharmaciesByNcpdpId(
    sentBefore.map(({ ncpdpId }) => ncpdpId).filter((ncpdpId) => ncpdpId !== onFile?.pharmacy?.ncpdpId)
  );

  const sentOptions: PharmacyOption[] = sent.map(({ ncpdpId, row, status }) => {
    const pharmacy = row && directoryPharmacyToResult(row);
    return {
      key: ncpdpId,
      group: 'Sent to before',
      name: row?.name ?? sentBefore.find((item) => item.ncpdpId === ncpdpId)?.name ?? ncpdpId,
      address: pharmacy?.address ?? '',
      pharmacy,
      erx: status === 'success' ? Boolean(pharmacy) : undefined,
    };
  });
  const beforeTyping: PharmacyOption[] = [
    ...(onFile
      ? [
          {
            key: 'on-file',
            group: `On file for ${onFile.firstName ?? 'the patient'}`,
            name: `${onFile.pharmacy?.name ?? onFile.saved.name} (preferred)`,
            address: onFile.pharmacy?.address ?? onFile.saved.address,
            pharmacy: onFile.pharmacy ?? undefined,
            erx: onFile.pharmacy === undefined ? undefined : onFile.pharmacy !== null,
          },
        ]
      : []),
    ...sentOptions,
  ];

  const matched = notice?.matches.pharmacies ?? [];
  // Before typing, the pharmacies sent to before still show, under the saved pharmacy's matches (decision 196).
  const sentUnder = sentOptions.filter(({ key }) => !matched.some((match) => match.ncpdpId === key));
  const options: PharmacyOption[] = notice
    ? [
        // With the phone, which may be all that tells them apart.
        ...matched.map((pharmacy) => ({
          key: pharmacy.ncpdpId,
          group: `Matches ${notice.matches.name}`,
          name: pharmacy.name,
          address: [pharmacy.address, formatPhoneNumberDisplay(pharmacy.phone)].filter(Boolean).join(' · '),
          pharmacy,
        })),
        ...sentUnder,
        ...(sameZip.data ?? [])
          .filter(
            (pharmacy) =>
              !matched.some((match) => match.ncpdpId === pharmacy.ncpdpId) &&
              !sentUnder.some(({ key }) => key === pharmacy.ncpdpId)
          )
          .map((pharmacy) => ({
            key: pharmacy.ncpdpId,
            group: `Can receive e-prescriptions in ${notice.zipCode}`,
            name: pharmacy.name,
            address: pharmacy.address,
            pharmacy,
          })),
      ]
    : !typed
    ? beforeTyping
    : typed.length < MIN_QUERY_LENGTH
    ? []
    : (directoryResults.data ?? []).map((pharmacy) => ({
        key: pharmacy.ncpdpId,
        group: 'Pharmacies that take e-prescriptions',
        name: pharmacy.name,
        address: pharmacy.address,
        pharmacy,
      }));
  // A row with no directory match yet is still being looked up (no chip), else it has none.
  const whyNot = (option: PharmacyOption): string | undefined =>
    option.pharmacy
      ? unavailable?.(option.pharmacy)
      : option.erx === undefined
      ? 'Checking whether it takes e-prescriptions'
      : "Can't e-prescribe";
  const error = (notice ? sameZip.error : directoryResults.error)?.message;
  // Why the list is empty.
  const status = error ? (
    <Box component="span" sx={{ color: 'error.main' }}>
      {error}
    </Box>
  ) : notice ? (
    notice.zipCode ? (
      `No pharmacies in ${notice.zipCode} can receive e-prescriptions`
    ) : null
  ) : typed.length < MIN_QUERY_LENGTH ? null : debouncedQuery !== query || directoryResults.isFetching ? (
    SEARCHING
  ) : (
    'Nothing found for this search criteria'
  );

  return (
    <NoticeContext.Provider
      value={
        notice && (
          <Box
            sx={{
              borderRadius: '4px',
              padding: '8px 12px',
              fontSize: '13px',
              lineHeight: 1.5,
              backgroundColor: COLORS.warnBg,
              color: COLORS.warnText,
            }}
          >
            {notice.text}
          </Box>
        )
      }
    >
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
          loading={notice ? sameZip.isFetching : directoryResults.isFetching}
          loadingText={SEARCHING}
          filterOptions={(items) => items}
          groupBy={(option) => option.group}
          getOptionLabel={(option) => `${option.name} - ${option.address}`}
          getOptionDisabled={(option) => Boolean(whyNot(option))}
          isOptionEqualToValue={(option, value) => option.key === value.key}
          renderGroup={(params) => (
            <li key={params.key}>
              {params.group && (
                <Box
                  sx={{
                    backgroundColor: COLORS.tint,
                    fontSize: '11.5px',
                    fontWeight: 700,
                    color: COLORS.label,
                    letterSpacing: '.03em',
                    textTransform: 'uppercase',
                    padding: '4px 12px',
                    // Stays at the top while its rows scroll, as MUI's.
                    position: 'sticky',
                    top: 0,
                    zIndex: 1,
                  }}
                >
                  {params.group}
                </Box>
              )}
              <Box component="ul" sx={{ p: 0 }}>
                {params.children}
              </Box>
            </li>
          )}
          renderOption={(props, option) => {
            const why = whyNot(option);
            const item = (
              <li {...props} key={option.key} style={why ? { pointerEvents: 'auto' } : undefined}>
                <span>{option.name}</span>
                {option.erx !== undefined && <Chip erx={option.erx} />}
                <Box component="span" className="pharmacy-address" sx={{ gridColumn: 1, fontSize: '12.5px' }}>
                  {option.address}
                </Box>
              </li>
            );
            // A disabled option takes no pointer events; this one does, for its tooltip. describeChild keeps the
            // pharmacy as its name and the reason as its description.
            return why ? (
              <Tooltip key={option.key} title={why} placement="right" describeChild>
                {item}
              </Tooltip>
            ) : (
              item
            );
          }}
          ListboxProps={{
            sx: {
              p: 0,
              // Short enough to fit the 360px popup card under the field and a notice, so only the list scrolls.
              maxHeight: 240,
              '& .MuiAutocomplete-option': {
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1fr) auto',
                gap: '2px 10px',
                alignItems: 'baseline',
                padding: '6px 12px',
                minHeight: 'auto',
                fontWeight: 400,
                '& .pharmacy-address': { color: COLORS.muted },
              },
              '& .MuiAutocomplete-option.Mui-focused': { backgroundColor: COLORS.on },
              '& .MuiAutocomplete-option[aria-disabled="true"]': {
                opacity: 1,
                color: COLORS.faint,
                '& .pharmacy-address': { color: COLORS.faint },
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
            if (option?.pharmacy && !whyNot(option)) onPick(option.pharmacy);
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
    </NoticeContext.Provider>
  );
};

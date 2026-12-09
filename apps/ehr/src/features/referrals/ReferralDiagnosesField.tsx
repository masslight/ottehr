import { Autocomplete, TextField } from '@mui/material';
import { FC, useEffect, useRef, useState } from 'react';
import { useICD10SearchNew } from 'src/features/visits/shared/stores/appointment/appointment.queries';
import { useDebounce } from 'src/shared/hooks/useDebounce';
import { REFERRAL_MAX_DIAGNOSES, ReferralDiagnosis } from 'utils/lib/types/api/referrals/referrals.types';

interface ReferralDiagnosesFieldProps {
  value: ReferralDiagnosis[];
  onChange: (diagnoses: ReferralDiagnosis[]) => void;
  quickPicks?: ReferralDiagnosis[];
  disabled?: boolean;
  dataTestId?: string;
}

const diagnosisLabel = ({ code, display }: ReferralDiagnosis): string => [code, display].filter(Boolean).join(' ');

export const ReferralDiagnosesField: FC<ReferralDiagnosesFieldProps> = ({
  value,
  onChange,
  quickPicks,
  disabled,
  dataTestId,
}) => {
  const [inputText, setInputText] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const { isFetching, isPlaceholderData, data } = useICD10SearchNew({ search: searchTerm });
  const { debounce, clear } = useDebounce(800);
  const clearRef = useRef(clear);
  clearRef.current = clear;
  useEffect(() => () => clearRef.current(), []);

  const searching = !!inputText.trim();
  const waiting = inputText !== searchTerm || isFetching || isPlaceholderData;
  const options = searching ? (waiting ? [] : data?.codes ?? []) : quickPicks ?? [];
  const full = value.length >= REFERRAL_MAX_DIAGNOSES;

  return (
    <Autocomplete<ReferralDiagnosis, true, false, false>
      multiple
      disableCloseOnSelect
      filterSelectedOptions
      fullWidth
      size="small"
      disabled={disabled}
      readOnly={disabled}
      options={options}
      value={value}
      filterOptions={(unfiltered) => unfiltered}
      openOnFocus={!!quickPicks?.length}
      loading={searching && waiting}
      noOptionsText={searching && !waiting ? 'Nothing found for this search criteria' : 'Start typing to load results'}
      isOptionEqualToValue={(option, chosen) => option.code === chosen.code}
      getOptionLabel={diagnosisLabel}
      getOptionDisabled={() => full}
      onInputChange={(_event, text, reason) => {
        setInputText(text);
        if (reason === 'input' && text.trim()) {
          debounce(() => setSearchTerm(text));
        } else {
          clear();
          setSearchTerm('');
        }
      }}
      onChange={(_event, chosen) => onChange(chosen.map(({ code, display }) => ({ code, display })))}
      renderInput={(params) => (
        <TextField
          {...params}
          label="Diagnosis"
          placeholder={value.length ? undefined : 'Search ICD-10 by code or name'}
          helperText={full ? `Up to ${REFERRAL_MAX_DIAGNOSES} diagnoses` : undefined}
          data-testid={dataTestId}
        />
      )}
    />
  );
};

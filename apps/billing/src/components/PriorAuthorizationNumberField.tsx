import { Box, TextField } from '@mui/material';
import { ReactElement, Ref } from 'react';
import {
  CMS1500_PRIOR_AUTHORIZATION_NUMBER_MAX_LENGTH,
  PRIOR_AUTHORIZATION_NUMBER_MAX_LENGTH,
} from 'utils/lib/types/data/billing/billing.constants';

interface PriorAuthorizationNumberFieldProps {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  inputRef?: Ref<HTMLInputElement>;
  autoFocus?: boolean;
}

/**
 * Prior authorization number input: drops anything but letters and digits, stops at the longest number
 * a claim can carry, and warns once the number reaches what the CMS-1500 can print.
 */
export function PriorAuthorizationNumberField({
  value,
  onChange,
  onBlur,
  inputRef,
  autoFocus,
}: PriorAuthorizationNumberFieldProps): ReactElement {
  const atCms1500Limit = value.length >= CMS1500_PRIOR_AUTHORIZATION_NUMBER_MAX_LENGTH;
  const atMaxLength = value.length >= PRIOR_AUTHORIZATION_NUMBER_MAX_LENGTH;
  return (
    <TextField
      size="small"
      fullWidth
      label="Prior Authorization Number"
      value={value}
      onChange={(e) =>
        onChange(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, PRIOR_AUTHORIZATION_NUMBER_MAX_LENGTH))
      }
      onBlur={onBlur}
      inputRef={inputRef}
      autoFocus={autoFocus}
      color={atCms1500Limit ? 'warning' : undefined}
      focused={atCms1500Limit || undefined}
      helperText={
        <>
          Alphanumeric characters only
          {atCms1500Limit && (
            <Box component="span" sx={{ display: 'block', color: 'warning.main' }}>
              CMS-1500 can&apos;t fit more than {CMS1500_PRIOR_AUTHORIZATION_NUMBER_MAX_LENGTH} characters
              {atMaxLength && `. Maximum length is ${PRIOR_AUTHORIZATION_NUMBER_MAX_LENGTH} characters`}
            </Box>
          )}
        </>
      }
    />
  );
}

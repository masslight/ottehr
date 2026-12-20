import { Autocomplete, Box, GridLegacy as Grid, TextField, Typography, useTheme } from '@mui/material';
import { AdapterLuxon } from '@mui/x-date-pickers/AdapterLuxon';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { DateTime } from 'luxon';
import { Controller } from 'react-hook-form';
import { InputMask } from 'ui-components/lib/components/InputMask';
import { isValidNANPNumber } from 'utils/lib/helpers/helpers';
import { AllStates } from 'utils/lib/types/common';
import { ADDRESS_LINE_1_MAX_LENGTH, ADDRESS_LINE_1_TOO_LONG_MESSAGE } from 'utils/lib/validation/constants';
import { phoneRegex, zipRegex } from 'utils/lib/validation/regex';
import { dataTestIds } from '../../constants/data-test-ids';
import { BasicInformationProps } from './types';

const displayStates = AllStates.map((state) => state.value);

export function BasicInformation({ control, existingUser, isActive }: BasicInformationProps): JSX.Element {
  const theme = useTheme();
  const fieldsDisabled = isActive === false;
  return (
    <Box>
      <Typography sx={{ ...theme.typography.h4, color: theme.palette.primary.dark, mb: 2 }}>
        Employee information
      </Typography>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={4}>
          <Controller
            name="firstName"
            control={control}
            render={({ field: { onChange, value } }) => (
              <TextField
                label="First name"
                required
                disabled={fieldsDisabled}
                data-testid={dataTestIds.employeesPage.firstName}
                value={value || ''}
                onChange={onChange}
                sx={{ width: '100%' }}
                margin="dense"
              />
            )}
          />
        </Grid>
        <Grid item xs={12} sm={4}>
          <Controller
            name="middleName"
            control={control}
            render={({ field: { onChange, value } }) => (
              <TextField
                label="Middle name"
                data-testid={dataTestIds.employeesPage.middleName}
                value={value || ''}
                disabled={fieldsDisabled}
                onChange={onChange}
                sx={{ width: '100%' }}
                margin="dense"
              />
            )}
          />
        </Grid>
        <Grid item xs={12} sm={4}>
          <Controller
            name="lastName"
            control={control}
            render={({ field: { onChange, value } }) => (
              <TextField
                label="Last name"
                data-testid={dataTestIds.employeesPage.lastName}
                required
                disabled={fieldsDisabled}
                value={value || ''}
                onChange={onChange}
                sx={{ width: '100%' }}
                margin="dense"
              />
            )}
          />
        </Grid>
      </Grid>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6}>
          <TextField
            label="Email"
            data-testid={dataTestIds.employeesPage.email}
            value={existingUser?.email ?? ''}
            sx={{ width: '100%' }}
            margin="dense"
            disabled={fieldsDisabled}
            InputProps={{
              readOnly: true,
              disabled: true,
            }}
          />
        </Grid>
        <Grid item xs={12} sm={3}>
          <Controller
            name="phoneNumber"
            control={control}
            rules={{
              pattern: {
                value: phoneRegex,
                message: 'Phone number must be 10 digits in the format (xxx) xxx-xxxx',
              },
              validate: (value) => !value || isValidNANPNumber(value) || 'Phone number is not valid',
            }}
            render={({ field: { onChange, value }, fieldState: { error } }) => (
              <TextField
                label="Phone"
                data-testid={dataTestIds.employeesPage.phone}
                value={value || ''}
                disabled={fieldsDisabled}
                onChange={onChange}
                error={error?.message !== undefined}
                inputProps={{ mask: '(000) 000-0000' }}
                InputProps={{
                  inputComponent: InputMask as any,
                }}
                helperText={error?.message ?? ''}
                FormHelperTextProps={{
                  sx: { ml: 0, mt: 1 },
                }}
                sx={{ width: '100%' }}
                margin="dense"
              />
            )}
          />
        </Grid>
        <Grid item xs={12} sm={3}>
          <Controller
            name="faxNumber"
            control={control}
            rules={{
              pattern: {
                value: phoneRegex,
                message: 'Fax number must be 10 digits in the format (xxx) xxx-xxxx and a valid number',
              },
              validate: (value) => !value || isValidNANPNumber(value) || 'Fax number is not valid',
            }}
            render={({ field: { onChange, value }, fieldState: { error } }) => (
              <TextField
                label="Fax"
                data-testid={dataTestIds.employeesPage.fax}
                value={value || ''}
                onChange={onChange}
                disabled={fieldsDisabled}
                error={error?.message !== undefined}
                sx={{ width: '100%' }}
                inputProps={{ mask: '(000) 000-0000' }}
                InputProps={{
                  inputComponent: InputMask as any,
                }}
                helperText={error?.message ?? ''}
                FormHelperTextProps={{
                  sx: { ml: 0, mt: 1 },
                }}
                margin="dense"
              />
            )}
          />
        </Grid>
        <Grid item xs={12} sm={4}>
          <Controller
            name="birthDate"
            control={control}
            rules={{
              validate: (value) => {
                if (value) {
                  const date = DateTime.fromISO(value);
                  if (!date.isValid) {
                    return 'Please enter a valid birth date';
                  }
                  if (date > DateTime.now()) {
                    return 'Birth date cannot be in the future';
                  }
                }
                return true;
              },
            }}
            render={({ field: { onChange, value }, fieldState: { error } }) => (
              <LocalizationProvider dateAdapter={AdapterLuxon}>
                <DatePicker
                  label="Birth date"
                  onChange={onChange}
                  disabled={fieldsDisabled}
                  slotProps={{
                    textField: {
                      style: { width: '100%' },
                      margin: 'dense',
                      helperText: error?.message ? error?.message : null,
                      error: error?.message !== undefined,
                      inputProps: {
                        'data-testid': dataTestIds.employeesPage.birthDate,
                      },
                    },
                  }}
                  value={value || null}
                />
              </LocalizationProvider>
            )}
          />
        </Grid>
      </Grid>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6}>
          <Controller
            name="addressLine1"
            control={control}
            rules={{
              validate: (value) =>
                !value || value.trim().length <= ADDRESS_LINE_1_MAX_LENGTH || ADDRESS_LINE_1_TOO_LONG_MESSAGE,
            }}
            render={({ field: { onChange, value, ref }, fieldState: { error } }) => (
              <TextField
                inputRef={ref}
                label="Address line 1"
                data-testid={dataTestIds.employeesPage.addressLine1}
                value={value || ''}
                disabled={fieldsDisabled}
                onChange={onChange}
                error={error?.message !== undefined}
                helperText={error?.message ?? ''}
                FormHelperTextProps={{
                  sx: { ml: 0, mt: 1 },
                }}
                sx={{ width: '100%' }}
                margin="dense"
              />
            )}
          />
        </Grid>
        <Grid item xs={12} sm={6}>
          <Controller
            name="addressLine2"
            control={control}
            render={({ field: { onChange, value }, fieldState: { error } }) => (
              <TextField
                label="Address line 2"
                data-testid={dataTestIds.employeesPage.addressLine2}
                value={value || ''}
                onChange={onChange}
                disabled={fieldsDisabled}
                error={error?.message !== undefined}
                helperText={error?.message ?? ''}
                FormHelperTextProps={{
                  sx: { ml: 0, mt: 1 },
                }}
                sx={{ width: '100%' }}
                margin="dense"
              />
            )}
          />
        </Grid>
        <Grid item xs={12} sm={5}>
          <Controller
            name="addressCity"
            control={control}
            render={({ field: { onChange, value } }) => (
              <TextField
                label="City"
                data-testid={dataTestIds.employeesPage.addressCity}
                value={value || ''}
                disabled={fieldsDisabled}
                onChange={onChange}
                sx={{ width: '100%' }}
                margin="dense"
              />
            )}
          />
        </Grid>
        <Grid item xs={12} sm={4}>
          <Controller
            name="addressState"
            control={control}
            render={({ field: { onChange, value } }) => (
              <Autocomplete
                options={displayStates}
                value={value || null}
                disabled={fieldsDisabled}
                onChange={(_event, newValue) => onChange(newValue ?? '')}
                isOptionEqualToValue={(option, selected) => option === selected}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="State"
                    margin="dense"
                    inputProps={{
                      ...params.inputProps,
                      'data-testid': dataTestIds.employeesPage.addressState,
                    }}
                  />
                )}
              />
            )}
          />
        </Grid>
        <Grid item xs={12} sm={3}>
          <Controller
            name="addressZip"
            control={control}
            rules={{
              pattern: {
                value: zipRegex,
                message: 'ZIP Code must be 5 or 9 numbers',
              },
            }}
            render={({ field: { onChange, value }, fieldState: { error } }) => (
              <TextField
                label="Zip"
                data-testid={dataTestIds.employeesPage.addressZip}
                error={error?.message !== undefined}
                value={value || ''}
                onChange={onChange}
                disabled={fieldsDisabled}
                helperText={error?.message ?? ''}
                FormHelperTextProps={{
                  sx: { ml: 0, mt: 1 },
                }}
                inputProps={{ mask: '00000' }}
                InputProps={{
                  inputComponent: InputMask as any,
                }}
                sx={{ width: '100%' }}
                margin="dense"
              />
            )}
          />
        </Grid>
      </Grid>
    </Box>
  );
}

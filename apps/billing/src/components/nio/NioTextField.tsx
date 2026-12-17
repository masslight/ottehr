import { TextField, TextFieldProps } from '@mui/material';
import { ReactElement } from 'react';
import { Controller, useFormContext } from 'react-hook-form';
import { REQUIRED_FIELD_ERROR_MESSAGE } from 'utils/lib/validation/constants';

/** Text field (or dropdown, with `select`) bound to the surrounding form. */
export function NioTextField({
  name,
  label,
  required,
  ...rest
}: { name: string; label: string; required?: boolean } & Omit<
  TextFieldProps,
  'name' | 'label' | 'required' | 'error'
>): ReactElement {
  const { control } = useFormContext();
  return (
    <Controller
      name={name}
      control={control}
      rules={required ? { validate: (value?: string) => !!value?.trim() || REQUIRED_FIELD_ERROR_MESSAGE } : undefined}
      render={({ field: { ref, ...field }, fieldState: { error } }) => (
        <TextField
          size="small"
          fullWidth
          {...rest}
          {...field}
          inputRef={ref}
          label={required ? `${label} *` : label}
          error={!!error}
          helperText={error?.message ?? rest.helperText}
        />
      )}
    />
  );
}

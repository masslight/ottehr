import { TextField } from '@mui/material';
import { ReactElement } from 'react';
import { Controller, useFormContext } from 'react-hook-form';
import { AdminInHouseLabItemDefinition } from 'utils/lib/types/data/in-house/in-house.types';

interface LoincCodeFieldProps {
  name: 'loincCode' | `components.${number}.loincCode`;
  id: string;
  label: string;
  helperText: string;
}

export const formatLoincCodes = (codes: string[] | undefined): string => codes?.join(', ') ?? '';

export default function LoincCodeField({ name, id, label, helperText }: LoincCodeFieldProps): ReactElement {
  const { control } = useFormContext<AdminInHouseLabItemDefinition>();

  return (
    <Controller
      name={name}
      control={control}
      render={({ field: { onChange, value }, fieldState }) => (
        <TextField
          id={id}
          label={label}
          placeholder="e.g. 12345-6"
          value={formatLoincCodes(value)}
          onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}
          sx={{ width: '100%' }}
          error={!!fieldState.error}
          helperText={fieldState.error?.message ?? helperText}
        />
      )}
    />
  );
}

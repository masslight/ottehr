import { TextField } from '@mui/material';
import { ReactElement } from 'react';
import { AdditionalFieldDefinition, AdditionalFieldValues } from './additionalFields';

interface AdditionalFieldsInputsProps {
  definitions: AdditionalFieldDefinition[];
  value: AdditionalFieldValues;
  onChange: (value: AdditionalFieldValues) => void;
  autoFocus?: boolean;
}

/** One text input per additional field, with that field's clean-up and non-blocking warning. */
export function AdditionalFieldsInputs({
  definitions,
  value,
  onChange,
  autoFocus = false,
}: AdditionalFieldsInputsProps): ReactElement {
  return (
    <>
      {definitions.map(({ key, label, maxLength, helperText, normalize, warning }, index) => {
        const fieldValue = value[key] ?? '';
        const warningText = warning?.(fieldValue);
        return (
          <TextField
            key={key}
            size="small"
            label={label}
            value={fieldValue}
            // cut to length after normalizing, so removed characters don't count in a pasted value
            onChange={(e) => {
              const typed = normalize ? normalize(e.target.value) : e.target.value;
              onChange({ ...value, [key]: typed.slice(0, maxLength) });
            }}
            helperText={warningText ?? helperText}
            color={warningText ? 'warning' : undefined}
            FormHelperTextProps={warningText ? { sx: { color: 'warning.main' } } : undefined}
            autoFocus={autoFocus && index === 0}
            fullWidth
          />
        );
      })}
    </>
  );
}

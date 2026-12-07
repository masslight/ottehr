import { ToggleButton, ToggleButtonGroup, Tooltip } from '@mui/material';
import { ReactElement } from 'react';

interface ConditionOption<T extends string> {
  value: T;
  label: string;
  // Read out in place of a symbol label ("≥" → "is at least"), and shown as its tooltip.
  spoken?: string;
  // The colour the option takes when chosen; conditions that leave claims out use "error".
  color?: 'primary' | 'error';
}

interface ConditionToggleProps<T extends string> {
  label: string;
  value: T;
  options: ConditionOption<T>[];
  onChange: (value: T) => void;
  // The labels are symbols (= ≠ < ≤ > ≥), which need to be larger than words to read as easily.
  symbols?: boolean;
}

// The condition of a filter, as one row of stock toggle buttons: every choice is visible and one
// click away, where a Select would hide them behind a second click.
export function ConditionToggle<T extends string>({
  label,
  value,
  options,
  onChange,
  symbols,
}: ConditionToggleProps<T>): ReactElement {
  return (
    <ToggleButtonGroup
      exclusive
      fullWidth
      size="small"
      value={value}
      aria-label={label}
      // Clicking the chosen condition again would clear it; a filter always has one.
      onChange={(_, next: T | null) => {
        if (next) onChange(next);
      }}
    >
      {options.map((option) => {
        const button = (
          <ToggleButton
            key={option.value}
            value={option.value}
            color={option.color ?? 'primary'}
            aria-label={option.spoken}
            sx={{ py: 0.5, px: 1, fontSize: symbols ? 17 : 13, lineHeight: '20px', whiteSpace: 'nowrap' }}
          >
            {option.label}
          </ToggleButton>
        );
        return option.spoken ? (
          <Tooltip key={option.value} title={option.spoken} placement="top" disableInteractive>
            {button}
          </Tooltip>
        ) : (
          button
        );
      })}
    </ToggleButtonGroup>
  );
}

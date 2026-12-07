import { InputAdornment, Stack, TextField, Typography } from '@mui/material';
import { ReactElement, useState } from 'react';
import { ConditionToggle } from './ConditionToggle';
import { FilterDef, NUMBER_CONDITIONS } from './filterCatalog';
import { formatAmount, formatQuantity, NumberFilterValue } from './filterValues';
import { useFocusOnMount } from './useFocusOnMount';

// What may be in the box while a number is being typed: balances can be negative and carry cents,
// quantities are positive with up to three decimals.
const AMOUNT_INPUT = /^-?\d*\.?\d{0,2}$/;
const QUANTITY_INPUT = /^\d*\.?\d{0,3}$/;

const parseNumber = (text: string): number | null => {
  const parsed = Number.parseFloat(text);
  return Number.isFinite(parsed) ? parsed : null;
};

interface NumberFilterEditorProps {
  def: FilterDef;
  value: NumberFilterValue;
  onChange: (value: NumberFilterValue) => void;
  // Enter, pressed in the input.
  onSubmit: () => void;
}

// Editor for Amount ($) and Quantity filters: a comparison and one number, with a "$" in front of
// amounts.
export function NumberFilterEditor({ def, value, onChange, onSubmit }: NumberFilterEditorProps): ReactElement {
  const isAmount = def.kind === 'amount';
  const inputRef = useFocusOnMount();
  const [text, setText] = useState(value.amount === null ? '' : String(value.amount));

  const spoken = NUMBER_CONDITIONS.find((condition) => condition.value === value.condition)?.spoken ?? '';
  const formatted = value.amount === null ? null : isAmount ? formatAmount(value.amount) : formatQuantity(value.amount);

  return (
    <Stack spacing={1.5}>
      <ConditionToggle
        label={`${def.label} comparison`}
        value={value.condition}
        options={NUMBER_CONDITIONS}
        symbols
        onChange={(condition) => onChange({ ...value, condition })}
      />
      <TextField
        inputRef={inputRef}
        fullWidth
        size="small"
        value={text}
        placeholder={isAmount ? '0.00' : '0'}
        onChange={(event) => {
          const next = event.target.value.replace(/[,$\s]/g, '');
          if (!(isAmount ? AMOUNT_INPUT : QUANTITY_INPUT).test(next)) return;
          setText(next);
          onChange({ ...value, amount: parseNumber(next) });
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onSubmit();
        }}
        slotProps={{
          input: {
            startAdornment: isAmount ? <InputAdornment position="start">$</InputAdornment> : undefined,
          },
          htmlInput: { inputMode: 'decimal', 'aria-label': isAmount ? `${def.label} amount` : def.label },
        }}
      />
      {/* The condition spelled out, for anyone unsure which way a symbol points. */}
      <Typography variant="caption" color="text.secondary" sx={{ minHeight: 17 }}>
        {formatted ? (
          <>
            Claims where {def.label.toLowerCase()} {spoken} <b>{formatted}</b>
          </>
        ) : (
          `Claims where ${def.label.toLowerCase()} ${spoken}…`
        )}
      </Typography>
    </Stack>
  );
}

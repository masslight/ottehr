import { IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { STEP } from '../scheduleModel';

export const MIN_LENGTH_HINT = `Visits are at least ${STEP} minutes.`;

interface LengthStepperProps {
  value: number;
  onChange: (length: number) => void;
  /** e.g. "Well visit is usually 30 min" when the length differs from the service's Duration. */
  note?: string;
}

/** "Length − 30 min +" in 10-minute steps, for the booking card and Add Visit (L2). */
export function LengthStepper({ value, onChange, note }: LengthStepperProps): ReactElement {
  const shorter = (
    <IconButton size="small" aria-label="Shorter" disabled={value <= STEP} onClick={() => onChange(value - STEP)}>
      −
    </IconButton>
  );
  return (
    <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" data-testid="visit-length">
      <Typography variant="body2" color="text.secondary">
        Length
      </Typography>
      {value <= STEP ? (
        <Tooltip title={MIN_LENGTH_HINT}>
          <span>{shorter}</span>
        </Tooltip>
      ) : (
        shorter
      )}
      <Typography variant="body2" fontWeight={500} sx={{ minWidth: 52, textAlign: 'center' }}>
        {value} min
      </Typography>
      <IconButton size="small" aria-label="Longer" onClick={() => onChange(value + STEP)}>
        +
      </IconButton>
      {note && (
        <Typography variant="caption" sx={{ color: '#8D6E00' }}>
          {note}
        </Typography>
      )}
    </Stack>
  );
}

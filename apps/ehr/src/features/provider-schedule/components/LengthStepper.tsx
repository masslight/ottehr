import { IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { STEP } from '../scheduleModel';

export const MIN_LENGTH_HINT = `Visits must be at least ${STEP} minutes.`;

interface LengthStepperProps {
  /** Unset on the booking card until staff step it: the service picked on Add Visit sets the length. */
  value?: number;
  onChange: (length: number) => void;
  /** e.g. "Well visit is usually 30 min" when the length differs from the service's Duration. */
  note?: string;
}

/** "Length − 30 min +" in 10-minute steps, for the booking card and Add Visit (L2). */
export function LengthStepper({ value, onChange, note }: LengthStepperProps): ReactElement {
  // Stepping an unset length starts from the shortest visit: − stays off, the first + sets it.
  const base = value ?? STEP;
  // One more step must not go under the shortest visit (15 stops, it doesn't go to 5).
  const atShortest = base - STEP < STEP;
  const shorter = (
    <IconButton size="small" aria-label="Shorter" disabled={atShortest} onClick={() => onChange(base - STEP)}>
      −
    </IconButton>
  );
  return (
    <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" data-testid="visit-length">
      <Typography variant="body2" color="text.secondary">
        Length
      </Typography>
      {atShortest ? (
        <Tooltip title={MIN_LENGTH_HINT}>
          <span>{shorter}</span>
        </Tooltip>
      ) : (
        shorter
      )}
      <Typography variant="body2" fontWeight={500} sx={{ minWidth: 52, textAlign: 'center' }}>
        {value === undefined ? 'from service' : `${value} min`}
      </Typography>
      <IconButton size="small" aria-label="Longer" onClick={() => onChange(value === undefined ? STEP : value + STEP)}>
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

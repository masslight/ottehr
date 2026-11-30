import { Alert, Box, Stack, TextField } from '@mui/material';
import { ReactElement } from 'react';
import { ScheduleBooking } from './useScheduleBooking';

/** The warnings under their heading; `heading={false}` where a dialog title already says it. */
export function CheckBeforeBooking({
  warnings,
  heading = true,
}: {
  warnings: string[];
  heading?: boolean;
}): ReactElement | null {
  if (!warnings.length) return null;
  return (
    <Alert severity="warning" icon={false} data-testid="check-before-booking">
      {heading && <b>Check before booking</b>}
      <Box component="ul" sx={{ m: 0, mt: heading ? 0.5 : 0, pl: 2.5 }}>
        {warnings.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </Box>
    </Alert>
  );
}

/** On Add Visit, the provider, location, date and time picked on the Schedule page, kept as is (req 12, 41). */
export function ScheduleBookingSummary({
  booking,
  warnings,
}: {
  booking: ScheduleBooking;
  warnings: string[];
}): ReactElement {
  return (
    <Stack spacing={2} data-testid="schedule-booking-summary">
      <TextField label="Where to book" value={booking.whereLabel} disabled fullWidth />
      <TextField label="Date and time" value={booking.whenLabel} disabled fullWidth />
      {!booking.loading && !booking.found && (
        <Alert severity="error">This provider has no schedule at this location any more.</Alert>
      )}
      <CheckBeforeBooking warnings={warnings} />
    </Stack>
  );
}

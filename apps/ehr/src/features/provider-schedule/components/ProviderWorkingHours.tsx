import { Alert, Box, Typography } from '@mui/material';
import { ReactElement } from 'react';
import { MinuteRange } from 'utils/lib/utils/scheduleRanges';
import { hasBadRanges } from '../scheduleModel';
import { HoursRangesEditor } from './HoursRangesEditor';

interface ProviderWorkingHoursProps {
  ranges: MinuteRange[];
  onChange: (ranges: MinuteRange[]) => void;
}

/**
 * Working Hours for a provider (PractitionerRole) schedule in Admin: the same start–end rows as Edit hours, in
 * 10-minute steps, saved as the normal week's ranges by the tab's one Save Changes (req 36, 47). Location
 * schedules keep the whole-hour editor.
 */
export function ProviderWorkingHours({ ranges, onChange }: ProviderWorkingHoursProps): ReactElement {
  return (
    <Box data-testid="provider-working-hours">
      <Typography variant="h4" color="primary.dark" marginBottom={3} marginTop={-1}>
        Working Hours
      </Typography>
      <HoursRangesEditor ranges={ranges} onChange={onChange} onNotWorking={() => onChange([])} />
      {hasBadRanges(ranges) && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          <b>Check the times.</b> Times go in 10-minute steps, each end must be after its start, and hours can't
          overlap.
        </Alert>
      )}
    </Box>
  );
}

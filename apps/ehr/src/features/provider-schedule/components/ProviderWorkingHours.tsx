import { LoadingButton } from '@mui/lab';
import { Alert, Box, Tooltip, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, useState } from 'react';
import { APIError, isApiError } from 'utils/lib/types/errors';
import { effectiveDayRanges, MinuteRange, toScheduleTimeRanges } from 'utils/lib/utils/scheduleRanges';
import { DOW, ScheduleDay } from 'utils/lib/utils/scheduleUtils';
import { useSaveProviderHoursMutation } from '../providerSchedule.queries';
import { hasBadRanges, mergeRanges } from '../scheduleModel';
import { HoursRangesEditor } from './HoursRangesEditor';

interface ProviderWorkingHoursProps {
  scheduleId: string;
  weekday: DOW;
  day: ScheduleDay;
}

/**
 * Working Hours for a provider (PractitionerRole) schedule in Admin: the same start–end rows as Edit hours, in
 * 10-minute steps, saved as the normal week's ranges (req 36, 47). Location schedules keep the whole-hour editor.
 */
export function ProviderWorkingHours({ scheduleId, weekday, day }: ProviderWorkingHoursProps): ReactElement {
  const [ranges, setRanges] = useState<MinuteRange[]>(() => (day.workingDay ? effectiveDayRanges(day) : []));
  const save = useSaveProviderHoursMutation();
  const queryClient = useQueryClient();
  const bad = hasBadRanges(ranges);

  const onSave = async (): Promise<void> => {
    try {
      await save.mutateAsync({
        action: 'set-normal-week',
        scheduleId,
        week: { [weekday]: toScheduleTimeRanges(mergeRanges(ranges)) },
      });
      await queryClient.invalidateQueries({ queryKey: ['ehr-get-schedule'] });
      enqueueSnackbar('Schedule changes saved successfully!', { variant: 'success' });
    } catch (error) {
      enqueueSnackbar(
        isApiError(error) ? (error as APIError).message : 'Something went wrong! Schedule changes could not be saved.',
        { variant: 'error' }
      );
    }
  };

  const saveButton = (
    <LoadingButton
      variant="contained"
      sx={{ borderRadius: '50px', textTransform: 'none', height: 36, fontWeight: 'bold' }}
      disabled={bad}
      loading={save.isPending}
      onClick={() => void onSave()}
    >
      Save Changes
    </LoadingButton>
  );

  return (
    <Box data-testid="provider-working-hours">
      <Typography variant="h4" color="primary.dark" marginBottom={3} marginTop={-1}>
        Working Hours
      </Typography>
      <HoursRangesEditor ranges={ranges} onChange={setRanges} onNotWorking={() => setRanges([])} />
      {bad && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          <b>Check the times.</b> Each end must be after its start, and hours can't overlap.
        </Alert>
      )}
      <Box marginTop={3}>
        {bad ? (
          <Tooltip title="Fix the times first.">
            <span>{saveButton}</span>
          </Tooltip>
        ) : (
          saveButton
        )}
      </Box>
    </Box>
  );
}

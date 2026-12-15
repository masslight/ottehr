import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { Box, Checkbox, darken, FormControlLabel, Typography } from '@mui/material';
import { DateTime, Duration } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { FC, useEffect, useState } from 'react';
import { useChartData } from 'src/features/visits/shared/hooks/useChartData';
import { useAppointmentData, useSaveChartData } from 'src/features/visits/shared/stores/appointment/appointment.store';
import { formatVideoTimerTime } from '../../utils/appointments';
import { InnerStatePopover } from '../InnerStatePopover';

export const VideoTimer: FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { encounter } = useAppointmentData();
  const [difference, setDifference] = useState<Duration>();
  const { chartData, setPartialChartData } = useChartData();
  const { mutate, isPending: isLoading } = useSaveChartData();

  const addToVisitNote = chartData?.addToVisitNote?.value || false;

  const onChange = (value: boolean): void => {
    setPartialChartData({ addToVisitNote: { value } });
    mutate(
      { addToVisitNote: { value } },
      {
        onSuccess: (data) => {
          const addToVisitNoteUpdated = data.chartData.addToVisitNote;
          if (addToVisitNoteUpdated) {
            setPartialChartData({ addToVisitNote: addToVisitNoteUpdated });
          }
        },
        onError: () => {
          enqueueSnackbar('An error has occurred while adding to visit note. Please try again.', {
            variant: 'error',
          });
          setPartialChartData({ addToVisitNote: chartData?.addToVisitNote });
        },
      }
    );
  };

  useEffect(() => {
    const startTime = encounter.statusHistory?.find((item) => item.status === 'in-progress')?.period.start;
    if (!startTime) {
      return;
    }

    const interval = setInterval(() => setDifference(DateTime.fromISO(startTime).diffNow(['minute', 'second'])), 100);

    return () => {
      clearInterval(interval);
    };
  }, [encounter.statusHistory]);

  if (!difference) {
    return null;
  }

  const time = (
    <Typography fontWeight={500} sx={{ fontVariantNumeric: 'tabular-nums' }}>
      {formatVideoTimerTime(difference)}
    </Typography>
  );

  if (compact) {
    return time;
  }

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
      {time}

      <FormControlLabel
        sx={{
          m: 0,
          gap: 1,
        }}
        control={
          <Checkbox
            sx={{
              p: 0,
              color: '#C79DFF',
              '&.Mui-checked': {
                color: '#C79DFF',
              },
              '&.Mui-disabled': {
                color: darken('#C79DFF', 0.4),
              },
            }}
            disabled={isLoading}
            checked={addToVisitNote}
            onChange={(e) => onChange(e.target.checked)}
          />
        }
        label={
          <Typography sx={{ color: isLoading ? darken('#FFF', 0.4) : '#FFF', whiteSpace: 'nowrap' }}>
            Add to visit note
          </Typography>
        }
      />

      <InnerStatePopover
        popoverChildren={
          <Typography sx={{ p: 2, maxWidth: '320px' }}>
            By checking this box you add time spent in visit statement to the progress note.
          </Typography>
        }
      >
        {({ handlePopoverOpen, handlePopoverClose }) => (
          <InfoOutlinedIcon fontSize="small" onMouseEnter={handlePopoverOpen} onMouseLeave={handlePopoverClose} />
        )}
      </InnerStatePopover>
    </Box>
  );
};

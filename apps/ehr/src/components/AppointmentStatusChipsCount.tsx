import ReplayIcon from '@mui/icons-material/Replay';
import { Box, ButtonBase, IconButton, Tooltip } from '@mui/material';
import { ReactElement } from 'react';
import { dataTestIds } from 'src/constants/data-test-ids';
import { VisitStatusLabel } from 'utils/lib/types/api/appointment.types';
import { InPersonAppointmentInformation } from 'utils/lib/types/data/appointments/appointments.types';
import { classifyAppointments } from '../helpers';
import { IN_PERSON_CHIP_STATUS_MAP, InPersonAppointmentStatusChip } from './InPersonAppointmentStatusChip';

export interface AppointmentChip {
  appointments: InPersonAppointmentInformation[];
  selectedStatuses: VisitStatusLabel[];
  onToggleStatus: (status: VisitStatusLabel) => void;
  onResetStatuses: () => void;
}

const ORDER_STATUS = [
  'pending',
  'arrived',
  'ready',
  'intake',
  'ready for provider',
  'provider',
  'discharged',
  'checked out',
  'canceled',
  'no show',
  'left not seen',
  'unknown',
];

export const AppointmentsStatusChipsCount = ({
  appointments,
  selectedStatuses,
  onToggleStatus,
  onResetStatuses,
}: AppointmentChip): ReactElement => {
  const statusCounts: Map<VisitStatusLabel, number> = classifyAppointments(appointments);
  const filtering = selectedStatuses.length > 0;

  return (
    <Box sx={{ display: 'flex', gap: 2, padding: 2, paddingLeft: 0, flexWrap: 'wrap', alignItems: 'center' }}>
      {Array.from(statusCounts)
        .filter(([status]) => IN_PERSON_CHIP_STATUS_MAP[status])
        .sort(
          ([statusOne, _countOne], [statusTwo, _countTwo]) =>
            ORDER_STATUS.indexOf(statusOne) - ORDER_STATUS.indexOf(statusTwo)
        )
        .map(([status, count]) => {
          const selected = selectedStatuses.includes(status);
          return (
            <ButtonBase
              key={status}
              aria-pressed={selected}
              onClick={() => onToggleStatus(status)}
              sx={{
                borderRadius: '4px',
                ...(selected && { outline: '1px solid', outlineColor: 'primary.main', outlineOffset: 2 }),
                '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
              }}
              data-testid={dataTestIds.dashboard.statusFilterChip(status)}
            >
              <InPersonAppointmentStatusChip status={status} count={count} muted={filtering && !selected} />
            </ButtonBase>
          );
        })}
      {filtering && (
        <Tooltip title="Show all statuses">
          <IconButton
            size="small"
            color="primary"
            aria-label="Show all statuses"
            onClick={onResetStatuses}
            data-testid={dataTestIds.dashboard.statusFilterReset}
          >
            <ReplayIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
    </Box>
  );
};

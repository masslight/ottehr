import { Alert, Box, Button, Link, Tooltip, Typography } from '@mui/material';
import { DateTime } from 'luxon';
import { ReactElement } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { CustomDialog } from 'src/components/dialogs/CustomDialog';
import { InPersonAppointmentStatusChip } from 'src/components/InPersonAppointmentStatusChip';
import { getInPersonVisitDetailsUrl } from 'src/features/visits/in-person/routing/helpers';
import {
  bookingWarnings,
  formatDate,
  formatTime,
  LaidOutVisit,
  partForTime,
  ProviderDay,
  STEP,
} from '../scheduleModel';
import { LengthStepper } from './LengthStepper';

const pill = { borderRadius: 100, textTransform: 'none', fontWeight: 500 } as const;

export interface BookingTarget {
  day: ProviderDay;
  minute: number;
  /** Length picked on the card or by Find room (L2); unset = the service's Duration on Add Visit. */
  length?: number;
}

/** Add Visit route with the Schedule's provider, location, date and time (and length, L2) filled in (req 12). */
export const scheduleBookingUrl = ({ day, minute, length }: BookingTarget): string => {
  const part = partForTime(day, minute);
  const timezone = part?.schedules[0]?.schedule.timezone ?? day.timezone;
  // The same moment, written in the location's timezone for Add Visit.
  const start = DateTime.fromISO(day.date, { zone: day.timezone })
    .startOf('day')
    .plus({ minutes: minute })
    .setZone(timezone)
    .toISO()!;
  const params = new URLSearchParams({
    scheduleProvider: day.provider.practitionerId,
    scheduleLocation: part?.locationId ?? '',
    scheduleStart: start,
    ...(length && { scheduleLength: String(length) }),
  });
  return `/visits/add?${params.toString()}`;
};

interface BookingCardProps {
  target: BookingTarget | undefined;
  onLengthChange: (length: number) => void;
  onClose: () => void;
}

/** "Book with Dr. Avery Lin" (req 12, 13) with a Length stepper (L2). A single click never leaves the page. */
export function BookingCard({ target, onLengthChange, onClose }: BookingCardProps): ReactElement | null {
  const navigate = useNavigate();
  if (!target) return null;
  const { day, minute, length } = target;
  const part = partForTime(day, minute);
  // Until staff set a length the card checks the 10-minute row clicked, as before.
  const warnings = bookingWarnings(day, minute, length ?? STEP);
  return (
    <CustomDialog
      open
      handleClose={onClose}
      title={`Book with ${day.provider.name}`}
      dataTestId="schedule-booking-card"
      description={
        <Box>
          <Typography variant="body1" sx={{ mb: 1.5 }}>
            {formatDate(day.date)} at {formatTime(minute)}
            {part ? ` · ${part.locationName}` : ''}
          </Typography>
          <Box sx={{ mb: warnings.length ? 2 : 0 }}>
            <LengthStepper value={length ?? STEP} onChange={onLengthChange} />
          </Box>
          {warnings.length > 0 && (
            <Alert severity="warning" icon={false}>
              <b>Check before booking</b>
              <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </Box>
            </Alert>
          )}
        </Box>
      }
      confirmText={warnings.length ? 'Continue anyway' : 'Continue to Add Visit'}
      handleConfirm={() => navigate(scheduleBookingUrl(target))}
      closeButtonText="Cancel"
    />
  );
}

interface VisitCardProps {
  target: { visit: LaidOutVisit; day: ProviderDay } | undefined;
  serviceName?: string;
  /** Booking past this time isn't allowed from the Schedule page (past days, earlier today). */
  canDoubleBook: boolean;
  onDoubleBook: (target: BookingTarget) => void;
  onClose: () => void;
}

/** Clicking a booked visit opens a card about the visit, not a booking (req 11). */
export function VisitCard({
  target,
  serviceName,
  canDoubleBook,
  onDoubleBook,
  onClose,
}: VisitCardProps): ReactElement | null {
  const navigate = useNavigate();
  if (!target) return null;
  const { visit, day } = target;
  const { patientId, patientName, reasonForVisit, status, appointmentId } = visit.visit;
  const rows: [string, ReactElement | string][] = [
    [
      'When',
      `${formatDate(day.date)}, ${formatTime(visit.start)}–${formatTime(visit.end)} (${visit.end - visit.start} min)`,
    ],
    ['Provider', day.provider.name],
    ['Location', visit.schedule.locationName],
    ['Status', <InPersonAppointmentStatusChip key="status" status={status} />],
  ];
  const doubleBook = (
    <Button
      variant="outlined"
      sx={pill}
      disabled={!canDoubleBook}
      onClick={() => onDoubleBook({ day, minute: visit.start })}
    >
      Double book
    </Button>
  );
  return (
    <CustomDialog
      open
      handleClose={onClose}
      dataTestId="schedule-visit-card"
      title={
        <Link component={RouterLink} to={`/patient/${patientId}`} color="inherit" underline="hover">
          {patientName}
        </Link>
      }
      description={
        <Box>
          <Typography variant="body1" color="text.secondary" sx={{ mb: 1.5 }}>
            {[serviceName, reasonForVisit].filter(Boolean).join(' · ')}
          </Typography>
          <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: '84px 1fr', gap: '4px 12px', m: 0 }}>
            {rows.map(([label, value]) => [
              <Typography key={`${label}-t`} component="dt" variant="body2" color="text.secondary">
                {label}
              </Typography>,
              <Typography key={`${label}-d`} component="dd" variant="body2" sx={{ m: 0 }}>
                {value}
              </Typography>,
            ])}
          </Box>
        </Box>
      }
      actions={
        <Box sx={{ display: 'flex', gap: 1, width: '100%', justifyContent: 'flex-start' }}>
          <Button variant="contained" sx={pill} onClick={() => navigate(getInPersonVisitDetailsUrl(appointmentId))}>
            Visit Details
          </Button>
          {canDoubleBook ? (
            doubleBook
          ) : (
            <Tooltip title="Past times can't be booked from the Schedule.">
              <span>{doubleBook}</span>
            </Tooltip>
          )}
          <Button sx={pill} onClick={onClose}>
            Close
          </Button>
        </Box>
      }
    />
  );
}

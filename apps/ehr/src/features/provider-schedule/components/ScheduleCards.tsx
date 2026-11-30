import { Alert, Box, Button, Link, MenuItem, TextField, Tooltip, Typography } from '@mui/material';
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
  Now,
  openGaps,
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
  /** In a pooled group's column: the member picked on the card (Practitioner id). */
  memberId?: string;
}

/** Find room as set on the Schedule page, so Add Visit can bring it back on Cancel. */
export interface FindRoom {
  length: number;
  serviceId?: string;
  /** The service's button is pressed; `back` is the fixed length Any goes back to. */
  service?: boolean;
  back?: number;
}

/**
 * Add Visit route with the Schedule's provider (or the group whose own schedule is booked), location, date and
 * time (and length, L2) filled in (req 12).
 */
export const scheduleBookingUrl = ({ day, minute, length }: BookingTarget, findRoom?: FindRoom): string => {
  const part = partForTime(day, minute);
  const timezone = part?.schedules[0]?.schedule.timezone ?? day.timezone;
  // The same moment, written in the location's timezone for Add Visit.
  const start = DateTime.fromISO(day.date, { zone: day.timezone })
    .startOf('day')
    .plus({ minutes: minute })
    .setZone(timezone)
    .toISO()!;
  const params = new URLSearchParams({
    [day.group?.strategy === 'owns' ? 'scheduleGroup' : 'scheduleProvider']: day.provider.practitionerId,
    scheduleLocation: part?.locationId ?? '',
    scheduleStart: start,
    ...(length && { scheduleLength: String(length) }),
    ...(findRoom && { scheduleFit: String(findRoom.length) }),
    ...(findRoom?.serviceId && { scheduleFitType: findRoom.serviceId }),
    ...(findRoom?.service && { scheduleFitService: '1' }),
    ...(findRoom?.back && { scheduleFitBack: String(findRoom.back) }),
  });
  return `/visits/add?${params.toString()}`;
};

/** A pooled group's members with the ones free at the time first (the first is "(first free)"). */
export const poolMembers = (
  day: ProviderDay,
  minute: number,
  length: number,
  now: Now
): { day: ProviderDay; free: boolean }[] => {
  const members = (day.group?.members ?? []).map((m) => ({
    day: m,
    free: openGaps(m, now).some((g) => minute >= g.start && minute + length <= g.end),
  }));
  return [...members.filter((m) => m.free), ...members.filter((m) => !m.free)];
};

interface BookingCardProps {
  target: BookingTarget | undefined;
  now: Now;
  findRoom?: FindRoom;
  onLengthChange: (length: number) => void;
  onMemberChange: (practitionerId: string) => void;
  onClose: () => void;
}

/**
 * "Book with Dr. Avery Lin" (req 12, 13) with a Length stepper (L2). For a group's own schedule, "Book on Lab";
 * for a pooled group, "Book with Pediatrics group" and a pick of the member whose schedule gets the visit. A
 * single click never leaves the page.
 */
export function BookingCard({
  target,
  now,
  findRoom,
  onLengthChange,
  onMemberChange,
  onClose,
}: BookingCardProps): ReactElement | null {
  const navigate = useNavigate();
  if (!target) return null;
  const { day, minute, length, memberId } = target;
  const pool = day.group?.strategy === 'pools-providers' ? poolMembers(day, minute, length ?? STEP, now) : [];
  const member = pool.find((m) => m.day.provider.practitionerId === memberId) ?? pool[0];
  // A pooled group books the picked member's own schedule.
  const booked: BookingTarget = member ? { ...target, day: member.day } : target;
  const part = partForTime(booked.day, minute);
  // Until staff set a length the card checks the 10-minute row clicked, as before.
  const warnings = bookingWarnings(booked.day, minute, length ?? STEP);
  return (
    <CustomDialog
      open
      handleClose={onClose}
      title={`${day.group?.strategy === 'owns' ? 'Book on' : 'Book with'} ${day.provider.name}`}
      dataTestId="schedule-booking-card"
      description={
        <Box>
          <Typography variant="body1" sx={{ mb: 1.5 }}>
            {formatDate(day.date)} at {formatTime(minute)}
            {part ? ` · ${part.locationName}` : ''}
          </Typography>
          {day.group?.strategy === 'owns' && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              Staff set the attending provider on the visit later.
            </Typography>
          )}
          {pool.length > 0 && (
            <TextField
              select
              fullWidth
              size="small"
              id="schedule-pool-member"
              label="Provider"
              value={member?.day.provider.practitionerId ?? ''}
              onChange={(e) => onMemberChange(e.target.value)}
              sx={{ mb: 1.5 }}
            >
              {pool.map((m, i) => (
                <MenuItem key={m.day.provider.practitionerId} value={m.day.provider.practitionerId}>
                  {m.day.provider.name}
                  {i === 0 && m.free ? ' (first free)' : ''}
                </MenuItem>
              ))}
            </TextField>
          )}
          <Box sx={{ mb: warnings.length ? 2 : 0 }}>
            <LengthStepper value={length} onChange={onLengthChange} />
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
      handleConfirm={() => navigate(scheduleBookingUrl(booked, findRoom))}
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
    ...(day.group ? [['Schedule', day.provider.name] as [string, string]] : []),
    // A visit on a group's own schedule has no provider until staff set one on the visit.
    ['Provider', visit.member?.name ?? (day.group?.strategy === 'owns' ? 'Set on the visit' : day.provider.name)],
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

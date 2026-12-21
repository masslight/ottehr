import { alpha, Box, Button, ButtonBase, Chip, Tooltip, Typography, useTheme } from '@mui/material';
import { DateTime } from 'luxon';
import { ReactElement } from 'react';
import {
  bookedText,
  editDayHint,
  elsewhereText,
  fitGaps,
  fittingGaps,
  formatShortDate,
  formatTime,
  groupLeftText,
  holdsTime,
  isNotWorking,
  minutesOpen,
  Now,
  PAST_WEEK_HINT,
  ProviderDay,
  visitsOutside,
} from '../scheduleModel';
import { DayHoverCard, fitText } from './DayHoverCard';
import { disabledHint } from './HoursPanels';
import { HOURS_ROLE_HINT } from './ScheduleToolbar';

export type HoursSelection = { type: 'day'; date: string } | { type: 'week'; monday: string };

interface MonthCalendarProps {
  month: string;
  /** Monday of the first week to Sunday of the last, keyed by date. */
  dates: string[];
  days: Map<string, ProviderDay>;
  now: Now;
  fitLength: number;
  hoursMode: boolean;
  /** Administrator, Manager or Customer Support (they can switch to Hours). */
  canEditHours?: boolean;
  selection?: HoursSelection;
  onOpenDay: (date: string) => void;
  onEditDay: (date: string) => void;
  onEditWeek: (monday: string) => void;
}

export const CHANGED_CHIP = (
  <Chip label="CHANGED" size="small" color="warning" variant="outlined" sx={{ height: 16, fontSize: 10, ml: 0.5 }} />
);

/** "2 outside": booked visits left outside a day's hours, in Hours mode (req 31). */
export function OutsideChip({ count }: { count: number }): ReactElement {
  return (
    <Typography
      variant="caption"
      sx={{ bgcolor: '#FFF8E1', color: '#8D6E00', px: 0.5, borderRadius: 0.5, alignSelf: 'flex-start' }}
    >
      {count} outside
    </Typography>
  );
}

/** One provider's month (req 24) and its Hours mode (req 27, 31, 33); also one group's month, with its hours. */
export function MonthCalendar({
  month,
  dates,
  days,
  now,
  fitLength,
  hoursMode,
  canEditHours,
  selection,
  onOpenDay,
  onEditDay,
  onEditWeek,
}: MonthCalendarProps): ReactElement {
  const theme = useTheme();
  const weeks = Array.from({ length: dates.length / 7 }, (_, i) => dates.slice(i * 7, i * 7 + 7));
  const border = `1px solid ${theme.palette.divider}`;
  const headerCell = { p: 0.75, borderRight: border, borderBottom: border, bgcolor: '#FAFBFC' };
  // A group's month: its hours and what's left each day, with the day's hover; its hours are edited in Admin.
  const forGroup = [...days.values()].some((d) => !!d.group);
  const forPooledGroup = [...days.values()].some((d) => d.group?.strategy === 'pools-providers');
  return (
    <Box sx={{ overflowX: 'auto', p: 2 }}>
      <Box
        data-testid="schedule-month-calendar"
        sx={{
          display: 'grid',
          gridTemplateColumns: `64px repeat(7, minmax(108px, 1fr))`,
          borderTop: border,
          borderLeft: border,
          minWidth: 820,
        }}
      >
        <Box sx={headerCell} />
        {weeks[0].map((d) => (
          <Typography key={d} variant="caption" color="text.secondary" fontWeight={500} sx={headerCell}>
            {DateTime.fromISO(d).toFormat('ccc')}
          </Typography>
        ))}
        {weeks.map((week) => {
          const weekSelected = selection?.type === 'week' && selection.monday === week[0];
          return [
            <Box key={`w${week[0]}`} sx={{ ...headerCell, p: 0, display: 'flex' }}>
              {disabledHint(
                !hoursMode || week[6] < now.date,
                hoursMode
                  ? PAST_WEEK_HINT
                  : forPooledGroup
                  ? "This group's hours come from its members' hours."
                  : forGroup
                  ? "A group's hours are edited in Admin."
                  : canEditHours
                  ? 'Switch to Hours to edit a week.'
                  : HOURS_ROLE_HINT,
                <Button
                  size="small"
                  disabled={!hoursMode || week[6] < now.date}
                  onClick={() => onEditWeek(week[0])}
                  sx={{ textTransform: 'none', fontSize: 11, lineHeight: 1.3, flex: 1, borderRadius: 0 }}
                  title={`Edit the week of ${formatShortDate(week[0])}`}
                >
                  Week
                  <br />
                  {formatShortDate(week[0])}
                </Button>
              )}
            </Box>,
            ...week.map((date) => {
              const day = days.get(date);
              const inMonth = date.startsWith(month);
              const past = date < now.date;
              const cellSx = {
                minHeight: 96,
                p: 0.75,
                borderRight: border,
                borderBottom: border,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'stretch',
                justifyContent: 'flex-start',
                textAlign: 'left',
                gap: 0.25,
                bgcolor: weekSelected ? alpha(theme.palette.primary.main, 0.04) : past ? '#FAFAFA' : 'background.paper',
                boxShadow:
                  selection?.type === 'day' && selection.date === date
                    ? `inset 0 0 0 2px ${theme.palette.primary.main}`
                    : day?.changed
                    ? `inset 3px 0 0 ${theme.palette.warning.main}`
                    : 'none',
              };
              if (!inMonth || !day) return <Box key={date} sx={{ ...cellSx, bgcolor: '#F4F5F7' }} />;
              const off = isNotWorking(day);
              const editHint = hoursMode ? editDayHint(day, now) : undefined;
              const fits = !hoursMode && fitLength && !past && !off ? fittingGaps(fitGaps(day, now), fitLength) : [];
              const fit = !hoursMode ? fitText(day, now, fitLength) : undefined;
              const outside = hoursMode && !past ? visitsOutside(day.visits, day.ranges) : [];
              const cell = (
                <ButtonBase
                  key={date}
                  disabled={!!editHint}
                  onClick={() => (hoursMode ? onEditDay(date) : onOpenDay(date))}
                  aria-label={`${hoursMode ? 'Edit hours for' : 'Open'} ${DateTime.fromISO(date).toFormat(
                    'ccc, LLL d'
                  )}`}
                  sx={{
                    ...cellSx,
                    outline: fits.length ? `2px solid ${theme.palette.success.main}` : 'none',
                    outlineOffset: -2,
                    color: past ? 'text.disabled' : 'text.primary',
                    '&:hover': { bgcolor: '#F5F9FE' },
                  }}
                >
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                    <Typography
                      variant="caption"
                      fontWeight={500}
                      sx={
                        date === now.date
                          ? { bgcolor: 'primary.main', color: 'primary.contrastText', borderRadius: 2, px: 0.75 }
                          : {}
                      }
                    >
                      {DateTime.fromISO(date).day}
                      {day.changed && CHANGED_CHIP}
                    </Typography>
                    {!hoursMode && day.visits.length > 0 && (
                      <Typography variant="caption" color="text.secondary">
                        {bookedText(day)}
                      </Typography>
                    )}
                  </Box>
                  {day.elsewhere.length > 0 && (
                    <Typography variant="caption" color="text.disabled">
                      {elsewhereText(day)}
                    </Typography>
                  )}
                  {hoursMode || day.group ? (
                    <>
                      {off
                        ? day.elsewhere.length === 0 && (
                            <Typography variant="caption" color="text.disabled">
                              No scheduled hours
                            </Typography>
                          )
                        : day.ranges.map((r) => (
                            <Typography key={r.start} variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                              {formatTime(r.start).slice(0, -3)}–{formatTime(r.end).slice(0, -3)}
                            </Typography>
                          ))}
                      {outside.length > 0 && <OutsideChip count={outside.length} />}
                      {day.group && !off && !past && !fitLength && (
                        <Typography variant="caption" color="text.secondary" sx={{ mt: 'auto' }}>
                          {groupLeftText(day, now, 0)}
                        </Typography>
                      )}
                      {day.group && fit && (
                        <Typography
                          variant="caption"
                          sx={{ mt: 'auto' }}
                          fontWeight={fits.length ? 500 : 400}
                          color={fits.length ? 'success.dark' : 'text.disabled'}
                        >
                          {fit}
                        </Typography>
                      )}
                    </>
                  ) : (
                    <>
                      {off && day.visits.length === 0 && day.elsewhere.length === 0 && (
                        <Typography variant="caption" color="text.disabled">
                          No scheduled hours
                        </Typography>
                      )}
                      {day.visits.slice(0, 3).map((v) => (
                        <Typography
                          key={v.visit.appointmentId}
                          variant="caption"
                          sx={{
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            // A no-show stays listed, faded as in Day.
                            ...(!holdsTime(v) && { opacity: 0.4 }),
                          }}
                        >
                          <Box component="span" color="text.secondary" sx={{ mr: 0.5 }}>
                            {formatTime(v.start).slice(0, -3)}
                          </Box>
                          {v.visit.serviceAbbreviation && <b>{v.visit.serviceAbbreviation} </b>}
                          {v.visit.patientName}
                        </Typography>
                      ))}
                      {day.visits.length > 3 && (
                        <Typography variant="caption" color="primary">
                          +{day.visits.length - 3} more
                        </Typography>
                      )}
                      {!off && !past && !fitLength && (
                        <Typography variant="caption" color="text.secondary" sx={{ mt: 'auto' }}>
                          {minutesOpen(day, now)} min open
                        </Typography>
                      )}
                      {fit && (
                        <Typography
                          variant="caption"
                          sx={{ mt: 'auto' }}
                          fontWeight={fits.length ? 500 : 400}
                          color={fits.length ? 'success.dark' : 'text.disabled'}
                        >
                          {fit}
                        </Typography>
                      )}
                    </>
                  )}
                </ButtonBase>
              );
              if (day.group)
                return (
                  <DayHoverCard key={date} day={day} now={now} fitLength={fitLength}>
                    {cell}
                  </DayHoverCard>
                );
              return editHint ? (
                <Tooltip key={date} title={editHint}>
                  <Box component="span" sx={{ display: 'flex', '& > *': { flex: 1 } }}>
                    {cell}
                  </Box>
                </Tooltip>
              ) : (
                cell
              );
            }),
          ];
        })}
      </Box>
    </Box>
  );
}

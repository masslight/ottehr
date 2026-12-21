import { alpha, Box, ButtonBase, Link, Typography, useTheme } from '@mui/material';
import { DateTime } from 'luxon';
import { Fragment, ReactElement, ReactNode } from 'react';
import { ProviderScheduleGroup, ProviderScheduleProvider } from 'utils/lib/types/api/schedules/provider-schedule';
import {
  bookedCount,
  elsewhereText,
  fitCount,
  fitGaps,
  fittingGaps,
  formatDate,
  groupCountText,
  groupFitCount,
  groupFullness,
  groupKindText,
  groupLeft,
  isNotWorking,
  minutesOpen,
  Now,
  ProviderDay,
  totalMinutes,
} from '../scheduleModel';
import { dayHoursText, DayHoverCard, fitText } from './DayHoverCard';
import { EDIT_HOURS, EditHoursPen, SHOW_PEN_ON_HOVER } from './EditHoursPen';
import { HOURS_ROLE_HINT } from './ScheduleToolbar';

export interface ProviderRow {
  provider: ProviderScheduleProvider;
  days: ProviderDay[];
}

/** A group's row in Week and Month, above the providers; `pen` is the same Edit hours pencil as its Day column. */
export interface GroupRow {
  group: ProviderScheduleGroup;
  days: ProviderDay[];
  pen?: ReactNode;
}

interface TableProps {
  rows: ProviderRow[];
  groupRows?: GroupRow[];
  dates: string[];
  now: Now;
  fitLength: number;
  showLocations: boolean;
  onOpenDay: (date: string) => void;
  /** Only for users who can edit hours: the pencil by each name opens that provider alone in Hours. */
  onEditHours?: (practitionerId: string) => void;
}

const locationsOf = (row: ProviderRow): string =>
  [...new Set(row.provider.schedules.map((s) => s.locationName))].join(', ');

/** "GROUPS" / "PROVIDERS" above each part of the table when groups show. */
function SectionLabel({ first, children }: { first?: boolean; children: string }): ReactElement {
  return (
    <tr>
      <Box component="td" colSpan={99} sx={{ pt: first ? '2px' : '10px', pb: '2px' }}>
        <Typography
          component="span"
          sx={{ fontSize: 12, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '.04em', color: '#0F347C' }}
        >
          {children}
        </Typography>
      </Box>
    </tr>
  );
}

/** A group's name, pencil and kind ("Own schedule · 2 at a time") in Week; Month makes the name open its month. */
function GroupName({ row, onOpen }: { row: GroupRow; onOpen?: (groupId: string) => void }): ReactElement {
  return (
    <Box component="td" sx={{ verticalAlign: 'top', pr: onOpen ? 1.5 : 1, whiteSpace: 'nowrap', ...SHOW_PEN_ON_HOVER }}>
      {onOpen ? (
        <Link
          component="button"
          underline="hover"
          variant="body2"
          fontWeight={500}
          color="text.primary"
          onClick={() => onOpen(row.group.groupId)}
        >
          {row.group.name}
        </Link>
      ) : (
        <Typography variant="body2" fontWeight={500} component="span">
          {row.group.name}
        </Typography>
      )}
      {row.pen}
      <Typography variant="caption" color="text.secondary" component="div">
        {groupKindText(row.days)}
      </Typography>
    </Box>
  );
}

/** Week with all providers: one row per provider, a cell per day (req 20); groups get rows above them. */
export function WeekTable({
  rows,
  groupRows = [],
  dates,
  now,
  fitLength,
  showLocations,
  onOpenDay,
  onEditHours,
}: TableProps): ReactElement {
  const theme = useTheme();
  const cell = (day: ProviderDay, name: string): ReactElement => {
    const past = day.date < now.date;
    const off = isNotWorking(day);
    const fit = fitText(day, now, fitLength);
    const hasRoom = !!fitLength && !past && fittingGaps(fitGaps(day, now), fitLength).length > 0;
    const button = (
      <ButtonBase
        onClick={() => onOpenDay(day.date)}
        aria-label={`${name}, ${formatDate(day.date)}`}
        sx={{
          width: '100%',
          minHeight: 64,
          borderRadius: 1,
          p: 0.75,
          flexDirection: 'column',
          alignItems: 'flex-start',
          justifyContent: 'flex-start',
          textAlign: 'left',
          fontSize: 12,
          bgcolor: off
            ? '#F4F5F7'
            : hasRoom
            ? alpha(theme.palette.success.main, 0.18)
            : alpha(theme.palette.primary.main, 0.07),
          outline: hasRoom ? `1px solid ${theme.palette.success.main}` : 'none',
          boxShadow: day.date === now.date ? `inset 0 0 0 2px ${theme.palette.primary.main}` : 'none',
          opacity: past || (fitLength && !past && !hasRoom && !off) ? 0.5 : 1,
          '&:hover': { outline: `1px solid ${theme.palette.primary.main}` },
        }}
      >
        {off ? (
          <Typography variant="caption" color="text.disabled">
            {elsewhereText(day) || 'Off'}
          </Typography>
        ) : (
          <>
            <Typography variant="caption" fontWeight={500}>
              {dayHoursText(day)}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {day.group
                ? groupCountText(day, now, fitLength)
                : `${bookedCount(day)} booked${past ? '' : ` · ${minutesOpen(day, now)} min open`}`}
            </Typography>
            {fit && (
              <Typography
                variant="caption"
                fontWeight={hasRoom ? 600 : 400}
                color={hasRoom ? 'success.dark' : 'text.disabled'}
              >
                {fit}
              </Typography>
            )}
          </>
        )}
      </ButtonBase>
    );
    return (
      <td key={day.date}>
        <DayHoverCard
          day={day}
          now={now}
          fitLength={fitLength}
          note={off ? 'Click to open this date in Day.' : undefined}
        >
          <span style={{ display: 'block' }}>{button}</span>
        </DayHoverCard>
      </td>
    );
  };
  return (
    <Box sx={{ overflowX: 'auto', p: 2 }}>
      <Box
        component="table"
        sx={{ borderCollapse: 'separate', borderSpacing: 4, width: '100%', minWidth: 900 }}
        data-testid="schedule-week-table"
      >
        <thead>
          <tr>
            <th />
            {dates.map((d) => (
              <Typography
                component="th"
                key={d}
                variant="caption"
                sx={{ textAlign: 'left', px: 0.5, color: d === now.date ? 'primary.main' : 'text.secondary' }}
              >
                {formatDate(d)}
              </Typography>
            ))}
          </tr>
        </thead>
        <tbody>
          {groupRows.length > 0 && <SectionLabel first>Groups</SectionLabel>}
          {groupRows.map((row) => (
            <tr key={row.group.groupId}>
              <GroupName row={row} />
              {row.days.map((day) => cell(day, row.group.name))}
            </tr>
          ))}
          {groupRows.length > 0 && rows.length > 0 && <SectionLabel>Providers</SectionLabel>}
          {rows.map((row) => (
            <tr key={row.provider.practitionerId}>
              <Box component="td" sx={{ verticalAlign: 'top', pr: 1, whiteSpace: 'nowrap', ...SHOW_PEN_ON_HOVER }}>
                <Typography variant="body2" fontWeight={500}>
                  {row.provider.name}
                  {onEditHours ? (
                    <EditHoursPen title={EDIT_HOURS} onClick={() => onEditHours(row.provider.practitionerId)} />
                  ) : (
                    <EditHoursPen disabled title={HOURS_ROLE_HINT} />
                  )}
                </Typography>
                {showLocations && (
                  <Typography variant="caption" color="text.secondary">
                    {locationsOf(row)}
                  </Typography>
                )}
              </Box>
              {row.days.map((day) => cell(day, row.provider.name))}
            </tr>
          ))}
        </tbody>
      </Box>
    </Box>
  );
}

interface MonthStripProps extends TableProps {
  /** A provider's or group's name: that one alone in Month. */
  onOpenProvider: (practitionerId: string) => void;
}

/** Month with all providers: providers by dates, minutes open per day (req 19, 23); groups get rows above them. */
export function MonthStrip({
  rows,
  groupRows = [],
  dates,
  now,
  fitLength,
  showLocations,
  onOpenDay,
  onOpenProvider,
  onEditHours,
}: MonthStripProps): ReactElement {
  const theme = useTheme();
  const weekStart = (d: string, i: number): boolean => i > 0 && DateTime.fromISO(d).weekday === 1;
  const cell = (day: ProviderDay, i: number, name: string): ReactElement => {
    const past = day.date < now.date;
    const off = isNotWorking(day);
    const open = minutesOpen(day, now);
    const gaps = fitLength && !past ? fitGaps(day, now) : [];
    const fits = fittingGaps(gaps, fitLength);
    const fullness = off
      ? 0
      : day.group
      ? groupFullness(day, now, fitLength)
      : 1 - open / Math.max(1, totalMinutes(day.ranges));
    const elsewhere = day.elsewhere.map((e) => `At ${e.locationName}`).join(', ');
    // A group's day shows the visits that still fit (pooled: minutes open); with Find room, how many of that length.
    const label = off
      ? day.group
        ? '–'
        : elsewhere || 'Off'
      : past
      ? ''
      : fitLength
      ? String(day.group ? groupFitCount(day, now, fitLength) : fitCount(gaps, fitLength))
      : String(day.group ? groupLeft(day, now, 0) : open);
    return (
      <Fragment key={day.date}>
        {weekStart(day.date, i) && <td />}
        <td>
          <DayHoverCard
            day={day}
            now={now}
            fitLength={fitLength}
            note={off ? 'Click to open this date in Day.' : undefined}
          >
            <ButtonBase
              onClick={() => onOpenDay(day.date)}
              aria-label={`${name}, ${formatDate(day.date)}`}
              sx={{
                minWidth: 34,
                height: 30,
                px: 0.5,
                whiteSpace: 'nowrap',
                borderRadius: 0.5,
                fontSize: 11,
                position: 'relative',
                fontVariantNumeric: 'tabular-nums',
                bgcolor: off
                  ? '#F4F5F7'
                  : fits.length
                  ? alpha(theme.palette.success.main, 0.2)
                  : alpha(theme.palette.primary.main, 0.06 + fullness * 0.45),
                outline: fits.length ? `1px solid ${theme.palette.success.main}` : 'none',
                color: off ? 'text.disabled' : fits.length ? 'success.dark' : 'text.primary',
                fontWeight: fits.length ? 500 : 400,
                opacity: past || (fitLength && !past && !fits.length && !off) ? 0.45 : 1,
                boxShadow: day.date === now.date ? `inset 0 0 0 2px ${theme.palette.primary.main}` : 'none',
                '&:hover': { outline: `1px solid ${theme.palette.primary.main}` },
              }}
            >
              {label}
              {day.changed && <ChangedDot />}
            </ButtonBase>
          </DayHoverCard>
        </td>
      </Fragment>
    );
  };
  return (
    <Box sx={{ overflowX: 'auto', p: 2 }}>
      <Box component="table" sx={{ borderCollapse: 'separate', borderSpacing: 2 }} data-testid="schedule-month-strip">
        <thead>
          <tr>
            <th />
            {dates.map((d, i) => (
              <Fragment key={d}>
                {weekStart(d, i) && <th style={{ width: 6 }} />}
                <Typography
                  component="th"
                  variant="caption"
                  sx={{ lineHeight: 1.25, color: d === now.date ? 'primary.main' : 'text.secondary', fontWeight: 500 }}
                >
                  {DateTime.fromISO(d).toFormat('ccccc')}
                  <br />
                  {DateTime.fromISO(d).day}
                </Typography>
              </Fragment>
            ))}
          </tr>
        </thead>
        <tbody>
          {groupRows.length > 0 && <SectionLabel first>Groups</SectionLabel>}
          {groupRows.map((row) => (
            <tr key={row.group.groupId}>
              <GroupName row={row} onOpen={onOpenProvider} />
              {row.days.map((day, i) => cell(day, i, row.group.name))}
            </tr>
          ))}
          {groupRows.length > 0 && rows.length > 0 && <SectionLabel>Providers</SectionLabel>}
          {rows.map((row) => (
            <tr key={row.provider.practitionerId}>
              <Box component="td" sx={{ pr: 1.5, whiteSpace: 'nowrap', ...SHOW_PEN_ON_HOVER }}>
                <Link
                  component="button"
                  underline="hover"
                  variant="body2"
                  fontWeight={500}
                  color="text.primary"
                  onClick={() => onOpenProvider(row.provider.practitionerId)}
                >
                  {row.provider.name}
                </Link>
                {onEditHours ? (
                  <EditHoursPen title={EDIT_HOURS} onClick={() => onEditHours(row.provider.practitionerId)} />
                ) : (
                  <EditHoursPen disabled title={HOURS_ROLE_HINT} />
                )}
                {showLocations && (
                  <Typography variant="caption" color="text.secondary" component="div">
                    {locationsOf(row)}
                  </Typography>
                )}
              </Box>
              {row.days.map((day, i) => cell(day, i, row.provider.name))}
            </tr>
          ))}
        </tbody>
      </Box>
    </Box>
  );
}

export function ChangedDot(): ReactElement {
  return (
    <Box
      component="span"
      aria-label="Hours differ from the normal week"
      sx={{
        position: 'absolute',
        top: 2,
        right: 2,
        width: 6,
        height: 6,
        borderRadius: '50%',
        bgcolor: 'warning.main',
      }}
    />
  );
}

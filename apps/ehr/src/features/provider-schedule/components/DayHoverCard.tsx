import { alpha, Box, Chip, Tooltip, Typography, useTheme } from '@mui/material';
import { ReactElement } from 'react';
import {
  bookedCount,
  elsewhereText,
  firstRow,
  fitCount,
  fitGaps,
  fittingGaps,
  formatDate,
  formatRanges,
  formatTime,
  freeSegments,
  gridBounds,
  groupCountText,
  groupFitCount,
  initials,
  isNotWorking,
  layoutVisits,
  minutesOpen,
  noOfferText,
  Now,
  ProviderDay,
  STEP,
  subtractRanges,
} from '../scheduleModel';
import { cardTooltipProps, POOL_BANDS_WIDTH, poolLanes } from './DayGrid';

const ROW = 7;

export const dayHoursText = (day: ProviderDay): string =>
  [
    day.parts.length > 1
      ? day.parts
          .filter((p) => p.ranges.length)
          .map((p) => `${p.locationName} ${formatRanges(p.ranges)}`)
          .join(' · ')
      : formatRanges(day.ranges),
    elsewhereText(day),
  ]
    .filter(Boolean)
    .join(' · ');

/** "8:30–12:00, 1:50–4:30 · 14 booked · 140 min open" (past days leave out the minutes open; req 5). */
export const daySummaryText = (day: ProviderDay, now: Now): string =>
  isNotWorking(day)
    ? elsewhereText(day) || 'No scheduled hours'
    : [
        dayHoursText(day),
        `${bookedCount(day)} booked`,
        ...(day.date < now.date ? [] : [`${minutesOpen(day, now)} min open`]),
      ].join(' · ');

/** A group's hover line: "8:00–5:00 · 45 booked · 19 more" or "8:00–5:00 · 3 providers · 340 min open". */
const groupSummaryText = (day: ProviderDay, now: Now, fitLength: number): string =>
  isNotWorking(day) ? daySummaryText(day, now) : `${dayHoursText(day)} · ${groupCountText(day, now, fitLength)}`;

/** "3 fit 30m · first 9:10 AM", "No 30m room" or "Doesn't offer sick visits" (req 19, F2). */
export const fitText = (day: ProviderDay, now: Now, fitLength: number): string | undefined => {
  if (!fitLength || day.date < now.date || isNotWorking(day)) return undefined;
  if (day.fit && !day.fit.offers) return noOfferText(day.fit);
  const gaps = fitGaps(day, now);
  const fits = fittingGaps(gaps, fitLength);
  return fits.length
    ? `${
        day.group ? groupFitCount(day, now, fitLength) : fitCount(gaps, fitLength)
      } fit ${fitLength}m · first ${formatTime(firstRow(fits[0]))}`
    : `No ${fitLength}m room`;
};

function DayLayout({
  day,
  now,
  fitLength,
  note,
}: {
  day: ProviderDay;
  now: Now;
  fitLength: number;
  note?: string;
}): ReactElement {
  const theme = useTheme();
  const notWorking = isNotWorking(day);
  const bounds = gridBounds([day]);
  const y = (m: number): number => ((m - bounds.start) / STEP) * ROW;
  const fits = fittingGaps(fitGaps(day, now), fitLength);
  // A group's day is drawn like its Day column: "N open" bands, and a pooled group's members in narrow lanes.
  const members = day.group?.members ?? [];
  const most = Math.max(0, ...(day.capacity ?? []).map((c) => c.count));
  const groupKind =
    day.group?.strategy === 'pools-providers'
      ? members.map((m) => m.provider.name).join(', ')
      : most > 1 && day.group
      ? `${most} at a time`
      : '';
  const memberLane = (100 - POOL_BANDS_WIDTH) / Math.max(1, members.length);
  const abs = (top: number, height: number, sx: object, key: string, children?: ReactElement): ReactElement => (
    <Box key={key} sx={{ position: 'absolute', left: 0, right: 0, top, height, ...sx }}>
      {children}
    </Box>
  );
  return (
    <Box sx={{ width: 300 }}>
      <Typography variant="subtitle2">{day.provider.name}</Typography>
      <Typography variant="caption" color="text.secondary" component="div">
        {[formatDate(day.date), day.parts.map((p) => p.locationName).join(' & '), groupKind]
          .filter(Boolean)
          .join(' · ')}
        {day.changed && (
          <Chip label="CHANGED" size="small" color="warning" sx={{ ml: 0.5, height: 16, fontSize: 10 }} />
        )}
      </Typography>
      <Typography variant="caption" component="div" sx={{ my: 0.5 }}>
        {day.group ? groupSummaryText(day, now, fitLength) : daySummaryText(day, now)}
        {fitText(day, now, fitLength) && ` · ${fitText(day, now, fitLength)}`}
      </Typography>
      {!notWorking && members.length > 0 && (
        <Box sx={{ position: 'relative', height: 14, ml: 5 }}>
          {['Open', ...members.map((m) => initials(m.provider.name))].map((label, i) => (
            <Typography
              key={`${label}${i}`}
              sx={{
                position: 'absolute',
                left: i ? `${POOL_BANDS_WIDTH + (i - 1) * memberLane}%` : 0,
                width: i ? `${memberLane}%` : 'auto',
                textAlign: i ? 'center' : 'left',
                fontSize: 10,
                fontWeight: 600,
              }}
              color="text.secondary"
            >
              {label}
            </Typography>
          ))}
        </Box>
      )}
      {(!notWorking || day.elsewhere.length > 0) && (
        <Box
          sx={{ position: 'relative', ml: 5, borderLeft: `1px solid ${theme.palette.divider}`, height: y(bounds.end) }}
        >
          {Array.from({ length: (bounds.end - bounds.start) / 60 + 1 }, (_, i) => bounds.start + i * 60).map((m) => (
            <Typography
              key={`h${m}`}
              sx={{
                position: 'absolute',
                left: -40,
                width: 34,
                textAlign: 'right',
                fontSize: 10,
                top: y(m),
                transform: 'translateY(-50%)',
              }}
              color="text.secondary"
            >
              {formatTime(m).replace(':00', '')}
            </Typography>
          ))}
          {subtractRanges([bounds], day.ranges).map((r) =>
            abs(y(r.start), y(r.end) - y(r.start), { background: '#ECEEF1' }, `o${r.start}`)
          )}
          {day.serviceWindows.map((w) =>
            abs(y(w.start), y(w.end) - y(w.start), { bgcolor: alpha(theme.palette.success.main, 0.08) }, `w${w.start}`)
          )}
          {day.elsewhere.flatMap((e) =>
            e.ranges.map((r) =>
              abs(
                y(r.start),
                y(r.end) - y(r.start),
                { bgcolor: '#E2E5E9', fontSize: 10, px: 0.5, color: 'text.secondary' },
                `e${e.locationName}${r.start}`,
                <>At {e.locationName}</>
              )
            )
          )}
          {!fitLength &&
            freeSegments(day, now).map((f) =>
              abs(
                y(f.start),
                y(f.end) - y(f.start),
                {
                  bgcolor: alpha(theme.palette.success.main, 0.08 + 0.12 * Math.min(f.count, 3)),
                  fontSize: 9,
                  px: 0.5,
                  color: 'success.dark',
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                },
                `g${f.start}`,
                <>{y(f.end) - y(f.start) >= 11 ? `${f.count} open` : ''}</>
              )
            )}
          {fits.map((g) =>
            abs(
              y(g.start) + 1,
              y(g.end) - y(g.start) - 2,
              { bgcolor: alpha(theme.palette.success.main, 0.25), outline: `1px solid ${theme.palette.success.main}` },
              `f${g.start}`
            )
          )}
          {poolLanes(day, layoutVisits(day.visits, day)).map((v) => {
            const height = y(v.end) - y(v.start) - 1;
            // The lanes split the whole day, or one member's lane of a pooled group.
            const share = v.band ? memberLane : 100;
            const left = v.band ? POOL_BANDS_WIDTH + v.band.index * memberLane : 0;
            const width = `((${share}% - 4px) / ${v.lanes})`;
            return (
              <Box
                key={v.visit.appointmentId}
                sx={{
                  position: 'absolute',
                  top: y(v.start),
                  height,
                  left: `calc(${left}% + 2px + ${v.lane} * ${width})`,
                  width: `calc(${width} - 2px)`,
                  bgcolor: '#E3F2FD',
                  borderLeft: `3px solid ${theme.palette.primary.main}`,
                  fontSize: 10,
                  lineHeight: `${height}px`,
                  px: 0.5,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {height >= 9 && (
                  <>
                    <b>{v.member?.initials ?? v.visit.serviceAbbreviation}</b> {v.visit.patientName}
                    {v.lanes === 1 && v.visit.reasonForVisit ? ` – ${v.visit.reasonForVisit}` : ''}
                  </>
                )}
              </Box>
            );
          })}
          {day.date === now.date &&
            now.minutes > bounds.start &&
            now.minutes < bounds.end &&
            abs(y(now.minutes), 0, { borderTop: `2px solid ${theme.palette.error.main}` }, 'now')}
        </Box>
      )}
      {note && (
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>
          {note}
        </Typography>
      )}
    </Box>
  );
}

interface DayHoverCardProps {
  day: ProviderDay;
  now: Now;
  fitLength: number;
  /** Shown under the day, e.g. why the cell can't be clicked. */
  note?: string;
  children: ReactElement;
}

/** Hovering a Week or Month cell for a moment shows the provider's day laid out; Esc hides it (req 20, 23). */
export function DayHoverCard({ day, now, fitLength, note, children }: DayHoverCardProps): ReactElement {
  return (
    <Tooltip
      {...cardTooltipProps}
      enterDelay={400}
      enterNextDelay={400}
      disableInteractive
      placement="right-start"
      title={<DayLayout day={day} now={now} fitLength={fitLength} note={note} />}
    >
      {children}
    </Tooltip>
  );
}

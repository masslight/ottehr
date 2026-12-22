import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import { alpha, Box, Theme, Tooltip, TooltipProps, Typography, useTheme } from '@mui/material';
import { MouseEvent, ReactElement, ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MinuteRange } from 'utils/lib/utils/scheduleRanges';
import {
  elsewhereAt,
  firstRow,
  fitGaps,
  fitStart,
  fittingGaps,
  formatTime,
  freeSegments,
  freeShade,
  Gap,
  gridBounds,
  holdsTime,
  isArrived,
  isNotWorking,
  isPastTime,
  LaidOutVisit,
  layoutVisits,
  Now,
  ProviderDay,
  ServiceColor,
  STEP,
  subtractRanges,
  timeKind,
} from '../scheduleModel';
import { VisitHoverContent } from './VisitHoverContent';

export const ROW_HEIGHT = 18;
const MAX_GRID_HEIGHT = 640;

export const cardTooltipProps: Partial<TooltipProps> = {
  componentsProps: {
    tooltip: {
      sx: {
        bgcolor: 'background.paper',
        color: 'text.primary',
        boxShadow: 3,
        maxWidth: 340,
        fontSize: 13,
      },
    },
  },
};

export interface DayGridColumn {
  key: string;
  day: ProviderDay;
  header: ReactNode;
}

export interface ScrollRequest {
  columnKey: string;
  minute: number;
  /** Changes on every request so the same opening can be scrolled to twice. */
  token: number;
}

/** The visit being booked, drawn as a dashed box while the booking card is open (L2). */
export interface BookingPreview {
  day: ProviderDay;
  start: number;
  /** Unset until staff pick a length on the card: only the start row is drawn. */
  end?: number;
}

interface DayGridProps {
  columns: DayGridColumn[];
  now: Now;
  /** Find room length in minutes; 0 = off. */
  fitLength: number;
  /** False in Hours mode: visits fade and nothing books. */
  interactive: boolean;
  onBook: (day: ProviderDay, minute: number) => void;
  onVisitClick: (visit: LaidOutVisit, day: ProviderDay) => void;
  serviceName: (code?: string) => string | undefined;
  /** Visit type colors (C1); visits without one use the default blue. */
  serviceColor?: (code?: string) => ServiceColor | undefined;
  serviceColorById?: (id?: string) => ServiceColor | undefined;
  scrollTo?: ScrollRequest;
  preview?: BookingPreview;
  minColumnWidth?: number;
}

const CUE: Record<ReturnType<typeof timeKind>, string> = {
  open: 'Click to book',
  blocked: 'Blocked · click to book anyway',
  before: 'Before hours · click to book anyway',
  after: 'After hours · click to book anyway',
};

/** Day columns in 10-minute rows (req 5–10, 16, 18, 44, 45); also one provider's week (req 21). */
export function DayGrid({
  columns,
  now,
  fitLength,
  interactive,
  onBook,
  onVisitClick,
  serviceName,
  serviceColor,
  serviceColorById,
  scrollTo,
  preview,
  minColumnWidth,
}: DayGridProps): ReactElement {
  const theme = useTheme();
  const scrollRef = useRef<HTMLDivElement>(null);
  const bounds = useMemo(() => gridBounds(columns.map((c) => c.day)), [columns]);
  const rows = (bounds.end - bounds.start) / STEP;
  const y = (minute: number): number => ((minute - bounds.start) / STEP) * ROW_HEIGHT;
  const showsToday = columns.some((c) => c.day.date === now.date);
  const [flash, setFlash] = useState<ScrollRequest | undefined>();
  // The row under the pointer in any column, marked on the time scale.
  const [hoverMinute, setHoverMinute] = useState<number | undefined>();

  // Opens scrolled to the current time on today (req 44).
  useLayoutEffect(() => {
    if (showsToday && scrollRef.current && now.minutes > bounds.start) {
      scrollRef.current.scrollTop = Math.max(0, y(now.minutes) - 3 * ROW_HEIGHT);
    }
    // only when the shown dates or bounds change, not every minute
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showsToday, bounds.start, bounds.end]);

  useEffect(() => {
    if (!scrollTo || !scrollRef.current) return;
    const index = columns.findIndex((c) => c.key === scrollTo.columnKey);
    scrollRef.current.scrollTop = Math.max(0, y(scrollTo.minute) - 4 * ROW_HEIGHT);
    if (index >= 0 && minColumnWidth) scrollRef.current.scrollLeft = Math.max(0, index * minColumnWidth - 120);
    setFlash(scrollTo);
    const timer = setTimeout(() => setFlash(undefined), 2400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollTo?.token]);

  const columnWidth = minColumnWidth ?? (columns.length === 1 ? 420 : 160);
  // A pooled group's column is wider: its members' visits sit in lanes beside the "N open" bands.
  const columnTemplate = columns
    .map((c) => (c.day.group?.strategy === 'pools-providers' ? 'minmax(340px, 2fr)' : `minmax(${columnWidth}px, 1fr)`))
    .join(' ');

  return (
    <Box
      ref={scrollRef}
      data-testid="schedule-day-grid"
      sx={{
        display: 'grid',
        gridTemplateColumns: `56px ${columnTemplate}`,
        overflow: 'auto',
        maxHeight: MAX_GRID_HEIGHT,
        position: 'relative',
        bgcolor: 'background.paper',
      }}
    >
      <Box sx={{ ...stickyHeader(theme), left: 0, zIndex: 4 }} />
      {columns.map((c) => (
        <Box key={c.key} sx={{ ...stickyHeader(theme), p: 1, minHeight: 60 }}>
          {c.header}
        </Box>
      ))}
      <Box
        sx={{
          position: 'sticky',
          left: 0,
          zIndex: 2,
          bgcolor: 'background.paper',
          borderRight: `1px solid ${theme.palette.divider}`,
        }}
      >
        {Array.from({ length: rows }, (_, i) => {
          const m = bounds.start + i * STEP;
          const onHour = m % 60 === 0;
          const hovered = m === hoverMinute;
          return (
            <Typography
              key={m}
              component="div"
              data-testid="schedule-time-label"
              data-minute={m}
              aria-current={hovered ? 'time' : undefined}
              sx={{
                height: ROW_HEIGHT,
                fontSize: 10,
                lineHeight: '14px',
                pr: 0.75,
                textAlign: 'right',
                fontVariantNumeric: 'tabular-nums',
                color: hovered ? 'primary.main' : onHour ? 'text.primary' : 'text.secondary',
                fontWeight: hovered || onHour ? 600 : 400,
              }}
            >
              {onHour ? formatTime(m).replace(':00', '') : formatTime(m).slice(0, -3)}
            </Typography>
          );
        })}
      </Box>
      {columns.map((c) => (
        <DayColumn
          key={c.key}
          column={c}
          bounds={bounds}
          height={rows * ROW_HEIGHT}
          y={y}
          now={now}
          fitLength={fitLength}
          interactive={interactive}
          onBook={onBook}
          onVisitClick={onVisitClick}
          serviceName={serviceName}
          serviceColor={serviceColor}
          serviceColorById={serviceColorById}
          flashMinute={flash?.columnKey === c.key ? flash.minute : undefined}
          preview={preview?.day === c.day ? preview : undefined}
          onHoverMinute={setHoverMinute}
        />
      ))}
    </Box>
  );
}

const stickyHeader = (theme: Theme): object => ({
  position: 'sticky',
  top: 0,
  zIndex: 3,
  bgcolor: 'background.paper',
  borderBottom: `1px solid ${theme.palette.divider}`,
  borderRight: `1px solid ${theme.palette.divider}`,
});

interface DayColumnProps {
  column: DayGridColumn;
  bounds: MinuteRange;
  height: number;
  y: (minute: number) => number;
  now: Now;
  fitLength: number;
  interactive: boolean;
  onBook: (day: ProviderDay, minute: number) => void;
  onVisitClick: (visit: LaidOutVisit, day: ProviderDay) => void;
  serviceName: (code?: string) => string | undefined;
  serviceColor?: (code?: string) => ServiceColor | undefined;
  serviceColorById?: (id?: string) => ServiceColor | undefined;
  flashMinute?: number;
  preview?: BookingPreview;
  /** The row under the pointer, or undefined when it leaves the column. */
  onHoverMinute: (minute: number | undefined) => void;
}

const HATCH = 'repeating-linear-gradient(135deg, #ECEEF1 0 6px, #F5F6F8 6px 12px)';

/** In a pooled group's column: which member's lane a visit sits in, of how many. */
interface Band {
  index: number;
  count: number;
}

/** Percent of a pooled group's column kept on the left for the "N open" bands; the members' lanes share the rest. */
export const POOL_BANDS_WIDTH = 33;

export type ColumnVisit = LaidOutVisit & { band?: Band };

/**
 * A pooled group's visits, each in its member's narrow lane on the right so the open bands stay readable;
 * overlapping visits of one member share that lane. Double-booking is still judged against the whole group.
 */
export const poolLanes = (day: ProviderDay, laid: LaidOutVisit[]): ColumnVisit[] => {
  const members = day.group?.strategy === 'pools-providers' ? day.group.members : [];
  if (!members.length) return laid;
  const doubleBooked = new Set(laid.filter((v) => v.doubleBooked).map((v) => v.visit.appointmentId));
  return members.flatMap((m, index) =>
    layoutVisits(day.visits.filter((v) => v.member?.practitionerId === m.provider.practitionerId)).map((v) => ({
      ...v,
      doubleBooked: doubleBooked.has(v.visit.appointmentId),
      band: { index, count: members.length },
    }))
  );
};

function DayColumn({
  column,
  bounds,
  height,
  y,
  now,
  fitLength,
  interactive,
  onBook,
  onVisitClick,
  serviceName,
  serviceColor,
  serviceColorById,
  flashMinute,
  preview,
  onHoverMinute,
}: DayColumnProps): ReactElement {
  const theme = useTheme();
  const { day } = column;
  const [hover, setHover] = useState<number | undefined>();
  const notWorking = isNotWorking(day);
  const gaps = useMemo(() => fitGaps(day, now), [day, now]);
  const fits = useMemo(() => fittingGaps(gaps, fitLength), [gaps, fitLength]);
  // The column fades when Find room has a visit type this provider doesn't offer (F2).
  const noOffer = fitLength > 0 && !!day.fit && !day.fit.offers;
  const visits = useMemo(() => poolLanes(day, layoutVisits(day.visits, day)), [day]);
  // A group's column shows how many more visits it takes at each time ("2 open"), darker where fewer are open.
  const free = useMemo(() => freeSegments(day, now), [day, now]);
  const offTime = notWorking && !day.elsewhere.length ? [] : subtractRanges([bounds], day.ranges);

  const minuteAt = (event: MouseEvent<HTMLElement>): number => {
    const rect = event.currentTarget.getBoundingClientRect();
    const row = Math.floor((event.clientY - rect.top) / ROW_HEIGHT);
    return Math.min(bounds.end - STEP, Math.max(bounds.start, bounds.start + row * STEP));
  };

  const box = (r: MinuteRange, sx: object, key: string, children?: ReactNode): ReactElement => (
    <Box
      key={key}
      sx={{ position: 'absolute', left: 0, right: 0, top: y(r.start), height: y(r.end) - y(r.start), ...sx }}
    >
      {children}
    </Box>
  );

  return (
    <Box
      data-testid={`schedule-column-${column.key}`}
      onMouseMove={(e) => {
        const minute = minuteAt(e);
        setHover(minute);
        onHoverMinute(minute);
      }}
      onMouseLeave={() => {
        setHover(undefined);
        onHoverMinute(undefined);
      }}
      onClick={(e) => {
        const minute = minuteAt(e);
        // A day off and past time book too, after the card's warning (like blocked or after-hours time).
        if (!interactive) return;
        // Clicking in a gap that fits starts early enough to fit (req 18).
        const gap = fits.find((g) => minute >= g.start && minute < g.end);
        onBook(day, gap ? fitStart(gap, minute, fitLength) : minute);
      }}
      sx={{
        position: 'relative',
        height,
        borderRight: `1px solid ${theme.palette.divider}`,
        backgroundImage: `repeating-linear-gradient(to bottom, ${theme.palette.divider} 0 1px, transparent 1px ${ROW_HEIGHT}px)`,
        cursor: interactive ? 'pointer' : 'default',
        opacity: noOffer ? 0.4 : 1,
      }}
    >
      {notWorking &&
        !day.elsewhere.length &&
        box(
          bounds,
          { background: '#F4F5F7', p: 1 },
          'off',
          <Typography variant="body2">No scheduled hours</Typography>
        )}
      {offTime.map((r) => box(r, { background: HATCH }, `off-${r.start}`))}
      {day.elsewhere.flatMap((e) =>
        e.ranges.map((r) =>
          box(
            r,
            { bgcolor: '#E2E5E9', px: 0.75, py: 0.25 },
            `elsewhere-${e.locationName}-${r.start}`,
            <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>At {e.locationName}</Typography>
          )
        )
      )}
      {day.serviceWindows.map((w) => {
        // The service's own color when the window is for one service; the default green otherwise.
        const edge =
          (w.serviceIds.length === 1 && serviceColorById?.(w.serviceIds[0])?.edge) || theme.palette.success.main;
        return box(
          w,
          {
            bgcolor: alpha(edge, 0.08),
            ...(w.label && { borderLeft: `3px solid ${alpha(edge, 0.35)}` }),
            px: 0.75,
          },
          `wo-${w.start}`,
          w.label && <Typography sx={{ fontSize: 11, color: edge }}>{w.label}</Typography>
        );
      })}
      {fitLength === 0 &&
        free.map((f) =>
          box(
            f,
            { bgcolor: alpha(theme.palette.success.main, freeShade(day, f)), px: 0.75 },
            `free-${f.start}`,
            <Typography sx={{ fontSize: 11, color: 'success.dark', lineHeight: `${ROW_HEIGHT}px` }}>
              {f.count} open
            </Typography>
          )
        )}
      {fitLength > 0 &&
        gaps.map((g: Gap) => {
          const fit = fits.includes(g);
          return box(
            fit ? { ...g, start: firstRow(g) } : g,
            fit
              ? {
                  bgcolor: alpha(theme.palette.success.main, 0.3),
                  outline: `2px solid ${theme.palette.success.dark}`,
                  outlineOffset: -1,
                  animation:
                    flashMinute !== undefined && flashMinute >= g.start && flashMinute < g.end
                      ? 'pulse 1.2s 2'
                      : 'none',
                  '@keyframes pulse': { '50%': { bgcolor: alpha(theme.palette.success.main, 0.55) } },
                }
              : { bgcolor: '#EEF0F2' },
            `gap-${g.start}`
          );
        })}
      {day.parts.length > 1 &&
        day.parts.flatMap((part) =>
          part.ranges.map((r) => (
            <Typography
              key={`loc-${part.locationId}-${r.start}`}
              sx={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: y(r.start),
                transform: 'translateY(-100%)',
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: '.05em',
                textTransform: 'uppercase',
                px: 0.75,
                bgcolor: '#E2E5E9',
                borderBottom: '2px solid #5B6673',
                zIndex: 1,
                pointerEvents: 'none',
              }}
            >
              {part.locationName}
            </Typography>
          ))
        )}
      {preview &&
        box(
          { start: preview.start, end: preview.end ?? preview.start + STEP },
          {
            outline: `2px dashed ${theme.palette.primary.main}`,
            outlineOffset: -1,
            bgcolor: alpha(theme.palette.primary.main, 0.1),
            pointerEvents: 'none',
            zIndex: 2,
          },
          'preview',
          <Typography
            sx={{ fontSize: 11, fontWeight: 500, lineHeight: `${ROW_HEIGHT - 2}px`, px: 0.5 }}
            color="primary"
          >
            {preview.end ? `new · ${preview.end - preview.start} min` : 'new'}
          </Typography>
        )}
      {hover !== undefined &&
        interactive &&
        box(
          { start: hover, end: hover + STEP },
          {
            outline: `1px dashed ${theme.palette.primary.main}`,
            bgcolor: alpha(theme.palette.primary.main, 0.06),
            pointerEvents: 'none',
            zIndex: 1,
          },
          'hover',
          <Typography
            sx={{ fontSize: 11, fontWeight: 500, lineHeight: `${ROW_HEIGHT - 2}px`, px: 0.5 }}
            color="primary"
          >
            {formatTime(hover)} ·{' '}
            {isPastTime(day, hover, now)
              ? 'Past · click to book anyway'
              : elsewhereAt(day, hover)
              ? `At ${elsewhereAt(day, hover)} · click to book anyway`
              : notWorking
              ? 'No scheduled hours · click to book anyway'
              : CUE[timeKind(day.ranges, hover)]}
          </Typography>
        )}
      {visits.map((v) => (
        <VisitBlock
          key={v.visit.appointmentId}
          visit={v}
          day={day}
          top={y(v.start)}
          height={y(v.end) - y(v.start)}
          faded={!interactive || fitLength > 0 || !holdsTime(v)}
          interactive={interactive}
          onClick={() => onVisitClick(v, day)}
          serviceName={serviceName(v.visit.serviceCategoryCode)}
          color={serviceColor?.(v.visit.serviceCategoryCode)}
        />
      ))}
      {day.date === now.date && now.minutes > bounds.start && now.minutes < bounds.end && (
        <Box
          sx={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: y(now.minutes),
            borderTop: `2px solid ${theme.palette.error.main}`,
            zIndex: 2,
            pointerEvents: 'none',
          }}
        />
      )}
    </Box>
  );
}

interface VisitBlockProps {
  visit: ColumnVisit;
  day: ProviderDay;
  top: number;
  height: number;
  faded: boolean;
  interactive: boolean;
  onClick: () => void;
  serviceName?: string;
  color?: ServiceColor;
}

function VisitBlock({
  visit,
  day,
  top,
  height,
  faded,
  interactive,
  onClick,
  serviceName,
  color,
}: VisitBlockProps): ReactElement {
  const theme = useTheme();
  const { serviceAbbreviation, patientName, reasonForVisit, status } = visit.visit;
  const arrived = isArrived(status);
  // The lanes split the whole column, or one member's band of a pooled group's column.
  const bandWidth = visit.band ? (100 - POOL_BANDS_WIDTH) / visit.band.count : 100;
  const bandLeft = visit.band ? POOL_BANDS_WIDTH + visit.band.index * bandWidth : 0;
  const width = `calc((${bandWidth}% - 6px) / ${visit.lanes})`;
  const edge = color?.edge ?? theme.palette.primary.main;
  return (
    <Tooltip
      {...cardTooltipProps}
      placement="right-start"
      disableInteractive
      title={
        <VisitHoverContent
          visit={visit}
          providerName={visit.member?.name ?? day.provider.name}
          serviceName={serviceName}
        />
      }
    >
      <Box
        component="button"
        type="button"
        data-testid="schedule-visit"
        aria-label={`${patientName}, ${formatTime(visit.start)}${visit.doubleBooked ? ', double-booked' : ''}${
          arrived ? ', arrived' : ''
        }`}
        onClick={(e: MouseEvent) => {
          e.stopPropagation();
          if (interactive) onClick();
        }}
        onMouseMove={(e: MouseEvent) => e.stopPropagation()}
        sx={{
          position: 'absolute',
          top: top + 1,
          height: Math.max(height - 2, ROW_HEIGHT - 2),
          left: `calc(${bandLeft}% + 3px + ${visit.lane} * ${width})`,
          width: `calc(${width} - 2px)`,
          zIndex: 1,
          border: 0,
          borderLeft: `3px solid ${edge}`,
          borderRadius: 1,
          bgcolor: color?.fill ?? '#E3F2FD',
          boxShadow: visit.doubleBooked ? `inset 0 0 0 1px ${theme.palette.warning.main}` : 'none',
          textAlign: 'left',
          px: 0.75,
          pr: arrived ? 2.5 : 0.75,
          py: 0,
          overflow: 'hidden',
          cursor: interactive ? 'pointer' : 'default',
          font: 'inherit',
          fontSize: 12,
          lineHeight: '15px',
          color: 'text.primary',
          opacity: faded ? 0.4 : 1,
          pointerEvents: interactive ? 'auto' : 'none',
          '&:hover': { opacity: 1, outline: `1px dashed ${edge}` },
        }}
      >
        <Box
          component="span"
          sx={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {(visit.member?.initials ?? serviceAbbreviation) && (
            <Box component="span" sx={{ fontWeight: 600, fontSize: 11, mr: 0.5 }}>
              {visit.member?.initials ?? serviceAbbreviation}
            </Box>
          )}
          <Box component="span" sx={{ fontWeight: 500 }}>
            {patientName}
          </Box>
          {reasonForVisit && (
            <Box component="span" sx={{ color: 'text.secondary' }}>
              {' '}
              – {reasonForVisit}
            </Box>
          )}
        </Box>
        {arrived && (
          <CheckCircleIcon
            aria-label="Arrived"
            sx={{ position: 'absolute', top: 2, right: 2, fontSize: 13, color: 'success.main' }}
          />
        )}
      </Box>
    </Tooltip>
  );
}

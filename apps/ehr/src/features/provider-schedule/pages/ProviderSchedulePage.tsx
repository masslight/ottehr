import { Alert, Box, Button, Chip, CircularProgress, Link, Paper, Stack, Typography } from '@mui/material';
import { DateTime } from 'luxon';
import { ReactElement, ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import useEvolveUser from 'src/hooks/useEvolveUser';
import PageContainer from 'src/layout/PageContainer';
import { ProviderScheduleProvider } from 'utils/lib/types/api/schedules/provider-schedule';
import { ADMIN_TIER_ROLES } from 'utils/lib/types/api/user.types';
import { rangesToMinutes } from 'utils/lib/utils/scheduleRanges';
import { DOW } from 'utils/lib/utils/scheduleUtils';
import { isValidUUID } from 'utils/lib/validation/helper';
import { DayGrid, DayGridColumn, ScrollRequest } from '../components/DayGrid';
import { daySummaryText } from '../components/DayHoverCard';
import { DayHoursPanel, disabledHint, HoursPanelEmpty, WeekHoursPanel } from '../components/HoursPanels';
import { CHANGED_CHIP, HoursSelection, MonthCalendar } from '../components/MonthCalendar';
import { MonthStrip, ProviderRow, WeekTable } from '../components/ProviderTables';
import { BookingCard, BookingTarget, VisitCard } from '../components/ScheduleCards';
import { ScheduleMode, ScheduleToolbar, ScheduleView } from '../components/ScheduleToolbar';
import { useProviderScheduleViewQuery } from '../providerSchedule.queries';
import {
  browserShift,
  buildProviderDay,
  datesFrom,
  editDayHint,
  firstRow,
  fitGaps,
  fittingGaps,
  formatDate,
  formatRanges,
  formatTime,
  LaidOutVisit,
  mergeRanges,
  noOfferText,
  nowIn,
  PAST_WEEK_HINT,
  ProviderDay,
  scheduleLabel,
  ServiceColor,
  shiftRanges,
  STEP,
} from '../scheduleModel';
import { useServiceCatalog } from '../useServiceCatalog';

const LOCATIONS_STORAGE_KEY = 'provider-schedule.locations';
const WEEKDAYS: DOW[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

const readStoredLocations = (): string[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOCATIONS_STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && isValidUUID(id)) : [];
  } catch {
    return [];
  }
};

const storeLocations = (ids: string[]): void => {
  try {
    localStorage.setItem(LOCATIONS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // per-viewer convenience only
  }
};

const isView = (v: string | null): v is ScheduleView => v === 'day' || v === 'week' || v === 'month';

/** Current minute, refreshed every minute, in the browser's timezone. */
const useNow = (timezone: string): ReturnType<typeof nowIn> => {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => nowIn(timezone), [timezone, tick]);
};

/** The provider-centric Schedule page (req 1–35, 39, 44–46). */
export default function ProviderSchedulePage(): ReactElement {
  const [params, setParams] = useSearchParams();
  const user = useEvolveUser();
  const canEditHours = !!user?.hasRole(ADMIN_TIER_ROLES);
  const { categories, fitLengths, serviceName, serviceColor, serviceColorById } = useServiceCatalog();

  const view: ScheduleView = isView(params.get('view')) ? (params.get('view') as ScheduleView) : 'day';
  const paramDate = params.get('date');
  const date = paramDate && DateTime.fromISO(paramDate).isValid ? paramDate : DateTime.now().toISODate()!;
  const providerId = params.get('provider') ?? undefined;
  const fitLength = Number(params.get('fit')) || 0;
  const fitServices = useMemo(
    () =>
      categories.flatMap((c) => (c.id ? [{ id: c.id, name: c.name, durationMinutes: c.config?.durationMinutes }] : [])),
    [categories]
  );
  const fitServiceId = fitServices.find((s) => s.id === params.get('fitType'))?.id;
  const locationIds = useMemo(() => {
    const fromUrl = params.get('location');
    return fromUrl !== null ? fromUrl.split(',').filter(isValidUUID) : readStoredLocations();
  }, [params]);
  const single = !!providerId;
  const showModeSwitch = single && view !== 'day';
  const mode: ScheduleMode = showModeSwitch && canEditHours && params.get('mode') === 'hours' ? 'hours' : 'visits';
  const hoursMode = mode === 'hours';

  const update = useCallback(
    (patch: Record<string, string | undefined>) =>
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        Object.entries(patch).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key)));
        return next;
      }),
    [setParams]
  );
  const onLocationsChange = useCallback(
    (ids: string[]) => {
      storeLocations(ids);
      update({ location: ids.join(',') || undefined });
    },
    [update]
  );

  // Date range for the view; one provider's month loads whole Monday–Sunday weeks for the week editor.
  const monday = DateTime.fromISO(date).startOf('week');
  const monthStart = DateTime.fromISO(date).startOf('month');
  const [startDate, endDate] =
    view === 'day'
      ? [date, date]
      : view === 'week'
      ? [monday.toISODate()!, monday.plus({ days: 6 }).toISODate()!]
      : single
      ? [monthStart.startOf('week').toISODate()!, monthStart.endOf('month').endOf('week').toISODate()!]
      : [monthStart.toISODate()!, monthStart.endOf('month').toISODate()!];
  const dates = useMemo(
    () => datesFrom(startDate, DateTime.fromISO(endDate).diff(DateTime.fromISO(startDate), 'days').days + 1),
    [startDate, endDate]
  );

  const hasLocations = locationIds.length > 0;
  const viewQuery = useProviderScheduleViewQuery(
    hasLocations ? { startDate, endDate, locationIds, ...(providerId && { practitionerId: providerId }) } : undefined
  );
  // Provider choices: everyone with a schedule at the picked locations (same key as Day with all providers).
  const optionsQuery = useProviderScheduleViewQuery(
    hasLocations ? { startDate: date, endDate: date, locationIds } : undefined
  );
  const providerOptions = useMemo(
    () => (optionsQuery.data?.providers ?? []).map((p) => ({ id: p.practitionerId, name: p.name })),
    [optionsQuery.data]
  );
  const providers = useMemo(() => viewQuery.data?.providers ?? [], [viewQuery.data]);
  const now = useNow(DateTime.local().zoneName);

  const [booking, setBooking] = useState<BookingTarget>();
  const [visitCard, setVisitCard] = useState<{ visit: LaidOutVisit; day: ProviderDay }>();
  const [selection, setSelection] = useState<HoursSelection>();
  const [scrollTo, setScrollTo] = useState<ScrollRequest>();
  useEffect(() => setSelection(undefined), [providerId, view, mode, startDate, locationIds.length]);

  const openDay = (d: string): void => update({ view: 'day', date: d, mode: undefined });
  // Find room with a visit type counts only the schedules that offer it (F2).
  const fitService = useMemo(() => {
    const service = fitLength > 0 && !hoursMode ? fitServices.find((s) => s.id === fitServiceId) : undefined;
    return service && { id: service.id, name: service.name };
  }, [fitLength, hoursMode, fitServices, fitServiceId]);
  const rows: ProviderRow[] = useMemo(
    () =>
      providers.map((provider) => ({
        provider,
        days: dates.map((d) => buildProviderDay(provider, d, false, fitService)),
      })),
    [providers, dates, fitService]
  );
  const onFitServiceChange = (id?: string): void => {
    const duration = fitServices.find((s) => s.id === id)?.durationMinutes;
    update({ fitType: id, ...(duration && { fit: String(duration) }) });
  };
  // With Find room on, the card starts at that length (L2).
  const onBook = (day: ProviderDay, minute: number): void =>
    setBooking({ day, minute, ...(fitLength > 0 && { length: fitLength }) });
  const preview = booking && {
    day: booking.day,
    start: booking.minute,
    end: booking.minute + (booking.length ?? STEP),
  };
  const onVisitClick = (visit: LaidOutVisit, day: ProviderDay): void => setVisitCard({ visit, day });
  const bookableAt = (day: ProviderDay, minute: number): boolean =>
    day.date > now.date || (day.date === now.date && minute >= Math.ceil(now.minutes / STEP) * STEP);

  const pickedProviderName = providerOptions.find((p) => p.id === providerId)?.name ?? providers[0]?.name;

  let body: ReactNode;
  if (!hasLocations) {
    body = <Empty>Pick at least one location.</Empty>;
  } else if (viewQuery.isError) {
    body = <Alert severity="error">The schedule couldn't be loaded. Please try again.</Alert>;
  } else if (viewQuery.isLoading || !viewQuery.data) {
    body = (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <CircularProgress />
      </Box>
    );
  } else if (providers.length === 0) {
    body = (
      <Empty>
        {single
          ? `${pickedProviderName ?? 'This provider'} has no schedule at the picked location${
              locationIds.length > 1 ? 's' : ''
            }.`
          : 'No provider schedules at the picked locations.'}
      </Empty>
    );
  } else if (view === 'day') {
    const columns: DayGridColumn[] = rows.map(({ provider, days: [day] }) => ({
      key: provider.practitionerId,
      day,
      header: (
        <>
          <Typography variant="body2" fontWeight={500}>
            {provider.name}
            {day.changed && CHANGED_CHIP}
          </Typography>
          {day.fit && !day.fit.offers ? (
            <Typography variant="caption" sx={{ color: '#8D6E00' }}>
              {noOfferText(day.fit)}
            </Typography>
          ) : (
            <Typography variant="caption" color="text.secondary">
              {daySummaryText(day, now)}
            </Typography>
          )}
        </>
      ),
    }));
    body = (
      <>
        {fitLength > 0 && (
          <FirstOpenings
            days={rows.map((r) => r.days[0])}
            now={now}
            fitLength={fitLength}
            showLocation={locationIds.length > 1}
            onPick={(columnKey, minute) => setScrollTo({ columnKey, minute, token: Date.now() })}
          />
        )}
        <DayGrid
          columns={columns}
          now={now}
          fitLength={fitLength}
          interactive
          onBook={onBook}
          onVisitClick={onVisitClick}
          serviceName={serviceName}
          serviceColor={serviceColor}
          serviceColorById={serviceColorById}
          scrollTo={scrollTo}
          preview={preview}
          minColumnWidth={columns.length === 1 ? 420 : 160}
        />
      </>
    );
  } else if (!single) {
    const tableProps = { rows, dates, now, fitLength, showLocations: locationIds.length > 1, onOpenDay: openDay };
    body =
      view === 'week' ? (
        <WeekTable {...tableProps} />
      ) : (
        <MonthStrip {...tableProps} onOpenProvider={(id) => update({ provider: id, view: 'month', mode: undefined })} />
      );
  } else {
    const provider = providers[0];
    const days = rows[0].days;
    const needsOneLocation = hoursMode && locationIds.length !== 1;
    const panel =
      hoursMode && !needsOneLocation ? (
        selection?.type === 'day' ? (
          <DayHoursPanel
            key={selection.date}
            provider={provider}
            date={selection.date}
            onClose={() => setSelection(undefined)}
          />
        ) : selection?.type === 'week' ? (
          <WeekHoursPanel
            key={selection.monday}
            provider={provider}
            monday={selection.monday}
            now={now}
            onClose={() => setSelection(undefined)}
          />
        ) : (
          <HoursPanelEmpty provider={provider} />
        )
      ) : undefined;
    const editDay = (d: string): void => setSelection({ type: 'day', date: d });
    const editableDay = (day: ProviderDay): boolean => !editDayHint(day, now);
    const calendar =
      view === 'month' ? (
        <MonthCalendar
          month={monthStart.toFormat('yyyy-MM')}
          dates={dates}
          days={new Map(days.map((d) => [d.date, d]))}
          now={now}
          fitLength={fitLength}
          hoursMode={!!panel}
          canEditHours={canEditHours}
          selection={selection}
          onOpenDay={openDay}
          onEditDay={editDay}
          onEditWeek={(m) => setSelection({ type: 'week', monday: m })}
        />
      ) : (
        <Box>
          {panel && (
            <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 2, py: 1 }}>
              {disabledHint(
                dates[6] < now.date,
                PAST_WEEK_HINT,
                <Button
                  variant="outlined"
                  size="small"
                  sx={{ textTransform: 'none' }}
                  disabled={dates[6] < now.date}
                  onClick={() => setSelection({ type: 'week', monday: dates[0] })}
                >
                  Edit the whole week
                </Button>
              )}
            </Stack>
          )}
          <DayGrid
            columns={days.map((day) => ({
              key: day.date,
              day,
              header: (
                <>
                  {disabledHint(
                    !!panel && !editableDay(day),
                    editDayHint(day, now) ?? '',
                    <Link
                      component="button"
                      underline="hover"
                      variant="body2"
                      fontWeight={500}
                      color={day.date === now.date ? 'primary' : 'text.primary'}
                      disabled={!!panel && !editableDay(day)}
                      onClick={() => (panel ? editableDay(day) && editDay(day.date) : openDay(day.date))}
                    >
                      {formatDate(day.date)}
                    </Link>
                  )}
                  {day.changed && CHANGED_CHIP}
                  <Typography variant="caption" color="text.secondary" display="block">
                    {daySummaryText(day, now)}
                  </Typography>
                </>
              ),
            }))}
            now={now}
            fitLength={hoursMode ? 0 : fitLength}
            interactive={!hoursMode}
            onBook={onBook}
            onVisitClick={onVisitClick}
            serviceName={serviceName}
            serviceColor={serviceColor}
            serviceColorById={serviceColorById}
            preview={preview}
            minColumnWidth={140}
          />
        </Box>
      );
    body = (
      <>
        <NormalWeekLine provider={provider} />
        {needsOneLocation ? (
          <Empty>Pick one location to edit hours.</Empty>
        ) : (
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: panel ? 'minmax(0, 1fr) 400px' : '1fr' } }}>
            <Box sx={{ minWidth: 0 }}>{calendar}</Box>
            {panel && <Box sx={{ borderLeft: 1, borderColor: 'divider' }}>{panel}</Box>}
          </Box>
        )}
      </>
    );
  }

  return (
    <PageContainer tabTitle="Schedule">
      <>
        <Stack spacing={2}>
          <ScheduleToolbar
            locationIds={locationIds}
            onLocationsChange={onLocationsChange}
            view={view}
            onViewChange={(v) => update({ view: v, mode: undefined })}
            date={date}
            onDateChange={(d) => update({ date: d })}
            providerId={providerId}
            providers={providerOptions}
            onProviderChange={(id) => update({ provider: id, mode: undefined })}
            fitLengths={fitLengths}
            fitLength={fitLength}
            onFitChange={(len) => update({ fit: len ? String(len) : undefined })}
            fitServices={fitServices}
            fitServiceId={fitServiceId}
            onFitServiceChange={onFitServiceChange}
            mode={mode}
            showModeSwitch={showModeSwitch}
            canEditHours={canEditHours}
            onModeChange={(m) => update({ mode: m === 'hours' ? 'hours' : undefined })}
          />
          <Paper sx={{ overflow: 'hidden' }}>
            <Legend
              view={view}
              single={single}
              hoursMode={hoursMode}
              fitLength={hoursMode ? 0 : fitLength}
              services={categories.flatMap((c) => {
                const color = serviceColor(c.code);
                return color ? [{ name: c.name, color }] : [];
              })}
            />
            {body}
          </Paper>
        </Stack>
        <BookingCard
          target={booking}
          onLengthChange={(length) => setBooking((b) => b && { ...b, length })}
          onClose={() => setBooking(undefined)}
        />
        <VisitCard
          target={visitCard}
          serviceName={serviceName(visitCard?.visit.visit.serviceCategoryCode)}
          canDoubleBook={!!visitCard && bookableAt(visitCard.day, visitCard.visit.start)}
          onDoubleBook={(target) => {
            setVisitCard(undefined);
            setBooking(target);
          }}
          onClose={() => setVisitCard(undefined)}
        />
      </>
    </PageContainer>
  );
}

function Empty({ children }: { children: ReactNode }): ReactElement {
  return (
    <Typography color="text.secondary" sx={{ p: 2 }}>
      {children}
    </Typography>
  );
}

/** "First 20-min openings" chips above the Day columns, soonest first (req 18). */
function FirstOpenings({
  days,
  now,
  fitLength,
  showLocation,
  onPick,
}: {
  days: ProviderDay[];
  now: ReturnType<typeof nowIn>;
  fitLength: number;
  showLocation: boolean;
  onPick: (columnKey: string, minute: number) => void;
}): ReactElement {
  const firsts = days
    .map((day) => ({ day, gap: fittingGaps(fitGaps(day, now), fitLength)[0] }))
    .filter((f) => f.gap)
    .sort((a, b) => firstRow(a.gap) - firstRow(b.gap));
  return (
    <Stack
      direction="row"
      spacing={1}
      useFlexGap
      flexWrap="wrap"
      alignItems="center"
      sx={{ px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider' }}
      data-testid="schedule-first-openings"
    >
      <Typography variant="body2" fontWeight={500} color="success.dark">
        {firsts.length ? `First ${fitLength}-min openings` : `No ${fitLength}-min openings this day`}
      </Typography>
      {firsts.map(({ day, gap }) => (
        <Chip
          key={day.provider.practitionerId}
          variant="outlined"
          color="success"
          size="small"
          clickable
          onClick={() => onPick(day.provider.practitionerId, firstRow(gap))}
          label={`${day.provider.name} ${formatTime(firstRow(gap))}${showLocation ? ` · ${gap.locationName}` : ''}`}
        />
      ))}
    </Stack>
  );
}

/** "Normal week" line above one provider's calendar (req 26). */
function NormalWeekLine({ provider }: { provider: ProviderScheduleProvider }): ReactElement {
  const byLocation = new Map<string, typeof provider.schedules>();
  provider.schedules.forEach((s) => byLocation.set(s.locationName, [...(byLocation.get(s.locationName) ?? []), s]));
  return (
    <Box sx={{ px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider' }} data-testid="schedule-normal-week">
      {[...byLocation.entries()].map(([locationName, schedules]) => (
        <Stack key={locationName} direction="row" spacing={2} useFlexGap flexWrap="wrap" alignItems="baseline">
          <Typography variant="overline" color="primary.dark" sx={{ lineHeight: 1.8 }}>
            Normal week{byLocation.size > 1 ? ` · ${locationName}` : ''}
          </Typography>
          {WEEKDAYS.map((weekday) => {
            const today = DateTime.now().toISODate()!;
            const ranges = mergeRanges(
              schedules.flatMap((s) =>
                shiftRanges(rangesToMinutes(s.normalWeek[weekday] ?? []), browserShift(today, s.timezone))
              )
            );
            return (
              <Typography key={weekday} variant="body2" color="text.secondary">
                <Box component="b" sx={{ color: 'text.primary', fontWeight: 500, mr: 0.5 }}>
                  {weekday.slice(0, 1).toUpperCase() + weekday.slice(1, 3)}
                </Box>
                {ranges.length ? formatRanges(ranges) : 'Off'}
              </Typography>
            );
          })}
          {schedules.length > 1 && (
            <Typography variant="body2" color="text.secondary" sx={{ flexBasis: '100%' }}>
              {schedules.length} schedules at {locationName}: {schedules.map(scheduleLabel).join(' · ')}. The calendar
              shows their combined hours.
            </Typography>
          )}
        </Stack>
      ))}
    </Box>
  );
}

function Legend({
  view,
  single,
  hoursMode,
  fitLength,
  services,
}: {
  view: ScheduleView;
  single: boolean;
  hoursMode: boolean;
  fitLength: number;
  services: { name: string; color: ServiceColor }[];
}): ReactElement {
  const item = (swatch: ReactNode, label: string): ReactElement => (
    <Stack key={label} direction="row" spacing={0.75} alignItems="center">
      {swatch}
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
    </Stack>
  );
  const sw = (sx: object): ReactElement => <Box sx={{ width: 14, height: 14, borderRadius: 0.5, ...sx }} />;
  const items = [
    view === 'month' && !single
      ? item(
          <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'warning.main' }} />,
          'Hours differ from the normal week'
        )
      : item(CHANGED_CHIP, 'Hours differ from the normal week'),
  ];
  if (view === 'month' && !single)
    items.unshift(item(sw({ bgcolor: 'rgba(33,105,245,.35)' }), 'Minutes open; darker means fuller'));
  if (view === 'day' || (view === 'week' && single)) {
    services.forEach(({ name, color }) =>
      items.push(item(sw({ bgcolor: color.fill, borderLeft: `3px solid ${color.edge}`, borderRadius: 0.5 }), name))
    );
    items.push(item(sw({ boxShadow: 'inset 0 0 0 1px #ED6C02' }), 'Double-booked'));
    items.push(
      item(sw({ background: 'repeating-linear-gradient(135deg,#ECEEF1 0 4px,#F5F6F8 4px 8px)' }), 'Not working')
    );
  }
  if (hoursMode && view === 'month') items.push(item(sw({ bgcolor: '#FFF8E1' }), 'Booked visits outside the hours'));
  if (fitLength)
    items.push(item(sw({ bgcolor: 'rgba(46,125,50,.3)', outline: '2px solid #2E7D32' }), `Room for ${fitLength} min`));
  return (
    <Stack
      direction="row"
      spacing={2}
      useFlexGap
      flexWrap="wrap"
      sx={{ px: 2, py: 1, borderBottom: 1, borderColor: 'divider' }}
    >
      {items}
    </Stack>
  );
}

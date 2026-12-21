import { Alert, Box, Button, Chip, CircularProgress, Link, Paper, Stack, Typography } from '@mui/material';
import { DateTime } from 'luxon';
import { ReactElement, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import useEvolveUser from 'src/hooks/useEvolveUser';
import PageContainer from 'src/layout/PageContainer';
import {
  PROVIDER_SCHEDULE_VIEW_MAX_LOCATIONS,
  ProviderScheduleProvider,
} from 'utils/lib/types/api/schedules/provider-schedule';
import { ADMIN_TIER_ROLES } from 'utils/lib/types/api/user.types';
import { rangesToMinutes } from 'utils/lib/utils/scheduleRanges';
import { DOW } from 'utils/lib/utils/scheduleUtils';
import { isValidUUID } from 'utils/lib/validation/helper';
import { DayGrid, DayGridColumn, ScrollRequest } from '../components/DayGrid';
import { daySummaryText } from '../components/DayHoverCard';
import { EDIT_HOURS, EditHoursPen, PAST_DATE_PEN_HINT, SHOW_PEN_ON_HOVER } from '../components/EditHoursPen';
import { DayHoursPanel, disabledHint, HoursPanelEmpty, WeekHoursPanel } from '../components/HoursPanels';
import { CHANGED_CHIP, HoursSelection, MonthCalendar, OutsideChip } from '../components/MonthCalendar';
import { GroupRow, MonthStrip, ProviderRow, WeekTable } from '../components/ProviderTables';
import { BookingCard, BookingTarget, VisitCard } from '../components/ScheduleCards';
import {
  HOURS_ROLE_HINT,
  ScheduleMode,
  ScheduleOption,
  ScheduleToolbar,
  ScheduleView,
} from '../components/ScheduleToolbar';
import { useProviderScheduleViewQuery } from '../providerSchedule.queries';
import {
  bookedCount,
  browserShift,
  buildGroupDay,
  buildProviderDay,
  datesFrom,
  editDayHint,
  FIND_ROOM_LENGTHS,
  firstRow,
  fitGaps,
  fittingGaps,
  formatDate,
  formatRanges,
  formatTime,
  groupLeftText,
  groupVisitLength,
  LaidOutVisit,
  mergeRanges,
  noOfferText,
  nowIn,
  PAST_WEEK_HINT,
  ProviderDay,
  scheduleLabel,
  ServiceColor,
  shiftRanges,
  visitsOutside,
} from '../scheduleModel';
import { useServiceCatalog } from '../useServiceCatalog';

const LOCATIONS_STORAGE_KEY = 'provider-schedule.locations';
const SCHEDULES_STORAGE_KEY = 'provider-schedule.schedules';
const WEEKDAYS: DOW[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

/** Ids remembered in this browser (Location and Schedules picks, like the Tracking Board). */
const readStoredIds = (key: string): string[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && isValidUUID(id)) : [];
  } catch {
    return [];
  }
};

const storeIds = (key: string, ids: string[]): void => {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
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
  const { categories, serviceName, serviceColor, serviceColorById } = useServiceCatalog();

  const view: ScheduleView = isView(params.get('view')) ? (params.get('view') as ScheduleView) : 'day';
  const paramDate = params.get('date');
  const date = paramDate && DateTime.fromISO(paramDate).isValid ? paramDate : DateTime.now().toISODate()!;
  const fitServices = useMemo(
    () =>
      categories.flatMap((c) => (c.id ? [{ id: c.id, name: c.name, durationMinutes: c.config?.durationMinutes }] : [])),
    [categories]
  );
  const pickedService = fitServices.find((s) => s.id === params.get('fitType'));
  const fitServiceId = pickedService?.id;
  // fit=service presses the picked service's button (as does an older link's fit=<its usual length> that isn't a
  // fixed button); fitBack is the fixed length (or Off) that Any goes back to. Any other fit is Off.
  const fitParam = params.get('fit');
  const fitBackParam = Number(params.get('fitBack'));
  const serviceLength = pickedService?.durationMinutes;
  const fitServicePressed =
    !!serviceLength &&
    (fitParam === 'service' || (Number(fitParam) === serviceLength && !FIND_ROOM_LENGTHS.includes(serviceLength)));
  const fixedLength = (length: number): number => (FIND_ROOM_LENGTHS.includes(length) ? length : 0);
  const fitLength = fitServicePressed && serviceLength ? serviceLength : fixedLength(Number(fitParam));
  // The fixed length (or Off) under the service button.
  const fitBack = fitServicePressed ? fixedLength(fitBackParam) : fitLength;
  const locationIds = useMemo(() => {
    const fromUrl = params.get('location');
    return fromUrl !== null ? fromUrl.split(',').filter(isValidUUID) : readStoredIds(LOCATIONS_STORAGE_KEY);
  }, [params]);
  // Schedules picked: provider and group ids; none = every provider and group at the picked locations.
  const scheduleIds = useMemo(() => {
    const fromUrl = params.get('schedules');
    return fromUrl !== null ? fromUrl.split(',').filter(isValidUUID) : readStoredIds(SCHEDULES_STORAGE_KEY);
  }, [params]);

  // Picks carried by the URL (a pasted link, the return from Add Visit) are remembered like ones made here, as
  // the Tracking Board does with its filters, so a page opened without them shows the same schedule.
  useEffect(() => {
    if (params.get('location') !== null) storeIds(LOCATIONS_STORAGE_KEY, locationIds);
    if (params.get('schedules') !== null) storeIds(SCHEDULES_STORAGE_KEY, scheduleIds);
  }, [params, locationIds, scheduleIds]);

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
      storeIds(LOCATIONS_STORAGE_KEY, ids);
      update({ location: ids.join(',') || undefined });
    },
    [update]
  );
  const onSchedulesChange = (ids: string[], patch: Record<string, string | undefined> = {}): void => {
    storeIds(SCHEDULES_STORAGE_KEY, ids);
    update({ schedules: ids.join(',') || undefined, mode: undefined, ...patch });
  };

  const hasLocations = locationIds.length > 0;
  // Every location picked (Location "Select all") asks for every location without listing them, which the server
  // reads the same way and which keeps a long list under its limit. A list past the limit waits for the Location list.
  const [allLocationIds, setAllLocationIds] = useState<string[]>();
  const allPicked = !!allLocationIds?.length && allLocationIds.every((id) => locationIds.includes(id));
  const canLoad =
    hasLocations && (allLocationIds !== undefined || locationIds.length <= PROVIDER_SCHEDULE_VIEW_MAX_LOCATIONS);
  const pickedLocations = allPicked ? {} : { locationIds };
  // Schedules choices: every provider and group at the picked locations (same key as Day with nothing picked).
  const optionsQuery = useProviderScheduleViewQuery(
    canLoad ? { startDate: date, endDate: date, ...pickedLocations } : undefined
  );
  const scheduleOptions = useMemo<ScheduleOption[]>(
    () => [
      ...(optionsQuery.data?.groups ?? []).map((g) => ({ id: g.groupId, name: g.name, kind: 'group' as const })),
      ...(optionsQuery.data?.providers ?? []).map((p) => ({
        id: p.practitionerId,
        name: p.name,
        kind: 'provider' as const,
      })),
    ],
    [optionsQuery.data]
  );
  // Exactly one provider ticked = that provider's own Week and Month (Hours mode is for providers only).
  const providerId =
    scheduleIds.length === 1 && scheduleOptions.some((o) => o.id === scheduleIds[0] && o.kind === 'provider')
      ? scheduleIds[0]
      : undefined;
  const single = !!providerId;
  // Exactly one group ticked = that group's own Week (its days with times) and Month; no Hours mode.
  const oneGroup =
    scheduleIds.length === 1 && scheduleOptions.some((o) => o.id === scheduleIds[0] && o.kind === 'group');
  const showModeSwitch = single && view !== 'day';
  const mode: ScheduleMode = showModeSwitch && canEditHours && params.get('mode') === 'hours' ? 'hours' : 'visits';
  const hoursMode = mode === 'hours';

  // Date range for the view; one provider's month loads whole Monday–Sunday weeks for the week editor.
  const monday = DateTime.fromISO(date).startOf('week');
  const monthStart = DateTime.fromISO(date).startOf('month');
  const [startDate, endDate] =
    view === 'day'
      ? [date, date]
      : view === 'week'
      ? [monday.toISODate()!, monday.plus({ days: 6 }).toISODate()!]
      : single || oneGroup
      ? [monthStart.startOf('week').toISODate()!, monthStart.endOf('month').endOf('week').toISODate()!]
      : [monthStart.toISODate()!, monthStart.endOf('month').toISODate()!];
  const dates = useMemo(
    () => datesFrom(startDate, DateTime.fromISO(endDate).diff(DateTime.fromISO(startDate), 'days').days + 1),
    [startDate, endDate]
  );

  const viewQuery = useProviderScheduleViewQuery(
    canLoad
      ? { startDate, endDate, ...pickedLocations, ...(scheduleIds.length && { scheduleOwnerIds: scheduleIds }) }
      : undefined
  );
  // The server also returns a pooled group's members for its column; only picked providers get columns.
  const allProviders = useMemo(() => viewQuery.data?.providers ?? [], [viewQuery.data]);
  const providers = useMemo(
    () => (scheduleIds.length ? allProviders.filter((p) => scheduleIds.includes(p.practitionerId)) : allProviders),
    [allProviders, scheduleIds]
  );
  const groups = useMemo(() => viewQuery.data?.groups ?? [], [viewQuery.data]);
  const now = useNow(DateTime.local().zoneName);

  const [booking, setBooking] = useState<BookingTarget>();
  const [visitCard, setVisitCard] = useState<{ visit: LaidOutVisit; day: ProviderDay }>();
  const [selection, setSelection] = useState<HoursSelection>();
  const [scrollTo, setScrollTo] = useState<ScrollRequest>();
  // A Day pencil opens its date's editor once the page has switched to that provider's Week in Hours.
  const editOnSwitch = useRef<string>();
  useEffect(() => {
    setSelection(editOnSwitch.current ? { type: 'day', date: editOnSwitch.current } : undefined);
    editOnSwitch.current = undefined;
  }, [providerId, view, mode, startDate, locationIds.length]);
  // The pencil by a name: that provider alone with Hours on, as if picked by hand. Hours needs one location, so
  // with several picked it narrows to the provider's location when they work at only one of them.
  const editHours = (practitionerId: string, patch: Record<string, string> = {}): void => {
    const provider = allProviders.find((p) => p.practitionerId === practitionerId);
    const providerLocations = [...new Set(provider?.schedules.map((s) => s.locationId))];
    const location = locationIds.length !== 1 && providerLocations.length === 1 ? providerLocations[0] : undefined;
    onSchedulesChange([practitionerId], { mode: 'hours', ...(location && { location }), ...patch });
  };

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
  // Groups get Day columns after the providers, and Week and Month rows above them, A to Z (the server sorts them).
  const groupRows = useMemo(
    () =>
      groups.map((group) => {
        const visitLength = groupVisitLength(group, fitServices);
        return { group, days: dates.map((d) => buildGroupDay(group, d, allProviders, fitService, visitLength)) };
      }),
    [groups, dates, allProviders, fitService, fitServices]
  );
  const groupDays = useMemo(() => (view === 'day' ? groupRows.map((r) => r.days[0]) : []), [view, groupRows]);
  const oneGroupRow = oneGroup ? groupRows.find((r) => r.group.groupId === scheduleIds[0]) : undefined;
  // A service with a usual length presses its button; Any (or one without) goes back to the length before it.
  const onFitServiceChange = (id?: string): void => {
    const duration = fitServices.find((s) => s.id === id)?.durationMinutes;
    const back = fitBack ? String(fitBack) : undefined;
    update(duration ? { fitType: id, fit: 'service', fitBack: back } : { fitType: id, fit: back, fitBack: undefined });
  };
  const onFitChange = (length: number | 'service'): void =>
    update(
      length === 'service'
        ? { fit: 'service', fitBack: fitLength ? String(fitLength) : undefined }
        : { fit: length ? String(length) : undefined, fitBack: undefined }
    );
  // With Find room on, the card starts at that length (L2).
  const onBook = (day: ProviderDay, minute: number): void =>
    setBooking({ day, minute, ...(fitLength > 0 && { length: fitLength }) });
  const preview = booking && {
    day: booking.day,
    start: booking.minute,
    ...(booking.length && { end: booking.minute + booking.length }),
  };
  const onVisitClick = (visit: LaidOutVisit, day: ProviderDay): void => setVisitCard({ visit, day });

  const pickedProviderName = scheduleOptions.find((p) => p.id === providerId)?.name ?? providers[0]?.name;

  // A group's pencil (Day column, Week and Month row): its own schedule opens in Admin; a pooled group's is disabled.
  // Users who can't edit hours see it disabled, with the same hover as the "Hours" switch.
  const groupPen = (day: ProviderDay): ReactNode => {
    if (!day.group) return null;
    if (!canEditHours) return <EditHoursPen disabled title={HOURS_ROLE_HINT} />;
    if (day.group.strategy === 'pools-providers') {
      const names = day.group.members.map((m) => m.provider.name).join(', ');
      return (
        <EditHoursPen
          disabled
          title={`This group's hours come from its members: ${names}. Edit a member's hours from their column.`}
        />
      );
    }
    // One schedule at the picked locations opens it on its Schedule tab; several open the group's page.
    const schedules = day.provider.schedules;
    const to =
      schedules.length === 1 ? `/admin/schedule/id/${schedules[0].scheduleId}` : `/admin/group/id/${day.group.id}`;
    return <EditHoursPen title="Edit hours in Admin" to={to} />;
  };

  let body: ReactNode;
  if (!hasLocations) {
    body = <Empty>Please select a location</Empty>;
  } else if (viewQuery.isError) {
    body = <Alert severity="error">The schedule couldn't be loaded. Please try again.</Alert>;
  } else if (viewQuery.isLoading || !viewQuery.data) {
    body = (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <CircularProgress />
      </Box>
    );
  } else if (providers.length === 0 && groupRows.length === 0) {
    body = (
      <Empty>
        {single
          ? `${pickedProviderName ?? 'This provider'} has no schedule at the picked location${
              locationIds.length > 1 ? 's' : ''
            }.`
          : 'No schedules match your filters.'}
      </Empty>
    );
  } else if (view === 'day') {
    const pen = (day: ProviderDay): ReactNode => {
      if (day.group) return groupPen(day);
      if (!canEditHours) return <EditHoursPen disabled title={HOURS_ROLE_HINT} />;
      const past = day.date < now.date;
      return (
        <EditHoursPen
          title={past ? PAST_DATE_PEN_HINT : EDIT_HOURS}
          disabled={past}
          onClick={() => {
            if (!editDayHint(day, now)) editOnSwitch.current = day.date;
            editHours(day.provider.practitionerId, { view: 'week' });
          }}
        />
      );
    };
    const header = (day: ProviderDay, kind?: string): ReactNode => (
      <>
        <Typography variant="body2" fontWeight={500} sx={SHOW_PEN_ON_HOVER}>
          {day.provider.name}
          {pen(day)}
          {day.changed && CHANGED_CHIP}
        </Typography>
        {kind && (
          <Typography variant="caption" color="text.secondary" display="block">
            {kind}
          </Typography>
        )}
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
    );
    const groupKind = (day: ProviderDay): string => {
      if (day.group?.strategy === 'pools-providers') return day.group.members.map((m) => m.provider.name).join(', ');
      const most = Math.max(0, ...(day.capacity ?? []).map((c) => c.count));
      return `Own schedule${most > 1 ? ` · ${most} at a time` : ''}`;
    };
    const columns: DayGridColumn[] = [
      ...rows.map(({ provider, days: [day] }) => ({ key: provider.practitionerId, day, header: header(day) })),
      ...groupDays.map((day) => ({ key: day.provider.practitionerId, day, header: header(day, groupKind(day)) })),
    ];
    body = (
      <>
        {fitLength > 0 && (
          <FirstOpenings
            days={[...rows.map((r) => r.days[0]), ...groupDays]}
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
  } else if (oneGroupRow) {
    const days = oneGroupRow.days;
    body =
      view === 'month' ? (
        <MonthCalendar
          month={monthStart.toFormat('yyyy-MM')}
          dates={dates}
          days={new Map(days.map((d) => [d.date, d]))}
          now={now}
          fitLength={fitLength}
          hoursMode={false}
          canEditHours={canEditHours}
          onOpenDay={openDay}
          onEditDay={openDay}
          onEditWeek={() => undefined}
        />
      ) : (
        <DayGrid
          columns={days.map((day) => ({
            key: day.date,
            day,
            header: (
              <>
                <Link
                  component="button"
                  underline="hover"
                  variant="body2"
                  fontWeight={500}
                  color={day.date === now.date ? 'primary' : 'text.primary'}
                  onClick={() => openDay(day.date)}
                >
                  {formatDate(day.date)}
                </Link>
                {day.changed && CHANGED_CHIP}
                <Typography variant="caption" color="text.secondary" display="block">
                  {day.ranges.length
                    ? [formatRanges(day.ranges), `${bookedCount(day)} booked`, groupLeftText(day, now, fitLength)]
                        .filter(Boolean)
                        .join(' · ')
                    : daySummaryText(day, now)}
                </Typography>
              </>
            ),
          }))}
          now={now}
          fitLength={fitLength}
          interactive
          onBook={onBook}
          onVisitClick={onVisitClick}
          serviceName={serviceName}
          serviceColor={serviceColor}
          serviceColorById={serviceColorById}
          preview={preview}
          minColumnWidth={140}
        />
      );
  } else if (!single) {
    const tableProps = {
      rows,
      groupRows: groupRows.map((r): GroupRow => ({ ...r, pen: groupPen(r.days[0]) })),
      dates,
      now,
      fitLength,
      showLocations: locationIds.length > 1,
      onOpenDay: openDay,
      onEditHours: canEditHours ? (id: string) => editHours(id) : undefined,
    };
    body =
      view === 'week' ? (
        <WeekTable {...tableProps} />
      ) : (
        <MonthStrip {...tableProps} onOpenProvider={(id) => onSchedulesChange([id], { view: 'month' })} />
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
                  {panel && day.date >= now.date && visitsOutside(day.visits, day.ranges).length > 0 && (
                    <OutsideChip count={visitsOutside(day.visits, day.ranges).length} />
                  )}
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
            onLocationOptionsLoaded={setAllLocationIds}
            view={view}
            onViewChange={(v) => update({ view: v, mode: undefined })}
            date={date}
            onDateChange={(d) => update({ date: d })}
            scheduleOptions={scheduleOptions}
            scheduleIds={scheduleIds}
            onSchedulesChange={onSchedulesChange}
            fitLength={fitLength}
            fitServicePressed={fitServicePressed}
            onFitChange={onFitChange}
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
              single={single || oneGroup}
              groups={!single && !oneGroup && groupRows.length > 0}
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
          now={now}
          findRoom={
            fitLength > 0
              ? {
                  length: fitLength,
                  serviceId: fitServiceId,
                  ...(fitServicePressed && { service: true, back: fitBack || undefined }),
                }
              : undefined
          }
          onLengthChange={(length) => setBooking((b) => b && { ...b, length })}
          onMemberChange={(memberId) => setBooking((b) => b && { ...b, memberId })}
          onClose={() => setBooking(undefined)}
        />
        <VisitCard
          target={visitCard}
          serviceName={serviceName(visitCard?.visit.visit.serviceCategoryCode)}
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
  groups,
  hoursMode,
  fitLength,
  services,
}: {
  view: ScheduleView;
  single: boolean;
  /** Group rows show in Week or Month. */
  groups: boolean;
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
      item(sw({ background: 'repeating-linear-gradient(135deg,#ECEEF1 0 4px,#F5F6F8 4px 8px)' }), 'No scheduled hours')
    );
  }
  if (view === 'month' && groups)
    items.push(
      item(
        sw({ bgcolor: 'rgba(33,105,245,.25)' }),
        'Groups: visits that still fit (own schedule) or minutes open (pooled)'
      )
    );
  if (hoursMode) items.push(item(sw({ bgcolor: '#FFF8E1' }), 'Booked visits outside the hours'));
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

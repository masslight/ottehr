import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Schedule } from 'fhir/r4b';
import { DateTime, Settings } from 'luxon';
import { enqueueSnackbar } from 'notistack';
import { ReactElement, ReactNode, useState } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SCHEDULE_EXTENSION_URL, TIMEZONE_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { APIErrorCode } from 'utils/lib/types/errors';
import { makeProviderOverrideDay, makeProviderScheduleDay, MinuteRange } from 'utils/lib/utils/scheduleRanges';
import { getAvailableSlots, ScheduleExtension } from 'utils/lib/utils/scheduleUtils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ScheduleComponent from '../../src/components/schedule/ScheduleComponent';
import { ScheduleOverridesComponent } from '../../src/components/schedule/ScheduleOverridesComponent';
import { dataTestIds } from '../../src/constants/data-test-ids';
import {
  scheduleReturnUrl,
  useScheduleBooking,
} from '../../src/features/provider-schedule/addVisit/useScheduleBooking';
import { DayGrid, ROW_HEIGHT } from '../../src/features/provider-schedule/components/DayGrid';
import { daySummaryText, fitText } from '../../src/features/provider-schedule/components/DayHoverCard';
import { PAST_DATE_PEN_HINT } from '../../src/features/provider-schedule/components/EditHoursPen';
import { DayHoursPanel, WeekHoursPanel } from '../../src/features/provider-schedule/components/HoursPanels';
import { HoursRangesEditor } from '../../src/features/provider-schedule/components/HoursRangesEditor';
import { LengthStepper, MIN_LENGTH_HINT } from '../../src/features/provider-schedule/components/LengthStepper';
import { MonthCalendar } from '../../src/features/provider-schedule/components/MonthCalendar';
import { MonthStrip, WeekTable } from '../../src/features/provider-schedule/components/ProviderTables';
import { BookingCard, scheduleBookingUrl } from '../../src/features/provider-schedule/components/ScheduleCards';
import { HOURS_ROLE_HINT, ScheduleToolbar } from '../../src/features/provider-schedule/components/ScheduleToolbar';
import ProviderSchedulePage from '../../src/features/provider-schedule/pages/ProviderSchedulePage';
import {
  buildGroupDay,
  buildProviderDay,
  gridBounds,
  scheduleLabel,
  STEP,
} from '../../src/features/provider-schedule/scheduleModel';
import { ClosureType } from '../../src/types/types';
import {
  FIXTURE_DATE,
  fixtureGroups,
  fixtureResponse,
  LAB_GROUP,
  LIN,
  NAIR,
  NORTHSIDE,
  ORTEGA,
  PEDS_GROUP,
  RIVERSIDE,
  SICK_SERVICE,
  visit,
  WELL_SERVICE,
  WHITAKER,
} from '../unit/provider-schedule-fixture';

// The browser shares the fixture's timezone unless a test says otherwise.
Settings.defaultZone = 'America/Chicago';
const H = (h: number, m = 0): number => h * 60 + m;
const BEFORE = { date: '2026-11-18', minutes: H(12) };

const api = vi.hoisted(() => ({
  getProviderScheduleView: vi.fn(),
  saveProviderHours: vi.fn(),
  listServiceCategories: vi.fn(),
}));
const user = vi.hoisted(() => ({ roles: [] as string[] }));
const clients = vi.hoisted(() => ({
  oystehr: { fhir: { search: vi.fn().mockResolvedValue({ entry: [], unbundle: () => [] }) } },
  oystehrZambda: {},
}));

vi.mock('../../src/api/api', async () => ({ ...(await vi.importActual('../../src/api/api')), ...api }));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => clients }));
vi.mock('../../src/hooks/useEvolveUser', () => ({
  default: () => ({ hasRole: (roles: string[]) => roles.some((r) => user.roles.includes(r)) }),
}));
vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));
vi.mock('../../src/layout/PageContainer', () => ({ default: ({ children }: { children: ReactNode }) => children }));

const wrap = (ui: ReactNode, url = '/schedule'): ReturnType<typeof render> =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );

const days = fixtureResponse().providers.map((p) => buildProviderDay(p, FIXTURE_DATE));
const [lin, nair] = days;

beforeEach(() => {
  user.roles = [];
  api.getProviderScheduleView.mockResolvedValue(fixtureResponse());
  api.listServiceCategories.mockResolvedValue({
    serviceCategories: [
      { id: SICK_SERVICE.id, code: 'sick-visit', name: 'Sick visit', active: true, config: { durationMinutes: 20 } },
      { id: WELL_SERVICE.id, code: 'well-visit', name: 'Well visit', active: true, config: { durationMinutes: 30 } },
    ],
  });
  api.saveProviderHours.mockResolvedValue({ updatedScheduleIds: [], savedDates: [], skipped: [] });
});
afterEach(() => vi.clearAllMocks());

describe('Schedule page views', () => {
  it('Day view shows one column per provider with visits, double-booking and Not working', async () => {
    wrap(<ProviderSchedulePage />, `/schedule?view=day&date=${FIXTURE_DATE}&location=${NORTHSIDE}`);
    const grid = await screen.findByTestId('schedule-day-grid');
    for (const id of [LIN, NAIR, ORTEGA]) expect(within(grid).getByTestId(`schedule-column-${id}`)).toBeTruthy();
    const linColumn = within(grid).getByTestId(`schedule-column-${LIN}`);
    expect(within(linColumn).getAllByTestId('schedule-visit')).toHaveLength(3);
    expect(within(linColumn).getByText(/Noah Diaz/)).toBeTruthy();
    expect(within(grid).getAllByText('No scheduled hours').length).toBeGreaterThan(0);
    expect(api.getProviderScheduleView).toHaveBeenCalledWith(
      clients.oystehrZambda,
      expect.objectContaining({ startDate: FIXTURE_DATE, endDate: FIXTURE_DATE, locationIds: [NORTHSIDE] })
    );
  });

  it('draws a no-show faded and counts its time as open', () => {
    const resp = fixtureResponse();
    const p = { ...resp.providers[0], schedules: [resp.providers[0].schedules[0]] };
    p.schedules[0].days[0].visits = [visit('a', 'Noah Diaz', '09:40', 10, { status: 'no show' })];
    const day = buildProviderDay(p, FIXTURE_DATE);
    wrap(
      <DayGrid
        columns={[{ key: LIN, day, header: 'Avery Lin' }]}
        now={BEFORE}
        fitLength={0}
        interactive
        onBook={vi.fn()}
        onVisitClick={vi.fn()}
        serviceName={() => undefined}
      />
    );
    const noah = screen.getByRole('button', { name: /^Noah Diaz, 9:40 AM$/ });
    expect(getComputedStyle(noah).opacity).toBe('0.4');
    expect(daySummaryText(day, BEFORE)).toBe('8:30 AM – 12:00 PM, 1:50 PM – 4:30 PM · 0 booked · 370 min open');
  });

  it('colors visits and service-only hours by visit type, with a legend (C1)', async () => {
    const response = fixtureResponse();
    response.providers[0].schedules[0].days[0].visits[2].serviceCategoryCode = 'well-visit';
    api.getProviderScheduleView.mockResolvedValue(response);
    wrap(<ProviderSchedulePage />, `/schedule?view=day&date=${FIXTURE_DATE}&location=${NORTHSIDE}`);
    const grid = await screen.findByTestId('schedule-day-grid');
    const [sick, , well] = Array.from(
      within(grid).getByTestId(`schedule-column-${LIN}`).querySelectorAll<HTMLElement>('[data-testid="schedule-visit"]')
    );
    // Second service in the catalog → second palette color (green); the first keeps the default blue.
    expect(getComputedStyle(well).borderLeftColor).toBe('rgb(46, 125, 50)');
    expect(getComputedStyle(sick).borderLeftColor).toBe('rgb(25, 118, 210)');
    const wellOnly = within(grid).getByText('Well visits only');
    expect(getComputedStyle(wellOnly).color).toBe('rgb(46, 125, 50)');
    expect(screen.getByText('Well visit')).toBeTruthy();
    expect(screen.getByText('Sick visit')).toBeTruthy();
  });

  it('Day view tells screen readers a visit has arrived', async () => {
    wrap(<ProviderSchedulePage />, `/schedule?view=day&date=${FIXTURE_DATE}&location=${NORTHSIDE}`);
    const grid = await screen.findByTestId('schedule-day-grid');
    expect(within(grid).getByRole('button', { name: /^Noah Diaz, 9:40 AM.*, arrived$/ })).toBeTruthy();
  });

  it('a day off can be booked after a warning, like other closed time', () => {
    const whitaker = days[3];
    const onBook = vi.fn();
    wrap(
      <DayGrid
        columns={[{ key: WHITAKER, day: whitaker, header: 'Sam Whitaker' }]}
        now={BEFORE}
        fitLength={0}
        interactive
        onBook={onBook}
        onVisitClick={vi.fn()}
        serviceName={() => undefined}
      />
    );
    const column = screen.getByTestId(`schedule-column-${WHITAKER}`);
    expect(within(column).getByText('No scheduled hours')).toBeTruthy();
    // The grid runs 8am–6pm when nobody works; the 12th row is 10:00.
    const rowTop = column.getBoundingClientRect().top + 12 * ROW_HEIGHT + 2;
    fireEvent.mouseMove(column, { clientY: rowTop });
    expect(within(column).getByText('10:00 AM · No scheduled hours · click to book anyway')).toBeTruthy();
    fireEvent.click(column, { clientY: rowTop });
    expect(onBook).toHaveBeenCalledWith(whitaker, H(10));
  });

  it('shows the hovered time in the cue and marks it on the time scale until the pointer leaves', () => {
    wrap(
      <DayGrid
        columns={[
          { key: LIN, day: lin, header: 'Avery Lin' },
          { key: WHITAKER, day: days[3], header: 'Sam Whitaker' },
        ]}
        now={BEFORE}
        fitLength={0}
        interactive
        onBook={vi.fn()}
        onVisitClick={vi.fn()}
        serviceName={() => undefined}
      />
    );
    const labels = screen.getAllByTestId('schedule-time-label');
    const first = Number(labels[0].getAttribute('data-minute'));
    const label = (minute: number): HTMLElement =>
      labels.find((l) => Number(l.getAttribute('data-minute')) === minute)!;
    const marked = (): string[] =>
      labels.filter((l) => l.getAttribute('aria-current') === 'time').map((l) => l.textContent!);
    expect(marked()).toEqual([]);

    // Lin's 11:00 row is open time.
    const column = screen.getByTestId(`schedule-column-${LIN}`);
    const top = column.getBoundingClientRect().top;
    fireEvent.mouseMove(column, { clientY: top + ((H(11) - first) / 10) * ROW_HEIGHT + 2 });
    expect(within(column).getByText('11:00 AM · Click to book')).toBeTruthy();
    expect(label(H(11)).getAttribute('aria-current')).toBe('time');
    expect(marked()).toHaveLength(1);

    // Another column's row marks its own time; a row between hours shows its ":mm" label.
    fireEvent.mouseLeave(column);
    const other = screen.getByTestId(`schedule-column-${WHITAKER}`);
    fireEvent.mouseMove(other, { clientY: top + ((H(9, 40) - first) / 10) * ROW_HEIGHT + 2 });
    expect(within(other).getByText('9:40 AM · No scheduled hours · click to book anyway')).toBeTruthy();
    expect(marked()).toEqual(['9:40']);

    fireEvent.mouseLeave(other);
    expect(marked()).toEqual([]);
  });

  it('Week view with all providers loads Monday to Sunday and shows one row per provider', async () => {
    wrap(<ProviderSchedulePage />, `/schedule?view=week&date=${FIXTURE_DATE}&location=${NORTHSIDE}`);
    const table = await screen.findByTestId('schedule-week-table');
    expect(within(table).getByText('Avery Lin')).toBeTruthy();
    expect(within(table).getByText('Priya Nair')).toBeTruthy();
    expect(api.getProviderScheduleView).toHaveBeenCalledWith(
      clients.oystehrZambda,
      expect.objectContaining({ startDate: '2026-11-16', endDate: '2026-11-22' })
    );
  });

  it('Month view with all providers shows the providers × dates strip', async () => {
    wrap(<ProviderSchedulePage />, `/schedule?view=month&date=${FIXTURE_DATE}&location=${NORTHSIDE}`);
    const strip = await screen.findByTestId('schedule-month-strip');
    expect(within(strip).getByText('Marcus Ortega')).toBeTruthy();
    expect(api.getProviderScheduleView).toHaveBeenCalledWith(
      clients.oystehrZambda,
      expect.objectContaining({ startDate: '2026-11-01', endDate: '2026-11-30' })
    );
  });

  it('remembers a location opened from a link, so coming back from Add Visit shows the same one', async () => {
    localStorage.setItem('provider-schedule.locations', JSON.stringify([RIVERSIDE]));
    try {
      wrap(<ProviderSchedulePage />, `/schedule?view=day&date=${FIXTURE_DATE}&location=${NORTHSIDE}`);
      await screen.findByTestId('schedule-day-grid');
      expect(JSON.parse(localStorage.getItem('provider-schedule.locations')!)).toEqual([NORTHSIDE]);
    } finally {
      localStorage.removeItem('provider-schedule.locations');
    }
  });

  it('asks for a location before loading anything', async () => {
    wrap(<ProviderSchedulePage />, '/schedule?location=');
    expect(await screen.findByText('Please select a location')).toBeTruthy();
    expect(api.getProviderScheduleView).not.toHaveBeenCalled();
  });

  it('Select all locations asks for every location without listing them, past the 50-location limit', async () => {
    const ids = Array.from({ length: 51 }, () => crypto.randomUUID());
    const locations = ids.map((id, i) => ({ resourceType: 'Location', id, name: `Office ${i}` }));
    clients.oystehr.fhir.search.mockResolvedValue({
      entry: locations.map(() => ({ search: { mode: 'match' } })),
      total: locations.length,
      unbundle: () => locations,
    });
    try {
      wrap(<ProviderSchedulePage />, `/schedule?view=day&date=${FIXTURE_DATE}&location=${ids.join(',')}`);
      await screen.findByTestId('schedule-day-grid');
      expect(api.getProviderScheduleView).toHaveBeenCalled();
      for (const [, input] of api.getProviderScheduleView.mock.calls) expect(input).not.toHaveProperty('locationIds');
      expect(screen.queryByText("The schedule couldn't be loaded. Please try again.")).toBeNull();
    } finally {
      clients.oystehr.fhir.search.mockResolvedValue({ entry: [], unbundle: () => [] });
      localStorage.removeItem('provider-schedule.locations');
    }
  });

  it('one provider’s month calendar shows visits and the normal week', () => {
    wrap(
      <MonthCalendar
        month="2026-11"
        dates={Array.from({ length: 7 }, (_, i) => `2026-11-${16 + i}`)}
        days={new Map([[FIXTURE_DATE, lin]])}
        now={BEFORE}
        fitLength={0}
        hoursMode={false}
        onOpenDay={vi.fn()}
        onEditDay={vi.fn()}
        onEditWeek={vi.fn()}
      />
    );
    const calendar = screen.getByTestId('schedule-month-calendar');
    expect(within(calendar).getByText('3 booked')).toBeTruthy();
    expect(within(calendar).getByText('340 min open')).toBeTruthy();
    expect(within(calendar).getByText(/Noah Diaz/)).toBeTruthy();
  });
});

describe('Find room by visit type (F2)', () => {
  afterEach(() => {
    Settings.now = () => Date.now();
  });
  const MASSAGE = { id: 'svc-massage', name: 'Massage: 60 minutes', durationMinutes: 60 };
  const services = [
    { id: SICK_SERVICE.id, name: 'Sick visit', durationMinutes: 20 },
    { id: WELL_SERVICE.id, name: 'Well visit', durationMinutes: 30 },
    MASSAGE,
  ];
  const lengthButtons = (): string[] =>
    screen.getAllByRole('button', { name: /^(Off|\d+m)$/ }).map((b) => b.textContent ?? '');
  const toolbar = (fitServiceId: string | undefined, fitLength: number, onFitServiceChange = vi.fn()): ReactNode => (
    <ScheduleToolbar
      locationIds={[NORTHSIDE]}
      onLocationsChange={vi.fn()}
      view="day"
      onViewChange={vi.fn()}
      date={FIXTURE_DATE}
      onDateChange={vi.fn()}
      scheduleOptions={[]}
      scheduleIds={[]}
      onSchedulesChange={vi.fn()}
      fitLength={fitLength}
      onFitChange={vi.fn()}
      fitServices={services}
      fitServiceId={fitServiceId}
      onFitServiceChange={onFitServiceChange}
      mode="visits"
      showModeSwitch={false}
      canEditHours={false}
      onModeChange={vi.fn()}
    />
  );

  it('offers Any and the active services, and Off, 10m, 20m, 30m and 40m for every practice', async () => {
    const onFitServiceChange = vi.fn();
    wrap(toolbar(undefined, 0, onFitServiceChange));
    expect(lengthButtons()).toEqual(['Off', '10m', '20m', '30m', '40m']);
    await userEvent.click(screen.getByRole('combobox', { name: 'Service' }));
    expect(screen.getByRole('option', { name: 'Any' })).toBeTruthy();
    await userEvent.click(screen.getByRole('option', { name: 'Well visit' }));
    expect(onFitServiceChange).toHaveBeenCalledWith(WELL_SERVICE.id);
  });

  describe('the service button on the page', () => {
    const NO_LENGTH = { id: 'svc-no-length', name: 'Telehealth check' };
    beforeEach(() => {
      api.listServiceCategories.mockResolvedValue({
        serviceCategories: [
          { id: SICK_SERVICE.id, code: 'sick', name: 'Sick visit', active: true, config: { durationMinutes: 10 } },
          { id: WELL_SERVICE.id, code: 'well', name: 'Well visit', active: true, config: { durationMinutes: 30 } },
          { id: MASSAGE.id, code: 'massage', name: MASSAGE.name, active: true, config: { durationMinutes: 60 } },
          { id: NO_LENGTH.id, code: 'tele', name: NO_LENGTH.name, active: true, config: {} },
        ],
      });
    });
    const dayUrl = `/schedule?view=day&date=${FIXTURE_DATE}&location=${NORTHSIDE}`;
    function Url(): ReactNode {
      const location = useLocation();
      return <span data-testid="url">{location.pathname + location.search}</span>;
    }
    const open = async (search = ''): Promise<void> => {
      wrap(
        <>
          <ProviderSchedulePage />
          <Url />
        </>,
        dayUrl + search
      );
      await screen.findByTestId('schedule-day-grid');
    };
    const pick = async (name: string): Promise<void> => {
      await userEvent.click(screen.getByRole('combobox', { name: 'Service' }));
      await userEvent.click(await screen.findByRole('option', { name }));
    };
    const pressed = (): string[] =>
      screen
        .getAllByRole('button', { name: /^(Off|\d+m|.+ · \d+m)$/ })
        .filter((b) => b.getAttribute('aria-pressed') === 'true')
        .map((b) => b.textContent ?? '');
    const buttons = (): string[] =>
      screen.getAllByRole('button', { name: /^(Off|\d+m|.+ · \d+m)$/ }).map((b) => b.textContent ?? '');
    const link = (): string => screen.getByTestId('url').textContent!.split('?')[1];

    it('Sick visit then Any restores the earlier button', async () => {
      await open('&fit=10');
      expect(pressed()).toEqual(['10m']);
      await pick('Sick visit');
      // Added and pressed even though 10m is a button too.
      expect(buttons()).toEqual(['Off', '10m', '20m', '30m', '40m', 'Sick visit · 10m']);
      expect(pressed()).toEqual(['Sick visit · 10m']);
      await pick('Any');
      expect(buttons()).toEqual(['Off', '10m', '20m', '30m', '40m']);
      expect(pressed()).toEqual(['10m']);
      cleanup();
      await open();
      await pick('Sick visit');
      expect(pressed()).toEqual(['Sick visit · 10m']);
      expect(screen.getByText('Room for 10 min')).toBeTruthy();
      await pick('Any');
      expect(pressed()).toEqual(['Off']);
      expect(screen.queryByText(/Room for/)).toBeNull();
    });

    it('another button pressed keeps the service button until Any, which keeps that button', async () => {
      await open('&fit=20');
      await pick('Well visit');
      expect(pressed()).toEqual(['Well visit · 30m']);
      await userEvent.click(screen.getByRole('button', { name: '40m' }));
      expect(pressed()).toEqual(['40m']);
      expect(buttons()).toContain('Well visit · 30m');
      // Pressing it again picks the service length again.
      await userEvent.click(screen.getByRole('button', { name: 'Well visit · 30m' }));
      expect(pressed()).toEqual(['Well visit · 30m']);
      await userEvent.click(screen.getByRole('button', { name: 'Off' }));
      await pick('Any');
      expect(pressed()).toEqual(['Off']);
      cleanup();
      await open('&fit=20');
      await pick('Well visit');
      await userEvent.click(screen.getByRole('button', { name: '40m' }));
      await pick('Any');
      expect(pressed()).toEqual(['40m']);
    });

    it('another service replaces the button; a service with no length adds none and keeps the length', async () => {
      await open('&fit=20');
      await pick('Well visit');
      await pick(MASSAGE.name);
      expect(buttons()).toEqual(['Off', '10m', '20m', '30m', '40m', `${MASSAGE.name} · 60m`]);
      expect(pressed()).toEqual([`${MASSAGE.name} · 60m`]);
      // The length from before the first service still comes back on Any.
      await pick('Any');
      expect(pressed()).toEqual(['20m']);
      await pick(NO_LENGTH.name);
      expect(buttons()).toEqual(['Off', '10m', '20m', '30m', '40m']);
      expect(pressed()).toEqual(['20m']);
    });

    it('a copied link reopens with the service button or a fixed button pressed', async () => {
      await open('&fit=20');
      await pick('Sick visit');
      const serviceLink = link();
      await userEvent.click(screen.getByRole('button', { name: '30m' }));
      const fixedLink = link();
      cleanup();
      await open(
        `&${serviceLink
          .split('&')
          .filter((p) => /^fit/.test(p))
          .join('&')}`
      );
      expect(pressed()).toEqual(['Sick visit · 10m']);
      await pick('Any');
      expect(pressed()).toEqual(['20m']);
      cleanup();
      await open(
        `&${fixedLink
          .split('&')
          .filter((p) => /^fit/.test(p))
          .join('&')}`
      );
      expect(buttons()).toContain('Sick visit · 10m');
      expect(pressed()).toEqual(['30m']);
      cleanup();
      // Older links: a button's length, or the picked type's usual length; anything else is Off.
      await open(`&fit=60&fitType=${MASSAGE.id}`);
      expect(pressed()).toEqual([`${MASSAGE.name} · 60m`]);
      expect(await screen.findByText('Room for 60 min')).toBeTruthy();
      cleanup();
      await open('&fit=60');
      expect(pressed()).toEqual(['Off']);
      expect(screen.queryByText(/Room for/)).toBeNull();
      cleanup();
      await open('&fit=15');
      expect(pressed()).toEqual(['Off']);
    });

    it('Add Visit Cancel reopens with the service button pressed, and Any still goes back', async () => {
      const beforeMillis = DateTime.fromISO(`${BEFORE.date}T12:00`, { zone: 'America/Chicago' }).toMillis();
      Settings.now = () => beforeMillis;
      function Return(): ReactNode {
        return <span data-testid="return">{useScheduleBooking()?.returnUrl}</span>;
      }
      wrap(
        <Routes>
          <Route path="/schedule" element={<ProviderSchedulePage />} />
          <Route path="/visits/add" element={<Return />} />
        </Routes>,
        `${dayUrl}&fit=20`
      );
      await screen.findByTestId('schedule-day-grid');
      await pick('Sick visit');
      const column = screen.getByTestId(`schedule-column-${LIN}`);
      fireEvent.click(column, { clientY: column.getBoundingClientRect().top + 12 * ROW_HEIGHT + 2 });
      expect(within(await screen.findByTestId('visit-length')).getByText('10 min')).toBeTruthy();
      await userEvent.click(screen.getByRole('button', { name: /^Continue/ }));
      const back = (await screen.findByTestId('return')).textContent!;
      expect(back).toBe(`/schedule?view=day&date=${FIXTURE_DATE}&fit=service&fitType=${SICK_SERVICE.id}&fitBack=20`);
      cleanup();
      await open(`&${back.split('?')[1]}`);
      expect(pressed()).toEqual(['Sick visit · 10m']);
      await pick('Any');
      expect(pressed()).toEqual(['20m']);
    });

    it("carries the service's length to the booking card", async () => {
      const beforeMillis = DateTime.fromISO(`${BEFORE.date}T12:00`, { zone: 'America/Chicago' }).toMillis();
      Settings.now = () => beforeMillis;
      await open();
      await pick(MASSAGE.name);
      const column = screen.getByTestId(`schedule-column-${LIN}`);
      fireEvent.click(column, { clientY: column.getBoundingClientRect().top + 12 * ROW_HEIGHT + 2 });
      expect(within(await screen.findByTestId('visit-length')).getByText('60 min')).toBeTruthy();
    });
  });

  it('counts only schedules that offer the type and fades the columns that do not', async () => {
    const response = fixtureResponse();
    response.providers[2].schedules.forEach((s) => Object.assign(s, { allServices: false, services: [SICK_SERVICE] }));
    api.getProviderScheduleView.mockResolvedValue(response);
    // The page reads the clock: the fixture day must still be ahead for there to be open time.
    const beforeMillis = DateTime.fromISO(`${BEFORE.date}T12:00`, { zone: 'America/Chicago' }).toMillis();
    Settings.now = () => beforeMillis;
    wrap(
      <ProviderSchedulePage />,
      `/schedule?view=day&date=${FIXTURE_DATE}&location=${NORTHSIDE}&fit=30&fitType=${WELL_SERVICE.id}`
    );
    const grid = await screen.findByTestId('schedule-day-grid');
    expect(within(grid).getByText("Doesn't offer Well visits")).toBeTruthy();
    expect(getComputedStyle(within(grid).getByTestId(`schedule-column-${ORTEGA}`)).opacity).toBe('0.4');
    expect(getComputedStyle(within(grid).getByTestId(`schedule-column-${LIN}`)).opacity).toBe('1');
    // Nair's Well schedule opens at 8:00, so her first 30-minute opening is 8:00, not the merged day's 8:00–12:00 twice.
    const openings = screen.getByTestId('schedule-first-openings');
    expect(within(openings).getByText('Priya Nair 8:00 AM')).toBeTruthy();
    expect(within(openings).queryByText(/Marcus Ortega/)).toBeNull();
  });
});

describe('Groups and the Schedules field', () => {
  const withGroups = (): ReturnType<typeof fixtureResponse> => ({ ...fixtureResponse(), groups: fixtureGroups() });

  it('Day shows group columns after the providers: own schedule with capacity, pooled members with initials', async () => {
    api.getProviderScheduleView.mockResolvedValue(withGroups());
    wrap(<ProviderSchedulePage />, `/schedule?view=day&date=${FIXTURE_DATE}&location=${NORTHSIDE}`);
    const grid = await screen.findByTestId('schedule-day-grid');
    const keys = Array.from(grid.querySelectorAll('[data-testid^="schedule-column-"]')).map((el) =>
      el.getAttribute('data-testid')!.replace('schedule-column-', '')
    );
    expect(keys).toEqual([LIN, NAIR, ORTEGA, WHITAKER, LAB_GROUP, PEDS_GROUP]);
    expect(within(grid).getByText('Own schedule · 2 at a time')).toBeTruthy();
    expect(within(grid).getByText('Avery Lin, Priya Nair')).toBeTruthy();
    // Lab takes 2 at a time; three visits at 9:00 sit side by side and are over its room.
    const lab = within(grid).getByTestId(`schedule-column-${LAB_GROUP}`);
    expect(within(lab).getAllByRole('button', { name: /9:00 AM, double-booked$/ })).toHaveLength(3);
    // The pooled column repeats the members' visits with their initials.
    const peds = within(grid).getByTestId(`schedule-column-${PEDS_GROUP}`);
    expect(within(peds).getAllByText('AL').length).toBeGreaterThan(0);
    expect(within(peds).getByText(/Mia Chen/)).toBeTruthy();
    expect(within(peds).getByRole('button', { name: /^Mia Chen, 10:00 AM$/ })).toBeTruthy();
  });

  it('a group column shows how many more visits it takes at each time', () => {
    const lab = buildGroupDay(fixtureGroups()[0], FIXTURE_DATE, fixtureResponse().providers);
    wrap(
      <DayGrid
        columns={[{ key: LAB_GROUP, day: lab, header: 'Lab' }]}
        now={BEFORE}
        fitLength={0}
        interactive
        onBook={vi.fn()}
        onVisitClick={vi.fn()}
        serviceName={() => undefined}
      />
    );
    // 8:00–9:00 and 9:10–12:00 have room for 2 more; 9:00–9:10 holds 3 already.
    expect(screen.getAllByText('2 open')).toHaveLength(2);
    expect(screen.queryByText('1 open')).toBeNull();
  });

  it('a pooled group draws each member’s visits in a narrow lane on the right, clear of the open bands', () => {
    const response = withGroups();
    const peds = buildGroupDay(response.groups[1], FIXTURE_DATE, response.providers);
    wrap(
      <DayGrid
        columns={[{ key: PEDS_GROUP, day: peds, header: 'Pediatrics group' }]}
        now={BEFORE}
        fitLength={0}
        interactive
        onBook={vi.fn()}
        onVisitClick={vi.fn()}
        serviceName={() => undefined}
      />
    );
    // Lin is the first of two members: her lane starts a third of the way across and takes half of the rest.
    const mia = screen.getByRole('button', { name: /^Mia Chen, 10:00 AM$/ });
    expect(getComputedStyle(mia).left).toContain('33%');
    expect(getComputedStyle(mia).width).toContain('33.5%');
    // Her two 9:40 visits share her lane side by side, each half as wide.
    const noah = screen.getByRole('button', { name: /^Noah Diaz, 9:40 AM/ });
    expect(getComputedStyle(noah).width).toMatch(/0\.5 \* \(33\.5% - 6px\)|\(33\.5% - 6px\) \/ 2/);
    expect(screen.getAllByText('2 open').length).toBeGreaterThan(0);
  });

  it('lists Groups then Providers in the Schedules field, and ticking a provider sends only that owner', async () => {
    api.getProviderScheduleView.mockResolvedValue(withGroups());
    wrap(<ProviderSchedulePage />, `/schedule?view=day&date=${FIXTURE_DATE}&location=${NORTHSIDE}`);
    await screen.findByTestId('schedule-day-grid');
    await userEvent.click(screen.getByRole('combobox', { name: 'Schedules' }));
    const listbox = await screen.findByRole('listbox');
    const headers = Array.from(listbox.querySelectorAll('.MuiAutocomplete-groupLabel')).map((el) => el.textContent);
    expect(headers).toEqual(['Groups', 'Providers']);
    expect(
      within(listbox)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['Lab', 'Pediatrics group', 'Avery Lin', 'Priya Nair', 'Marcus Ortega', 'Sam Whitaker']);
    await userEvent.click(within(listbox).getByRole('option', { name: 'Avery Lin' }));
    await waitFor(() =>
      expect(api.getProviderScheduleView).toHaveBeenCalledWith(
        clients.oystehrZambda,
        expect.objectContaining({ scheduleOwnerIds: [LIN] })
      )
    );
    expect(JSON.parse(localStorage.getItem('provider-schedule.schedules') ?? '[]')).toEqual([LIN]);
    localStorage.removeItem('provider-schedule.schedules');
  });

  it('ticking a pooled group shows its column without the member columns', async () => {
    api.getProviderScheduleView.mockResolvedValue(withGroups());
    wrap(
      <ProviderSchedulePage />,
      `/schedule?view=day&date=${FIXTURE_DATE}&location=${NORTHSIDE}&schedules=${PEDS_GROUP}`
    );
    const grid = await screen.findByTestId('schedule-day-grid');
    const keys = Array.from(grid.querySelectorAll('[data-testid^="schedule-column-"]')).map((el) =>
      el.getAttribute('data-testid')!.replace('schedule-column-', '')
    );
    expect(keys).toEqual([LAB_GROUP, PEDS_GROUP]);
  });

  it('books a pooled group with a member free at that time, and a group’s own schedule without a provider', () => {
    const response = withGroups();
    const [lab, peds] = response.groups.map((g) => buildGroupDay(g, FIXTURE_DATE, response.providers));
    const onMemberChange = vi.fn();
    wrap(
      <BookingCard
        target={{ day: peds, minute: H(9, 40) }}
        now={BEFORE}
        onLengthChange={vi.fn()}
        onMemberChange={onMemberChange}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByText('Book with Pediatrics group')).toBeTruthy();
    // Lin has two visits at 9:40, so Nair is the first free member and the card books her schedule.
    expect(screen.getByRole('combobox', { name: 'Provider' })).toHaveTextContent('Priya Nair (first free)');
    expect(screen.queryByText('Check before booking')).toBeNull();
    const nairUrl = new URL(scheduleBookingUrl({ day: peds.group!.members[1], minute: H(9, 40) }), 'http://x');
    expect(nairUrl.searchParams.get('scheduleProvider')).toBe(NAIR);
    cleanup();

    wrap(
      <BookingCard
        target={{ day: lab, minute: H(9) }}
        now={BEFORE}
        onLengthChange={vi.fn()}
        onMemberChange={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByText('Book on Lab')).toBeTruthy();
    expect(screen.getByText('Staff set the attending provider on the visit later.')).toBeTruthy();
    // 9:00 already holds 3 visits for a group that takes 2, so the card warns; 10:00 is open.
    expect(screen.getByText('Check before booking')).toBeTruthy();
    const url = new URL(scheduleBookingUrl({ day: lab, minute: H(10) }), 'http://x');
    expect(url.searchParams.get('scheduleGroup')).toBe(LAB_GROUP);
    expect(url.searchParams.has('scheduleProvider')).toBe(false);
  });
});

describe('Groups in Week and Month', () => {
  const withGroups = (): ReturnType<typeof fixtureResponse> => ({ ...fixtureResponse(), groups: fixtureGroups() });
  const groupRows = (): {
    group: ReturnType<typeof fixtureGroups>[number];
    days: ReturnType<typeof buildGroupDay>[];
  }[] => {
    const response = withGroups();
    return response.groups.map((group) => ({
      group,
      days: [buildGroupDay(group, FIXTURE_DATE, response.providers)],
    }));
  };
  const tableProps = {
    rows: [{ provider: fixtureResponse().providers[0], days: [lin] }],
    dates: [FIXTURE_DATE],
    now: BEFORE,
    showLocations: false,
  };
  // The fixture day is still ahead.
  const beforeFixtureDay = (): void => {
    const millis = DateTime.fromISO(`${BEFORE.date}T12:00`, { zone: 'America/Chicago' }).toMillis();
    Settings.now = () => millis;
  };
  afterEach(() => {
    Settings.now = () => Date.now();
    localStorage.removeItem('provider-schedule.schedules');
  });
  function Url(): ReactNode {
    const location = useLocation();
    return <span data-testid="url">{location.pathname + location.search}</span>;
  }

  it('Week puts a Groups section above the providers: hours, booked and visits that still fit, or minutes open', async () => {
    const onOpenDay = vi.fn();
    wrap(<WeekTable {...tableProps} groupRows={groupRows()} fitLength={0} onOpenDay={onOpenDay} />);
    const table = screen.getByTestId('schedule-week-table');
    const labels = Array.from(table.querySelectorAll('tr'))
      .map((tr) => tr.textContent)
      .filter((t) => t === 'Groups' || t === 'Providers');
    expect(labels).toEqual(['Groups', 'Providers']);
    expect(screen.getByText('Own schedule · 2 at a time')).toBeTruthy();
    expect(screen.getByText('Pooled · 2 providers')).toBeTruthy();
    const lab = screen.getByRole('button', { name: 'Lab, Thu, Nov 19' });
    expect(lab.textContent).toBe('8:00 AM – 12:00 PM' + '3 booked · 30 more');
    expect(screen.getByRole('button', { name: 'Pediatrics group, Thu, Nov 19' }).textContent).toBe(
      '8:00 AM – 12:00 PM, 1:00 PM – 5:00 PM' + '2 providers · 820 min open'
    );
    await userEvent.click(lab);
    expect(onOpenDay).toHaveBeenCalledWith(FIXTURE_DATE);
  });

  it('Week with Find room counts visits of the picked length and turns green', () => {
    wrap(<WeekTable {...tableProps} groupRows={groupRows()} fitLength={30} onOpenDay={vi.fn()} />);
    const lab = screen.getByRole('button', { name: 'Lab, Thu, Nov 19' });
    expect(lab.textContent).toContain('3 booked · 14 more');
    expect(lab.textContent).toContain('14 fit 30m · first 8:00 AM');
    expect(screen.getByRole('button', { name: 'Pediatrics group, Thu, Nov 19' }).textContent).toContain(
      '26 fit 30m · first 8:00 AM'
    );
  });

  it('Month shows the visits that still fit, or minutes open, and the Find room count', () => {
    const { rerender } = wrap(
      <MonthStrip {...tableProps} groupRows={groupRows()} fitLength={0} onOpenDay={vi.fn()} onOpenProvider={vi.fn()} />
    );
    expect(screen.getByRole('button', { name: 'Lab, Thu, Nov 19' }).textContent).toBe('30');
    expect(screen.getByRole('button', { name: 'Pediatrics group, Thu, Nov 19' }).textContent).toBe('820');
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <MonthStrip
            {...tableProps}
            groupRows={groupRows()}
            fitLength={30}
            onOpenDay={vi.fn()}
            onOpenProvider={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(screen.getByRole('button', { name: 'Lab, Thu, Nov 19' }).textContent).toBe('14');
    expect(screen.getByRole('button', { name: 'Pediatrics group, Thu, Nov 19' }).textContent).toBe('26');
  });

  it('hovering a group day draws it like its Day column', async () => {
    wrap(<WeekTable {...tableProps} groupRows={groupRows()} fitLength={0} onOpenDay={vi.fn()} />);
    await userEvent.hover(screen.getByRole('button', { name: 'Lab, Thu, Nov 19' }));
    const lab = await screen.findByRole('tooltip');
    expect(within(lab).getByText('Thu, Nov 19 · Northside · 2 at a time')).toBeTruthy();
    expect(within(lab).getByText('8:00 AM – 12:00 PM · 3 booked · 30 more')).toBeTruthy();
    expect(within(lab).getAllByText('2 open')).toHaveLength(2);
    await userEvent.unhover(screen.getByRole('button', { name: 'Lab, Thu, Nov 19' }));
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());

    await userEvent.hover(screen.getByRole('button', { name: 'Pediatrics group, Thu, Nov 19' }));
    const peds = await screen.findByRole('tooltip');
    expect(within(peds).getByText('Thu, Nov 19 · Northside · Avery Lin, Priya Nair')).toBeTruthy();
    expect(within(peds).getByText('8:00 AM – 12:00 PM, 1:00 PM – 5:00 PM · 2 providers · 820 min open')).toBeTruthy();
    expect(within(peds).getAllByText('AL').length).toBeGreaterThan(0);
    expect(within(peds).getByText('PN')).toBeTruthy();
  });

  it('the page shows group rows with the same pencils as Day, for admins', async () => {
    user.roles = ['Administrator'];
    api.getProviderScheduleView.mockResolvedValue(withGroups());
    wrap(<ProviderSchedulePage />, `/schedule?view=week&date=${FIXTURE_DATE}&location=${NORTHSIDE}`);
    const table = await screen.findByTestId('schedule-week-table');
    const scheduleId = fixtureGroups()[0].schedules[0].scheduleId;
    expect(within(table).getByRole('link', { name: 'Edit hours in Admin' }).getAttribute('href')).toBe(
      `/admin/schedule/id/${scheduleId}`
    );
    const pooled = within(table).getByRole('button', {
      name: "This group's hours come from its members: Avery Lin, Priya Nair. Edit a member's hours from their column.",
    });
    expect((pooled as HTMLButtonElement).disabled).toBe(true);
    expect(within(table).getByText('Avery Lin')).toBeTruthy();
    cleanup();
    user.roles = [];
    wrap(<ProviderSchedulePage />, `/schedule?view=month&date=${FIXTURE_DATE}&location=${NORTHSIDE}`);
    const strip = await screen.findByTestId('schedule-month-strip');
    expect(within(strip).queryByRole('link', { name: 'Edit hours in Admin' })).toBeNull();
    expect(screen.getByText('Groups: visits that still fit (own schedule) or minutes open (pooled)')).toBeTruthy();
  });

  it('one group ticked: Week shows its 7 days with times, and a day opens in Day', async () => {
    beforeFixtureDay();
    api.getProviderScheduleView.mockResolvedValue({ ...fixtureResponse(), groups: [fixtureGroups()[1]] });
    wrap(
      <>
        <ProviderSchedulePage />
        <Url />
      </>,
      `/schedule?view=week&date=${FIXTURE_DATE}&location=${NORTHSIDE}&schedules=${PEDS_GROUP}`
    );
    const grid = await screen.findByTestId('schedule-day-grid');
    const keys = Array.from(grid.querySelectorAll('[data-testid^="schedule-column-"]')).map((el) =>
      el.getAttribute('data-testid')!.replace('schedule-column-', '')
    );
    expect(keys).toEqual([
      '2026-11-16',
      '2026-11-17',
      '2026-11-18',
      FIXTURE_DATE,
      '2026-11-20',
      '2026-11-21',
      '2026-11-22',
    ]);
    expect(within(grid).getByText('8:00 AM – 12:00 PM, 1:00 PM – 5:00 PM · 3 booked · 820 min open')).toBeTruthy();
    // Its column books like Day: the members' visits with initials, "N open" bands.
    const day = within(grid).getByTestId(`schedule-column-${FIXTURE_DATE}`);
    expect(within(day).getByRole('button', { name: /^Mia Chen, 10:00 AM$/ })).toBeTruthy();
    expect(within(day).getAllByText('2 open').length).toBeGreaterThan(0);
    expect(screen.queryByRole('group', { name: /Visits|Hours/ })).toBeNull();
    expect(screen.queryByText(/Groups show in Day only/)).toBeNull();
    await userEvent.click(within(grid).getByRole('button', { name: 'Thu, Nov 19' }));
    const url = new URL(screen.getByTestId('url').textContent!, 'http://x');
    expect(url.searchParams.get('view')).toBe('day');
    expect(url.searchParams.get('date')).toBe(FIXTURE_DATE);
  });

  it('one group ticked: Month shows its month with booked and what is left, and the day hover', async () => {
    beforeFixtureDay();
    api.getProviderScheduleView.mockResolvedValue({ ...fixtureResponse(), groups: [fixtureGroups()[0]] });
    wrap(
      <>
        <ProviderSchedulePage />
        <Url />
      </>,
      `/schedule?view=month&date=${FIXTURE_DATE}&location=${NORTHSIDE}&schedules=${LAB_GROUP}`
    );
    const calendar = await screen.findByTestId('schedule-month-calendar');
    expect(api.getProviderScheduleView).toHaveBeenCalledWith(
      clients.oystehrZambda,
      expect.objectContaining({ startDate: '2026-10-26', endDate: '2026-12-06' })
    );
    const day = within(calendar).getByRole('button', { name: 'Open Thu, Nov 19' });
    expect(within(day).getByText('3 booked')).toBeTruthy();
    expect(within(day).getByText('8:00–12:00')).toBeTruthy();
    expect(within(day).getByText('30 more')).toBeTruthy();
    expect(within(day).queryByText(/Zoe Kim/)).toBeNull();
    await userEvent.hover(day);
    expect(await screen.findByText('8:00 AM – 12:00 PM · 3 booked · 30 more')).toBeTruthy();
    await userEvent.click(day);
    expect(new URL(screen.getByTestId('url').textContent!, 'http://x').searchParams.get('view')).toBe('day');
  });
  describe('Group month: why "Week" is disabled', () => {
    const weekHint = async (group: string): Promise<void> => {
      beforeFixtureDay();
      const groups = [fixtureGroups()[group === LAB_GROUP ? 0 : 1]];
      api.getProviderScheduleView.mockResolvedValue({ ...fixtureResponse(), groups });
      wrap(
        <ProviderSchedulePage />,
        `/schedule?view=month&date=${FIXTURE_DATE}&location=${NORTHSIDE}&schedules=${group}`
      );
      await screen.findByTestId('schedule-month-calendar');
      await userEvent.hover(screen.getAllByTitle(/^Edit the week of/)[0].parentElement!);
    };

    it('says a group with its own schedule is edited in Admin', async () => {
      await weekHint(LAB_GROUP);
      expect(await screen.findByText("A group's hours are edited in Admin.")).toBeTruthy();
    });

    it('says a group that books from its providers takes its hours from them, not Admin', async () => {
      await weekHint(PEDS_GROUP);
      expect(await screen.findByText("This group's hours come from its members' hours.")).toBeTruthy();
      expect(screen.queryByText("A group's hours are edited in Admin.")).toBeNull();
    });
  });
});

describe('Find room counts', () => {
  it('counts the visits of that length that fit, not the open stretches', () => {
    const provider = fixtureResponse().providers[0];
    provider.schedules[0].days[0].visits = [];
    const empty = buildProviderDay(provider, FIXTURE_DATE); // 8:30–12:00 and 1:50–4:30
    expect(fitText(empty, BEFORE, 30)).toBe('12 fit 30m · first 8:30 AM');
    expect(fitText(lin, BEFORE, 30)).toBe('10 fit 30m · first 8:30 AM');
  });
});

describe('Find room band', () => {
  it('starts on the first 10-minute row of the gap', () => {
    const provider = fixtureResponse().providers[0];
    provider.schedules = [provider.schedules[0]];
    provider.schedules[0].days[0].visits = [visit('a', 'Noah Diaz', '08:30', 15), visit('b', 'Leo Park', '10:00', 20)];
    const day = buildProviderDay(provider, FIXTURE_DATE);
    wrap(
      <DayGrid
        columns={[{ key: LIN, day, header: 'Avery Lin' }]}
        now={BEFORE}
        fitLength={15}
        interactive
        onBook={vi.fn()}
        onVisitClick={vi.fn()}
        serviceName={() => undefined}
      />
    );
    const top = ((H(8, 50) - gridBounds([day]).start) / STEP) * ROW_HEIGHT;
    const bands = Array.from(screen.getByTestId(`schedule-column-${LIN}`).querySelectorAll('div')).filter((el) =>
      getComputedStyle(el).outline.startsWith('2px solid')
    );
    expect(bands.map((el) => getComputedStyle(el).top)[0]).toBe(`${top}px`);
  });
});

describe('Current-time line', () => {
  const grid = (now: { date: string; minutes: number }): ReactNode => (
    <DayGrid
      columns={[{ key: LIN, day: lin, header: 'Avery Lin' }]}
      now={now}
      fitLength={0}
      interactive
      onBook={vi.fn()}
      onVisitClick={vi.fn()}
      serviceName={() => undefined}
    />
  );
  const redLines = (): HTMLElement[] =>
    Array.from(screen.getByTestId(`schedule-column-${LIN}`).querySelectorAll<HTMLElement>('div')).filter((el) => {
      const style = getComputedStyle(el);
      return style.borderTopWidth === '2px' && style.borderTopStyle === 'solid';
    });

  it('draws a red line at the current time on today only', () => {
    const { unmount } = wrap(grid({ date: FIXTURE_DATE, minutes: H(10, 30) }));
    const [line] = redLines();
    expect(getComputedStyle(line).top).toBe(`${((H(10, 30) - gridBounds([lin]).start) / STEP) * ROW_HEIGHT}px`);
    expect(getComputedStyle(line).borderTopColor).toBe('rgb(211, 47, 47)');
    unmount();
    wrap(grid(BEFORE));
    expect(redLines()).toHaveLength(0);
  });
});

describe('Booking card', () => {
  it('lists the time-based warnings and continues to Add Visit anyway', () => {
    wrap(
      <BookingCard
        target={{ day: lin, minute: H(12, 10) }}
        now={BEFORE}
        onLengthChange={vi.fn()}
        onMemberChange={vi.fn()}
        onClose={vi.fn()}
      />
    );
    const card = screen.getByTestId('schedule-booking-card');
    expect(within(card).getByText('Check before booking')).toBeTruthy();
    expect(within(card).getByText("Blocked on Avery Lin's schedule (12:00 PM – 1:50 PM).")).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'Continue Anyway' })).toBeTruthy();
  });

  it('is an alert with the amber "Continue Anyway" while warnings show, and a form without them', () => {
    const { unmount } = wrap(
      <BookingCard
        target={{ day: lin, minute: H(12, 10) }}
        now={BEFORE}
        onLengthChange={vi.fn()}
        onMemberChange={vi.fn()}
        onClose={vi.fn()}
      />
    );
    const warned = screen.getByTestId('schedule-booking-card');
    expect(warned.getAttribute('data-dialog-variant')).toBe('alert');
    const footer = within(warned.querySelector<HTMLElement>('.MuiDialogActions-root')!);
    expect(footer.getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Continue Anyway']);
    unmount();

    wrap(
      <BookingCard
        target={{ day: lin, minute: H(11) }}
        now={BEFORE}
        onLengthChange={vi.fn()}
        onMemberChange={vi.fn()}
        onClose={vi.fn()}
      />
    );
    const open = screen.getByTestId('schedule-booking-card');
    expect(open.getAttribute('data-dialog-variant')).toBe('form');
    expect(open.getAttribute('data-dialog-size')).toBe('xs');
    const openFooter = within(open.querySelector<HTMLElement>('.MuiDialogActions-root')!);
    expect(openFooter.getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Continue to Add Visit']);
  });

  it('warns that the provider is at an office that isn’t picked, and still lets staff continue', () => {
    const ortega = fixtureResponse().providers[2];
    const here = {
      ...ortega,
      schedules: ortega.schedules.filter((s) => s.locationId === NORTHSIDE),
      elsewhere: [{ date: FIXTURE_DATE, locationName: 'Riverside', ranges: [{ start: '13:00', end: '17:00' }] }],
    };
    wrap(
      <BookingCard
        target={{ day: buildProviderDay(here, FIXTURE_DATE), minute: H(14) }}
        now={BEFORE}
        onLengthChange={vi.fn()}
        onMemberChange={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByText('Marcus Ortega is at Riverside then (1:00 PM – 5:00 PM).')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue Anyway' })).toBeTruthy();
  });

  it('has no warnings on open time and passes the provider’s own schedule details', () => {
    wrap(
      <BookingCard
        target={{ day: lin, minute: H(11) }}
        now={BEFORE}
        onLengthChange={vi.fn()}
        onMemberChange={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(screen.queryByText('Check before booking')).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue to Add Visit' })).toBeTruthy();
    const url = new URL(scheduleBookingUrl({ day: lin, minute: H(11) }), 'http://x');
    expect(url.pathname).toBe('/visits/add');
    expect(url.searchParams.has('scheduleFit')).toBe(false);
    // With Find room on, Add Visit learns the setting so Cancel can bring it back.
    const withFit = new URL(
      scheduleBookingUrl({ day: lin, minute: H(11) }, { length: 20, serviceId: WELL_SERVICE.id }),
      'http://x'
    );
    expect(withFit.searchParams.get('scheduleFit')).toBe('20');
    expect(withFit.searchParams.get('scheduleFitType')).toBe(WELL_SERVICE.id);
    expect(scheduleReturnUrl(FIXTURE_DATE, { length: 20, serviceId: WELL_SERVICE.id })).toBe(
      `/schedule?view=day&date=${FIXTURE_DATE}&fit=20&fitType=${WELL_SERVICE.id}`
    );
    expect(scheduleReturnUrl(FIXTURE_DATE)).toBe(`/schedule?view=day&date=${FIXTURE_DATE}`);
    expect(url.searchParams.get('scheduleProvider')).toBe(LIN);
    expect(url.searchParams.get('scheduleLocation')).toBe(NORTHSIDE);
    expect(url.searchParams.get('scheduleStart')).toBe(`${FIXTURE_DATE}T11:00:00.000-06:00`);
  });
});

describe('Visit length on the booking card (L2)', () => {
  it('steps the length by 10 minutes, warns at once on overlap and carries the length to Add Visit', async () => {
    const onLengthChange = vi.fn();
    wrap(
      <BookingCard
        target={{ day: lin, minute: H(9, 30) }}
        now={BEFORE}
        onLengthChange={onLengthChange}
        onMemberChange={vi.fn()}
        onClose={vi.fn()}
      />
    );
    // Untouched, the card leaves the length to the visit type picked on Add Visit and guesses no number.
    expect(within(screen.getByTestId('visit-length')).getByText('from service')).toBeTruthy();
    expect(screen.queryByText(/\d+ min$/)).toBeNull();
    expect(screen.queryByText('Check before booking')).toBeNull();
    const shorter = screen.getByRole('button', { name: 'Shorter' }) as HTMLButtonElement;
    expect(shorter.disabled).toBe(true);
    await userEvent.hover(shorter.parentElement!);
    expect(await screen.findByText(MIN_LENGTH_HINT)).toBeTruthy();
    // The first + sets the shortest visit, not one step past it.
    await userEvent.click(screen.getByRole('button', { name: 'Longer' }));
    expect(onLengthChange).toHaveBeenCalledWith(STEP);

    cleanup();
    wrap(
      <BookingCard
        target={{ day: lin, minute: H(9, 30), length: 30 }}
        now={BEFORE}
        onLengthChange={vi.fn()}
        onMemberChange={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByText('30 min')).toBeTruthy();
    expect(screen.getByText("Overlaps Noah Diaz's visit at 9:40 AM (10 min).")).toBeTruthy();
    expect(screen.getByText("Overlaps Leo Park's visit at 9:40 AM (10 min).")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue Anyway' })).toBeTruthy();
    const url = new URL(scheduleBookingUrl({ day: lin, minute: H(9, 30), length: 30 }), 'http://x');
    expect(url.searchParams.get('scheduleLength')).toBe('30');
    expect(
      new URL(scheduleBookingUrl({ day: lin, minute: H(9, 30) }), 'http://x').searchParams.has('scheduleLength')
    ).toBe(false);
  });

  it('never steps a visit under the shortest length (15 stops, it does not go to 5)', async () => {
    const onChange = vi.fn();
    wrap(<LengthStepper value={15} onChange={onChange} />);
    const shorter = screen.getByRole('button', { name: 'Shorter' }) as HTMLButtonElement;
    expect(shorter.disabled).toBe(true);
    await userEvent.hover(shorter.parentElement!);
    expect(await screen.findByText(MIN_LENGTH_HINT)).toBeTruthy();
    cleanup();
    wrap(<LengthStepper value={20} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Shorter' }));
    expect(onChange).toHaveBeenCalledWith(STEP);
  });

  it('says "Visits must be at least 10 minutes." on the disabled −', async () => {
    wrap(<LengthStepper value={10} onChange={vi.fn()} />);
    await userEvent.hover(screen.getByRole('button', { name: 'Shorter' }).parentElement!);
    expect(await screen.findByText('Visits must be at least 10 minutes.')).toBeTruthy();
  });

  it('draws the visit being booked on the grid at its length', () => {
    wrap(
      <DayGrid
        columns={[{ key: LIN, day: lin, header: 'Avery Lin' }]}
        now={BEFORE}
        fitLength={0}
        interactive
        onBook={vi.fn()}
        onVisitClick={vi.fn()}
        serviceName={() => undefined}
        preview={{ day: lin, start: H(9, 30), end: H(10) }}
      />
    );
    const label = screen.getByText('new · 30 min');
    const box = label.parentElement!;
    expect(getComputedStyle(box).top).toBe(`${((H(9, 30) - gridBounds([lin]).start) / STEP) * ROW_HEIGHT}px`);
    expect(getComputedStyle(box).height).toBe(`${3 * ROW_HEIGHT}px`);
  });

  it('draws only the start row, with no length, until staff pick one', () => {
    wrap(
      <DayGrid
        columns={[{ key: LIN, day: lin, header: 'Avery Lin' }]}
        now={BEFORE}
        fitLength={0}
        interactive
        onBook={vi.fn()}
        onVisitClick={vi.fn()}
        serviceName={() => undefined}
        preview={{ day: lin, start: H(9, 30) }}
      />
    );
    const box = screen.getByText('new').parentElement!;
    expect(screen.queryByText(/new · /)).toBeNull();
    expect(getComputedStyle(box).height).toBe(`${ROW_HEIGHT}px`);
  });
});

/** Types a time into an hours editor's time blank, key by key as staff would. MUI's field reads "1:30 PM"
 * as 3:00 AM (a leading 1 waits for a second hour digit), so tests type "01:30 PM". */
const typeTime = async (input: HTMLElement, time: string): Promise<void> => {
  await userEvent.click(input);
  await userEvent.keyboard(time);
};

describe('Hours editor', () => {
  it('keeps Save enabled with bad times; clicking it saves nothing and turns the message red', async () => {
    const provider = fixtureResponse().providers[0];
    wrap(<DayHoursPanel provider={provider} date={FIXTURE_DATE} onClose={vi.fn()} />);
    const starts = screen.getAllByLabelText('Start');
    await typeTime(starts[1], '11:00 AM');
    const message = (await screen.findByText(/Check the times/)).closest('[role="alert"]')!;
    expect(message.className).toMatch(/Warning/);
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await userEvent.click(save);
    expect(message.className).toMatch(/Error/);
    expect(api.saveProviderHours).not.toHaveBeenCalled();
  });

  it('treats a typed time off the 10-minute steps (8:22) as a bad time', async () => {
    const provider = fixtureResponse().providers[0];
    wrap(<DayHoursPanel provider={provider} date={FIXTURE_DATE} onClose={vi.fn()} />);
    await typeTime(screen.getAllByLabelText('Start')[0], '08:22 AM');
    expect(await screen.findByText(/Check the times/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(api.saveProviderHours).not.toHaveBeenCalled();
  });

  it('outlines bad times in red in Edit hours too, with the "Minutes must be 00, 10, …" message', async () => {
    const provider = fixtureResponse().providers[0];
    wrap(<DayHoursPanel provider={provider} date={FIXTURE_DATE} onClose={vi.fn()} />);
    const start = screen.getAllByLabelText('Start')[0];
    await typeTime(start, '08:15 AM');
    expect(start.getAttribute('data-invalid')).toBe('true');
    expect(start.getAttribute('data-needed')).toBeNull();
    expect((await screen.findByText(/Check the times/)).closest('[role="alert"]')!.textContent).toBe(
      "Check the times. Minutes must be 00, 10, 20, 30, 40 or 50. Each end must be after its start, and hours can't overlap."
    );
  });

  it('Not working saves the date as a change with no hours (an override, not a closure), like any other hours', async () => {
    const provider = fixtureResponse().providers[0];
    wrap(<DayHoursPanel provider={provider} date={FIXTURE_DATE} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Not working (empty)' }));
    expect(screen.queryByText(/closure|Closed Dates/)).toBeNull();
    expect(screen.getByText('Saves as a change to this date only. The normal week stays the same.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.saveProviderHours).toHaveBeenCalledWith(clients.oystehrZambda, {
        action: 'set-date',
        scheduleId: provider.schedules[0].scheduleId,
        date: FIXTURE_DATE,
        ranges: [],
      })
    );
    expect(enqueueSnackbar).toHaveBeenCalledWith('Schedule changes saved successfully!', { variant: 'success' });
  });
  it('shows one set of rows per schedule even when the hours match, and saves only the one edited', async () => {
    const provider = fixtureResponse().providers[1];
    const morning = [{ start: '08:00', end: '12:00' }];
    provider.schedules[1] = {
      ...provider.schedules[1],
      normalWeek: provider.schedules[0].normalWeek,
      days: [{ ...provider.schedules[1].days[0], ranges: morning }],
    };
    wrap(<DayHoursPanel provider={provider} date={FIXTURE_DATE} onClose={vi.fn()} />);
    expect(screen.getByText('Sick + follow-up')).toBeTruthy();
    expect(screen.getByText('Well')).toBeTruthy();
    const removes = screen.getAllByRole('button', { name: 'Remove these hours' });
    expect(removes).toHaveLength(2);
    await userEvent.click(removes[1]);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.saveProviderHours).toHaveBeenCalledTimes(1));
    expect(api.saveProviderHours).toHaveBeenCalledWith(clients.oystehrZambda, {
      action: 'set-date',
      scheduleId: provider.schedules[1].scheduleId,
      date: FIXTURE_DATE,
      ranges: [],
    });
  });
});

describe('Hours sentences', () => {
  /** 8:30–10:30 in the editor; `onChange` sees every emitted list of ranges. */
  const renderEditor = (props: { disabled?: boolean; ranges?: MinuteRange[] } = {}): ReturnType<typeof vi.fn> => {
    const onChange = vi.fn();
    function Host(): ReactElement {
      const [ranges, setRanges] = useState<MinuteRange[]>(props.ranges ?? [{ start: 510, end: 630 }]);
      const change = (next: MinuteRange[]): void => {
        onChange(next);
        setRanges(next);
      };
      return (
        <HoursRangesEditor
          ranges={ranges}
          onChange={change}
          onNotWorking={() => change([])}
          disabled={props.disabled}
        />
      );
    }
    render(<Host />);
    return onChange;
  };

  it('saves a typed 8:10 AM as 490 minutes', async () => {
    const onChange = renderEditor();
    await typeTime(screen.getByLabelText('Start'), '8:10 AM');
    expect(onChange).toHaveBeenLastCalledWith([{ start: 490, end: 630 }]);
  });

  it('passes a typed time off the 10-minute steps up (so Save is blocked), and marks it invalid', async () => {
    const onChange = renderEditor();
    const start = screen.getByLabelText('Start');
    await typeTime(start, '8:15 AM');
    expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ start: 8 * 60 + 15 })]);
    expect(start.getAttribute('aria-invalid')).toBe('true');
  });

  const invalid = (el: HTMLElement): boolean => el.getAttribute('data-invalid') === 'true';

  it('outlines a time off the 10-minute mark on its own, and clears it once fixed', async () => {
    renderEditor();
    const start = screen.getByLabelText('Start');
    await typeTime(start, '8:15 AM');
    expect(invalid(start)).toBe(true);
    expect(invalid(screen.getByLabelText('End'))).toBe(false);
    await typeTime(start, '8:20 AM');
    expect(invalid(start)).toBe(false);
  });

  it('outlines an old time off the 10-minute mark (8:15) until it is fixed', async () => {
    renderEditor({ ranges: [{ start: H(8, 15), end: H(12) }] });
    expect(invalid(screen.getByLabelText('Start'))).toBe(true);
    expect(invalid(screen.getByLabelText('End'))).toBe(false);
  });

  it('outlines both times of a set that ends before it starts, and both sets that overlap', async () => {
    renderEditor({
      ranges: [
        { start: H(8, 30), end: H(12) },
        { start: H(13), end: H(15) },
        { start: H(16), end: H(18) },
      ],
    });
    const starts = (): HTMLElement[] => screen.getAllByLabelText('Start');
    const ends = (): HTMLElement[] => screen.getAllByLabelText('End');
    expect([...starts(), ...ends()].some(invalid)).toBe(false);
    // The first set now ends before it starts.
    await typeTime(ends()[0], '08:00 AM');
    expect(starts().map(invalid)).toEqual([true, false, false]);
    expect(ends().map(invalid)).toEqual([true, false, false]);
    await typeTime(ends()[0], '12:00 PM');
    expect([...starts(), ...ends()].some(invalid)).toBe(false);
    // The third set now starts inside the second.
    await typeTime(starts()[2], '02:00 PM');
    expect(starts().map(invalid)).toEqual([false, true, true]);
    expect(ends().map(invalid)).toEqual([false, true, true]);
  });

  it('outlines "midnight" when its set overlaps another', () => {
    renderEditor({
      ranges: [
        { start: H(18), end: H(24) },
        { start: H(20), end: H(22) },
      ],
    });
    expect(screen.getByRole('button', { name: 'End: midnight' }).closest('[data-invalid]')).toBeTruthy();
  });

  it('saves Until midnight as 1440 and reads "to midnight"; a typed 12:00 PM is noon', async () => {
    const onChange = renderEditor();
    await typeTime(screen.getByLabelText('End'), '12:00 PM');
    expect(onChange).toHaveBeenLastCalledWith([{ start: 510, end: 720 }]);
    await userEvent.click(screen.getAllByRole('button', { name: /^Choose time/ })[1]);
    await userEvent.click(await screen.findByText('Until midnight'));
    expect(onChange).toHaveBeenLastCalledWith([{ start: 510, end: 1440 }]);
    expect(screen.getByRole('button', { name: 'End: midnight' })).toBeTruthy();
    expect(screen.getByText(/From/).textContent).toBe('From  to midnight\u2060.');
    // Clicking "midnight" opens the picker to change it.
    await userEvent.click(screen.getByRole('button', { name: 'End: midnight' }));
    expect(await screen.findByText('Until midnight')).toBeTruthy();
  });

  it('removes, adds and clears hours', async () => {
    const onChange = renderEditor();
    await userEvent.click(screen.getByRole('button', { name: '+ Hours (empty)' }));
    expect(onChange).toHaveBeenLastCalledWith([
      { start: 510, end: 630 },
      { start: 690, end: 810 },
    ]);
    await userEvent.click(screen.getAllByRole('button', { name: 'Remove these hours' })[0]);
    expect(onChange).toHaveBeenLastCalledWith([{ start: 690, end: 810 }]);
    await userEvent.click(screen.getByRole('button', { name: 'Not working (empty)' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(screen.getByText('Not working')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Not working (empty)' })).toBeNull();
    // An empty day gets a whole day, 8:30 AM to 5:00 PM.
    await userEvent.click(screen.getByRole('button', { name: '+ Hours (empty)' }));
    expect(onChange).toHaveBeenLastCalledWith([{ start: 510, end: 1020 }]);
  });

  it('shows the hours as plain text when disabled', () => {
    renderEditor({ disabled: true, ranges: [{ start: 510, end: 1440 }] });
    expect(screen.getByText(/From/).textContent).toBe('From 8:30 AM to midnight\u2060.');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('Overlapping schedules at one location', () => {
  /** Priya Nair: Sick + follow-up 8:00–12:00 and Well 1:00–5:00 on Thu, Nov 19. */
  const nairSplit = (): ReturnType<typeof fixtureResponse>['providers'][number] => {
    const provider = fixtureResponse().providers[1];
    provider.schedules[1].days[0].ranges = [{ start: '13:00', end: '17:00' }];
    return provider;
  };

  it('day editor warns when one schedule runs into the other, and Save still saves', async () => {
    const provider = nairSplit();
    wrap(<DayHoursPanel provider={provider} date={FIXTURE_DATE} onClose={vi.fn()} />);
    expect(screen.queryByText(/Overlaps/)).toBeNull();
    await typeTime(screen.getAllByLabelText('End')[0], '01:30 PM');
    expect(await screen.findByText("Overlaps Priya Nair's Well hours (1:00 PM – 1:30 PM).")).toBeTruthy();
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await userEvent.click(save);
    await waitFor(() =>
      expect(api.saveProviderHours).toHaveBeenCalledWith(clients.oystehrZambda, {
        action: 'set-date',
        scheduleId: provider.schedules[0].scheduleId,
        date: FIXTURE_DATE,
        ranges: [{ start: '08:00', end: '13:30' }],
      })
    );
  });

  it('week editor names the day of the overlap', async () => {
    wrap(<WeekHoursPanel provider={nairSplit()} monday="2026-11-16" now={BEFORE} onClose={vi.fn()} />);
    // Rows: Wed Nov 18 (no hours), Thu Nov 19 (8:00–12:00); Mon and Tue are past.
    await typeTime(screen.getAllByLabelText('End')[0], '01:30 PM');
    expect(await screen.findByText("Nov 19: Overlaps Priya Nair's Well hours (1:00 PM – 1:30 PM).")).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save week' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('week editor keeps unsaved edits to each schedule when switching, and Save saves both', async () => {
    const provider = nairSplit();
    const [first, second] = provider.schedules.map((s) => scheduleLabel(s));
    wrap(<WeekHoursPanel provider={provider} monday="2026-11-16" now={BEFORE} onClose={vi.fn()} />);
    // Thu Nov 19 is the second editable row (Wed has no hours, so its End is the Thu one).
    await typeTime(screen.getAllByLabelText('End')[0], '11:00 AM');
    await userEvent.click(screen.getByRole('button', { name: second }));
    await typeTime(screen.getAllByLabelText('End')[0], '04:00 PM');
    await userEvent.click(screen.getByRole('button', { name: first }));
    expect((screen.getAllByLabelText('End')[0] as HTMLInputElement).value).toBe('11:00 AM');
    await userEvent.click(screen.getByRole('button', { name: 'Save week' }));
    await waitFor(() => expect(api.saveProviderHours).toHaveBeenCalledTimes(2));
    const saved = api.saveProviderHours.mock.calls.map((c: any[]) => c[1].scheduleId);
    expect(saved).toEqual([provider.schedules[0].scheduleId, provider.schedules[1].scheduleId]);
  });

  it("week editor warns about an overlap with the other schedule's unsaved edits", async () => {
    const provider = nairSplit();
    const second = scheduleLabel(provider.schedules[1]);
    wrap(<WeekHoursPanel provider={provider} monday="2026-11-16" now={BEFORE} onClose={vi.fn()} />);
    // Unsaved: the first schedule now ends at 11:00, then the second starts at 10:30.
    await typeTime(screen.getAllByLabelText('End')[0], '11:00 AM');
    await userEvent.click(screen.getByRole('button', { name: second }));
    await typeTime(screen.getAllByLabelText('Start')[0], '10:30 AM');
    expect(await screen.findByText(/Nov 19: Overlaps Priya Nair's .* hours \(10:30 AM – 11:00 AM\)\./)).toBeTruthy();
  });
});

describe('Times in the browser’s timezone', () => {
  beforeEach(() => (Settings.defaultZone = 'America/Denver'));
  afterEach(() => (Settings.defaultZone = 'America/Chicago'));

  it('shows 8:30 Chicago hours as 7:30 and books the same moment on Add Visit', () => {
    const provider = fixtureResponse().providers[0];
    wrap(<DayHoursPanel provider={provider} date={FIXTURE_DATE} onClose={vi.fn()} />);
    expect((screen.getAllByLabelText('Start')[0] as HTMLInputElement).value).toBe('07:30 AM');
    const url = new URL(
      scheduleBookingUrl({ day: buildProviderDay(provider, FIXTURE_DATE), minute: H(7, 30) }),
      'http://x'
    );
    expect(url.searchParams.get('scheduleStart')).toBe(`${FIXTURE_DATE}T08:30:00.000-06:00`);
  });

  it('saves 7:30 entered in the editor as 08:30 at the location', async () => {
    const provider = fixtureResponse().providers[0];
    provider.schedules[0].days[0].ranges = [{ start: '08:00', end: '12:00' }];
    wrap(<DayHoursPanel provider={provider} date={FIXTURE_DATE} onClose={vi.fn()} />);
    await typeTime(screen.getAllByLabelText('Start')[0], '07:30 AM');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.saveProviderHours).toHaveBeenCalledWith(clients.oystehrZambda, {
        action: 'set-date',
        scheduleId: provider.schedules[0].scheduleId,
        date: FIXTURE_DATE,
        ranges: [{ start: '08:30', end: '12:00' }],
      })
    );
  });
});

describe('Week editor with two schedules (R3-C4)', () => {
  const NEXT_THURSDAY = '2026-11-26';
  const on = (date: string, v: ReturnType<typeof visit>, time: string): ReturnType<typeof visit> => ({
    ...v,
    start: `${date}T${time}:00-06:00`,
  });
  /**
   * Dr. Nair: a sick visit at 11:45 that runs past the Sick + follow-up schedule's 8–12, and a 2:00 PM well
   * visit inside the Well schedule's 1–5.
   */
  const nairOn = (date: string): ReturnType<typeof fixtureResponse>['providers'][number] => {
    const nair = fixtureResponse().providers[1];
    nair.schedules.forEach((s) => (s.days = s.days.map((d) => ({ ...d, date }))));
    nair.schedules[0].days[0].visits = [on(date, visit('s1', 'Noah Diaz', '11:45', 30), '11:45')];
    const well = visit('w1', 'Ella Ruiz', '14:00', 30, {
      serviceCategoryCode: 'well-visit',
      serviceAbbreviation: 'WV',
    });
    nair.schedules[1].days[0].visits = [on(date, well, '14:00')];
    return nair;
  };

  it('counts only the picked schedule’s visits as outside its hours', async () => {
    wrap(<WeekHoursPanel provider={nairOn(FIXTURE_DATE)} monday="2026-11-16" now={BEFORE} onClose={vi.fn()} />);
    expect(screen.getByText(/1 booked visit this week falls outside the new hours/)).toBeTruthy();
    expect(screen.queryByText(/Ella Ruiz/)).toBeNull();
  });

  it('copy forward counts only the picked schedule’s visits as outside', async () => {
    api.getProviderScheduleView.mockResolvedValue({ providers: [nairOn(NEXT_THURSDAY)] });
    wrap(<WeekHoursPanel provider={nairOn(FIXTURE_DATE)} monday="2026-11-16" now={BEFORE} onClose={vi.fn()} />);
    const week = await screen.findByText(/visits? outside/);
    expect(week.textContent).toContain('Week of Nov 23 · 1 visit outside');
  });
});

describe('Admin Schedule tab for a provider schedule', () => {
  const nineToNoon = makeProviderScheduleDay([{ start: H(8, 30), end: H(12) }]);
  const off = makeProviderScheduleDay([]);
  const OVERRIDE_DATE = '1/15/2030';
  const renderTab = (wednesday = off): ReturnType<typeof vi.fn> => {
    const update = vi.fn().mockResolvedValue(undefined);
    const item = {
      id: 'sched-1',
      active: true,
      timezone: 'America/Chicago',
      owner: { type: 'PractitionerRole', id: 'pr-1', name: 'Avery Lin', slug: 'avery-lin', active: true },
      schema: {
        schedule: {
          monday: nineToNoon,
          tuesday: nineToNoon,
          wednesday,
          thursday: off,
          friday: off,
          saturday: off,
          sunday: off,
        },
        scheduleOverrides: { [OVERRIDE_DATE]: makeProviderOverrideDay([{ start: H(8), end: H(12) }]) },
        closures: [],
      },
    };
    wrap(<ScheduleComponent id="sched-1" item={item as never} loading={false} update={update} />);
    return update;
  };
  const workingHours = (): HTMLElement => screen.getByTestId('provider-working-hours');
  const saveAll = async (): Promise<void> => {
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm Schedule Change' }));
  };

  it('Save Changes with nothing changed saves nothing and says "No changes to save."', async () => {
    const update = renderTab();
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('No changes to save.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Confirm Schedule Change' })).toBeNull();
    expect(api.saveProviderHours).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  const saveNote = (): string =>
    screen.getByRole('button', { name: 'Save Changes' }).parentElement!.textContent!.replace('Save Changes', '');

  it('shows "No changes to save." next to Save Changes until something changes', async () => {
    renderTab();
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(saveNote()).toBe('No changes to save.');
    await userEvent.click(screen.getByRole('tab', { name: 'Monday' }));
    await userEvent.click(within(workingHours()).getByRole('button', { name: 'Not working (empty)' }));
    expect(saveNote()).toBe('You have unsaved changes.');
  });

  it('names every weekday with bad times next to Save Changes, Monday to Sunday, until they are fixed', async () => {
    renderTab(nineToNoon);
    for (const day of ['Wednesday', 'Monday']) {
      await userEvent.click(screen.getByRole('tab', { name: day }));
      await typeTime(within(workingHours()).getByLabelText('End'), '08:00 AM');
    }
    expect(saveNote()).toBe('You have unsaved changes.');
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(saveNote()).toBe('Fix the times on Monday and Wednesday to save.');
    // The old warning at the bottom of the page is gone.
    expect(document.querySelector('.MuiSnackbar-root')).toBeNull();
    // Fixing Monday drops it from the list; fixing Wednesday too brings back "You have unsaved changes."
    await typeTime(within(workingHours()).getByLabelText('End'), '12:00 PM');
    expect(saveNote()).toBe('Fix the times on Wednesday to save.');
    await userEvent.click(screen.getByRole('tab', { name: 'Wednesday' }));
    await typeTime(within(workingHours()).getByLabelText('End'), '12:00 PM');
    expect(saveNote()).toBe('You have unsaved changes.');
  });

  it('lists 3 weekdays with "and" before the last, and names the overrides too', async () => {
    renderTab(nineToNoon);
    for (const day of ['Monday', 'Wednesday', 'Friday']) {
      await userEvent.click(screen.getByRole('tab', { name: day }));
      if (day === 'Friday')
        await userEvent.click(within(workingHours()).getByRole('button', { name: '+ Hours (empty)' }));
      await typeTime(within(workingHours()).getByLabelText('End'), '08:00 AM');
    }
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(saveNote()).toBe('Fix the times on Monday, Wednesday and Friday to save.');

    cleanup();
    renderTab();
    await userEvent.click(screen.getByRole('tab', { name: 'Monday' }));
    await typeTime(within(workingHours()).getByLabelText('End'), '08:00 AM');
    await userEvent.click(screen.getByRole('button', { name: '+ override (empty)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(saveNote()).toBe('Fix the times on Monday and the overrides to save.');
  });

  it('"Cancel" closes "Schedule change may affect visits" and saves nothing', async () => {
    const update = renderTab();
    await userEvent.click(screen.getByRole('tab', { name: 'Monday' }));
    await userEvent.click(within(workingHours()).getByRole('button', { name: 'Not working (empty)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText('Schedule change may affect visits')).toBeNull());
    expect(api.saveProviderHours).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('one Save Changes saves the edits on two weekdays, then the overrides', async () => {
    const update = renderTab();
    // Only one Save Changes on the tab.
    expect(screen.getAllByRole('button', { name: 'Save Changes' })).toHaveLength(1);
    await userEvent.click(screen.getByRole('tab', { name: 'Monday' }));
    await typeTime(within(workingHours()).getByLabelText('Start'), '09:00 AM');
    await userEvent.click(screen.getByRole('tab', { name: 'Tuesday' }));
    await userEvent.click(within(workingHours()).getByRole('button', { name: 'Not working (empty)' }));
    // Monday's edit survives switching weekdays.
    await userEvent.click(screen.getByRole('tab', { name: 'Monday' }));
    expect(within(workingHours()).getByLabelText('Start')).toHaveValue('09:00 AM');
    await saveAll();
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(api.saveProviderHours).toHaveBeenCalledTimes(1);
    expect(api.saveProviderHours).toHaveBeenCalledWith(clients.oystehrZambda, {
      action: 'set-normal-week',
      scheduleId: 'sched-1',
      week: { monday: [{ start: '09:00', end: '12:00' }], tuesday: [] },
    });
    expect(update.mock.calls[0][0].scheduleOverrides[OVERRIDE_DATE].ranges).toEqual([{ start: '08:00', end: '12:00' }]);
    expect(api.saveProviderHours.mock.invocationCallOrder[0]).toBeLessThan(update.mock.invocationCallOrder[0]);
  });

  it('says "You have unsaved changes." next to Save Changes once something changes', async () => {
    renderTab();
    expect(screen.queryByText('You have unsaved changes.')).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Monday' }));
    await userEvent.click(within(workingHours()).getByRole('button', { name: 'Not working (empty)' }));
    expect(screen.getByText('You have unsaved changes.')).toBeTruthy();
  });

  it('saves only the overrides when no working hours changed', async () => {
    const update = renderTab();
    await userEvent.click(screen.getByRole('button', { name: 'Remove override (empty)' }));
    await saveAll();
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(api.saveProviderHours).not.toHaveBeenCalled();
  });

  it('saves nothing else and shows the error when the working hours fail to save', async () => {
    api.saveProviderHours.mockRejectedValue(new Error('boom'));
    const update = renderTab();
    await userEvent.click(screen.getByRole('tab', { name: 'Monday' }));
    await userEvent.click(within(workingHours()).getByRole('button', { name: 'Not working (empty)' }));
    await saveAll();
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith('Something went wrong! Schedule changes could not be saved.', {
        variant: 'error',
      })
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('saves nothing while any weekday has bad times, even on another weekday', async () => {
    const update = renderTab();
    await userEvent.click(screen.getByRole('tab', { name: 'Monday' }));
    await typeTime(within(workingHours()).getByLabelText('End'), '08:00 AM');
    expect(within(workingHours()).getByText(/Check the times/)).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Tuesday' }));
    const save = screen.getByRole('button', { name: 'Save Changes' });
    expect(save).toBeEnabled();
    await userEvent.click(save);
    expect(await screen.findAllByText(/Check the times/)).not.toHaveLength(0);
    // Save Changes goes to the weekday with the bad times.
    expect(screen.getByRole('tab', { name: 'Monday' })).toHaveAttribute('aria-selected', 'true');
    expect(within(workingHours()).getByLabelText('End')).toHaveValue('08:00 AM');
    expect(screen.queryByRole('button', { name: 'Confirm Schedule Change' })).toBeNull();
    expect(api.saveProviderHours).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('Save Changes stays on a weekday with bad times, and goes to the next one once it is fixed', async () => {
    const update = renderTab(nineToNoon);
    await userEvent.click(screen.getByRole('tab', { name: 'Wednesday' }));
    await typeTime(within(workingHours()).getByLabelText('End'), '08:00 AM');
    await userEvent.click(screen.getByRole('tab', { name: 'Monday' }));
    await typeTime(within(workingHours()).getByLabelText('End'), '08:00 AM');
    await userEvent.click(screen.getByRole('tab', { name: 'Friday' }));

    // Monday is the first weekday with bad times.
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(screen.getByRole('tab', { name: 'Monday' })).toHaveAttribute('aria-selected', 'true');

    // Fixed Monday: the next Save Changes goes to Wednesday.
    await typeTime(within(workingHours()).getByLabelText('End'), '12:00 PM');
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(screen.getByRole('tab', { name: 'Wednesday' })).toHaveAttribute('aria-selected', 'true');
    expect(within(workingHours()).getByLabelText('End')).toHaveValue('08:00 AM');

    // On Wednesday, which still has bad times, Save Changes stays put.
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(screen.getByRole('tab', { name: 'Wednesday' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('button', { name: 'Confirm Schedule Change' })).toBeNull();
    expect(api.saveProviderHours).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});

describe('Admin Schedule Overrides for a provider schedule', () => {
  it('edits an override saved from the Schedule as start–end rows, and its times stay bookable', async () => {
    const date = DateTime.now().plus({ days: 2 }).toFormat('M/d/yyyy');
    const off = makeProviderScheduleDay([]);
    const model: ScheduleExtension = {
      schedule: {
        monday: off,
        tuesday: off,
        wednesday: off,
        thursday: off,
        friday: off,
        saturday: off,
        sunday: off,
      },
      scheduleOverrides: { [date]: makeProviderOverrideDay([{ start: H(8, 30), end: H(12) }]) },
      closures: [],
    };
    const update = vi.fn().mockResolvedValue(undefined);
    wrap(
      <ScheduleOverridesComponent
        model={model}
        dayOfWeek="monday"
        loading={false}
        update={update}
        setToastMessage={vi.fn()}
        setToastType={vi.fn()}
        setSnackbarOpen={vi.fn()}
        ownerType="PractitionerRole"
      />
    );
    expect(screen.queryByText('Capacity')).toBeNull();
    expect(screen.queryByText('Opening buffer')).toBeNull();
    await typeTime(screen.getByLabelText('Start'), '01:00 PM');
    await typeTime(screen.getByLabelText('End'), '05:00 PM');
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm Schedule Change' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    const saved = update.mock.calls[0][0].scheduleOverrides[date];
    expect(saved.ranges).toEqual([{ start: '13:00', end: '17:00' }]);
    const schedule: Schedule = {
      resourceType: 'Schedule',
      actor: [{ reference: 'PractitionerRole/pr-1' }],
      extension: [
        {
          url: SCHEDULE_EXTENSION_URL,
          valueString: JSON.stringify({ ...model, scheduleOverrides: { [date]: saved } }),
        },
        { url: TIMEZONE_EXTENSION_URL, valueString: DateTime.local().zoneName },
      ],
    };
    const slots = getAvailableSlots({
      now: DateTime.now().startOf('day'),
      numDays: 4,
      schedule,
      busySlots: [],
      slotLengthMinutes: 30,
      cadenceMinutes: 10,
    });
    expect(slots.length).toBeGreaterThan(0);
  });

  const off = makeProviderScheduleDay([]);
  const renderOverrides = (model: Partial<ScheduleExtension>): ReturnType<typeof vi.fn> => {
    const update = vi.fn().mockResolvedValue(undefined);
    wrap(
      <ScheduleOverridesComponent
        model={{
          schedule: {
            monday: off,
            tuesday: off,
            wednesday: off,
            thursday: off,
            friday: off,
            saturday: off,
            sunday: off,
          },
          scheduleOverrides: {},
          closures: [],
          ...model,
        }}
        dayOfWeek="monday"
        loading={false}
        update={update}
        setToastMessage={vi.fn()}
        setToastType={vi.fn()}
        setSnackbarOpen={vi.fn()}
        ownerType="PractitionerRole"
      />
    );
    return update;
  };
  const saveAndConfirm = async (update: ReturnType<typeof vi.fn>): Promise<void> => {
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm Schedule Change' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
  };

  it('shows an override as one line, stretches separated by commas, and ✕ removes the stretch before it', async () => {
    const date = DateTime.now().plus({ days: 2 });
    const key = date.toFormat('M/d/yyyy');
    const update = renderOverrides({
      scheduleOverrides: {
        [key]: makeProviderOverrideDay([
          { start: H(8), end: H(12) },
          { start: H(13), end: H(15) },
        ]),
      },
    });
    const overrides = screen.getByTestId('provider-overrides');
    expect(within(overrides).queryByRole('table')).toBeNull();
    expect(within(overrides).getByLabelText('Date')).toHaveValue(date.toFormat('MM/dd/yyyy'));
    expect(
      within(overrides)
        .getByText(/^On/)
        .textContent!.replace(/\u2060/g, '')
    ).toBe('On : from  to , from  to .');
    const removes = within(overrides).getAllByRole('button', { name: 'Remove these hours' });
    expect(removes).toHaveLength(2);
    await userEvent.click(removes[0]);
    expect(within(overrides).queryByText(/, from/)).toBeNull();
    await saveAndConfirm(update);
    expect(update.mock.calls[0][0].scheduleOverrides[key].ranges).toEqual([{ start: '13:00', end: '15:00' }]);
  });

  it('reads "not working." for a date with no hours, and Remove override removes the override', async () => {
    const key = DateTime.now().plus({ days: 2 }).toFormat('M/d/yyyy');
    const update = renderOverrides({ scheduleOverrides: { [key]: makeProviderOverrideDay([]) } });
    const overrides = screen.getByTestId('provider-overrides');
    expect(within(overrides).getByText('not working.')).toBeInTheDocument();
    expect(within(overrides).queryByRole('button', { name: 'Not working (empty)' })).toBeNull();
    await userEvent.click(within(overrides).getByRole('button', { name: 'Remove override (empty)' }));
    expect(within(overrides).getByText('No overrides.')).toBeInTheDocument();
    await saveAndConfirm(update);
    expect(update.mock.calls[0][0].scheduleOverrides).toEqual({});
  });

  it('+ override adds "On [Date]." with no hours until a date is picked, then fills that weekday\'s hours', async () => {
    const monday = makeProviderScheduleDay([
      { start: H(8, 30), end: H(12) },
      { start: H(13, 50), end: H(16, 30) },
    ]);
    renderOverrides({ schedule: { monday } as ScheduleExtension['schedule'] });
    expect(screen.queryByRole('button', { name: 'Add override rule' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '+ override (empty)' }));
    const overrides = screen.getByTestId('provider-overrides');
    expect(within(overrides).getByLabelText('Date')).toHaveValue('');
    expect(within(overrides).queryByLabelText('Start')).toBeNull();
    expect(within(overrides).queryByRole('button', { name: '+ Hours (empty)' })).toBeNull();
    expect(within(overrides).getByRole('button', { name: 'Remove override (empty)' })).toBeTruthy();
    const nextMonday = DateTime.now().plus({ weeks: 1 }).set({ weekday: 1 });
    const date = within(overrides).getByLabelText('Date');
    await userEvent.click(date);
    await userEvent.keyboard(nextMonday.toFormat('MMddyyyy'));
    await waitFor(() => expect(within(overrides).getAllByLabelText('Start')).toHaveLength(2));
    expect(within(overrides).getAllByLabelText('Start')[0]).toHaveValue('08:30 AM');
    expect(within(overrides).getAllByLabelText('End')[1]).toHaveValue('04:30 PM');
  });

  it('+ end date turns "On [date]" into "From [date] to [end date]" and saves one override per date', async () => {
    const update = renderOverrides({
      scheduleOverrides: { '1/15/2030': makeProviderOverrideDay([{ start: H(8), end: H(12) }]) },
    });
    const overrides = screen.getByTestId('provider-overrides');
    expect(within(overrides).getByText(/^On/)).toBeTruthy();
    await userEvent.click(within(overrides).getByRole('button', { name: '+ end date (empty)' }));
    expect(within(overrides).getByText(/^From/)).toBeTruthy();
    expect(within(overrides).getByLabelText('Start date')).toHaveValue('01/15/2030');
    expect(within(overrides).getByLabelText('End date')).toHaveValue('');
    expect(within(overrides).queryByRole('button', { name: '+ end date (empty)' })).toBeNull();
    expect(within(overrides).getByRole('button', { name: 'One day (empty)' })).toBeTruthy();
    await userEvent.click(within(overrides).getByLabelText('End date'));
    await userEvent.keyboard('01172030');
    await saveAndConfirm(update);
    const saved = update.mock.calls[0][0].scheduleOverrides;
    expect(Object.keys(saved).sort()).toEqual(['1/15/2030', '1/16/2030', '1/17/2030']);
    for (const day of Object.values(saved) as { ranges: unknown }[]) {
      expect(day.ranges).toEqual([{ start: '08:00', end: '12:00' }]);
    }
  });

  it('consecutive dates with the same hours read as one "From … to …" line; One day keeps the start date only', async () => {
    const nineToEleven = makeProviderOverrideDay([{ start: H(9), end: H(11) }]);
    const update = renderOverrides({
      scheduleOverrides: {
        '1/15/2030': nineToEleven,
        '1/16/2030': nineToEleven,
        '1/17/2030': nineToEleven,
        // A gap, then different hours: each its own line.
        '1/19/2030': nineToEleven,
        '1/20/2030': makeProviderOverrideDay([]),
      },
    });
    const overrides = screen.getByTestId('provider-overrides');
    expect(within(overrides).getAllByRole('button', { name: 'Remove override (empty)' })).toHaveLength(3);
    expect(within(overrides).getByLabelText('Start date')).toHaveValue('01/15/2030');
    expect(within(overrides).getByLabelText('End date')).toHaveValue('01/17/2030');
    expect(
      within(overrides)
        .getAllByLabelText('Date')
        .map((d) => (d as HTMLInputElement).value)
    ).toEqual(['01/19/2030', '01/20/2030']);
    // Editing the range's hours applies to every date in it.
    await typeTime(within(overrides).getAllByLabelText('End')[0], '10:00 AM');
    await userEvent.click(within(overrides).getByRole('button', { name: 'One day (empty)' }));
    expect(within(overrides).queryByLabelText('End date')).toBeNull();
    expect(within(overrides).getAllByLabelText('Date')).toHaveLength(3);
    await saveAndConfirm(update);
    const saved = update.mock.calls[0][0].scheduleOverrides;
    expect(Object.keys(saved).sort()).toEqual(['1/15/2030', '1/19/2030', '1/20/2030']);
    expect(saved['1/15/2030'].ranges).toEqual([{ start: '09:00', end: '10:00' }]);
    expect(saved['1/20/2030'].ranges).toEqual([]);
  });

  it('has no Closed Dates; saving clears any left over from before', async () => {
    const update = renderOverrides({ closures: [{ start: '1/16/2030', end: '', type: ClosureType.OneDay }] });
    expect(screen.queryByText('Closed Dates')).toBeNull();
    expect(screen.queryByRole('button', { name: '+ closed date (empty)' })).toBeNull();
    await saveAndConfirm(update);
    expect(update.mock.calls[0][0]).toEqual({ scheduleOverrides: {}, closures: [] });
  });
});

describe('Role gating', () => {
  const toolbar = (canEditHours: boolean): ReactNode => (
    <ScheduleToolbar
      locationIds={[NORTHSIDE]}
      onLocationsChange={vi.fn()}
      view="month"
      onViewChange={vi.fn()}
      date={FIXTURE_DATE}
      onDateChange={vi.fn()}
      scheduleOptions={[{ id: LIN, name: 'Avery Lin', kind: 'provider' }]}
      scheduleIds={[LIN]}
      onSchedulesChange={vi.fn()}
      fitLength={0}
      onFitChange={vi.fn()}
      fitServices={[]}
      onFitServiceChange={vi.fn()}
      mode="visits"
      showModeSwitch
      canEditHours={canEditHours}
      onModeChange={vi.fn()}
    />
  );

  it('disables Hours for staff who are not Administrator, Manager or Customer Support', async () => {
    wrap(toolbar(false));
    const hours = screen.getByRole('button', { name: 'Hours' }) as HTMLButtonElement;
    expect(hours.disabled).toBe(true);
    await userEvent.hover(hours.parentElement!);
    expect(await screen.findByText(HOURS_ROLE_HINT)).toBeTruthy();
  });

  it('enables Hours for admin-tier roles', () => {
    wrap(toolbar(true));
    expect((screen.getByRole('button', { name: 'Hours' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('the page ignores mode=hours for other roles', async () => {
    user.roles = ['Staff'];
    wrap(
      <ProviderSchedulePage />,
      `/schedule?view=month&date=${FIXTURE_DATE}&location=${NORTHSIDE}&schedules=${LIN}&mode=hours`
    );
    const calendar = await screen.findByTestId('schedule-month-calendar');
    expect(within(calendar).getByText('3 booked')).toBeTruthy();
    expect(nair.provider.name).toBe('Priya Nair');
  });
});

describe('Why-hovers, helper text and errors', () => {
  const hoursUrl = (view: string, date: string): string =>
    `/schedule?view=${view}&date=${date}&location=${NORTHSIDE}&schedules=${LIN}&mode=hours`;

  it('explains why Edit the whole week and past dates are disabled, with no helper line', async () => {
    user.roles = ['Administrator'];
    wrap(<ProviderSchedulePage />, hoursUrl('week', '2026-11-10'));
    const button = (await screen.findByRole('button', { name: 'Edit the whole week' })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await userEvent.hover(button.parentElement!);
    expect(await screen.findByText("Past weeks can't be edited.")).toBeTruthy();
    expect(screen.queryByText(/Click a date to change that day/)).toBeNull();
    expect(screen.queryByText(/Click a date to change that day's hours/)).toBeNull();
  });

  it('Week with Hours on shows "N outside" in the day cell with the hours, like Month', async () => {
    user.roles = ['Administrator'];
    // A future Thursday: Lin's 7:00 visit is before her 8:30 start.
    const thursday = DateTime.now().startOf('week').plus({ weeks: 1, days: 3 }).toISODate()!;
    const lin = fixtureResponse().providers[0];
    lin.schedules[0].days = [
      {
        ...lin.schedules[0].days[0],
        date: thursday,
        visits: [{ ...visit('e1', 'Ira Bell', '07:00', 20), start: `${thursday}T07:00:00-06:00` }],
      },
    ];
    api.getProviderScheduleView.mockResolvedValue({ providers: [lin], groups: [] });
    wrap(<ProviderSchedulePage />, hoursUrl('week', thursday));
    const column = await screen.findByTestId(`schedule-column-${thursday}`);
    const grid = screen.getByTestId('schedule-day-grid');
    expect(within(grid).getByText('1 outside')).toBeTruthy();
    expect(column).toBeTruthy();
  });

  it('explains why the Month Week button is disabled in Visits mode', async () => {
    wrap(
      <MonthCalendar
        month="2026-11"
        dates={Array.from({ length: 7 }, (_, i) => `2026-11-${16 + i}`)}
        days={new Map([[FIXTURE_DATE, lin]])}
        now={BEFORE}
        fitLength={0}
        hoursMode={false}
        canEditHours
        onOpenDay={vi.fn()}
        onEditDay={vi.fn()}
        onEditWeek={vi.fn()}
      />
    );
    const week = screen.getByRole('button', { name: /^Week/ }) as HTMLButtonElement;
    expect(week.disabled).toBe(true);
    await userEvent.hover(week.parentElement!);
    expect(await screen.findByText('Switch to Hours to edit a week.')).toBeTruthy();
  });

  it('tells non-admins only admins edit hours on the Month Week button', async () => {
    wrap(
      <MonthCalendar
        month="2026-11"
        dates={Array.from({ length: 7 }, (_, i) => `2026-11-${16 + i}`)}
        days={new Map([[FIXTURE_DATE, lin]])}
        now={BEFORE}
        fitLength={0}
        hoursMode={false}
        canEditHours={false}
        onOpenDay={vi.fn()}
        onEditDay={vi.fn()}
        onEditWeek={vi.fn()}
      />
    );
    await userEvent.hover(screen.getByRole('button', { name: /^Week/ }).parentElement!);
    expect(await screen.findByText(HOURS_ROLE_HINT)).toBeTruthy();
    expect(screen.queryByText('Switch to Hours to edit a week.')).toBeNull();
  });

  it('explains the copy-forward − at 1 week and + at 12 weeks, with no helper line', async () => {
    wrap(
      <WeekHoursPanel provider={fixtureResponse().providers[0]} monday="2026-11-16" now={BEFORE} onClose={vi.fn()} />
    );
    expect(screen.queryByText(/Days already changed by hand are kept/)).toBeNull();
    // A disabled button is re-wrapped for its hover, so look it up again after each change.
    const fewer = (): HTMLButtonElement => screen.getByRole('button', { name: 'Fewer weeks' });
    const more = (): HTMLButtonElement => screen.getByRole('button', { name: 'More weeks' });
    for (let i = 0; i < 3; i++) await userEvent.click(fewer());
    expect(fewer().disabled).toBe(true);
    await userEvent.hover(fewer().parentElement!);
    expect(await screen.findByText('Copies at least 1 week.')).toBeTruthy();
    for (let i = 0; i < 11; i++) await userEvent.click(more());
    expect(more().disabled).toBe(true);
    await userEvent.hover(more().parentElement!);
    expect(await screen.findByText('Copies up to 12 weeks.')).toBeTruthy();
  });

  it('Week with all providers opens a day off, like Month', async () => {
    const onOpenDay = vi.fn();
    const response = fixtureResponse();
    const whitaker = response.providers[3];
    wrap(
      <WeekTable
        rows={[{ provider: whitaker, days: [buildProviderDay(whitaker, FIXTURE_DATE)] }]}
        dates={[FIXTURE_DATE]}
        now={BEFORE}
        fitLength={0}
        showLocations={false}
        onOpenDay={onOpenDay}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: /Sam Whitaker/ }));
    expect(onOpenDay).toHaveBeenCalledWith(FIXTURE_DATE);
    await userEvent.hover(screen.getByRole('button', { name: /Sam Whitaker/ }));
    expect(await screen.findByText('Click to open this date in Day.')).toBeTruthy();
    expect(screen.queryByText(/Nothing to open/)).toBeNull();
  });

  it('Month with all providers says a day off opens in Day, like Week', async () => {
    const whitaker = fixtureResponse().providers[3];
    wrap(
      <MonthStrip
        rows={[{ provider: whitaker, days: [buildProviderDay(whitaker, FIXTURE_DATE)] }]}
        dates={[FIXTURE_DATE]}
        now={BEFORE}
        fitLength={0}
        showLocations={false}
        onOpenDay={vi.fn()}
        onOpenProvider={vi.fn()}
      />
    );
    const cell = screen.getByRole('button', { name: /Sam Whitaker, / });
    // A day with no hours reads "Off", as in Week.
    expect(cell.textContent).toBe('Off');
    await userEvent.hover(cell);
    expect(await screen.findByText('Click to open this date in Day.')).toBeTruthy();
  });

  it('Month with all providers shows "At <office>" for a day only at an office that isn’t picked', () => {
    const ortega = fixtureResponse().providers[2];
    const northside = ortega.schedules[0];
    northside.days = [{ ...northside.days[0], ranges: [], changed: false }];
    const atRiverside = {
      ...ortega,
      schedules: [northside],
      elsewhere: [{ date: FIXTURE_DATE, locationName: 'Riverside', ranges: [{ start: '13:00', end: '17:00' }] }],
    };
    wrap(
      <MonthStrip
        rows={[{ provider: atRiverside, days: [buildProviderDay(atRiverside, FIXTURE_DATE)] }]}
        dates={[FIXTURE_DATE]}
        now={BEFORE}
        fitLength={0}
        showLocations={false}
        onOpenDay={vi.fn()}
        onOpenProvider={vi.fn()}
      />
    );
    expect(screen.getByRole('button', { name: /Marcus Ortega, / }).textContent).toBe('At Riverside');
  });

  it('shows the server message when hours could not be saved', async () => {
    api.saveProviderHours.mockRejectedValue({ code: APIErrorCode.INVALID_INPUT, message: 'Hours for Thu: bad times' });
    wrap(<DayHoursPanel provider={fixtureResponse().providers[0]} date={FIXTURE_DATE} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Not working (empty)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalledWith('Hours for Thu: bad times', { variant: 'error' }));
  });

  it('says so when the services could not be loaded', async () => {
    api.listServiceCategories.mockRejectedValue(new Error('network'));
    wrap(<ProviderSchedulePage />, `/schedule?view=day&date=${FIXTURE_DATE}&location=${NORTHSIDE}`);
    await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalledWith(expect.objectContaining({ variant: 'error' })));
  });

  it('tells staff what they can do about visits outside new hours', async () => {
    wrap(<DayHoursPanel provider={fixtureResponse().providers[0]} date={FIXTURE_DATE} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Not working (empty)' }));
    expect(screen.queryByText(/move them from the day view/)).toBeNull();
    expect(screen.queryByText(/Visit Details/)).toBeNull();
    expect(screen.getByText(/They stay booked; staff can cancel or rebook them if needed\./)).toBeTruthy();
  });
});

describe('Edit hours pencil by a name', () => {
  // Earlier tests' links leave a Schedules pick in this browser.
  beforeEach(() => localStorage.removeItem('provider-schedule.schedules'));
  afterEach(() => {
    Settings.now = () => Date.now();
    localStorage.removeItem('provider-schedule.schedules');
  });
  const withGroups = (): ReturnType<typeof fixtureResponse> => ({ ...fixtureResponse(), groups: fixtureGroups() });
  const dayUrl = `/schedule?view=day&date=${FIXTURE_DATE}&location=${NORTHSIDE}`;
  // The fixture day is still ahead.
  const beforeFixtureDay = (): void => {
    const millis = DateTime.fromISO(`${BEFORE.date}T12:00`, { zone: 'America/Chicago' }).toMillis();
    Settings.now = () => millis;
  };
  function Url(): ReactNode {
    const location = useLocation();
    return <span data-testid="url">{location.pathname + location.search}</span>;
  }
  const url = (): URL => new URL(screen.getByTestId('url').textContent!, 'http://x');
  const nameBox = async (name: string): Promise<HTMLElement> => {
    const grid = await screen.findByTestId('schedule-day-grid');
    return within(grid).getByText(name);
  };

  it('is disabled, with the same hover as the Hours switch, for staff who cannot edit hours', async () => {
    user.roles = ['Staff'];
    api.getProviderScheduleView.mockResolvedValue(withGroups());
    wrap(<ProviderSchedulePage />, dayUrl);
    await screen.findByTestId('schedule-day-grid');
    expect(screen.queryByRole('button', { name: 'Edit hours' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Edit hours in Admin' })).toBeNull();
    const dayPens = screen.getAllByRole('button', { name: HOURS_ROLE_HINT });
    expect(dayPens.length).toBeGreaterThan(0);
    dayPens.forEach((pen) => expect((pen as HTMLButtonElement).disabled).toBe(true));
    cleanup();
    wrap(<ProviderSchedulePage />, `/schedule?view=month&date=${FIXTURE_DATE}&location=${NORTHSIDE}`);
    await screen.findByTestId('schedule-month-strip');
    expect(screen.queryByRole('button', { name: 'Edit hours' })).toBeNull();
    const monthPens = screen.getAllByRole('button', { name: HOURS_ROLE_HINT });
    expect(monthPens.length).toBeGreaterThan(0);
    monthPens.forEach((pen) => expect((pen as HTMLButtonElement).disabled).toBe(true));
  });

  it('Day: opens that provider alone in Week with Hours on and the date open in the day editor', async () => {
    user.roles = ['Administrator'];
    beforeFixtureDay();
    wrap(
      <>
        <ProviderSchedulePage />
        <Url />
      </>,
      dayUrl
    );
    await userEvent.click(within(await nameBox('Avery Lin')).getByRole('button', { name: 'Edit hours' }));
    expect(url().searchParams.get('view')).toBe('week');
    expect(url().searchParams.get('schedules')).toBe(LIN);
    expect(url().searchParams.get('mode')).toBe('hours');
    expect(url().searchParams.get('date')).toBe(FIXTURE_DATE);
    const panel = await screen.findByTestId('schedule-hours-panel');
    expect(within(panel).getByText(/^Avery Lin · normal Thu/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Hours' }) as HTMLElement).getAttribute('aria-pressed')).toBe('true');
  });

  it('with 2 locations picked, narrows to the one location the provider works at', async () => {
    user.roles = ['Administrator'];
    wrap(
      <>
        <ProviderSchedulePage />
        <Url />
      </>,
      `/schedule?view=month&date=${FIXTURE_DATE}&location=${NORTHSIDE},${RIVERSIDE}`
    );
    const strip = await screen.findByTestId('schedule-month-strip');
    const row = within(strip).getByText('Avery Lin').closest('td')!;
    await userEvent.click(within(row as HTMLElement).getByRole('button', { name: 'Edit hours' }));
    expect(url().searchParams.get('location')).toBe(NORTHSIDE);
    expect(url().searchParams.get('mode')).toBe('hours');
  });

  it('Day: a past date has the pencil disabled and says why', async () => {
    user.roles = ['Manager'];
    wrap(<ProviderSchedulePage />, dayUrl);
    const pen = within(await nameBox('Avery Lin')).getByRole('button', { name: PAST_DATE_PEN_HINT });
    expect((pen as HTMLButtonElement).disabled).toBe(true);
    await userEvent.hover(pen.parentElement!);
    expect(await screen.findByRole('tooltip')).toBeTruthy();
  });

  it('Month with all providers: opens that provider alone with Hours on', async () => {
    user.roles = ['Customer Support'];
    wrap(
      <>
        <ProviderSchedulePage />
        <Url />
      </>,
      `/schedule?view=month&date=${FIXTURE_DATE}&location=${NORTHSIDE}`
    );
    const strip = await screen.findByTestId('schedule-month-strip');
    const row = within(strip).getByText('Priya Nair').closest('td')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Edit hours' }));
    expect(url().searchParams.get('view')).toBe('month');
    expect(url().searchParams.get('schedules')).toBe(NAIR);
    expect(url().searchParams.get('mode')).toBe('hours');
    expect(await screen.findByTestId('schedule-month-calendar')).toBeTruthy();
    expect(screen.getByTestId('schedule-hours-panel')).toBeTruthy();
  });

  it("Day: a group's own schedule opens its Admin schedule page", async () => {
    user.roles = ['Administrator'];
    api.getProviderScheduleView.mockResolvedValue(withGroups());
    wrap(
      <>
        <ProviderSchedulePage />
        <Url />
      </>,
      dayUrl
    );
    const scheduleId = fixtureGroups()[0].schedules[0].scheduleId;
    const link = within(await nameBox('Lab')).getByRole('link', { name: 'Edit hours in Admin' });
    expect(link.getAttribute('href')).toBe(`/admin/schedule/id/${scheduleId}`);
    await userEvent.click(link);
    expect(url().pathname).toBe(`/admin/schedule/id/${scheduleId}`);
  });

  it("Day: a pooled group's pencil is disabled and names the members whose hours it uses", async () => {
    user.roles = ['Administrator'];
    beforeFixtureDay();
    api.getProviderScheduleView.mockResolvedValue(withGroups());
    wrap(<ProviderSchedulePage />, dayUrl);
    const hint =
      "This group's hours come from its members: Avery Lin, Priya Nair. Edit a member's hours from their column.";
    const pen = within(await nameBox('Pediatrics group')).getByRole('button', { name: hint });
    expect((pen as HTMLButtonElement).disabled).toBe(true);
    await userEvent.hover(pen.parentElement!);
    expect(await screen.findByRole('tooltip')).toBeTruthy();
    expect(screen.getAllByText(hint).length).toBeGreaterThan(0);
  });
});

describe('Booking past times', () => {
  afterEach(() => {
    Settings.now = () => Date.now();
  });
  const dayUrl = `/schedule?view=day&date=${FIXTURE_DATE}&location=${NORTHSIDE}`;
  // Mid-afternoon on the fixture day: its morning is in the past.
  const afternoonOfFixtureDay = (): void => {
    const millis = DateTime.fromISO(`${FIXTURE_DATE}T15:00`, { zone: 'America/Chicago' }).toMillis();
    Settings.now = () => millis;
  };

  it('Day: past open time books after a warning', async () => {
    afternoonOfFixtureDay();
    wrap(<ProviderSchedulePage />, dayUrl);
    await screen.findByTestId('schedule-day-grid');
    const column = screen.getByTestId(`schedule-column-${LIN}`);
    const rowTop = column.getBoundingClientRect().top + 12 * ROW_HEIGHT + 2;
    fireEvent.mouseMove(column, { clientY: rowTop });
    expect(within(column).getByText('10:00 AM · Past · click to book anyway')).toBeTruthy();
    fireEvent.click(column, { clientY: rowTop });
    const card = await screen.findByTestId('schedule-booking-card');
    expect(within(card).getByText('This time is in the past.')).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'Continue Anyway' })).toBeTruthy();
  });

  it('Double book on a past visit is enabled and its booking card warns', async () => {
    afternoonOfFixtureDay();
    wrap(<ProviderSchedulePage />, dayUrl);
    const grid = await screen.findByTestId('schedule-day-grid');
    await userEvent.click(within(grid).getByRole('button', { name: /^Noah Diaz, 9:40 AM/ }));
    const visitCard = await screen.findByTestId('schedule-visit-card');
    const doubleBook = within(visitCard).getByRole('button', { name: 'Double Book' });
    expect(doubleBook).toBeEnabled();
    expect(screen.queryByText("Past times can't be booked from the Schedule.")).toBeNull();
    await userEvent.click(doubleBook);
    const card = await screen.findByTestId('schedule-booking-card');
    expect(within(card).getByText('This time is in the past.')).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'Continue Anyway' })).toBeTruthy();
  });

  it("visit card: the patient's name is the title and the first row links to the patient", async () => {
    afternoonOfFixtureDay();
    wrap(<ProviderSchedulePage />, dayUrl);
    const grid = await screen.findByTestId('schedule-day-grid');
    await userEvent.click(within(grid).getByRole('button', { name: /^Noah Diaz, 9:40 AM/ }));
    const visitCard = await screen.findByTestId('schedule-visit-card');
    expect(visitCard.getAttribute('data-dialog-variant')).toBe('form');
    const title = within(visitCard).getByTestId(dataTestIds.dialog.title);
    expect(title.textContent).toBe('Noah Diaz');
    expect(within(title).queryByRole('link')).toBeNull();
    const terms = Array.from(visitCard.querySelectorAll('dt')).map((dt) => dt.textContent);
    expect(terms[0]).toBe('Patient');
    const link = within(visitCard.querySelector<HTMLElement>('dd')!).getByRole('link', { name: 'Noah Diaz' });
    expect(link.getAttribute('href')).toMatch(/^\/patient\/[^/]+$/);
    const footer = within(visitCard.querySelector<HTMLElement>('.MuiDialogActions-root')!);
    expect(footer.getAllByRole('button').map((b) => b.textContent)).toEqual(['Close', 'Double Book', 'Visit Details']);
  });

  it('later today has no past warning', () => {
    wrap(
      <BookingCard
        target={{ day: lin, minute: H(11) }}
        now={{ date: FIXTURE_DATE, minutes: H(10, 55) }}
        onLengthChange={vi.fn()}
        onMemberChange={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(screen.queryByText('This time is in the past.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue to Add Visit' })).toBeTruthy();
  });
});

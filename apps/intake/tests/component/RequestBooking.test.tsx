import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const createSlot = vi.hoisted(() => vi.fn());
const SLOT = {
  resourceType: 'Slot',
  id: 'free-1',
  start: '2026-12-17T10:00:00.000-05:00',
  end: '2026-12-17T10:15:00.000-05:00',
  status: 'free',
  schedule: { reference: 'Schedule/schedule-1' },
};

vi.mock('../../src/api/ottehrApi', () => ({ default: { createSlot } }));
vi.mock('../../src/hooks/useUCZambdaClient', () => ({ useUCZambdaClient: () => ({}) }));
vi.mock('../../src/telemed/utils/getOystehrAPI', () => ({ useOystehrAPIClient: () => ({}) }));
vi.mock('../../src/telemed/features/appointments/appointment.queries', () => ({
  useGetBookableItems: () => ({
    isPending: false,
    error: null,
    data: { items: [{ resourceType: 'Location', resourceId: 'loc-1', label: 'Austin North', slug: 'austin' }] },
  }),
  useGetSchedule: () => ({ isPending: false, data: { available: [{ slot: SLOT }], timezone: 'America/New_York' } }),
}));
// Pulls in branding assets the test DOM cannot resolve.
vi.mock('../../src/components/CustomContainer', () => ({
  PageContainer: ({ title, description, children }: any) => (
    <div>
      <h1>{title}</h1>
      {description}
      {children}
    </div>
  ),
}));
vi.mock('../../src/components/form/DateInputFields', () => ({
  default: ({ setSelectedDay, setSelectedMonth, setSelectedYear }: any) => (
    <button
      type="button"
      onClick={() => {
        setSelectedDay('18');
        setSelectedMonth('02');
        setSelectedYear('1993');
      }}
    >
      Fill birthday
    </button>
  ),
}));
vi.mock('../../src/components/Schedule', () => ({
  default: ({ customOnSubmit }: any) => <button onClick={() => customOnSubmit(SLOT)}>Pick time</button>,
}));

import RequestBooking, { REQUEST_BOOKING_PATH } from '../../src/pages/RequestBooking';

const mockFetch = vi.fn();
const reply = (body: object, ok = true): object => ({ ok, json: async () => body });

const renderPage = (): void => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/request/req-1012']}>
        <Routes>
          <Route path={REQUEST_BOOKING_PATH} element={<RequestBooking />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
};

describe('RequestBooking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', mockFetch);
    createSlot.mockResolvedValue({ id: 'held-1' });
    mockFetch.mockResolvedValueOnce(reply({ organizationName: 'Horns & Hooves' }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const enterBirthday = async (): Promise<void> => {
    await userEvent.click(await screen.findByText('Fill birthday'));
    await userEvent.click(screen.getByRole('button', { name: /continue/i }));
  };

  test('books with only a birthday, a simulated login, a location and a time', async () => {
    mockFetch
      .mockResolvedValueOnce(
        reply({
          organizationName: 'Horns & Hooves',
          firstName: 'Tess',
          phoneLastDigits: '0131',
          serviceCategory: 'occupational-medicine',
          reason: 'Physical (Pre-Employment)',
        })
      )
      .mockResolvedValueOnce(reply({ appointmentId: 'appt-1' }));
    renderPage();
    await enterBirthday();
    await userEvent.click(await screen.findByRole('button', { name: 'Text me a code' }));
    await userEvent.type(screen.getByRole('textbox'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    await userEvent.click(await screen.findByText('Pick time'));

    await screen.findByText('Your visit is booked');
    expect(screen.getByText(/Thursday, December 17 at 10:00/)).toBeDefined();
    expect(createSlot.mock.calls[0][0]).toMatchObject({
      walkin: false,
      status: 'busy-tentative',
      serviceCategoryCode: 'occupational-medicine',
    });
    const [url, init] = mockFetch.mock.calls[2];
    expect(url).toMatch(/req-1012\/book$/);
    expect(JSON.parse(init.body)).toEqual({ dateOfBirth: '1993-02-18', slotId: 'held-1' });
  });

  test('stays on the birthday when it does not match', async () => {
    mockFetch.mockResolvedValueOnce(reply({ message: 'That birthday does not match.' }, false));
    renderPage();
    await enterBirthday();
    await waitFor(() => expect(screen.getByText('That birthday does not match.')).toBeDefined());
    expect(screen.queryByText('Text me a code')).toBeNull();
  });
});

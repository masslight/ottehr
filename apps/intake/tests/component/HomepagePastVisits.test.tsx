import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CONFIG_INJECTION_KEYS } from 'utils/lib/config-helpers/helpers';
import { afterEach, describe, expect, test, vi } from 'vitest';
import Homepage from '../../src/pages/Homepage';

const injectBookingConfig = (overrides: { hidePastVisits: boolean }): void => {
  (window as unknown as Record<string, unknown>)[CONFIG_INJECTION_KEYS.BOOKING] = overrides;
};

vi.mock('@auth0/auth0-react', () => ({
  useAuth0: () => ({
    isAuthenticated: false,
    isLoading: false,
    user: undefined,
    logout: vi.fn(),
    loginWithRedirect: vi.fn(),
  }),
}));

vi.mock('../../src/telemed/utils/getOystehrAPI', () => ({
  useOystehrAPIClient: () => null,
}));

vi.mock('../../src/telemed/utils/zustandDevtools', () => ({
  zustandDevtools: vi.fn(),
}));

vi.mock('../../src/telemed/features/appointments/hooks/useAppointmentsData', async (importOriginal) => {
  const actual = await importOriginal<object>();
  return {
    ...actual,
    useAppointmentsData: () => ({ isAppointmentsFetching: false, refetchAppointments: vi.fn(), appointments: [] }),
  };
});

vi.mock('../../src/telemed/features/appointments/appointment.queries', async (importOriginal) => {
  const actual = await importOriginal<object>();
  return { ...actual, useGetAppointments: () => ({ refetch: vi.fn() }) };
});

const renderHomepage = (): void => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/home']}>
        <Homepage />
      </MemoryRouter>
    </QueryClientProvider>
  );
};

describe('Homepage Past Visits option', () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>)[CONFIG_INJECTION_KEYS.BOOKING];
  });

  test('is shown when hidePastVisits is omitted', () => {
    renderHomepage();

    expect(screen.getByRole('button', { name: /Past Visits/i })).toBeTruthy();
    expect(screen.getByText('School/Work Notes and Prescriptions')).toBeTruthy();
  });

  test('is shown when hidePastVisits is false', () => {
    injectBookingConfig({ hidePastVisits: false });
    renderHomepage();

    expect(screen.getByRole('button', { name: /Past Visits/i })).toBeTruthy();
    expect(screen.getByText('School/Work Notes and Prescriptions')).toBeTruthy();
  });

  test('is hidden when hidePastVisits is true', () => {
    injectBookingConfig({ hidePastVisits: true });
    renderHomepage();

    expect(screen.queryByRole('button', { name: /Past Visits/i })).toBeNull();
    expect(screen.queryByText('School/Work Notes and Prescriptions')).toBeNull();
  });
});

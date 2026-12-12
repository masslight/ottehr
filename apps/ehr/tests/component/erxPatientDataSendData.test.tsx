import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real note and vitals queries, against an API whose reads fail or hang, or for vitals, answer.
const api = vi.hoisted(() => ({
  noteFails: false,
  vitalsFail: false,
  vitals: undefined as unknown,
}));
const failOrHang = (fails: boolean): Promise<never> =>
  fails ? Promise.reject(new Error('failed')) : new Promise<never>(() => undefined);

vi.mock('react-router-dom', () => ({ useParams: () => ({ id: 'appointment-1' }) }));
vi.mock('src/hooks/useEvolveUser', () => ({ default: () => ({ id: 'user-1' }) }));
vi.mock('../../src/features/visits/shared/hooks/useOystehrAPIClient', () => ({
  useOystehrAPIClient: () => ({
    getVisitNote: () => failOrHang(api.noteFails),
    getChartSection: () => failOrHang(api.noteFails),
  }),
}));
vi.mock('src/hooks/useAppClients', () => ({
  useApiClients: () => ({
    oystehrZambda: {
      zambda: {
        execute: () => (api.vitals ? Promise.resolve({ output: api.vitals }) : failOrHang(api.vitalsFail)),
      },
    },
  }),
}));
vi.mock('../../src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => ({ encounter: { id: 'encounter-1' } }),
}));

import { useErxPatientData } from '../../src/features/visits/in-person/components/erx/erxPatientData';

const wrapper = ({ children }: { children: ReactNode }): JSX.Element => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
);

/** A query client already holding the patient's vitals, as after a visit to the eRx page before a vital was saved. */
const cachedVitals = (): { wrapper: (props: { children: ReactNode }) => JSX.Element } => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['all-patient-vitals-encounter-1'], {
    'vital-weight': [{ value: 20, lastUpdated: '2026-01-01' }],
  });
  return {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  };
};

// With vitals cached, Send waits during the refresh and the refreshed vitals replace the cached ones
describe('eRx send data after a vital is saved', () => {
  beforeEach(() => {
    api.noteFails = false;
    api.vitalsFail = false;
    api.vitals = undefined;
  });

  it('waits while the cached vitals refresh', async () => {
    const { wrapper } = cachedVitals();
    const { result } = renderHook(() => useErxPatientData(), { wrapper });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current.vitals?.weight?.value).toBe(20);
    expect(result.current.loading).toBe(true);
  });

  it('sends the refreshed weight in place of the cached one', async () => {
    api.vitals = { 'vital-weight': [{ value: 25, lastUpdated: '2026-02-01' }] };
    const { wrapper } = cachedVitals();
    const { result } = renderHook(() => useErxPatientData(), { wrapper });
    await waitFor(() => expect(result.current.vitals?.weight?.value).toBe(25));
    expect(result.current.failed).toBeUndefined();
  });

  it('blocks sending when the refresh fails, though older vitals are cached', async () => {
    api.vitalsFail = true;
    const { wrapper } = cachedVitals();
    const { result } = renderHook(() => useErxPatientData().failed, { wrapper });
    await waitFor(() => expect(result.current).toBe("Couldn't load vitals. Reload the page to send."));
  });
});

// A failed load ends the wait and says what couldn't load; the form blocks sending until a reload loads them.
describe('eRx send data after a failed load', () => {
  beforeEach(() => {
    api.noteFails = false;
    api.vitalsFail = false;
    api.vitals = undefined;
  });

  it('a failed load ends the wait', async () => {
    api.noteFails = true;
    api.vitalsFail = true;
    const { result } = renderHook(() => useErxPatientData().loading, { wrapper });
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('still waits while they load', async () => {
    const { result } = renderHook(() => useErxPatientData().loading, { wrapper });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current).toBe(true);
  });

  it('says which couldn’t load', async () => {
    api.noteFails = true;
    api.vitalsFail = true;
    const { result } = renderHook(() => useErxPatientData().failed, { wrapper });
    await waitFor(() => expect(result.current).toBe("Couldn't load allergies and vitals. Reload the page to send."));
  });

  it('says nothing while they load', async () => {
    const { result } = renderHook(() => useErxPatientData().failed, { wrapper });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current).toBeUndefined();
  });
});

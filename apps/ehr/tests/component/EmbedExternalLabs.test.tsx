import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FC, PropsWithChildren } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// vi.mock calls MUST come before component imports (Vitest hoists them)

const appointmentState = vi.hoisted(() => ({
  current: {
    appointment: { id: 'appt-1' } as { id?: string } | undefined,
    encounter: { id: 'enc-1' } as { id?: string },
    isAppointmentLoading: false,
    appointmentError: null as unknown,
  },
}));

const mockLogout = vi.hoisted(() => vi.fn());

vi.mock('@auth0/auth0-react', () => ({
  useAuth0: () => ({ logout: mockLogout }),
}));

vi.mock('src/features/visits/shared/stores/appointment/appointment.store', () => ({
  useAppointmentData: () => appointmentState.current,
}));

// Stands in for the real flow: shows the screen it was given and offers the moves the real screens make.
vi.mock('src/features/visits/in-person/components/progress-note/ExternalLabsInlineFlow', () => ({
  ExternalLabsInlineFlow: ({ view, onViewChange }: any) => (
    <div>
      <div data-testid="inline-view">{view.name === 'details' ? `details:${view.serviceRequestId}` : view.name}</div>
      <button onClick={() => onViewChange({ name: 'create' })}>to create</button>
      <button onClick={() => onViewChange({ name: 'details', serviceRequestId: 'sr-9' })}>to details</button>
      <button onClick={() => onViewChange({ name: 'list' })}>to list</button>
    </div>
  ),
}));

vi.mock('src/features/external-labs/pages/OrderDetails', () => ({
  OrderDetailsPage: () => <div data-testid="dr-result-page" />,
}));

import { EMBED_SIGN_OUT_LABEL } from 'src/components/embed/EmbedFrame';
import { useLabOrderRowNavigation } from 'src/features/external-labs/components/labs-orders/useLabOrderRowNavigation';
import { EMBED_MESSAGES } from 'src/features/external-labs/embed/EmbedLayout';
import { EmbedExternalLabsUrlsProvider } from 'src/features/external-labs/embed/externalLabsUrls';
import { ExternalLabsVisitRoutes } from 'src/features/external-labs/embed/ExternalLabsVisitRoutes';
import { readEmbedSessionEnd, useEndEmbedSession } from 'src/hooks/useEndEmbedSession';
import { ReflexLabDTO } from 'utils/lib/types/data/labs/labs.types';

const LocationProbe: FC = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{pathname + search}</div>;
};

const renderEmbed = (url: string): void => {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/embed/:id/*" element={<ExternalLabsVisitRoutes />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>
  );
};

const location = (): string | null => screen.getByTestId('location').textContent;

describe('embed external labs routes', () => {
  beforeEach(() => {
    appointmentState.current = {
      appointment: { id: 'appt-1' },
      encounter: { id: 'enc-1' },
      isAppointmentLoading: false,
      appointmentError: null,
    };
  });

  it('shows the list for the visit', () => {
    renderEmbed('/embed/appt-1/external-labs');
    expect(screen.getByTestId('inline-view')).toHaveTextContent('list');
  });

  it('opens the screen named in the URL', () => {
    renderEmbed('/embed/appt-1/external-labs/sr-1');
    expect(screen.getByTestId('inline-view')).toHaveTextContent('details:sr-1');
  });

  it('opens create from its URL', () => {
    renderEmbed('/embed/appt-1/external-labs/create');
    expect(screen.getByTestId('inline-view')).toHaveTextContent('create');
  });

  it('moves between screens by URL and keeps the encounterId query', async () => {
    renderEmbed('/embed/appt-1/external-labs?encounterId=enc-2');

    await userEvent.click(screen.getByText('to details'));
    expect(location()).toBe('/embed/appt-1/external-labs/sr-9?encounterId=enc-2');
    expect(screen.getByTestId('inline-view')).toHaveTextContent('details:sr-9');

    await userEvent.click(screen.getByText('to create'));
    expect(location()).toBe('/embed/appt-1/external-labs/create?encounterId=enc-2');

    await userEvent.click(screen.getByText('to list'));
    expect(location()).toBe('/embed/appt-1/external-labs?encounterId=enc-2');
  });

  it('shows the diagnostic report result route', () => {
    renderEmbed('/embed/appt-1/external-labs/report/dr-1');
    expect(screen.getByTestId('dr-result-page')).toBeInTheDocument();
  });

  it('sends the bare embed URL to the list', () => {
    renderEmbed('/embed/appt-1');
    expect(location()).toBe('/embed/appt-1/external-labs');
  });

  it('sends an unknown embed path to the list', () => {
    renderEmbed('/embed/appt-1/something-else');
    expect(location()).toBe('/embed/appt-1/external-labs');
  });

  it('shows a loader, not the screens, while the visit loads', () => {
    appointmentState.current = { ...appointmentState.current, isAppointmentLoading: true };
    renderEmbed('/embed/appt-1/external-labs');
    expect(screen.queryByTestId('inline-view')).not.toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('names a missing appointment', () => {
    appointmentState.current = { ...appointmentState.current, appointment: undefined };
    renderEmbed('/embed/bad-id/external-labs');
    expect(screen.getByText(EMBED_MESSAGES.appointmentNotFound)).toBeInTheDocument();
    expect(screen.queryByTestId('inline-view')).not.toBeInTheDocument();
  });

  it('signs out of the Oystehr session without signing out of a single sign-on provider', async () => {
    sessionStorage.clear();
    mockLogout.mockClear();
    renderEmbed('/embed/appt-1/external-labs');

    await userEvent.click(screen.getByRole('button', { name: EMBED_SIGN_OUT_LABEL }));

    expect(mockLogout).toHaveBeenCalledTimes(1);
    expect(mockLogout.mock.calls[0][0].logoutParams.federated).toBe(false);
    // So the app shows the signed-out message when the logout returns, not a new sign-in.
    expect(readEmbedSessionEnd()).toBe('signedOut');
  });

  it('names a missing encounter', () => {
    appointmentState.current = { ...appointmentState.current, encounter: {} };
    renderEmbed('/embed/appt-1/external-labs');
    expect(screen.getByText(EMBED_MESSAGES.encounterNotFound)).toBeInTheDocument();
  });
});

describe('lab row navigation', () => {
  const drResult = {
    appointmentId: 'appt-1',
    resultsDetails: [{ diagnosticReportId: 'dr-1' }],
  } as unknown as ReflexLabDTO;

  const renderNavigation = (
    wrapper: FC<PropsWithChildren>
  ): { open: () => void; location: () => string | undefined } => {
    let currentPath: string | undefined;
    const Probe: FC = () => {
      currentPath = useLocation().pathname;
      return null;
    };
    const { result } = renderHook(() => useLabOrderRowNavigation(), {
      wrapper: ({ children }) => (
        <MemoryRouter initialEntries={['/start']}>
          {wrapper({ children })}
          <Probe />
        </MemoryRouter>
      ),
    });
    return { open: () => result.current.openDrDrivenResult(drResult), location: () => currentPath };
  };

  it('opens diagnostic report results under /embed/ on embed routes', () => {
    const { open, location } = renderNavigation(({ children }) => (
      <EmbedExternalLabsUrlsProvider>{children}</EmbedExternalLabsUrlsProvider>
    ));
    act(() => open());
    expect(location()).toBe('/embed/appt-1/external-labs/report/dr-1');
  });

  it('keeps the chart URL everywhere else', () => {
    const { open, location } = renderNavigation(({ children }) => <>{children}</>);
    act(() => open());
    expect(location()).toBe('/in-person/appt-1/external-lab-orders/report/dr-1/order-details');
  });
});

describe('ending an embed session', () => {
  it('on idle, does a full logout and records why, for the closing message', () => {
    sessionStorage.clear();
    mockLogout.mockClear();
    const { result } = renderHook(() => useEndEmbedSession());

    act(() => result.current('idle'));

    expect(mockLogout).toHaveBeenCalledTimes(1);
    // A full logout redirects through Oystehr; openUrl: false would only clear this page's token.
    expect(mockLogout.mock.calls[0][0].openUrl).toBeUndefined();
    expect(mockLogout.mock.calls[0][0].logoutParams.federated).toBe(false);
    expect(readEmbedSessionEnd()).toBe('idle');
  });
});

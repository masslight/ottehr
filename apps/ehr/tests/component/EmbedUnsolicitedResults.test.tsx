import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FC } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// vi.mock calls MUST come before component imports (Vitest hoists them)

const mocks = vi.hoisted(() => ({
  tasksQueryOptions: undefined as { ignoreInboxFlag?: boolean } | undefined,
  updateLabOrderResources: vi.fn(),
}));

vi.mock('@auth0/auth0-react', () => ({
  useAuth0: () => ({ logout: vi.fn() }),
}));

vi.mock('src/hooks/useAppClients', () => ({
  useApiClients: () => ({ oystehrZambda: {} }),
}));

vi.mock('src/api/api', () => ({
  updateLabOrderResources: mocks.updateLabOrderResources,
}));

vi.mock('src/features/visits/shared/stores/appointment/appointment.queries', () => ({
  useGetUnsolicitedResultsTasks: (_input: unknown, options?: { ignoreInboxFlag?: boolean }) => {
    mocks.tasksQueryOptions = options;
    return {
      isLoading: false,
      data: {
        unsolicitedResultsTasks: [
          {
            diagnosticReportId: 'dr-1',
            actionText: 'Match',
            // As get-unsolicited-results-resources returns it, with no /embed prefix.
            actionUrl: '/unsolicited-results/dr-1/match',
            taskRowDescription: 'Strep culture from Quest',
            resultsReceivedDateTime: '2026-12-01T10:00:00Z',
          },
        ],
      },
    };
  },
  useGetUnsolicitedResultsDetail: () => ({
    isLoading: false,
    data: { unsolicitedLabDTO: { patientId: 'pat-1' } },
  }),
}));

// The match screen has its own data and search; these tests only cover how embed routes reach and leave it.
vi.mock('src/features/external-labs/pages/UnsolicitedResultsMatch', () => ({
  UnsolicitedResultsMatch: () => <div data-testid="match-page" />,
}));

vi.mock('src/features/external-labs/components/details/DetailsWithResults', () => ({
  DetailsWithResults: ({ markTaskAsReviewed, onBack }: any) => (
    <div>
      <button onClick={() => markTaskAsReviewed({ taskId: 'task-1', diagnosticReportId: 'dr-1' })}>
        mark reviewed
      </button>
      <button onClick={onBack}>back</button>
    </div>
  ),
}));

vi.mock('src/features/external-labs/embed/ExternalLabsVisitRoutes', () => ({
  ExternalLabsVisitRoutes: () => <div data-testid="visit-labs" />,
}));

vi.mock('src/features/common/DetailPageContainer', () => ({
  default: ({ children }: any) => <div>{children}</div>,
}));

import EmbedRouting, { EMBED_LINK_NOT_VALID } from 'src/features/embed/EmbedRouting';

const LocationProbe: FC = () => {
  const { pathname } = useLocation();
  return <div data-testid="location">{pathname}</div>;
};

const renderEmbed = (url: string): void => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/embed/*" element={<EmbedRouting />} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  );
};

const location = (): string | null => screen.getByTestId('location').textContent;

describe('embed unsolicited results', () => {
  beforeEach(() => {
    mocks.tasksQueryOptions = undefined;
    mocks.updateLabOrderResources.mockReset();
  });

  it('is not mistaken for a visit id', () => {
    renderEmbed('/embed/unsolicited-results');
    expect(screen.queryByTestId('visit-labs')).not.toBeInTheDocument();
  });

  it('still sends other first segments to the visit lab routes', () => {
    renderEmbed('/embed/appt-1/external-labs');
    expect(screen.getByTestId('visit-labs')).toBeInTheDocument();
  });

  it('says a bare /embed link is not valid', () => {
    renderEmbed('/embed');
    expect(screen.getByText(EMBED_LINK_NOT_VALID)).toBeInTheDocument();
  });

  it('shows the inbox without depending on the full Ottehr inbox flag', () => {
    renderEmbed('/embed/unsolicited-results');
    expect(screen.getByText('Strep culture from Quest')).toBeInTheDocument();
    expect(mocks.tasksQueryOptions?.ignoreInboxFlag).toBe(true);
  });

  it('opens a task under /embed/', async () => {
    renderEmbed('/embed/unsolicited-results');
    await userEvent.click(screen.getByRole('button', { name: 'Match' }));
    expect(location()).toBe('/embed/unsolicited-results/dr-1/match');
    expect(screen.getByTestId('match-page')).toBeInTheDocument();
  });

  it('returns to the inbox after a result is reviewed', async () => {
    renderEmbed('/embed/unsolicited-results/dr-1/review');
    await userEvent.click(screen.getByText('mark reviewed'));
    await waitFor(() => expect(location()).toBe('/embed/unsolicited-results'));
    expect(mocks.updateLabOrderResources).toHaveBeenCalledTimes(1);
  });

  it('goes back to the inbox from a review opened directly', async () => {
    renderEmbed('/embed/unsolicited-results/dr-1/review');
    await userEvent.click(screen.getByText('back'));
    expect(location()).toBe('/embed/unsolicited-results');
  });

  it('sends an unknown path to the inbox', () => {
    renderEmbed('/embed/unsolicited-results/something-else');
    expect(location()).toBe('/embed/unsolicited-results');
  });
});

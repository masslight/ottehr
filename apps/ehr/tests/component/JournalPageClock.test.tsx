import { render, screen } from '@testing-library/react';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JournalPage } from '../../src/features/journal/pages/JournalPage';

const ME = '11111111-1111-4111-8111-111111111111';
const T0 = new Date('2026-12-18T15:00:00.000Z');

// One object for every reload: React Query hands back the same data when a reload returns the same journal.
// Not typed as the journal's response: `items`, `recent` and `notTied` join it with the "Notes to sign" ticket.
const journal = {
  kind: 'provider',
  comingUp: [
    {
      patient: { patientId: 'pat-ava', name: 'Ava Chen', phones: [] },
      visits: [],
      visit: {
        appointmentId: 'appt-1',
        encounterId: 'enc-1',
        start: '2026-12-18T14:30:00.000Z',
        isTelemed: false,
        isFollowUp: false,
        status: 'ready for provider',
      },
      waitingSince: '2026-12-18T14:58:00.000Z',
      items: [],
    },
  ],
  today: [],
  todayDone: [],
  seenTodayCount: 0,
  recent: [],
  past: [],
  notTied: [],
};

const state = vi.hoisted(() => ({ dataUpdatedAt: 0 }));

vi.mock('../../src/features/journal/hooks/useProviderJournal', () => ({
  useProviderJournal: () => ({ data: journal, isLoading: false, dataUpdatedAt: state.dataUpdatedAt, refetch: vi.fn() }),
}));
vi.mock('../../src/features/journal/hooks/useJournalOwners', () => ({
  useJournalOwners: () => ({
    owners: [{ practitionerId: ME, name: 'Ana Rivera' }],
    myPractitionerId: ME,
    isLoading: false,
    isError: false,
  }),
}));
vi.mock('src/api/api', () => ({}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {}, oystehr: {} }) }));
vi.mock('../../src/hooks/useLocationSupportPhones', () => ({
  useSupportPhonesMap: () => ({ phonesByLocationName: {} }),
}));
vi.mock('src/features/visits/shared/hooks/useOystehrAPIClient', () => ({ useOystehrAPIClient: () => undefined }));
vi.mock('src/hooks/useEvolveUser', () => ({
  default: () => ({ userName: 'Ana Rivera', profile: `Practitioner/${ME}` }),
}));
vi.mock('../../src/layout/PageContainer', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../../src/features/chat/ChatModal', () => ({ default: () => null }));

const page = (): JSX.Element => (
  <MemoryRouter>
    <JournalPage />
  </MemoryRouter>
);

describe('the journal clock', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    state.dataUpdatedAt = T0.getTime();
  });
  afterEach(() => vi.useRealTimers());

  it('moves on with every reload, even one that returns the same journal', () => {
    const { rerender } = render(page());
    expect(screen.getByText('2m')).toBeInTheDocument();

    const later = new Date(T0.getTime() + 20 * 60 * 1000);
    vi.setSystemTime(later);
    state.dataUpdatedAt = later.getTime();
    rerender(page());
    expect(screen.getByText('22m')).toBeInTheDocument();
  });
});

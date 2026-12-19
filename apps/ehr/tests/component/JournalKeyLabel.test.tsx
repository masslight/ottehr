import { render, screen } from '@testing-library/react';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { GetProviderJournalResponse, JournalKind } from 'utils/lib/types/api/provider-journal.types';
import { describe, expect, it, vi } from 'vitest';
import { JournalPage } from '../../src/features/journal/pages/JournalPage';

const empty = { comingUp: [], today: [], todayDone: [], seenTodayCount: 0, recent: [], past: [], notTied: [] };
// One object per kind: a new object on every render would keep re-running the page's effects.
const JOURNALS: Record<JournalKind, GetProviderJournalResponse> = {
  provider: { kind: 'provider', ...empty },
  clinician: { kind: 'clinician', ...empty },
};
let kind: JournalKind = 'provider';

vi.mock('../../src/features/journal/hooks/useProviderJournal', () => ({
  useProviderJournal: () => ({ data: JOURNALS[kind], isLoading: false, isError: false, refetch: vi.fn() }),
}));
vi.mock('../../src/features/journal/hooks/useJournalOwners', () => ({
  useJournalOwners: () => ({ owners: [], myPractitionerId: 'me', iAmProvider: false, isLoading: false }),
}));
vi.mock('src/api/api', () => ({}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {}, oystehr: {} }) }));
vi.mock('../../src/hooks/useLocationSupportPhones', () => ({
  useSupportPhonesMap: () => ({ phonesByLocationName: {} }),
}));
vi.mock('../../src/layout/PageContainer', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

describe('JournalPage key', () => {
  it.each([
    ['provider', 'With provider'],
    ['clinician', 'In intake'],
  ] as const)("names the purple dot as a %s's rows do", (journalKind, label) => {
    kind = journalKind;
    render(
      <MemoryRouter>
        <JournalPage />
      </MemoryRouter>
    );
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});

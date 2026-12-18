import { render, screen } from '@testing-library/react';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { JournalPage } from '../../src/features/journal/pages/JournalPage';

const visit = {
  appointmentId: 'appt-1',
  encounterId: 'enc-1',
  start: '2026-11-21T14:00:00Z',
  isTelemed: false,
  isFollowUp: false,
  status: 'ready for provider',
};
// Not typed as the journal's response: `items` joins it with the "Notes to sign" ticket, whose rows need it.
const journal = {
  kind: 'provider',
  comingUp: [
    {
      patient: { patientId: 'pat-ava', name: 'Ava Chen', phones: [] },
      visit,
      visits: [visit],
      items: ['2026-11-20T14:00:00Z', '2026-11-13T14:00:00Z'].map((since, index) => ({
        id: `note:${index}`,
        kind: 'unsigned-note',
        label: 'Review & Sign',
        when: 'seen',
        since,
      })),
      waitingSince: '2026-11-21T14:48:00Z',
    },
  ],
  today: [],
  todayDone: [],
  seenTodayCount: 0,
  recent: [],
  past: [],
  notTied: [],
};

vi.mock('../../src/features/journal/hooks/useProviderJournal', () => ({
  useProviderJournal: () => ({ data: journal, isLoading: false, isError: false, refetch: vi.fn() }),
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

describe('the separators between a row’s to-dos', () => {
  it('each stay on the line of the to-do before them: they are part of it, not a piece that wraps on its own', () => {
    render(
      <MemoryRouter>
        <JournalPage />
      </MemoryRouter>
    );
    const row = screen.getByText('Ava Chen').closest<HTMLElement>('[role="button"]')!;
    const pieces = Array.from(row.querySelector('.journal-todo')!.children, (piece) => piece.textContent ?? '');
    expect(pieces).toHaveLength(3);
    expect(pieces[0]).toMatch(/^Waiting .*\|$/);
    expect(pieces[1]).toMatch(/^Review & Sign, seen .* ago\|$/);
    expect(pieces[2]).toMatch(/^Review & Sign, seen .* ago$/);
  });
});

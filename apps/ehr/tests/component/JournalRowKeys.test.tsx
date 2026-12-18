import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
  comingUp: [{ patient: { patientId: 'pat-ava', name: 'Ava Chen', phones: [] }, visit, visits: [visit], items: [] }],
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

describe('journal row keys', () => {
  const renderRow = (): HTMLElement => {
    render(
      <MemoryRouter>
        <JournalPage />
      </MemoryRouter>
    );
    return screen.getByText('Ava Chen').closest<HTMLElement>('[role="button"]')!;
  };

  it('Enter on an icon in the row opens it and leaves the row as it was', async () => {
    const row = renderRow();
    const details = within(row).getByRole('link', { name: 'Visit Details' });
    // jsdom doesn't follow links.
    const opened = vi.fn((e: Event) => e.preventDefault());
    details.addEventListener('click', opened);
    await act(async () => details.focus());
    await userEvent.keyboard('{Enter}');
    expect(opened).toHaveBeenCalledTimes(1);
    expect(row).toHaveAttribute('aria-pressed', 'false');
  });

  it('Enter and Space on the row itself pick it and let it go', async () => {
    const row = renderRow();
    await act(async () => row.focus());
    await userEvent.keyboard('{Enter}');
    expect(row).toHaveAttribute('aria-pressed', 'true');
    await userEvent.keyboard(' ');
    expect(row).toHaveAttribute('aria-pressed', 'false');
  });

  it('an icon that gets focus without the keyboard opens no hover popup, as when coming back from the tab it opened', async () => {
    const row = renderRow();
    const record = within(row).getByRole('link', { name: 'Patient Record' });
    // jsdom takes every focus for keyboard focus; a browser doesn't when it hands focus back to the clicked link.
    const matches = vi.spyOn(record, 'matches').mockReturnValue(false);
    await act(async () => record.focus());
    expect(screen.queryByRole('tooltip')).toBeNull();

    matches.mockRestore();
    await act(async () => record.blur());
    await act(async () => record.focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Patient Record');
  });
});

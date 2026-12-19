import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { GetProviderJournalResponse, JournalVisit } from 'utils/lib/types/api/provider-journal.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JournalPage } from '../../src/features/journal/pages/JournalPage';

const me = vi.hoisted(() => ({ iAmProvider: true }));
const BEN = '11111111-1111-4111-8111-111111111111';
const ANA = '22222222-2222-4222-8222-222222222222';

const visit = (id: string, attenderId: string): JournalVisit => ({
  appointmentId: `appt-${id}`,
  encounterId: `enc-${id}`,
  start: new Date(Date.now() - 3 * 864e5).toISOString(),
  isTelemed: false,
  isFollowUp: false,
  status: 'completed',
  hasProgressNote: true,
  attenderId,
});

const row = (id: string, name: string, attenderId: string): GetProviderJournalResponse['recent'][number] => {
  const v = visit(id, attenderId);
  return {
    patient: { patientId: `pat-${id}`, name, phones: [] },
    visits: [v],
    items: [
      {
        id: `t-${id}`,
        kind: 'task',
        label: 'Call about results',
        when: 'created',
        since: new Date(Date.now() - 864e5).toISOString(),
        encounterId: v.encounterId,
      },
    ],
  };
};

const journal: GetProviderJournalResponse = {
  kind: 'provider',
  comingUp: [],
  today: [],
  todayDone: [],
  seenTodayCount: 0,
  // Ben is the "Pr:" of the first visit and Ana only its "In:"; Ana is the "Pr:" of the second.
  recent: [row('ben', 'Xavier Benvisit', BEN), row('ana', 'Yara Anavisit', ANA)],
  past: [],
  notTied: [],
};

vi.mock('../../src/features/journal/hooks/useProviderJournal', () => ({
  useProviderJournal: () => ({ data: journal, isLoading: false, isError: false, refetch: vi.fn() }),
}));
// Ben, a provider unless a test says otherwise, has Ana's journal open.
vi.mock('../../src/features/journal/hooks/useJournalOwners', () => ({
  useJournalOwners: () => ({
    owners: [{ practitionerId: ANA, name: 'Ana Rivera' }],
    myPractitionerId: BEN,
    iAmProvider: me.iAmProvider,
    isLoading: false,
  }),
}));
vi.mock('src/api/api', () => ({}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: {}, oystehr: {} }) }));
vi.mock('../../src/hooks/useLocationSupportPhones', () => ({
  useSupportPhonesMap: () => ({ phonesByLocationName: {} }),
}));
vi.mock('../../src/layout/PageContainer', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const openMenu = async (patientName: string): Promise<HTMLElement> => {
  await userEvent.click(screen.getAllByText(patientName)[0]);
  await userEvent.click(screen.getByRole('button', { name: 'Progress Note options' }));
  return screen.getByRole('menuitem', { name: 'Assign Chart to Me and open note' });
};

describe('JournalPage Assign Chart to Me', () => {
  beforeEach(() => {
    me.iAmProvider = true;
  });

  it('disables it on a visit the signed-in provider already holds, with a hover saying why', async () => {
    render(
      <MemoryRouter>
        <JournalPage />
      </MemoryRouter>
    );
    const item = await openMenu('Xavier Benvisit');
    expect(item).toHaveAttribute('aria-disabled', 'true');
    await userEvent.hover(item.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('You are already the provider for this chart.');
  });

  it("enables it on a colleague's visit", async () => {
    render(
      <MemoryRouter>
        <JournalPage />
      </MemoryRouter>
    );
    expect(await openMenu('Yara Anavisit')).not.toHaveAttribute('aria-disabled');
  });

  it("disables it for someone who can't be a provider, with a hover saying why", async () => {
    me.iAmProvider = false;
    render(
      <MemoryRouter>
        <JournalPage />
      </MemoryRouter>
    );
    const item = await openMenu('Yara Anavisit');
    expect(item).toHaveAttribute('aria-disabled', 'true');
    await userEvent.hover(item.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Only a provider can take over a visit');
  });
});

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { GetProviderJournalResponse, JournalItem } from 'utils/lib/types/api/provider-journal.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JournalPage } from '../../src/features/journal/pages/JournalPage';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const callTask = (id: string, label: string, assigneeId?: string, assignedTo?: string): JournalItem => ({
  id,
  taskId: id,
  kind: 'task',
  label,
  when: 'assigned',
  since: new Date().toISOString(),
  patientId: 'pat-ida',
  isCallTask: true,
  assigneeId,
  assignedTo,
});

const journal: GetProviderJournalResponse = {
  kind: 'provider',
  comingUp: [],
  today: [],
  todayDone: [],
  seenTodayCount: 0,
  recent: [],
  past: [],
  notTied: [
    {
      patient: { patientId: 'pat-ida', name: 'Ida Notied', phones: [] },
      visits: [],
      items: [
        callTask('t-mine', 'Call about culture results', ME),
        callTask('t-other', 'Call about x-ray', OTHER, 'Joe Lin'),
        callTask('t-none', 'Call about refill'),
        {
          id: 't-general',
          taskId: 't-general',
          kind: 'task',
          label: 'Review outside records',
          when: 'assigned',
          since: new Date().toISOString(),
          patientId: 'pat-ida',
          assigneeId: ME,
        },
        {
          id: 't-text',
          taskId: 't-text',
          kind: 'text-message',
          label: 'Reply to text',
          title: 'Text message from Ida Notied',
          when: 'received',
          since: new Date().toISOString(),
          patientId: 'pat-ida',
          assigneeId: ME,
        },
      ],
    },
  ],
};

const mocks = vi.hoisted(() => ({ complete: vi.fn(), refetch: vi.fn(), snackbar: vi.fn() }));

vi.mock('../../src/features/journal/hooks/useProviderJournal', () => ({
  useProviderJournal: () => ({ data: journal, isLoading: false, isError: false, refetch: mocks.refetch }),
}));
vi.mock('../../src/features/journal/hooks/useJournalOwners', () => ({
  useJournalOwners: () => ({
    owners: [{ practitionerId: ME, name: 'Ana Rivera' }],
    myPractitionerId: ME,
    isLoading: false,
  }),
}));
vi.mock('src/api/api', () => ({ completeJournalTask: mocks.complete }));
vi.mock('notistack', async (importOriginal) => ({
  ...(await importOriginal<typeof import('notistack')>()),
  enqueueSnackbar: mocks.snackbar,
}));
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

/** The side column's Complete for this task, named after it since a row can hold several. */
const completeIn = (label: string): HTMLButtonElement | null =>
  screen.queryByRole<HTMLButtonElement>('button', { name: `Complete '${label}'` });

const openRow = async (): Promise<void> => {
  render(
    <MemoryRouter>
      <JournalPage />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByText('Ida Notied'));
};

describe('Complete on each task in the side column', () => {
  beforeEach(() => {
    mocks.complete.mockReset().mockResolvedValue({});
    mocks.refetch.mockReset().mockResolvedValue({});
    mocks.snackbar.mockReset();
  });

  it('gives each call and text task its own Complete: mine and unassigned ones work, someone else’s is disabled', async () => {
    await openRow();
    expect(completeIn('Call about culture results')?.disabled).toBe(false);
    expect(completeIn('Call about refill')?.disabled).toBe(false);
    expect(completeIn('Text message from Ida Notied')?.disabled).toBe(false);
    expect(completeIn('Call about x-ray')?.disabled).toBe(true);
    expect(completeIn('Review outside records')).toBeNull();
  });

  it("says who holds someone else's task on hover", async () => {
    await openRow();
    await userEvent.hover(completeIn('Call about x-ray')!.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Assigned to Joe Lin');
  });

  it('completes only the task whose button was clicked, then reloads the journal', async () => {
    await openRow();
    await userEvent.click(completeIn('Call about refill')!);
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalled());
    expect(mocks.complete).toHaveBeenCalledTimes(1);
    expect(mocks.complete).toHaveBeenCalledWith({}, { taskId: 't-none' });
  });

  it("names the task when it can't be completed", async () => {
    mocks.complete.mockRejectedValue(new Error('stale'));
    await openRow();
    await userEvent.click(completeIn('Call about culture results')!);
    await waitFor(() =>
      expect(mocks.snackbar).toHaveBeenCalledWith("Couldn't complete 'Call about culture results'. Please try again.", {
        variant: 'error',
      })
    );
    expect(mocks.refetch).toHaveBeenCalled();
  });

  it('leaves completing out of the Free Form Note dialog', async () => {
    await openRow();
    await userEvent.click(screen.getAllByRole('button', { name: 'Add Free Form Note' })[0]);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Free Form Note')).toBeTruthy();
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
  });
});

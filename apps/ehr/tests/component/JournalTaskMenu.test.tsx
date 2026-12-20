import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { GetProviderJournalResponse, JournalItem } from 'utils/lib/types/api/provider-journal.types';
import { MANUAL_TASK } from 'utils/lib/types/data/tasks/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JournalPage } from '../../src/features/journal/pages/JournalPage';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const callTask = (id: string, label: string, assigneeId?: string, assignedTo?: string): JournalItem => ({
  id,
  taskId: id,
  kind: 'task',
  category: MANUAL_TASK.category.patientFollowUp,
  label,
  when: 'assigned',
  since: new Date().toISOString(),
  patientId: 'pat-ida',
  isCallTask: true,
  completable: true,
  assigneeId,
  assigneeName: assigneeId === ME ? 'Ana Rivera' : assignedTo,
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
          category: MANUAL_TASK.category.other,
          label: 'Review outside records',
          when: 'assigned',
          since: new Date().toISOString(),
          patientId: 'pat-ida',
          assigneeId: ME,
          assigneeName: 'Ana Rivera',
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
          completable: true,
        },
      ],
    },
  ],
};

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  refetch: vi.fn(),
  snackbar: vi.fn(),
  assign: vi.fn(),
  unassign: vi.fn(),
}));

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
vi.mock('src/features/visits/in-person/hooks/useTasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('src/features/visits/in-person/hooks/useTasks')>()),
  useAssignTask: () => ({ mutateAsync: mocks.assign }),
  useUnassignTask: () => ({ mutateAsync: mocks.unassign }),
}));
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

const openRow = async (): Promise<void> => {
  render(
    <MemoryRouter>
      <JournalPage />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByText('Ida Notied'));
};

/** Clicks the to-do in the side column (the row shows it too) and returns its menu. */
const openMenu = async (label: string): Promise<HTMLElement> => {
  const names = screen.getAllByRole('button', { name: label });
  await userEvent.click(names[names.length - 1]);
  return screen.findByRole('menu');
};
const item = (menu: HTMLElement, name: string): HTMLElement => within(menu).getByRole('menuitem', { name });
const items = (menu: HTMLElement): string[] =>
  within(menu)
    .getAllByRole('menuitem')
    .map((el) => el.textContent ?? '');

describe('The task menu a to-do opens', () => {
  beforeEach(() => {
    mocks.complete.mockReset().mockResolvedValue({});
    mocks.refetch.mockReset().mockResolvedValue({});
    mocks.assign.mockReset().mockResolvedValue(undefined);
    mocks.unassign.mockReset().mockResolvedValue(undefined);
    mocks.snackbar.mockReset();
  });

  it("offers my task's Go to task, notes, Complete and the Tasks page's assign items, naming who holds it", async () => {
    await openRow();
    const menu = await openMenu('Call about culture results');
    expect(menu).toHaveTextContent('Assigned to Ana Rivera');
    expect(items(menu)).toEqual(['Go to task', 'Task notes', 'Complete', 'Unassign', 'Assign to someone else']);
    // The Tasks page's Go to task: the visit, or the Patient Record when the task has no visit.
    expect(item(menu, 'Go to task')).toHaveAttribute('href', '/patient/pat-ida');
    expect(item(menu, 'Complete')).not.toHaveAttribute('aria-disabled');
  });

  it('lets me complete an unassigned task, and offers Assign me', async () => {
    await openRow();
    const menu = await openMenu('Call about refill');
    expect(menu).toHaveTextContent('Unassigned');
    expect(items(menu)).toEqual(['Go to task', 'Task notes', 'Complete', 'Assign me', 'Assign to someone else']);
    expect(item(menu, 'Complete')).not.toHaveAttribute('aria-disabled');
  });

  it("disables Complete on someone else's task and says who holds it on hover", async () => {
    await openRow();
    const menu = await openMenu('Call about x-ray');
    expect(item(menu, 'Complete')).toHaveAttribute('aria-disabled', 'true');
    await userEvent.hover(item(menu, 'Complete').parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Assigned to Joe Lin');
  });

  it('leaves Complete out for a task the Tasks page cannot complete', async () => {
    await openRow();
    const menu = await openMenu('Review outside records');
    expect(within(menu).queryByRole('menuitem', { name: 'Complete' })).toBeNull();
  });

  it("starts a text task's menu with Text and the Tasks page's Patient Record", async () => {
    await openRow();
    const menu = await openMenu('Reply to text');
    expect(items(menu).slice(0, 3)).toEqual(['Text', 'Patient Record', 'Task notes']);
    expect(item(menu, 'Patient Record')).toHaveAttribute('href', '/patient/pat-ida');
  });

  it('completes the task, then reloads the journal', async () => {
    await openRow();
    await userEvent.click(item(await openMenu('Call about refill'), 'Complete'));
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalled());
    expect(mocks.complete).toHaveBeenCalledTimes(1);
    expect(mocks.complete).toHaveBeenCalledWith({}, { taskId: 't-none' });
  });

  it("names the task when it can't be completed", async () => {
    mocks.complete.mockRejectedValue(new Error('stale'));
    await openRow();
    await userEvent.click(item(await openMenu('Call about culture results'), 'Complete'));
    await waitFor(() =>
      expect(mocks.snackbar).toHaveBeenCalledWith("Couldn't complete 'Call about culture results'. Please try again.", {
        variant: 'error',
      })
    );
    expect(mocks.refetch).toHaveBeenCalled();
  });

  it('assigns me as the Tasks page does, then reloads the journal', async () => {
    await openRow();
    await userEvent.click(item(await openMenu('Call about refill'), 'Assign me'));
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalled());
    expect(mocks.assign).toHaveBeenCalledWith({ taskId: 't-none', assignee: { id: ME, name: 'Ana Rivera' } });
  });

  it('unassigns as the Tasks page does', async () => {
    await openRow();
    await userEvent.click(item(await openMenu('Call about culture results'), 'Unassign'));
    await waitFor(() => expect(mocks.unassign).toHaveBeenCalledWith({ taskId: 't-mine' }));
  });

  it('leaves completing out of the Free Form Note dialog', async () => {
    await openRow();
    await userEvent.click(screen.getAllByRole('button', { name: 'Add Free Form Note' })[0]);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Free Form Note')).toBeTruthy();
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
  });
});

import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DateTime } from 'luxon';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { BillingOutreachTask } from 'utils/lib/types/data/billing/billing.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dateDayTestId } from '../../src/components/DateInput';
import { OutreachTracker } from '../../src/components/OutreachTracker';

const mocks = vi.hoisted(() => ({ list: vi.fn(), retry: vi.fn(), client: {} }));
vi.mock('../../src/api/api', () => ({
  listOutreachTasks: mocks.list,
  retryOutreachTask: mocks.retry,
  cancelOutreachTask: vi.fn(),
}));
vi.mock('../../src/hooks/useAppClients', () => ({ useApiClients: () => ({ oystehrZambda: mocks.client }) }));
vi.mock('notistack', () => ({ enqueueSnackbar: vi.fn() }));

// Render cells without relying on grid layout in jsdom.
vi.mock('@mui/x-data-grid-pro', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@mui/x-data-grid-pro')>()),
  DataGridPro: ({
    rows,
    columns,
  }: {
    rows: BillingOutreachTask[];
    columns: {
      field: string;
      renderCell?: (params: { row: BillingOutreachTask; value: ReactNode }) => ReactNode;
      valueGetter?: (value: undefined, row: BillingOutreachTask) => ReactNode;
    }[];
  }) => (
    <div>
      {rows.map((row) => (
        <div key={row.id} data-testid={`row-${row.id}`}>
          {columns.map((column) => {
            const value = column.valueGetter?.(undefined, row);
            return <span key={column.field}>{column.renderCell?.({ row, value }) ?? value}</span>;
          })}
        </div>
      ))}
    </div>
  ),
}));

const task = (overrides: Partial<BillingOutreachTask>): BillingOutreachTask => ({
  id: 'task-1',
  status: 'failed',
  actionType: 'charge-card',
  triggerEvent: 'invoice-due',
  actionId: 'action-1',
  patientId: 'billing-pat-1',
  patientName: 'Sam Patient',
  focusReference: 'Invoice/inv-1',
  dueDateTime: '2026-11-05T15:00:00.000Z',
  authoredOn: '2026-11-05T15:00:00.000Z',
  description: '',
  invoice: {
    id: 'inv-1',
    status: 'issued',
    issueDate: '2026-11-01T15:00:00.000Z',
    dueDate: '2026-11-05',
    amount: 125,
    claimId: 'claim-1',
  },
  ...overrides,
});

const ALL_STATUSES = 'draft,requested,in-progress,completed,on-hold,failed,cancelled';

describe('Outreach Tracker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('filters by several statuses, action, trigger, due date and created date', async () => {
    mocks.list.mockResolvedValue({ tasks: [], totalCount: 0, pageSize: 25, offset: 0 });
    const user = userEvent.setup();
    render(<OutreachTracker />, { wrapper: MemoryRouter });
    const lastRequest = (): unknown => mocks.list.mock.lastCall?.[1];
    const choose = async (filter: string, option: string): Promise<void> => {
      await user.click(screen.getByRole('combobox', { name: filter }));
      await user.click(await screen.findByRole('option', { name: option }));
    };
    const day = DateTime.now().startOf('month');
    const pickDay = async (filter: string): Promise<void> => {
      await user.click(screen.getByRole('textbox', { name: filter }));
      await user.click(await screen.findByTestId(dateDayTestId(day.toISODate())));
      await user.click(screen.getByTestId(dateDayTestId(day.toISODate())));
    };

    await waitFor(() => expect(lastRequest()).toEqual({ status: ALL_STATUSES, offset: 0, pageSize: 25 }));
    await choose('Status', 'Pending');
    expect(screen.getByRole('button', { name: 'Pending' })).toHaveStyle({ backgroundColor: 'rgb(238, 238, 238)' });
    await user.click(screen.getByRole('option', { name: 'Failed' }));
    await choose('Action', 'Charge Credit Card on File');
    expect(screen.getByRole('button', { name: 'Charge Credit Card on File' })).toHaveClass('MuiChip-colorWarning');
    await choose('Trigger', 'Invoice Due Date');
    await pickDay('Due Date');
    await pickDay('Created Date');

    const bounds = { from: day.toISO(), to: day.endOf('day').toISO() };
    await waitFor(() =>
      expect(lastRequest()).toEqual({
        status: 'draft,failed',
        actionType: 'charge-card',
        triggerEvent: 'invoice-due',
        dueDateFrom: bounds.from,
        dueDateTo: bounds.to,
        createdFrom: bounds.from,
        createdTo: bounds.to,
        offset: 0,
        pageSize: 25,
      })
    );

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(lastRequest()).toEqual({ status: ALL_STATUSES, offset: 0, pageSize: 25 }));
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
  });

  it('retries a failed task and loads the list again', async () => {
    mocks.list.mockResolvedValue({
      tasks: [
        task({ errorMessage: 'Card declined' }),
        task({ id: 'task-2', status: 'draft', actionType: 'send-notification', mediums: 'sms,email' }),
        task({ id: 'task-3', status: 'completed', notificationResults: [{ medium: 'sms', success: false }] }),
      ],
      totalCount: 3,
      pageSize: 25,
      offset: 0,
    });
    mocks.retry.mockResolvedValue({});
    const user = userEvent.setup();
    render(<OutreachTracker />, { wrapper: MemoryRouter });

    const failed = within(await screen.findByTestId('row-task-1'));
    expect(failed.getByText('Card declined')).toBeVisible();
    expect(failed.getByRole('link', { name: '$125.00' })).toHaveAttribute('href', '/claims/claim-1');
    const pending = within(screen.getByTestId('row-task-2'));
    expect(pending.getByText('Send Notification (SMS, Email)').parentElement).toHaveClass('MuiChip-colorSuccess');
    expect(failed.getByText('Charge Credit Card on File').parentElement).toHaveClass('MuiChip-colorWarning');
    expect(failed.getByText('Failed').parentElement).toHaveStyle({
      backgroundColor: 'rgb(183, 28, 28)',
      color: 'rgb(255, 255, 255)',
    });
    expect(pending.getByText('Pending').parentElement).toHaveStyle({ backgroundColor: 'rgb(238, 238, 238)' });
    expect(pending.getByRole('button', { name: 'Cancel' })).toBeVisible();
    expect(within(screen.getByTestId('row-task-3')).getByText('sms: not sent')).toBeVisible();
    await user.click(failed.getByRole('button', { name: 'Retry' }));

    expect(mocks.retry).toHaveBeenCalledWith(mocks.client, { taskId: 'task-1' });
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  });

  it('warns on overdue tasks and shows what happened on status hover', async () => {
    const past = DateTime.now().minus({ days: 2 }).toISO();
    const future = DateTime.now().plus({ days: 2 }).toISO();
    mocks.list.mockResolvedValue({
      tasks: [
        task({
          dueDateTime: past,
          completedDateTime: '2026-11-05T15:04:00.000Z',
          errorMessage: 'Card declined',
          chargeResult: { success: false, amountCents: 12500, transactionId: 'pi_123', error: 'Card declined' },
          retryInfo: { attemptCount: 2, maxAttempts: 3 },
          notificationResults: [{ medium: 'sms', success: false, error: 'No phone number' }],
        }),
        task({ id: 'task-2', status: 'draft', dueDateTime: past }),
        task({ id: 'task-3', status: 'draft', dueDateTime: future }),
        task({ id: 'task-4', status: 'completed', dueDateTime: past }),
        task({ id: 'task-5', status: 'cancelled', dueDateTime: past }),
      ],
      totalCount: 5,
      pageSize: 25,
      offset: 0,
    });
    const user = userEvent.setup();
    render(<OutreachTracker />, { wrapper: MemoryRouter });

    const failed = within(await screen.findByTestId('row-task-1'));
    expect(failed.getByText('Overdue')).toBeVisible();
    expect(within(screen.getByTestId('row-task-2')).getByText('Overdue')).toBeVisible();
    for (const id of ['task-3', 'task-4', 'task-5']) {
      expect(within(screen.getByTestId(`row-${id}`)).queryByText('Overdue')).not.toBeInTheDocument();
    }

    await user.hover(failed.getByText('Failed'));
    const details = within(await screen.findByRole('tooltip'));
    expect(details.getByRole('button', { name: 'Copy Task ID' })).toHaveTextContent('Task ID: task-1');
    expect(details.getByText('Error')).toBeVisible();
    expect(details.getByText('Charge Failed')).toBeVisible();
    expect(details.getByText('Amount: $125.00')).toBeVisible();
    expect(details.getByRole('button', { name: 'Copy Transaction ID' })).toHaveTextContent('pi_123');
    expect(details.getByText('Attempts: 2 / 3')).toBeVisible();
    expect(details.getByText('Remaining: 1')).toBeVisible();
    expect(details.getByText('No phone number')).toBeVisible();
    expect(
      details.getByText(`Failed: ${DateTime.fromISO('2026-11-05T15:04:00.000Z').toLocaleString(DateTime.DATETIME_MED)}`)
    ).toBeVisible();
  });

  it('keeps the status details open when focus leaves a copy button in them', async () => {
    mocks.list.mockResolvedValue({ tasks: [task({})], totalCount: 1, pageSize: 25, offset: 0 });
    const user = userEvent.setup();
    render(<OutreachTracker />, { wrapper: MemoryRouter });

    await user.hover(await screen.findByText('Failed'));
    const copy = within(await screen.findByRole('tooltip')).getByRole('button', { name: 'Copy Task ID' });
    await user.click(copy);
    await screen.findByRole('button', { name: 'Copied Task ID' });
    vi.useFakeTimers();
    try {
      act(() => copy.blur());
      // One step for the close delay, one for the exit transition that removes the details.
      act(() => void vi.advanceTimersByTime(1000));
      act(() => void vi.advanceTimersByTime(1000));
      expect(screen.getByRole('tooltip')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

import { fireEvent, render, screen } from '@testing-library/react';
import { DateTime } from 'luxon';
import { JournalItem } from 'utils/lib/types/api/provider-journal.types';
import { TaskAlertCode, TaskAlertDisplay } from 'utils/lib/types/data/tasks/types';
import { describe, expect, it } from 'vitest';
import { JournalItemLink } from '../../src/features/journal/components/JournalItemLink';

const NOW = DateTime.fromISO('2026-11-07T15:00:00.000Z');
const lab = (alert?: TaskAlertCode): JournalItem => ({
  id: 'task-1',
  taskId: 'task-1',
  kind: 'external-lab',
  label: 'Review Potassium',
  when: 'resulted',
  since: '2026-11-07T13:00:00.000Z',
  appointmentId: 'appt-1',
  orderId: 'sr-1',
  alert,
});

describe('JournalItemLink', () => {
  it('shows the Tasks page alert icon on an abnormal result', () => {
    render(<JournalItemLink item={lab(TaskAlertCode.abnormalLabResult)} now={NOW} onOpenChat={() => {}} />);
    expect(screen.getByLabelText(TaskAlertDisplay[TaskAlertCode.abnormalLabResult])).toBeInTheDocument();
    expect(screen.getByTestId('WarningAmberOutlinedIcon')).toBeInTheDocument();
  });

  it('shows no alert icon on a normal result', () => {
    render(<JournalItemLink item={lab()} now={NOW} onOpenChat={() => {}} />);
    expect(screen.queryByTestId('WarningAmberOutlinedIcon')).not.toBeInTheDocument();
  });

  it("keeps a result's own age and names who holds it after it", () => {
    render(<JournalItemLink item={{ ...lab(), assignedTo: 'Joe Lin' }} now={NOW} onOpenChat={() => {}} />);
    expect(screen.getByText('resulted 2h ago, assigned to Joe Lin')).toBeInTheDocument();
  });

  it('reads "assigned to … ago" for a task whose age is its assignment', () => {
    const task: JournalItem = { ...lab(), kind: 'task', when: 'assigned', assignedTo: 'Joe Lin' };
    render(<JournalItemLink item={task} now={NOW} onOpenChat={() => {}} />);
    expect(screen.getByText('assigned to Joe Lin 2h ago')).toBeInTheDocument();
  });
});

describe('JournalItemLink general tasks', () => {
  const general: JournalItem = {
    id: 'task-2',
    taskId: 'task-2',
    kind: 'task',
    label: 'Call pharmacy about refill',
    when: 'assigned',
    since: '2026-11-07T13:00:00.000Z',
    appointmentId: 'appt-1',
  };

  it('opens a general task’s Task notes instead of a page', () => {
    const opened: JournalItem[] = [];
    render(<JournalItemLink item={general} now={NOW} onOpenChat={(item) => opened.push(item)} />);
    screen.getByRole('button', { name: 'Call pharmacy about refill' }).click();
    expect(opened).toEqual([general]);
  });

  it('opens Task notes from the keyboard, without selecting the row', () => {
    const opened: JournalItem[] = [];
    const rowKeys: string[] = [];
    render(
      <div onKeyDown={(e) => rowKeys.push(e.key)}>
        <JournalItemLink item={general} now={NOW} onOpenChat={(item) => opened.push(item)} inPanel />
      </div>
    );
    const name = screen.getByRole('button', { name: 'Call pharmacy about refill' });
    expect(name.tagName).toBe('SPAN');
    fireEvent.keyDown(name, { key: 'Enter' });
    fireEvent.keyDown(name, { key: ' ' });
    expect(opened).toEqual([general, general]);
    expect(rowKeys).toEqual([]);
  });

  it('keeps the page link for a task linked to an order', () => {
    render(
      <JournalItemLink
        item={{ ...general, orderId: 'sr-1', category: 'manual-in-house-lab' }}
        now={NOW}
        onOpenChat={() => {}}
      />
    );
    expect(screen.getByRole('link', { name: 'Call pharmacy about refill' })).toBeInTheDocument();
  });
});

describe('JournalItemLink on a row', () => {
  it('lets a long name wrap but keeps the age on one line', () => {
    const long = { ...lab(), label: 'Review 30341-2_Erythrocyte Sedimentation Rate' };
    render(<JournalItemLink item={long} now={NOW} onOpenChat={() => {}} />);
    const name = screen.getByRole('link', { name: long.label });
    expect(getComputedStyle(name).whiteSpace).not.toBe('nowrap');
    expect(getComputedStyle(name.parentElement!).whiteSpace).not.toBe('nowrap');
    expect(getComputedStyle(screen.getByText(/resulted 2h ago/)).whiteSpace).toBe('nowrap');
  });
});

describe('JournalItemLink referral tasks', () => {
  const referral: JournalItem = {
    id: 'task-3',
    taskId: 'task-3',
    kind: 'task',
    label: 'Referral: Cardiology, Heart Center',
    when: 'created',
    since: '2026-11-03T13:00:00.000Z',
    appointmentId: 'appt-1',
    category: 'referral',
    orderId: 'ref-1',
  };

  it('opens the referral on the visit’s Plan and shows the Tasks page’s "Overdue" chip once past due', () => {
    render(<JournalItemLink item={{ ...referral, overdue: true }} now={NOW} onOpenChat={() => {}} />);
    expect(screen.getByRole('link', { name: 'Referral: Cardiology, Heart Center' })).toHaveAttribute(
      'href',
      '/in-person/appt-1/plan?referralId=ref-1'
    );
    expect(screen.getByText('OVERDUE')).toBeInTheDocument();
  });

  it('shows no "Overdue" before the due date', () => {
    render(<JournalItemLink item={referral} now={NOW} onOpenChat={() => {}} />);
    expect(screen.queryByText('OVERDUE')).not.toBeInTheDocument();
  });
});

describe('JournalItemLink radiology results', () => {
  it('reads "Review X-ray of chest, 1 view, read 1d 3h ago" and opens the order', () => {
    // The item get-provider-journal builds from the radiology review task (taskToJournalItem).
    const radiology: JournalItem = {
      id: 'rad',
      taskId: 'rad',
      kind: 'radiology',
      label: 'Review X-ray of chest, 1 view',
      when: 'read',
      since: '2026-11-06T12:00:00.000Z',
      appointmentId: 'appt-1',
      orderId: 'rad-sr-1',
      diagnosticReportId: 'rad-dr-1',
    };
    const { container } = render(<JournalItemLink item={radiology} now={NOW} onOpenChat={() => {}} />);
    expect(container.textContent).toBe('Review X-ray of chest, 1 view, read 1d 3h ago');
    expect(screen.getByRole('link', { name: 'Review X-ray of chest, 1 view' })).toHaveAttribute(
      'href',
      '/in-person/appt-1/radiology/rad-sr-1/order-details'
    );
  });
});

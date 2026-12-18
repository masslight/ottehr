import { fireEvent, render, screen } from '@testing-library/react';
import { DateTime } from 'luxon';
import { JournalItem } from 'utils/lib/types/api/provider-journal.types';
import { describe, expect, it } from 'vitest';
import { JournalItemLink } from '../../src/features/journal/components/JournalItemLink';

const NOW = DateTime.fromISO('2026-11-07T15:00:00.000Z');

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

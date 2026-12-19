import { fireEvent, render, screen } from '@testing-library/react';
import { DateTime } from 'luxon';
import { JournalItem } from 'utils/lib/types/api/provider-journal.types';
import { describe, expect, it } from 'vitest';
import { JournalItemLink } from '../../src/features/journal/components/JournalItemLink';

const NOW = DateTime.fromISO('2026-11-07T15:00:00.000Z');

describe('JournalItemLink tasks', () => {
  const general: JournalItem = {
    id: 'task-2',
    taskId: 'task-2',
    kind: 'task',
    label: 'Call pharmacy about refill',
    when: 'assigned',
    since: '2026-11-07T13:00:00.000Z',
    appointmentId: 'appt-1',
  };

  it("opens the task's menu next to the to-do instead of a page", () => {
    const opened: [JournalItem, HTMLElement][] = [];
    render(<JournalItemLink item={general} now={NOW} onOpenTask={(item, anchor) => opened.push([item, anchor])} />);
    const name = screen.getByRole('button', { name: 'Call pharmacy about refill' });
    name.click();
    expect(opened).toEqual([[general, name]]);
  });

  it('opens the menu from the keyboard, without selecting the row', () => {
    const opened: JournalItem[] = [];
    const rowKeys: string[] = [];
    render(
      <div onKeyDown={(e) => rowKeys.push(e.key)}>
        <JournalItemLink item={general} now={NOW} onOpenTask={(item) => opened.push(item)} inPanel />
      </div>
    );
    const name = screen.getByRole('button', { name: 'Call pharmacy about refill' });
    expect(name.tagName).toBe('SPAN');
    fireEvent.keyDown(name, { key: 'Enter' });
    fireEvent.keyDown(name, { key: ' ' });
    expect(opened).toEqual([general, general]);
    expect(rowKeys).toEqual([]);
  });

  it('keeps the page link for Review & Sign, which is not a task', () => {
    const note: JournalItem = {
      ...general,
      id: 'note:enc-1',
      taskId: undefined,
      kind: 'unsigned-note',
      label: 'Review & Sign',
    };
    render(<JournalItemLink item={note} now={NOW} onOpenTask={() => {}} />);
    expect(screen.getByRole('link', { name: 'Review & Sign' })).toBeInTheDocument();
  });
});

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DateTime } from 'luxon';
import { JournalRow as JournalRowData } from 'utils/lib/types/api/provider-journal.types';
import { describe, expect, it } from 'vitest';
import { JournalRow } from '../../src/features/journal/components/JournalRow';
import { JournalActionHandlers } from '../../src/features/journal/helpers/journalActions';
import { rowRef } from '../../src/features/journal/helpers/journalHelpers';

const handlers: JournalActionHandlers = {
  onSelect: () => {},
  onStart: () => {},
  onText: () => {},
};
const data: JournalRowData = {
  patient: { patientId: 'pat-1', name: 'Ava Chen', phones: [] },
  visits: [],
  items: [
    { id: 't1', taskId: 't1', kind: 'task', label: 'Call pharmacy', when: 'assigned', since: '2026-11-21T12:00:00Z' },
  ],
};

const renderRow = (rowHandlers = handlers): void => {
  render(
    <JournalRow
      rowRef={rowRef('np', data)}
      kind="provider"
      now={DateTime.fromISO('2026-11-21T15:00:00Z')}
      selected={false}
      handlers={rowHandlers}
      onSelect={() => {}}
      onOpenTask={() => {}}
    />
  );
};

describe('journal row icon hover popups', () => {
  it('say why a disabled icon is disabled', async () => {
    renderRow();
    // No phone on file, so Text is disabled.
    const text = screen.getByRole('button', { name: 'Text the patient' });
    await userEvent.hover(text.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('No phone number on file');
  });
});

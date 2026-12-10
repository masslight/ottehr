import { render, screen } from '@testing-library/react';
import { DateTime } from 'luxon';
import { VisitStatusLabel } from 'utils/lib/types/api/appointment.types';
import { JournalRow, JournalVisit } from 'utils/lib/types/api/provider-journal.types';
import { describe, expect, it, vi } from 'vitest';
import { JournalSideColumn } from '../../src/features/journal/components/JournalSideColumn';
import { JournalSectionKey, rowRef } from '../../src/features/journal/helpers/journalHelpers';

vi.mock('../../src/features/journal/hooks/useJournalPhoneLabels', () => ({
  useJournalPhoneLabels: () => ({ data: undefined, isLoading: false }),
}));

const now = DateTime.now().set({ hour: 15, minute: 0 });

const visit = (id: string, hour: number, status: VisitStatusLabel): JournalVisit => ({
  appointmentId: `appt-${id}`,
  encounterId: `enc-${id}`,
  start: now.set({ hour }).toISO()!,
  isTelemed: false,
  isFollowUp: false,
  status,
  hasProgressNote: true,
});

const renderSide = (section: JournalSectionKey, visits: JournalVisit[]): void => {
  const row: JournalRow = {
    patient: { patientId: 'pat-ava', name: 'Ava Chen', phones: [] },
    visit: visits[visits.length - 1],
    visits,
    items: [],
  };
  render(
    <JournalSideColumn
      selected={rowRef(section, row)}
      kind="provider"
      now={now}
      actions={[]}
      onOpenChat={() => {}}
      onAddendum={() => {}}
    />
  );
};

describe('JournalSideColumn visits today', () => {
  it('names two visits today on a Today "Nothing to do" row', () => {
    renderSide('tdd', [visit('a', 9, 'completed'), visit('b', 13, 'completed')]);
    expect(screen.getByText('Nothing to do')).toBeInTheDocument();
    expect(screen.getByText('2 visits today')).toBeInTheDocument();
  });

  it.each(['cancelled', 'no show'] as const)('does not count a %s visit', (status) => {
    renderSide('tdd', [visit('a', 9, status), visit('b', 13, 'completed')]);
    expect(screen.queryByText(/visits today/)).toBeNull();
  });
});

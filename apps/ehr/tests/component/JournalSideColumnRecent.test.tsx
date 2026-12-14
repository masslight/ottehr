import { render, screen } from '@testing-library/react';
import { DateTime } from 'luxon';
import { JournalItem, JournalRow, JournalVisit } from 'utils/lib/types/api/provider-journal.types';
import { describe, expect, it, vi } from 'vitest';
import { JournalSideColumn } from '../../src/features/journal/components/JournalSideColumn';
import { rowRef } from '../../src/features/journal/helpers/journalHelpers';

vi.mock('../../src/features/journal/hooks/useJournalPhoneLabels', () => ({
  useJournalPhoneLabels: () => ({ data: undefined, isLoading: false }),
}));

const NOW = DateTime.fromISO('2026-12-12T15:00:00.000Z');
const visit = (id: string, start: string, reasonForVisit: string): JournalVisit => ({
  appointmentId: `appt-${id}`,
  encounterId: `enc-${id}`,
  start,
  isTelemed: false,
  isFollowUp: false,
  status: 'completed',
  hasProgressNote: true,
  reasonForVisit,
});
const note = (id: string, label: string, since: string): JournalItem => ({
  id: `note:enc-${id}`,
  kind: 'unsigned-note',
  label,
  when: 'seen',
  since,
  appointmentId: `appt-${id}`,
  encounterId: `enc-${id}`,
});

const row: JournalRow = {
  patient: { patientId: 'pat-jane', name: 'Jane Doe', phones: [] },
  visits: [
    visit('nov', '2026-11-03T14:30:00.000Z', 'Ear pain'),
    visit('dec', '2026-12-08T10:20:00.000Z', 'Sore throat'),
  ],
  items: [
    note('dec', 'Sign the Dec note', '2026-12-08T10:20:00.000Z'),
    note('nov', 'Sign the Nov note', '2026-11-03T14:30:00.000Z'),
  ],
};

describe('JournalSideColumn Recent row', () => {
  it("shows the visit the row's buttons act on, then every to-do in one list, as on the row", () => {
    render(
      <JournalSideColumn
        selected={rowRef('rc', row)}
        kind="provider"
        now={NOW}
        actions={[]}
        onOpenChat={() => {}}
        onAddendum={() => {}}
      />
    );
    // The oldest to-do's visit, not one heading per visit.
    expect(screen.getByText('Ear pain')).toBeInTheDocument();
    expect(screen.queryByText('Sore throat')).toBeNull();
    expect(screen.getAllByText('+ Addendum')).toHaveLength(1);
    expect(screen.getByText('Sign the Dec note')).toBeInTheDocument();
    expect(screen.getByText('Sign the Nov note')).toBeInTheDocument();
  });
});

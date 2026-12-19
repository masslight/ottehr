import { JournalRow, JournalVisit } from 'utils/lib/types/api/provider-journal.types';
import { describe, expect, it, vi } from 'vitest';
import { buildJournalActions } from '../../src/features/journal/helpers/journalActions';
import { journalItemLink, rowRef, visitHeading } from '../../src/features/journal/helpers/journalHelpers';

const visit = (isTelemed: boolean): JournalVisit => ({
  appointmentId: 'appt-1',
  encounterId: 'enc-1',
  start: '2026-11-20T14:00:00Z',
  isTelemed,
  isFollowUp: false,
  status: 'provider',
  hasProgressNote: false,
});

describe('journal labels use Ottehr names', () => {
  it('names the row actions as develop does (Patient Record, Progress Note, Visit Details, Free Form)', () => {
    const row: JournalRow = {
      patient: { patientId: 'pat-1', name: 'Ida Notied', phones: [] },
      visit: visit(false),
      visits: [],
      items: [],
    };
    const handlers = { onSelect: vi.fn(), onStart: vi.fn(), onText: vi.fn(), onNote: vi.fn(), onAddendum: vi.fn() };
    const actions = buildJournalActions(rowRef('td', row), 'provider', handlers);
    const byKey = (key: string): { label: string; tooltip: string; disabledReason?: string } | undefined =>
      actions.find((a) => a.key === key);
    expect(byKey('record')).toMatchObject({ label: 'Patient Record', tooltip: 'Patient Record' });
    expect(byKey('progress')).toMatchObject({ label: 'Progress Note', tooltip: 'Progress Note' });
    expect(byKey('details')).toMatchObject({ label: 'Visit Details', tooltip: 'Visit Details' });
    expect(byKey('note')).toMatchObject({ label: 'Free Form Note', tooltip: 'Add Free Form Note' });
    expect(byKey('addendum')).toMatchObject({
      tooltip: 'Add Addendum',
      disabledReason: 'No Progress Note yet',
    });
  });

  it('opens an unsigned follow-up note on the follow-up, not on the visit it belongs to', () => {
    const note = {
      id: 'note:enc-fu',
      kind: 'unsigned-note' as const,
      label: 'Review & Sign',
      when: 'visit' as const,
      since: '2026-11-20T14:00:00Z',
      appointmentId: 'appt-1',
      encounterId: 'enc-1',
    };
    expect(journalItemLink(note)).toBe('/in-person/appt-1/review-and-sign');
    expect(journalItemLink({ ...note, followUpEncounterId: 'enc-fu' })).toBe(
      '/in-person/appt-1/follow-up-note?encounterId=enc-fu'
    );
  });

  it("uses the tracking board's visit-type words (In Person, Virtual)", () => {
    expect(visitHeading(visit(false))).toContain(' · In Person');
    expect(visitHeading(visit(true))).toContain(' · Virtual');
  });
});

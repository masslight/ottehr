import { JournalRow, JournalVisit } from 'utils/lib/types/api/provider-journal.types';
import { describe, expect, it, vi } from 'vitest';
import { buildJournalActions, JournalAction } from '../../src/features/journal/helpers/journalActions';
import { JournalSectionKey, rowRef } from '../../src/features/journal/helpers/journalHelpers';

const visit = (id: string, overrides: Partial<JournalVisit> = {}): JournalVisit => ({
  appointmentId: `appt-${id}`,
  encounterId: `enc-${id}`,
  start: '2026-11-20T14:00:00Z',
  isTelemed: false,
  isFollowUp: false,
  status: 'provider',
  hasProgressNote: true,
  ...overrides,
});
const handlers = { onSelect: vi.fn(), onStart: vi.fn(), onText: vi.fn(), onNote: vi.fn(), onAddendum: vi.fn() };
const actions = (
  section: JournalSectionKey,
  row: JournalRow,
  kind: 'provider' | 'clinician' = 'provider'
): JournalAction[] => buildJournalActions(rowRef(section, row), kind, handlers);
const byKey = (list: JournalAction[], key: string): JournalAction | undefined => list.find((a) => a.key === key);
const patient = { patientId: 'pat-cal', name: 'Cal Room', phones: [] };

describe('Assign Chart to Me and open note', () => {
  const withTakeOver = { ...handlers, onMakeMeProvider: vi.fn(), iAmProvider: true };
  const progress = (status: JournalVisit['status'], kind: 'provider' | 'clinician' = 'provider'): JournalAction => {
    const v = visit('v', { status });
    return byKey(
      buildJournalActions(rowRef('td', { patient, visit: v, visits: [v], items: [] }), kind, withTakeOver),
      'progress'
    )!;
  };

  it("offers it on a colleague's open visit and passes the visit, without changing what the button opens", () => {
    // In every status, signed ones included, as "Assign Current Chart to Me" in the command palette.
    for (const status of ['ready for provider', 'provider', 'discharged', 'completed', 'cancelled'] as const) {
      const action = progress(status);
      expect(action.href).toBe('/in-person/appt-v/review-and-sign');
      expect(action.menu?.map((m) => m.label)).toEqual(['Assign Chart to Me and open note']);
      expect(action.menu?.[0].disabledReason).toBeUndefined();
    }
    progress('provider').menu?.[0].onClick();
    expect(withTakeOver.onMakeMeProvider).toHaveBeenCalledWith(expect.objectContaining({ encounterId: 'enc-v' }));
  });

  it('disables it on a visit the signed-in provider already holds, saying why', () => {
    const mine = visit('v', { status: 'provider', attenderId: 'prac-me' });
    const ref = rowRef('td', { patient, visit: mine, visits: [mine], items: [] });
    const own = { ...withTakeOver, myPractitionerId: 'prac-me' };
    expect(byKey(buildJournalActions(ref, 'provider', own), 'progress')?.menu?.[0].disabledReason).toBe(
      'You are already the provider for this chart.'
    );
    const other = { ...withTakeOver, myPractitionerId: 'prac-other' };
    expect(byKey(buildJournalActions(ref, 'provider', other), 'progress')?.menu?.[0].disabledReason).toBeUndefined();
  });

  it("disables it for someone who can't be a provider, saying why", () => {
    const v = visit('v');
    const ref = rowRef('td', { patient, visit: v, visits: [v], items: [] });
    const notProvider = { ...withTakeOver, iAmProvider: false };
    expect(byKey(buildJournalActions(ref, 'provider', notProvider), 'progress')?.menu?.[0].disabledReason).toBe(
      'Only a provider can take over a visit'
    );
  });

  it('does not offer it on a clinician journal or without the handler', () => {
    expect(progress('provider', 'clinician').menu).toBeUndefined();
    const v = visit('v');
    expect(byKey(actions('td', { patient, visit: v, visits: [v], items: [] }), 'progress')?.menu).toBeUndefined();
  });
});

describe('journal row actions and the row visits', () => {
  it("gives a clinician's virtual Ready row Start Intake, as the tracking board does; the provider's opens the chart", () => {
    const ready = visit('tm', { status: 'ready', isTelemed: true, hasProgressNote: false });
    const clinician = actions('cu', { patient, visit: ready, visits: [ready], items: [] }, 'clinician');
    expect(byKey(clinician, 'start')?.label).toBe('Start Intake');
    expect(byKey(clinician, 'join')).toBeUndefined();
    const rfp = { ...ready, status: 'ready for provider' as const };
    const provider = actions('cu', { patient, visit: rfp, visits: [rfp], items: [] });
    // The tracking board's label for a virtual visit ready for the provider; it opens the chart, no status change.
    expect(byKey(provider, 'join')?.label).toBe('Start Provider');
    expect(byKey(provider, 'join')?.tooltip).toBe('Start Provider (opens the chart in a new tab)');
    expect(byKey(provider, 'start')).toBeUndefined();
  });
  it('follows the row\'s role when a provider is also the visit\'s "In:" (decision 11-22)', () => {
    // Ready for intake on their Coming Up: Start Intake, like a clinician's.
    const ready = visit('k', { status: 'ready', hasProgressNote: false });
    const intake = actions('cu', { patient, visit: ready, visits: [ready], items: [], role: 'clinician' });
    expect(byKey(intake, 'start')?.label).toBe('Start Intake');
    // Ready for provider after their own intake sits in Today, with Start Provider.
    const rfp = visit('k', { status: 'ready for provider' });
    const todayRow: JournalRow = {
      patient,
      visit: rfp,
      visits: [rfp],
      items: [],
      role: 'provider',
      waitingSince: '2026-11-20T14:10:00Z',
    };
    expect(byKey(actions('td', todayRow), 'start')?.label).toBe('Start Provider');
    // Other Today rows still have no start action.
    expect(byKey(actions('td', { ...todayRow, waitingSince: undefined }), 'start')).toBeUndefined();
  });
});

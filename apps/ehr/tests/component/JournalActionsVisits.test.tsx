import { JournalItem, JournalRow, JournalVisit } from 'utils/lib/types/api/provider-journal.types';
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
const todo = (encounterId: string): JournalItem => ({
  id: `task-${encounterId}`,
  kind: 'task',
  label: 'Call about culture results',
  when: 'created',
  since: '2026-11-17T14:00:00Z',
  encounterId,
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

describe('eRX', () => {
  it('opens the eRX page of the visit Progress Note opens, in-person and virtual alike (one chart serves both)', () => {
    const older = visit('old', { start: '2026-11-17T14:00:00Z', status: 'completed' });
    const today = visit('today');
    const rx = byKey(actions('td', { patient, visit: today, visits: [today, older], items: [todo('enc-old')] }), 'rx');
    expect(rx?.href).toBe('/in-person/appt-today/erx');
    expect(rx?.tooltip).toBe('eRX');
    expect(rx?.disabledReason).toBeUndefined();
    const virtual = visit('tm', { isTelemed: true, status: 'completed' });
    const list = actions('rc', { patient, visits: [virtual], items: [todo('enc-tm')] });
    expect(byKey(list, 'rx')?.href).toBe('/in-person/appt-tm/erx');
    expect(byKey(list, 'progress')?.href).toBe('/in-person/appt-tm/review-and-sign');
  });

  it('is left off a row with no visit (Not Tied to a Recent Visit)', () => {
    expect(byKey(actions('np', { patient, visits: [], items: [todo('enc-x')] }), 'rx')).toBeUndefined();
  });
});

describe('journal row actions and the row visits', () => {
  it("opens today's visit from a Today row's Progress Note and Visit Details, not an older to-do's visit", () => {
    const older = visit('old', { start: '2026-11-17T14:00:00Z', status: 'completed' });
    const today = visit('today');
    const row: JournalRow = { patient, visit: today, visits: [today, older], items: [todo('enc-old')] };
    const list = actions('td', row);
    expect(byKey(list, 'progress')?.href).toBe('/in-person/appt-today/review-and-sign');
    expect(byKey(list, 'details')?.href).toBe('/visit/appt-today');
    expect(byKey(list, 'followup')?.href).toContain('encounter=enc-today');
  });

  it('opens Progress Note before intake, as the tracking board does; Addendum waits for intake', () => {
    const ready = visit('ready', { status: 'ready', hasProgressNote: false });
    const list = actions('cu', { patient, visit: ready, visits: [ready], items: [] }, 'clinician');
    expect(byKey(list, 'progress')?.disabledReason).toBeUndefined();
    expect(byKey(list, 'progress')?.href).toBe('/in-person/appt-ready/review-and-sign');
    expect(byKey(list, 'addendum')?.disabledReason).toBe('No Progress Note yet');
    const seen = visit('seen');
    expect(byKey(actions('td', { patient, visit: seen, visits: [seen], items: [] }), 'progress')?.disabledReason).toBe(
      undefined
    );
  });

  it("enables Addendum on a completed visit of the row when its only to-do is on another provider's visit", () => {
    const completed = visit('jay', { start: '2026-11-08T14:00:00Z', status: 'completed' });
    // The text is linked to a visit that isn't on this journal.
    const row: JournalRow = { patient, visits: [completed], items: [todo('enc-elsewhere')] };
    const addendum = byKey(actions('rc', row), 'addendum');
    expect(addendum?.disabledReason).toBeUndefined();
    addendum?.onClick?.();
    expect(handlers.onAddendum).toHaveBeenCalledWith(row, completed);
  });

  it("skips a to-do's upcoming booking and uses the row's started visit for the chart links", () => {
    const booking = visit('next', { start: '2026-11-27T14:00:00Z', status: 'pending', hasProgressNote: false });
    const today = visit('today', { status: 'discharged' });
    handlers.onAddendum.mockClear();
    const todayRow: JournalRow = { patient, visit: today, visits: [booking, today], items: [todo('enc-next')] };
    byKey(actions('td', todayRow), 'addendum')?.onClick?.();
    expect(handlers.onAddendum).toHaveBeenCalledWith(todayRow, today);

    const last = visit('last', { start: '2026-11-06T14:00:00Z', status: 'completed' });
    handlers.onAddendum.mockClear();
    const recentRow: JournalRow = { patient, visits: [booking, last], items: [todo('enc-next')] };
    const recent = actions('rc', recentRow);
    expect(byKey(recent, 'progress')?.href).toBe('/in-person/appt-last/review-and-sign');
    expect(byKey(recent, 'details')?.href).toBe('/visit/appt-last');
    expect(byKey(recent, 'followup')?.href).toContain('encounter=enc-last');
    const addendum = byKey(recent, 'addendum');
    expect(addendum?.disabledReason).toBeUndefined();
    addendum?.onClick?.();
    expect(handlers.onAddendum).toHaveBeenCalledWith(recentRow, last);
  });

  it('adds the addendum to the visit Progress Note opens when to-dos are on several visits', () => {
    const older = visit('older', { start: '2026-11-03T14:00:00Z', status: 'completed' });
    const newer = visit('newer', { start: '2026-11-08T14:00:00Z', status: 'completed' });
    const today = visit('today', { status: 'discharged' });
    const recentRow: JournalRow = { patient, visits: [newer, older], items: [todo('enc-newer'), todo('enc-older')] };
    handlers.onAddendum.mockClear();
    byKey(actions('rc', recentRow), 'addendum')?.onClick?.();
    expect(handlers.onAddendum).toHaveBeenCalledWith(recentRow, newer);
    const todayRow: JournalRow = {
      patient,
      visit: today,
      visits: [today, older],
      items: [todo('enc-today'), todo('enc-older')],
    };
    handlers.onAddendum.mockClear();
    byKey(actions('td', todayRow), 'addendum')?.onClick?.();
    expect(handlers.onAddendum).toHaveBeenCalledWith(todayRow, today);
    expect(handlers.onSelect).not.toHaveBeenCalled();
    // Today's visit even when the only to-do is on an earlier one, as the side column's "+ Addendum".
    const onlyOlder: JournalRow = { patient, visit: today, visits: [today, older], items: [todo('enc-older')] };
    handlers.onAddendum.mockClear();
    byKey(actions('td', onlyOlder), 'addendum')?.onClick?.();
    expect(handlers.onAddendum).toHaveBeenCalledWith(onlyOlder, today);
  });

  it('disables Addendum on an uncharted visit whose patient has to-dos on several earlier visits, with a hover saying why', () => {
    const booked = visit('booked', { status: 'arrived', hasProgressNote: false });
    const older = visit('older', { start: '2026-11-03T14:00:00Z', status: 'completed' });
    const newer = visit('newer', { start: '2026-11-08T14:00:00Z', status: 'completed' });
    const row: JournalRow = {
      patient,
      visit: booked,
      visits: [booked, newer, older],
      items: [todo('enc-newer'), todo('enc-older')],
    };
    const addendum = byKey(actions('cu', row), 'addendum');
    expect(addendum?.disabledReason).toBe("This visit hasn't been charted yet");
    expect(addendum?.onClick).toBeUndefined();
  });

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

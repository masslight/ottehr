import { Appointment, Encounter, Patient } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { FHIR_EXTENSION, ROOM_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { buildFollowupEncounterType } from 'utils/lib/fhir/encounter';
import { OTTEHR_MODULE } from 'utils/lib/fhir/moduleIdentification';
import { GetProviderJournalResponse, JournalRow } from 'utils/lib/types/api/provider-journal.types';
import { CREATED_BY_SYSTEM } from 'utils/lib/types/common';
import { describe, expect, it } from 'vitest';
import {
  bookingPhoneOf,
  buildJournal,
  JournalSources,
} from '../../src/ehr/provider-journal/get-provider-journal/helpers';

const ME = 'prac-me';
const OTHER = 'prac-other';
const NOW = DateTime.fromISO('2026-11-07T15:00:00', { zone: 'America/New_York' });
const PARTICIPATION = 'http://terminology.hl7.org/CodeSystem/v3-ParticipationType';
const VISIT_STATUS_URL = FHIR_EXTENSION.EncounterStatusHistory.ottehrVisitStatus.url;

const patient = (id: string, given: string, family: string): Patient => ({
  resourceType: 'Patient',
  id,
  name: [{ given: [given], family }],
});

interface VisitSpec {
  id: string;
  patientId: string;
  start: string;
  /** FHIR appointment status. */
  appointmentStatus: Appointment['status'];
  encounterStatus: Encounter['status'];
  attender?: { id: string; start?: string; end?: string };
  admitter?: { id: string; start?: string; end?: string };
  telemed?: boolean;
  room?: string;
  reason?: string;
  readyForProviderSince?: string;
  readySince?: string;
}

const visit = (spec: VisitSpec): { appointment: Appointment; encounter: Encounter } => {
  const participant: Encounter['participant'] = [];
  if (spec.admitter) {
    participant.push({
      type: [{ coding: [{ system: PARTICIPATION, code: 'ADM' }] }],
      individual: { reference: `Practitioner/${spec.admitter.id}` },
      period: { start: spec.admitter.start, end: spec.admitter.end },
    });
  }
  if (spec.attender) {
    participant.push({
      type: [{ coding: [{ system: PARTICIPATION, code: 'ATND' }] }],
      individual: { reference: `Practitioner/${spec.attender.id}` },
      period: { start: spec.attender.start, end: spec.attender.end },
    });
  }
  const statusHistory: Encounter['statusHistory'] = [];
  if (spec.readyForProviderSince) {
    statusHistory.push({
      status: 'in-progress',
      period: { start: spec.readyForProviderSince },
      extension: [{ url: VISIT_STATUS_URL, valueCode: 'ready for provider' }],
    });
  }
  if (spec.readySince) {
    statusHistory.push({
      status: 'arrived',
      period: { start: spec.readySince },
      extension: [{ url: VISIT_STATUS_URL, valueCode: 'ready' }],
    });
  }
  return {
    appointment: {
      resourceType: 'Appointment',
      id: `appt-${spec.id}`,
      status: spec.appointmentStatus,
      start: spec.start,
      description: spec.reason,
      meta: { tag: [{ code: spec.telemed ? OTTEHR_MODULE.TM : OTTEHR_MODULE.IP }] },
      extension: spec.room ? [{ url: ROOM_EXTENSION_URL, valueString: spec.room }] : undefined,
      participant: [{ actor: { reference: `Patient/${spec.patientId}` }, status: 'accepted' }],
    },
    encounter: {
      resourceType: 'Encounter',
      id: `enc-${spec.id}`,
      status: spec.encounterStatus,
      class: { code: 'AMB' },
      subject: { reference: `Patient/${spec.patientId}` },
      appointment: [{ reference: `Appointment/appt-${spec.id}` }],
      participant,
      statusHistory: statusHistory.length ? statusHistory : undefined,
    },
  };
};

const sources = (overrides: Partial<JournalSources>): JournalSources => ({
  kind: 'provider',
  practitionerId: ME,
  now: NOW,
  encounters: [],
  appointments: [],
  patients: [],
  relatedPersons: [],
  ...overrides,
});

const withVisits = (specs: VisitSpec[], overrides: Partial<JournalSources> = {}): JournalSources => {
  const built = specs.map(visit);
  return sources({
    encounters: built.map((v) => v.encounter),
    appointments: built.map((v) => v.appointment),
    ...overrides,
  });
};

const TODAY_READY = {
  id: 'ready',
  patientId: 'pat-maria',
  start: '2026-11-07T19:30:00.000Z',
  appointmentStatus: 'fulfilled' as const,
  encounterStatus: 'in-progress' as const,
  admitter: { id: OTHER, start: '2026-11-07T19:35:00.000Z', end: '2026-11-07T19:41:00.000Z' },
  attender: { id: ME },
  room: '3',
  reason: 'Injury to head',
  readyForProviderSince: '2026-11-07T19:41:00.000Z',
};

describe('buildJournal: ownership', () => {
  it('shows visits where the provider is the "Pr:" or the "In:", not other providers\' visits', () => {
    const journal = buildJournal(
      withVisits(
        [
          TODAY_READY,
          { ...TODAY_READY, id: 'theirs', patientId: 'pat-x', attender: { id: OTHER } },
          { ...TODAY_READY, id: 'intake-only', patientId: 'pat-y', attender: undefined, admitter: { id: ME } },
        ],
        { patients: [patient('pat-maria', 'Maria', 'Lopez'), patient('pat-x', 'X', 'Y'), patient('pat-y', 'Y', 'Z')] }
      )
    );
    expect(journal.comingUp.map((row) => row.patient?.name)).toEqual(['Maria Lopez']);
    expect(journal.today.map((row) => [row.patient?.name, row.visit?.status, row.role])).toEqual([
      ['Y Z', 'intake', 'clinician'],
    ]);
    expect(journal.recent).toEqual([]);
  });

  it("returns the patient's date of birth, the second identifier the tracking board shows", () => {
    const maria = { ...patient('pat-maria', 'Maria', 'Lopez'), birthDate: '1958-03-14' };
    const journal = buildJournal(withVisits([TODAY_READY], { patients: [maria] }));
    expect(journal.comingUp[0].patient?.birthDate).toBe('1958-03-14');
  });

  it('builds a clinician journal from visits where they are the admitter, Coming Up = Ready', () => {
    const journal = buildJournal(
      withVisits(
        [
          {
            id: 'ready',
            patientId: 'pat-a',
            start: '2026-11-07T19:30:00.000Z',
            appointmentStatus: 'checked-in',
            encounterStatus: 'arrived',
            admitter: { id: ME },
            readySince: '2026-11-07T19:32:00.000Z',
          },
          {
            id: 'intake',
            patientId: 'pat-b',
            start: '2026-11-07T19:00:00.000Z',
            appointmentStatus: 'checked-in',
            encounterStatus: 'in-progress',
            admitter: { id: ME, start: '2026-11-07T19:05:00.000Z' },
          },
          {
            id: 'not-mine',
            patientId: 'pat-c',
            start: '2026-11-07T19:30:00.000Z',
            appointmentStatus: 'checked-in',
            encounterStatus: 'arrived',
            admitter: { id: OTHER },
          },
        ],
        {
          kind: 'clinician',
          patients: [patient('pat-a', 'A', 'A'), patient('pat-b', 'B', 'B'), patient('pat-c', 'C', 'C')],
        }
      )
    );
    expect(journal.kind).toBe('clinician');
    expect(journal.comingUp).toHaveLength(1);
    expect(journal.comingUp[0].patient?.patientId).toBe('pat-a');
    expect(journal.comingUp[0].waitingSince).toBe('2026-11-07T19:32:00.000Z');
    expect(journal.comingUp[0].lookahead).toBeUndefined();
    // In intake with this clinician = in the room with them.
    expect(journal.today.map((row) => [row.patient?.patientId, row.visit?.status])).toEqual([['pat-b', 'intake']]);
  });
});

describe('buildJournal: follow-ups', () => {
  const DISCHARGED = {
    id: 'seen',
    patientId: 'pat-maria',
    start: '2026-11-07T18:30:00.000Z',
    appointmentStatus: 'fulfilled' as const,
    encounterStatus: 'in-progress' as const,
    admitter: { id: OTHER, start: '2026-11-07T18:31:00.000Z', end: '2026-11-07T18:34:00.000Z' },
    attender: { id: ME, start: '2026-11-07T18:35:00.000Z', end: '2026-11-07T18:52:00.000Z' },
  };
  const maria = patient('pat-maria', 'Maria', 'Lopez');

  it('keeps a visit its own after a follow-up annotation is added to it', () => {
    const seen = visit(DISCHARGED);
    // As the Add Follow-up Visit page saves an annotation: part of the visit's encounter, on the visit's appointment.
    const annotation: Encounter = {
      resourceType: 'Encounter',
      id: 'enc-annotation',
      status: 'in-progress',
      class: { code: 'VR' },
      type: buildFollowupEncounterType('annotation'),
      subject: seen.encounter.subject,
      partOf: { reference: `Encounter/${seen.encounter.id}` },
      appointment: seen.encounter.appointment,
      participant: [
        {
          type: [{ coding: [{ system: PARTICIPATION, code: 'ATND' }] }],
          individual: { reference: `Practitioner/${ME}` },
        },
      ],
    };
    const journal = buildJournal(
      sources({ encounters: [seen.encounter, annotation], appointments: [seen.appointment], patients: [maria] })
    );
    expect(journal.comingUp).toEqual([]);
    const rows = [...journal.today, ...journal.todayDone];
    expect(rows).toHaveLength(1);
    expect(rows[0].visit).toMatchObject({ encounterId: 'enc-seen', status: 'discharged' });
    expect(rows[0].visits.map((v) => v.encounterId)).toEqual(['enc-seen']);
  });

  it('shows a scheduled follow-up visit, which has its own appointment, as a visit', () => {
    const followUp = visit({ ...TODAY_READY, id: 'follow-up' });
    followUp.encounter.type = buildFollowupEncounterType('scheduled');
    followUp.encounter.partOf = { reference: 'Encounter/enc-earlier' };
    const journal = buildJournal(
      sources({ encounters: [followUp.encounter], appointments: [followUp.appointment], patients: [maria] })
    );
    expect(journal.comingUp.map((row) => row.visit)).toMatchObject([
      { encounterId: 'enc-follow-up', status: 'ready for provider', isFollowUp: true },
    ]);
  });
});

describe('buildJournal: unsigned follow-up notes', () => {
  const maria = patient('pat-maria', 'Maria', 'Lopez');
  // Signed four days ago.
  const SIGNED: VisitSpec = {
    id: 'signed',
    patientId: 'pat-maria',
    start: '2026-11-03T15:00:00.000Z',
    appointmentStatus: 'fulfilled',
    encounterStatus: 'finished',
    attender: { id: ME, start: '2026-11-03T15:05:00.000Z', end: '2026-11-03T15:20:00.000Z' },
  };
  // As the Add Follow-up Visit page saves it: part of the visit's encounter, on the visit's appointment.
  const followUpNote = (of: { encounter: Encounter }, overrides: Partial<Encounter> = {}): Encounter => ({
    resourceType: 'Encounter',
    id: 'enc-follow-up',
    status: 'in-progress',
    class: { code: 'VR' },
    type: buildFollowupEncounterType('annotation'),
    subject: of.encounter.subject,
    partOf: { reference: `Encounter/${of.encounter.id}` },
    appointment: of.encounter.appointment,
    period: { start: '2026-11-05T16:00:00.000Z' },
    participant: [
      {
        type: [{ coding: [{ system: PARTICIPATION, code: 'ATND' }] }],
        individual: { reference: `Practitioner/${ME}` },
      },
    ],
    ...overrides,
  });
  const build = (
    parent: VisitSpec,
    note: Partial<Encounter> = {},
    overrides: Partial<JournalSources> = {}
  ): GetProviderJournalResponse => {
    const visited = visit(parent);
    return buildJournal(
      sources({
        encounters: [visited.encounter, followUpNote(visited, note)],
        appointments: [visited.appointment],
        patients: [maria],
        ...overrides,
      })
    );
  };
  const rowsOf = (journal: GetProviderJournalResponse): JournalRow[] => [
    ...journal.comingUp,
    ...journal.today,
    ...journal.todayDone,
    ...journal.recent,
    ...journal.past,
  ];

  it('asks the follow-up’s "Pr:" to sign it, on the patient’s row, with a link to the follow-up', () => {
    const journal = build(SIGNED);
    expect(rowsOf(journal)).toHaveLength(1);
    expect(journal.recent[0].visits.map((v) => v.encounterId)).toEqual(['enc-signed']);
    expect(journal.recent[0].items).toEqual([
      {
        id: 'note:enc-follow-up',
        kind: 'unsigned-note',
        label: 'Review & Sign',
        when: 'visit',
        since: '2026-11-05T16:00:00.000Z',
        patientId: 'pat-maria',
        appointmentId: 'appt-signed',
        encounterId: 'enc-signed',
        followUpEncounterId: 'enc-follow-up',
      },
    ]);
  });

  it('puts the follow-up’s visit on this journal however old it is and whoever its "Pr:" is', () => {
    const journal = build({ ...SIGNED, start: '2026-03-03T15:00:00.000Z', attender: { id: OTHER } });
    expect(rowsOf(journal)).toHaveLength(1);
    expect(journal.recent[0].visits.map((v) => v.encounterId)).toEqual(['enc-signed']);
    expect(journal.recent[0].items.map((item) => item.followUpEncounterId)).toEqual(['enc-follow-up']);
    // Someone else’s visit doesn’t count as this provider having seen the patient.
    expect(journal.recent[0].lastSeen).toBeUndefined();
  });

  it('has nothing to sign once the follow-up is signed, for someone else’s follow-up, or for a Free Form note', () => {
    const other = [
      { individual: { reference: `Practitioner/${OTHER}` }, type: followUpNote(visit(SIGNED)).participant![0].type },
    ];
    for (const note of [
      { status: 'finished' as const },
      { participant: other },
      { type: buildFollowupEncounterType('free-form') },
    ]) {
      expect(rowsOf(build(SIGNED, note)).flatMap((row) => row.items)).toEqual([]);
    }
  });

  it('has none on a clinician journal', () => {
    const journal = build({ ...SIGNED, admitter: { id: ME } }, {}, { kind: 'clinician' });
    expect(rowsOf(journal).flatMap((row) => row.items)).toEqual([]);
  });
});

describe('buildJournal: Coming Up', () => {
  it('shows Ready for provider with the room and the time since ready, and intake as a lookahead', () => {
    const journal = buildJournal(
      withVisits(
        [
          TODAY_READY,
          {
            id: 'intake',
            patientId: 'pat-ava',
            start: '2026-11-07T20:00:00.000Z',
            appointmentStatus: 'checked-in',
            encounterStatus: 'in-progress',
            admitter: { id: OTHER, start: '2026-11-07T20:01:00.000Z' },
            attender: { id: ME },
            reason: 'Fever',
          },
        ],
        { patients: [patient('pat-maria', 'Maria', 'Lopez'), patient('pat-ava', 'Ava', 'Chen')] }
      )
    );
    expect(journal.comingUp).toHaveLength(2);
    const [maria, ava] = journal.comingUp;
    expect(maria.patient?.name).toBe('Maria Lopez');
    expect(maria.room).toBe('3');
    expect(maria.waitingSince).toBe('2026-11-07T19:41:00.000Z');
    expect(maria.visit?.status).toBe('ready for provider');
    expect(maria.visit?.reasonForVisit).toBe('Injury to head');
    expect(maria.visit?.hasProgressNote).toBe(true);
    expect(ava.lookahead).toBe(true);
    expect(ava.waitingSince).toBeUndefined();
    expect(ava.visit?.status).toBe('intake');
  });

  it('marks telemed visits', () => {
    const journal = buildJournal(
      withVisits([{ ...TODAY_READY, telemed: true, room: undefined }], {
        patients: [patient('pat-maria', 'Maria', 'Lopez')],
      })
    );
    expect(journal.comingUp[0].visit?.isTelemed).toBe(true);
    expect(journal.comingUp[0].room).toBeUndefined();
  });
});

describe('buildJournal: Today, Recent, Past and unsigned notes', () => {
  const seenToday = (id: string, patientId: string, start = '2026-11-07T16:30:00.000Z'): VisitSpec => ({
    id,
    patientId,
    start,
    appointmentStatus: 'fulfilled',
    encounterStatus: 'finished',
    attender: { id: ME, start, end: '2026-11-07T17:00:00.000Z' },
  });

  it('puts a discharged visit under Today with a "Review & Sign" item and a seen patient with nothing to do under +N more', () => {
    const journal = buildJournal(
      withVisits(
        [
          {
            id: 'discharged',
            patientId: 'pat-james',
            start: '2026-11-07T18:30:00.000Z',
            appointmentStatus: 'fulfilled',
            encounterStatus: 'in-progress',
            attender: { id: ME, start: '2026-11-07T18:35:00.000Z', end: '2026-11-07T18:52:00.000Z' },
          },
          seenToday('done', 'pat-olivia'),
          {
            id: 'with-provider',
            patientId: 'pat-lily',
            start: '2026-11-07T19:00:00.000Z',
            appointmentStatus: 'fulfilled',
            encounterStatus: 'in-progress',
            attender: { id: ME, start: '2026-11-07T19:05:00.000Z' },
          },
        ],
        {
          patients: [
            patient('pat-james', 'James', 'Carter'),
            patient('pat-olivia', 'Olivia', 'Brooks'),
            patient('pat-lily', 'Lily', 'Nguyen'),
          ],
        }
      )
    );
    expect(journal.today.map((row) => row.patient?.name)).toEqual(['Lily Nguyen', 'James Carter']);
    const james = journal.today[1];
    expect(james.items).toEqual([
      expect.objectContaining({
        id: 'note:enc-discharged',
        kind: 'unsigned-note',
        label: 'Review & Sign',
        when: 'discharged',
        since: '2026-11-07T18:52:00.000Z',
        appointmentId: 'appt-discharged',
        encounterId: 'enc-discharged',
      }),
    ]);
    expect(journal.today[0].visit?.status).toBe('provider');
    expect(journal.today[0].items).toEqual([]);
    expect(journal.todayDone.map((row) => row.patient?.name)).toEqual(['Olivia Brooks']);
    expect(journal.seenTodayCount).toBe(3);
  });

  it('asks to sign every earlier visit the Incomplete Encounters report lists, discharged or not', () => {
    const earlier = (id: string, overrides: Partial<VisitSpec>): VisitSpec => ({
      id,
      patientId: `pat-${id}`,
      start: '2026-11-03T15:00:00.000Z',
      appointmentStatus: 'fulfilled',
      encounterStatus: 'in-progress',
      ...overrides,
    });
    const journal = buildJournal(
      withVisits(
        [
          // Never discharged: still "provider" from Nov 3.
          earlier('provider', { attender: { id: ME, start: '2026-11-03T15:05:00.000Z' } }),
          // Still "ready for provider" from months ago (no age limit).
          earlier('rfp', { start: '2026-06-01T15:00:00.000Z', attender: { id: ME } }),
          // Booked and never started: no progress note to sign.
          earlier('pending', { appointmentStatus: 'booked', encounterStatus: 'planned', attender: { id: ME } }),
          // Signed.
          earlier('done', { encounterStatus: 'finished', attender: { id: ME, start: 'x', end: 'y' } }),
          // Today, in the room: not yet.
          earlier('in-room', {
            start: '2026-11-07T18:00:00.000Z',
            attender: { id: ME, start: '2026-11-07T18:05:00.000Z' },
          }),
        ],
        {
          patients: ['provider', 'rfp', 'pending', 'done', 'in-room'].map((id) => patient(`pat-${id}`, id, 'Test')),
        }
      )
    );
    const notes = [...journal.today, ...journal.recent, ...journal.past].flatMap((row) =>
      row.items.filter((item) => item.kind === 'unsigned-note').map((item) => [item.encounterId, item.when, item.since])
    );
    expect(notes).toEqual([
      ['enc-provider', 'seen', '2026-11-03T15:00:00.000Z'],
      // Never with the provider: "visit 5mo ago", not "seen".
      ['enc-rfp', 'visit', '2026-06-01T15:00:00.000Z'],
    ]);
    expect(journal.recent.map((row) => row.patient?.patientId)).toEqual(['pat-provider', 'pat-rfp']);
  });

  it('reads a visit awaiting supervisor approval as completed (seen, nothing to sign)', () => {
    const journal = buildJournal(
      withVisits([seenToday('approval', 'pat-nina')], {
        patients: [patient('pat-nina', 'Nina', 'Park')],
        encounters: [
          {
            ...visit(seenToday('approval', 'pat-nina')).encounter,
            extension: [{ url: 'awaiting-supervisor-approval', valueBoolean: true }],
          },
        ],
      })
    );
    expect(journal.todayDone.map((row) => [row.patient?.name, row.visit?.status, row.items])).toEqual([
      ['Nina Park', 'completed', []],
    ]);
  });

  it('does not create unsigned-note items on a clinician journal', () => {
    const journal = buildJournal(
      withVisits(
        [
          {
            id: 'discharged',
            patientId: 'pat-james',
            start: '2026-11-07T18:30:00.000Z',
            appointmentStatus: 'fulfilled',
            encounterStatus: 'in-progress',
            admitter: { id: ME, start: '2026-11-07T18:31:00.000Z', end: '2026-11-07T18:34:00.000Z' },
            attender: { id: OTHER, start: '2026-11-07T18:35:00.000Z', end: '2026-11-07T18:52:00.000Z' },
          },
        ],
        { kind: 'clinician', patients: [patient('pat-james', 'James', 'Carter')] }
      )
    );
    expect(journal.today).toEqual([]);
    expect(journal.todayDone).toHaveLength(1);
  });
});

describe('bookingPhoneOf', () => {
  const booked = (createdBy: string): Appointment => ({
    resourceType: 'Appointment',
    status: 'fulfilled',
    participant: [{ actor: { reference: 'Patient/pat-ava' }, status: 'accepted' }],
    meta: { tag: [{ system: CREATED_BY_SYSTEM, display: createdBy }] },
  });

  it('reads the phone a portal booking names, walk-in QR too', () => {
    expect(bookingPhoneOf(booked('Patient (410) 555-0123'))).toBe('(410) 555-0123');
    expect(bookingPhoneOf(booked('QR - Patient (410) 555-0124'))).toBe('(410) 555-0124');
  });

  it('gives none for staff and M2M bookings, or no tag', () => {
    expect(bookingPhoneOf(booked('Staff someone@example.com'))).toBeUndefined();
    expect(bookingPhoneOf(booked('M2M Client 1234'))).toBeUndefined();
    expect(bookingPhoneOf(booked('Patient'))).toBeUndefined();
    expect(bookingPhoneOf({ resourceType: 'Appointment', status: 'fulfilled', participant: [] })).toBeUndefined();
  });
});

describe('buildJournal: OTR-3941 review answers', () => {
  const TODAY_TELEMED = {
    id: 'tm',
    patientId: 'pat-maria',
    start: '2026-11-07T19:30:00.000Z',
    appointmentStatus: 'arrived' as const,
    encounterStatus: 'arrived' as const,
    attender: { id: ME },
    telemed: true,
  };

  it('puts a virtual visit waiting in the virtual waiting room on Coming Up as ready (item 49)', () => {
    const journal = buildJournal(withVisits([TODAY_TELEMED], { patients: [patient('pat-maria', 'Maria', 'Lopez')] }));
    expect(journal.comingUp).toHaveLength(1);
    expect(journal.comingUp[0].lookahead).toBeUndefined();
    expect(journal.comingUp[0].visit?.isTelemed).toBe(true);
  });

  it('reads an on-demand virtual visit still booked while the patient waits as the tracking board does (arrived)', () => {
    const journal = buildJournal(
      withVisits([{ ...TODAY_TELEMED, appointmentStatus: 'booked', encounterStatus: 'planned' }], {
        patients: [patient('pat-maria', 'Maria', 'Lopez')],
      })
    );
    expect(journal.comingUp).toHaveLength(1);
    expect(journal.comingUp[0].visit?.status).toBe('arrived');
    expect(journal.comingUp[0].lookahead).toBeUndefined();
    // "Waiting …" counts from the booking, the moment the patient joined the waiting room.
    expect(journal.comingUp[0].waitingSince).toBe(TODAY_TELEMED.start);
  });

  it('leaves an in-person visit that has only arrived off a provider’s Coming Up', () => {
    const journal = buildJournal(
      withVisits([{ ...TODAY_TELEMED, telemed: false }], { patients: [patient('pat-maria', 'Maria', 'Lopez')] })
    );
    expect(journal.comingUp).toEqual([]);
  });

  it('shows a clinician their arrived patient as a look-ahead (item 56)', () => {
    const journal = buildJournal(
      withVisits([{ ...TODAY_TELEMED, telemed: false, attender: undefined, admitter: { id: ME } }], {
        kind: 'clinician',
        patients: [patient('pat-maria', 'Maria', 'Lopez')],
      })
    );
    expect(journal.comingUp).toHaveLength(1);
    expect(journal.comingUp[0].lookahead).toBe(true);
  });
});

describe('buildJournal: a provider who is also the "In:" (decision 11-22)', () => {
  const PATIENTS = { patients: [patient('pat-kelly', 'Kelly', 'Smith')] };
  const kelly = (spec: Partial<VisitSpec>): VisitSpec => ({
    id: 'kelly',
    patientId: 'pat-kelly',
    start: '2026-11-07T19:30:00.000Z',
    appointmentStatus: 'checked-in',
    encounterStatus: 'arrived',
    room: '2',
    ...spec,
  });

  it('lists a Ready patient on Coming Up for intake, whether or not they are also the "Pr:"', () => {
    [{ id: OTHER }, { id: ME }, undefined].forEach((attender) => {
      const journal = buildJournal(
        withVisits([kelly({ admitter: { id: ME }, attender, readySince: '2026-11-07T19:32:00.000Z' })], PATIENTS)
      );
      expect(journal.comingUp).toHaveLength(1);
      expect(journal.comingUp[0]).toMatchObject({
        role: 'clinician',
        waitingSince: '2026-11-07T19:32:00.000Z',
        visit: { status: 'ready' },
      });
      expect(journal.comingUp[0].lookahead).toBeUndefined();
    });
  });

  it('shows an arrived patient as "Arrived, next up" (the clinician look-ahead)', () => {
    const journal = buildJournal(
      withVisits([kelly({ appointmentStatus: 'arrived', admitter: { id: ME }, attender: { id: ME } })], PATIENTS)
    );
    expect(journal.comingUp[0]).toMatchObject({ role: 'clinician', lookahead: true, visit: { status: 'arrived' } });
  });

  it('puts their own intake in Today as "In intake"', () => {
    const journal = buildJournal(
      withVisits(
        [
          kelly({
            encounterStatus: 'in-progress',
            admitter: { id: ME, start: '2026-11-07T19:35:00.000Z' },
            attender: { id: ME },
          }),
        ],
        PATIENTS
      )
    );
    expect(journal.comingUp).toEqual([]);
    expect(journal.today[0]).toMatchObject({ role: 'clinician', visit: { status: 'intake' } });
  });

  it('keeps Ready for provider in Today, with the wait and Start Provider, after their own intake', () => {
    const journal = buildJournal(
      withVisits(
        [
          kelly({
            appointmentStatus: 'fulfilled',
            encounterStatus: 'in-progress',
            admitter: { id: ME, start: '2026-11-07T19:35:00.000Z', end: '2026-11-07T19:41:00.000Z' },
            attender: { id: ME },
            readyForProviderSince: '2026-11-07T19:41:00.000Z',
          }),
        ],
        PATIENTS
      )
    );
    expect(journal.comingUp).toEqual([]);
    expect(journal.today[0]).toMatchObject({
      role: 'provider',
      room: '2',
      waitingSince: '2026-11-07T19:41:00.000Z',
      visit: { status: 'ready for provider' },
    });
  });

  it('keeps Ready for provider on Coming Up when someone else did the intake', () => {
    const journal = buildJournal(withVisits([TODAY_READY], { patients: [patient('pat-maria', 'Maria', 'Lopez')] }));
    expect(journal.comingUp[0]).toMatchObject({ role: 'provider', visit: { status: 'ready for provider' } });
    expect(journal.today).toEqual([]);
  });

  it('follows the in-person steps on a virtual visit when they are also the "Pr:" (r15 question 1)', () => {
    const both = { telemed: true, admitter: { id: ME }, attender: { id: ME } };
    const arrived = buildJournal(withVisits([kelly({ ...both, appointmentStatus: 'arrived' })], PATIENTS));
    expect(arrived.comingUp[0]).toMatchObject({ role: 'clinician', lookahead: true, visit: { status: 'arrived' } });
    expect(arrived.comingUp[0].waitingSince).toBeUndefined();

    const ready = buildJournal(withVisits([kelly({ ...both, readySince: '2026-11-07T19:32:00.000Z' })], PATIENTS));
    expect(ready.comingUp[0]).toMatchObject({ role: 'clinician', visit: { status: 'ready' } });
    expect(ready.comingUp[0].lookahead).toBeUndefined();

    const readyForProvider = buildJournal(
      withVisits(
        [
          kelly({
            ...both,
            appointmentStatus: 'fulfilled',
            encounterStatus: 'in-progress',
            admitter: { id: ME, start: '2026-11-07T19:35:00.000Z', end: '2026-11-07T19:41:00.000Z' },
            readyForProviderSince: '2026-11-07T19:41:00.000Z',
          }),
        ],
        PATIENTS
      )
    );
    expect(readyForProvider.comingUp).toEqual([]);
    expect(readyForProvider.today[0]).toMatchObject({
      role: 'provider',
      waitingSince: '2026-11-07T19:41:00.000Z',
      visit: { status: 'ready for provider', isTelemed: true },
    });
  });

  it('keeps Start Provider on a virtual waiting room visit when they are only the "Pr:"', () => {
    (
      [
        ['arrived', 'arrived'],
        ['checked-in', 'ready'],
      ] as const
    ).forEach(([appointmentStatus, status]) => {
      const journal = buildJournal(
        withVisits([kelly({ telemed: true, appointmentStatus, attender: { id: ME } })], PATIENTS)
      );
      expect(journal.comingUp[0]).toMatchObject({ role: 'provider', visit: { status } });
      expect(journal.comingUp[0].lookahead).toBeUndefined();
    });
  });
});

describe('buildJournal: times with different UTC offsets', () => {
  it('orders Past by the real time, not by the text of the timestamp', () => {
    const seen = {
      appointmentStatus: 'fulfilled' as const,
      encounterStatus: 'finished' as const,
      attender: { id: ME },
    };
    const journal = buildJournal(
      withVisits(
        [
          // 2:39 PM Eastern, written in UTC.
          { ...seen, id: 'utc', patientId: 'pat-utc', start: '2026-11-05T19:39:03Z' },
          // 3:02 PM Eastern, written with its -05:00 offset: later, though its text sorts earlier.
          { ...seen, id: 'offset', patientId: 'pat-offset', start: '2026-11-05T15:02:18-05:00' },
        ],
        { patients: [patient('pat-utc', 'Uma', 'Utc'), patient('pat-offset', 'Otto', 'Offset')] }
      )
    );
    expect(journal.past.map((row) => row.patient?.name)).toEqual(['Otto Offset', 'Uma Utc']);
  });
});

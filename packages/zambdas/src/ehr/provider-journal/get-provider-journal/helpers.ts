import { Appointment, Encounter, Patient, RelatedPerson } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getAppointmentRoom, getReasonForVisitAndAdditionalDetailsFromAppointment } from 'utils/lib/fhir/appointments';
import { PRIVATE_EXTENSION_BASE_URL, SERVICE_CATEGORY_SYSTEM } from 'utils/lib/fhir/constants';
import { getFollowupSubtype, isAnnotationFollowupEncounter } from 'utils/lib/fhir/encounter';
import { getCoding } from 'utils/lib/fhir/helpers';
import { isTelemedAppointment } from 'utils/lib/fhir/moduleIdentification';
import { getFirstName, getFullestAvailableName, getLastName, getSMSNumberForIndividual } from 'utils/lib/fhir/patient';
import { getAdmitterPractitionerId, getAttendingPractitionerId } from 'utils/lib/fhir/practitioners';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { VisitStatusLabel } from 'utils/lib/types/api/appointment.types';
import {
  GetProviderJournalResponse,
  JournalItem,
  JournalKind,
  JournalPatient,
  JournalRow,
  JournalVisit,
} from 'utils/lib/types/api/provider-journal.types';
import { CREATED_BY_SYSTEM } from 'utils/lib/types/common';
import { compareDates } from 'utils/lib/utils/dateUtils';
import { getVisitStatusHistory } from 'utils/lib/utils/visitUtils';
import { getTrackingBoardVisitStatus } from '../../../shared/queueingUtils';

/** Visits older than this fall off the journal, except unfinished ones; owned tasks stay until done. */
export const JOURNAL_WINDOW_DAYS = 90;
export const PAST_WINDOW_DAYS = 7;
/** Past starts this many days back, and the visits fetched in full start there too. */
export const pastWeekStart = (now: DateTime): DateTime => now.minus({ days: PAST_WINDOW_DAYS }).startOf('day');

/** The chart (and so the progress note) exists once intake has started. */
const STATUSES_WITHOUT_PROGRESS_NOTE: VisitStatusLabel[] = [
  'pending',
  'arrived',
  'ready',
  'cancelled',
  'no show',
  'unknown',
];

const JOURNAL_RULES: Record<
  JournalKind,
  {
    /** The row is in Coming Up. */
    ready: VisitStatusLabel;
    /** A virtual visit in the virtual waiting room is ready too, as the bell's waiting room notification says. */
    virtualReady?: VisitStatusLabel[];
    /** Coming Up also looks ahead at their own patients one step earlier ("In intake, next up"). */
    lookahead: VisitStatusLabel;
    /** The patient is in the room with this person. */
    inProgress: VisitStatusLabel;
    /** The patient counts as seen (Today / Past). */
    seen: VisitStatusLabel[];
  }
> = {
  provider: {
    ready: 'ready for provider',
    virtualReady: ['arrived', 'ready'],
    lookahead: 'intake',
    inProgress: 'provider',
    seen: ['provider', 'discharged', 'completed'],
  },
  clinician: {
    ready: 'ready',
    // Only practices that pick "In:" before intake have these; elsewhere the look-ahead stays empty.
    lookahead: 'arrived',
    inProgress: 'intake',
    seen: ['intake', 'ready for provider', 'provider', 'discharged', 'completed'],
  },
};

export interface JournalSources {
  kind: JournalKind;
  practitionerId: string;
  /** "Now" in the browser's timezone; "today" is that calendar day. */
  now: DateTime;
  /** Encounters where the practitioner is a participant, with their appointments. */
  encounters: Encounter[];
  appointments: Appointment[];
  patients: Patient[];
  relatedPersons: RelatedPerson[];
}

interface Visit {
  appointment: Appointment;
  encounter: Encounter;
  patientId: string;
  journal: JournalVisit;
  /** This person is the visit's "Pr:". */
  isAttender: boolean;
  /** This person is the visit's "In:". On a provider journal these visits follow the clinician journal's rules. */
  isAdmitter: boolean;
}

interface PatientBucket {
  patient: JournalPatient;
  visits: Visit[];
  items: JournalItem[];
}

const toJournalVisit = (appointment: Appointment, encounter: Encounter, status: VisitStatusLabel): JournalVisit => {
  const category = appointment.serviceCategory
    ?.flatMap((codeableConcept) => codeableConcept.coding ?? [])
    .find((coding) => coding.system === SERVICE_CATEGORY_SYSTEM);
  return {
    appointmentId: appointment.id!,
    encounterId: encounter.id!,
    start: appointment.start!,
    isTelemed: isTelemedAppointment(appointment),
    isFollowUp: Boolean(encounter.partOf),
    status,
    serviceCategory: category?.display ?? category?.code,
    reasonForVisit: getReasonForVisitAndAdditionalDetailsFromAppointment(appointment).reasonForVisit,
    hasProgressNote: !STATUSES_WITHOUT_PROGRESS_NOTE.includes(status),
    bookingPhone: bookingPhoneOf(appointment),
  };
};

export const toJournalPatient = (patient: Patient, relatedPersons: RelatedPerson[]): JournalPatient => ({
  patientId: patient.id!,
  name: getFullestAvailableName(patient) ?? '',
  birthDate: patient.birthDate,
  firstName: getFirstName(patient),
  lastName: getLastName(patient),
  phones: relatedPersons
    .filter(
      (rp) =>
        rp.patient?.reference === `Patient/${patient.id}` &&
        getCoding(rp.relationship, `${PRIVATE_EXTENSION_BASE_URL}/relationship`)?.code === 'user-relatedperson'
    )
    .flatMap((rp) => {
      const number = getSMSNumberForIndividual(rp);
      return number && rp.id ? [{ number, recipientResourceUri: `RelatedPerson/${rp.id}` }] : [];
    })
    .filter((phone, index, phones) => phones.findIndex((p) => p.number === phone.number) === index),
});

const bySinceDesc = (a: JournalItem, b: JournalItem): number => compareDates(a.since, b.since);
const byStartDesc = (a: Visit, b: Visit): number => compareDates(a.journal.start, b.journal.start);

export function buildJournal(sources: JournalSources): GetProviderJournalResponse {
  const { kind, practitionerId, now } = sources;
  const appointmentsById = new Map(sources.appointments.map((appointment) => [appointment.id!, appointment]));
  const patientsById = new Map(sources.patients.map((patient) => [patient.id!, patient]));

  // This journal's visits: a provider's where they are the "Pr:", a clinician's where they are the "In:". A provider who is also the
  // visit's "In:" does its intake too, so their journal covers that step as a clinician's would (decision 11-22).
  const windowStart = now.minus({ days: JOURNAL_WINDOW_DAYS }).startOf('day');
  // Unsigned follow-up notes: signing finishes the follow-up's encounter (sign-appointment). A Free Form note isn't signed.
  const unsignedFollowUps =
    kind === 'provider'
      ? sources.encounters.filter(
          (encounter) =>
            getFollowupSubtype(encounter) === 'annotation' &&
            encounter.status === 'in-progress' &&
            getAttendingPractitionerId(encounter) === practitionerId
        )
      : [];
  const followUpVisitIds = new Set(
    unsignedFollowUps.map((followUp) => getIdFromReference(followUp.partOf?.reference, 'Encounter'))
  );
  const visits: Visit[] = sources.encounters.flatMap((encounter) => {
    // A follow-up annotation shares its visit's appointment without being a visit; the tracking board skips it too.
    if (isAnnotationFollowupEncounter(encounter)) return [];
    const appointmentId = getIdFromReference(encounter.appointment?.[0]?.reference, 'Appointment');
    const appointment = appointmentId ? appointmentsById.get(appointmentId) : undefined;
    const patientId = getIdFromReference(encounter.subject?.reference, 'Patient');
    const isAttender = kind === 'provider' && getAttendingPractitionerId(encounter) === practitionerId;
    const isAdmitter = getAdmitterPractitionerId(encounter) === practitionerId;
    // The visit of a follow-up note to sign is on this journal however old it is and whoever its "Pr:" is, as a visit to sign is.
    const hasFollowUpToSign = followUpVisitIds.has(encounter.id);
    if (!appointment?.start || !patientId || !(isAttender || isAdmitter || hasFollowUpToSign)) return [];
    // The any-age searches (unfinished visits, task-linked visits) are for the "Pr:"; an "In:" only visit keeps the 90-day window.
    if (!isAttender && !hasFollowUpToSign && DateTime.fromISO(appointment.start).setZone(now.zone) < windowStart) {
      return [];
    }
    // The tracking board's status: an on-demand virtual visit stays booked while the patient waits, shown as arrived.
    const status = getTrackingBoardVisitStatus(appointment, encounter);
    return [
      {
        appointment,
        encounter,
        patientId,
        journal: toJournalVisit(appointment, encounter, status),
        isAttender,
        isAdmitter,
      },
    ];
  });
  // Notes to sign belong to the "Pr:", not the "In:".
  const providerVisits = kind === 'provider' ? visits.filter((visit) => visit.isAttender) : [];
  const { provider, clinician } = JOURNAL_RULES;
  const isSeen = (visit: Visit): boolean =>
    (visit.isAttender && provider.seen.includes(visit.journal.status)) ||
    (visit.isAdmitter && clinician.seen.includes(visit.journal.status));

  const buckets = new Map<string, PatientBucket>();
  const bucketFor = (patientId: string): PatientBucket | undefined => {
    const existing = buckets.get(patientId);
    if (existing) return existing;
    const patient = patientsById.get(patientId);
    if (!patient) return undefined;
    const bucket = { patient: toJournalPatient(patient, sources.relatedPersons), visits: [], items: [] };
    buckets.set(patientId, bucket);
    return bucket;
  };
  visits.forEach((visit) => bucketFor(visit.patientId)?.visits.push(visit));
  buckets.forEach((bucket) => bucket.visits.sort(byStartDesc));

  const isToday = (visit: Visit): boolean =>
    DateTime.fromISO(visit.journal.start).setZone(now.zone).hasSame(now, 'day');

  // Unsigned notes: the Incomplete Encounters report's rule (not completed, cancelled or no show) for
  // visits with a progress note, any age; today's only once discharged (the rest are still in progress).
  if (kind === 'provider') {
    providerVisits
      .filter(
        (visit) =>
          visit.journal.hasProgressNote &&
          visit.journal.status !== 'completed' &&
          (visit.journal.status === 'discharged' || !isToday(visit))
      )
      .forEach((visit) => {
        const attender = visit.encounter.participant?.find(
          (p) => p.type?.some((t) => t.coding?.some((coding) => coding.code === 'ATND'))
        );
        bucketFor(visit.patientId)?.items.push({
          id: `note:${visit.encounter.id}`,
          kind: 'unsigned-note',
          label: 'Review & Sign',
          ...(visit.journal.status === 'discharged'
            ? { when: 'discharged' as const, since: attender?.period?.end ?? visit.journal.start }
            : { when: isSeen(visit) ? 'seen' : 'visit', since: visit.journal.start }),
          patientId: visit.patientId,
          appointmentId: visit.journal.appointmentId,
          encounterId: visit.journal.encounterId,
          isFollowUpVisit: visit.journal.isFollowUp || undefined,
        });
      });
  }

  // On the patient's row, as its visit's note would be; the link opens the follow-up. It has no discharge to wait for.
  unsignedFollowUps.forEach((followUp) => {
    const visit = visits.find((v) => v.encounter.id === getIdFromReference(followUp.partOf?.reference, 'Encounter'));
    if (!visit || !followUp.id) return;
    bucketFor(visit.patientId)?.items.push({
      id: `note:${followUp.id}`,
      kind: 'unsigned-note',
      label: 'Review & Sign',
      when: 'visit',
      since: followUp.period?.start ?? visit.journal.start,
      patientId: visit.patientId,
      appointmentId: visit.journal.appointmentId,
      encounterId: visit.journal.encounterId,
      followUpEncounterId: followUp.id,
    });
  });

  buckets.forEach((bucket) => bucket.items.sort(bySinceDesc));

  const pastStart = pastWeekStart(now);
  const isPastWeek = (visit: Visit): boolean =>
    !isToday(visit) && DateTime.fromISO(visit.journal.start).setZone(now.zone) >= pastStart;

  const comingUp: JournalRow[] = [];
  const today: JournalRow[] = [];
  const todayDone: JournalRow[] = [];
  const recent: JournalRow[] = [];
  const past: JournalRow[] = [];

  buckets.forEach((bucket) => {
    const rowBase = { patient: bucket.patient, visits: bucket.visits.map((v) => v.journal), items: bucket.items };
    const todays = bucket.visits.filter(isToday);
    const statusIs = (v: Visit, status: VisitStatusLabel): boolean => v.journal.status === status;
    const waitingSince = (v: Visit): string =>
      getVisitStatusHistory(v.encounter, v.appointment)
        .filter((entry) => entry.status === v.journal.status && !entry.period.end)
        .at(-1)?.period.start ?? v.journal.start;
    // Ready for this person's next step: intake as the "In:", the visit as the "Pr:". Someone who did the intake
    // themselves is already with the patient, so their Ready for provider is in Today, not Coming Up. A virtual
    // visit is ready for the provider in the waiting room only when someone else is its "In:"; when they are both,
    // it follows the in-person steps (Arrived next up, Ready for intake), as the tracking board does.
    const readyForIntake = todays.find((v) => v.isAdmitter && statusIs(v, clinician.ready));
    const readyForProvider = todays.find(
      (v) =>
        v.isAttender &&
        !(v.isAdmitter && statusIs(v, provider.ready)) &&
        (statusIs(v, provider.ready) ||
          (v.journal.isTelemed && !v.isAdmitter && !!provider.virtualReady?.includes(v.journal.status)))
    );
    const ready = readyForIntake ?? readyForProvider;
    // "In intake, next up" waits for someone else's intake; "Arrived, next up" for this person's.
    const intakeLookahead = todays.find((v) => v.isAdmitter && statusIs(v, clinician.lookahead));
    const lookahead =
      todays.find((v) => v.isAttender && !v.isAdmitter && statusIs(v, provider.lookahead)) ?? intakeLookahead;
    const coming = ready ?? lookahead;
    if (coming) {
      comingUp.push({
        ...rowBase,
        visit: coming.journal,
        room: getAppointmentRoom(coming.appointment),
        waitingSince: ready ? waitingSince(coming) : undefined,
        lookahead: !ready || undefined,
        role: coming === readyForIntake || (!ready && coming === intakeLookahead) ? 'clinician' : 'provider',
      });
      return;
    }
    const inRoom = (v: Visit): boolean =>
      (v.isAttender && statusIs(v, provider.inProgress)) ||
      (v.isAdmitter && statusIs(v, clinician.inProgress)) ||
      (v.isAttender && v.isAdmitter && statusIs(v, provider.ready));
    const seenToday = todays.filter(isSeen).sort(byStartDesc)[0];
    if (seenToday) {
      // An "In:" only visit is never with this person as provider, whatever its status.
      const role = !seenToday.isAttender || statusIs(seenToday, clinician.inProgress) ? 'clinician' : 'provider';
      const row: JournalRow = { ...rowBase, visit: seenToday.journal, role };
      if (inRoom(seenToday) && statusIs(seenToday, provider.ready)) {
        row.room = getAppointmentRoom(seenToday.appointment);
        row.waitingSince = waitingSince(seenToday);
      }
      (bucket.items.length || inRoom(seenToday) ? today : todayDone).push(row);
      return;
    }
    if (bucket.items.length) {
      // "Seen" counts from the newest visit the patient was seen at; a booking doesn't count.
      const lastSeen = bucket.visits.find(isSeen)?.journal.start;
      recent.push({ ...rowBase, lastSeen });
      return;
    }
    const seenPastWeek = bucket.visits.filter((v) => isPastWeek(v) && isSeen(v)).sort(byStartDesc)[0];
    if (seenPastWeek) past.push({ ...rowBase, visit: seenPastWeek.journal });
  });

  const byVisitStart = (a: JournalRow, b: JournalRow): number => compareDates(a.visit?.start, b.visit?.start);
  comingUp.sort((a, b) => Number(Boolean(a.lookahead)) - Number(Boolean(b.lookahead)) || -byVisitStart(a, b));
  today.sort(byVisitStart);
  todayDone.sort(byVisitStart);
  recent.sort((a, b) => compareDates(a.lastSeen, b.lastSeen));
  past.sort(byVisitStart);

  return {
    kind,
    comingUp,
    today,
    todayDone,
    seenTodayCount: today.length + todayDone.length,
    recent,
    past,
  };
}

/**
 * The phone that booked a visit in the patient portal: the created-by tag names it ("Patient (202) 555-1313",
 * "QR - Patient …" for a walk-in). Staff and M2M bookings ("Staff …", "M2M Client …") name none.
 */
export const bookingPhoneOf = (appointment: Appointment): string | undefined =>
  appointment.meta?.tag
    ?.find((tag) => tag.system === CREATED_BY_SYSTEM)
    ?.display?.match(/^(?:QR - )?Patient (.+)$/)?.[1]
    ?.trim() || undefined;

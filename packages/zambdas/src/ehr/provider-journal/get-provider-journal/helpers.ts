import { Appointment, Encounter, Patient, QuestionnaireResponse, RelatedPerson } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getAppointmentRoom, getReasonForVisitAndAdditionalDetailsFromAppointment } from 'utils/lib/fhir/appointments';
import { PRIVATE_EXTENSION_BASE_URL, SERVICE_CATEGORY_SYSTEM } from 'utils/lib/fhir/constants';
import { isAnnotationFollowupEncounter } from 'utils/lib/fhir/encounter';
import { getCoding } from 'utils/lib/fhir/helpers';
import { isTelemedAppointment } from 'utils/lib/fhir/moduleIdentification';
import { getFirstName, getFullestAvailableName, getLastName, getSMSNumberForIndividual } from 'utils/lib/fhir/patient';
import { getAdmitterPractitionerId, getAttendingPractitionerId } from 'utils/lib/fhir/practitioners';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { VisitStatusLabel } from 'utils/lib/types/api/appointment.types';
import {
  GetProviderJournalResponse,
  JournalKind,
  JournalPatient,
  JournalPhone,
  JournalRow,
  JournalVisit,
} from 'utils/lib/types/api/provider-journal.types';
import { CREATED_BY_SYSTEM } from 'utils/lib/types/common';
import { flattenQuestionnaireAnswers } from 'utils/lib/types/data/paperwork/paperwork.types';
import { compareDates } from 'utils/lib/utils/dateUtils';
import { getVisitStatusHistory } from 'utils/lib/utils/visitUtils';
import { getTrackingBoardVisitStatus } from '../../../shared/queueingUtils';

export const PAST_WINDOW_DAYS = 7;
/** Past starts this many days back, and the visits fetched in full start there too. */
export const pastWeekStart = (now: DateTime): DateTime => now.minus({ days: PAST_WINDOW_DAYS }).startOf('day');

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

const byStartDesc = (a: Visit, b: Visit): number => compareDates(a.journal.start, b.journal.start);

export function buildJournal(sources: JournalSources): GetProviderJournalResponse {
  const { kind, practitionerId, now } = sources;
  const appointmentsById = new Map(sources.appointments.map((appointment) => [appointment.id!, appointment]));
  const patientsById = new Map(sources.patients.map((patient) => [patient.id!, patient]));

  // This journal's visits: a provider's where they are the "Pr:", a clinician's where they are the "In:". A provider who is also the
  // visit's "In:" does its intake too, so their journal covers that step as a clinician's would (decision 11-22).
  const visits: Visit[] = sources.encounters.flatMap((encounter) => {
    // A follow-up annotation shares its visit's appointment without being a visit; the tracking board skips it too.
    if (isAnnotationFollowupEncounter(encounter)) return [];
    const appointmentId = getIdFromReference(encounter.appointment?.[0]?.reference, 'Appointment');
    const appointment = appointmentId ? appointmentsById.get(appointmentId) : undefined;
    const patientId = getIdFromReference(encounter.subject?.reference, 'Patient');
    const isAttender = kind === 'provider' && getAttendingPractitionerId(encounter) === practitionerId;
    const isAdmitter = getAdmitterPractitionerId(encounter) === practitionerId;
    if (!appointment?.start || !patientId || !(isAttender || isAdmitter)) return [];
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
    const bucket = { patient: toJournalPatient(patient, sources.relatedPersons), visits: [] };
    buckets.set(patientId, bucket);
    return bucket;
  };
  visits.forEach((visit) => bucketFor(visit.patientId)?.visits.push(visit));
  buckets.forEach((bucket) => bucket.visits.sort(byStartDesc));

  const isToday = (visit: Visit): boolean =>
    DateTime.fromISO(visit.journal.start).setZone(now.zone).hasSame(now, 'day');

  const pastStart = pastWeekStart(now);
  const isPastWeek = (visit: Visit): boolean =>
    !isToday(visit) && DateTime.fromISO(visit.journal.start).setZone(now.zone) >= pastStart;

  const comingUp: JournalRow[] = [];
  const today: JournalRow[] = [];
  const todayDone: JournalRow[] = [];
  const past: JournalRow[] = [];

  buckets.forEach((bucket) => {
    const rowBase = { patient: bucket.patient, visits: bucket.visits.map((v) => v.journal) };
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
      (inRoom(seenToday) ? today : todayDone).push(row);
      return;
    }
    const seenPastWeek = bucket.visits.filter((v) => isPastWeek(v) && isSeen(v)).sort(byStartDesc)[0];
    if (seenPastWeek) past.push({ ...rowBase, visit: seenPastWeek.journal });
  });

  const byVisitStart = (a: JournalRow, b: JournalRow): number => compareDates(a.visit?.start, b.visit?.start);
  comingUp.sort((a, b) => Number(Boolean(a.lookahead)) - Number(Boolean(b.lookahead)) || -byVisitStart(a, b));
  today.sort(byVisitStart);
  todayDone.sort(byVisitStart);
  past.sort(byVisitStart);

  return {
    kind,
    comingUp,
    today,
    todayDone,
    seenTodayCount: today.length + todayDone.length,
    past,
  };
}

const phoneDigits = (phone: string | undefined): string | undefined =>
  phone?.replace(/\D/g, '').slice(-10) || undefined;

/**
 * Decision 11-13: an account phone is labelled with the consent signer of the newest visit that phone
 * booked (the visit's created-by tag, "Patient (202) 555-1313" or "QR - Patient …"). Staff bookings name
 * no phone. Returns the phones each appointment labels.
 */
export function phonesByBookingAppointment(
  patients: JournalPatient[],
  appointments: Appointment[]
): Map<string, JournalPhone[]> {
  const newestFirst = [...appointments].sort((a, b) => compareDates(a.start, b.start));
  const result = new Map<string, JournalPhone[]>();
  patients.forEach((patient) =>
    patient.phones.forEach((phone) => {
      const booking = newestFirst.find(
        (appointment) =>
          appointment.participant?.some((p) => p.actor?.reference === `Patient/${patient.patientId}`) &&
          phoneDigits(
            appointment.meta?.tag
              ?.find((tag) => tag.system === CREATED_BY_SYSTEM)
              ?.display?.match(/^(?:QR - )?Patient (.+)$/)?.[1]
          ) === phoneDigits(phone.number)
      );
      if (booking?.id) result.set(booking.id, [...(result.get(booking.id) ?? []), phone]);
    })
  );
  return result;
}

/** "Mei Chen (Parent)" from the intake consent page; the patient's own number (Self) stays unlabelled. */
export function consentSignerLabel(questionnaireResponse: QuestionnaireResponse): string | undefined {
  const answers = flattenQuestionnaireAnswers(questionnaireResponse.item ?? []);
  const answer = (linkId: string): string | undefined =>
    answers.find((item) => item.linkId === linkId)?.answer?.[0]?.valueString?.trim() || undefined;
  const name = answer('full-name');
  const relationship = answer('consent-form-signer-relationship');
  return name && relationship && relationship !== 'Self' ? `${name} (${relationship})` : undefined;
}

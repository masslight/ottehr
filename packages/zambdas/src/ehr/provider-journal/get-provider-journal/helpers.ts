import {
  Appointment,
  DiagnosticReport,
  Encounter,
  Location,
  Patient,
  QuestionnaireResponse,
  RelatedPerson,
  Task,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getAppointmentRoom, getReasonForVisitAndAdditionalDetailsFromAppointment } from 'utils/lib/fhir/appointments';
import {
  LOCATION_REVIEW_LINK_EXTENSION_URL,
  PRIVATE_EXTENSION_BASE_URL,
  SERVICE_CATEGORY_SYSTEM,
  TASK_ASSIGNED_DATE_TIME_EXTENSION_URL,
} from 'utils/lib/fhir/constants';
import { getFollowupSubtype, isAnnotationFollowupEncounter } from 'utils/lib/fhir/encounter';
import { getCoding } from 'utils/lib/fhir/helpers';
import { isTelemedAppointment } from 'utils/lib/fhir/moduleIdentification';
import { getFirstName, getFullestAvailableName, getLastName, getSMSNumberForIndividual } from 'utils/lib/fhir/patient';
import { getAdmitterPractitionerId, getAttendingPractitionerId } from 'utils/lib/fhir/practitioners';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { VisitStatusLabel } from 'utils/lib/types/api/appointment.types';
import { DME_TASK } from 'utils/lib/types/api/dme.types';
import {
  GetProviderJournalResponse,
  JournalItem,
  JournalItemWhen,
  JournalKind,
  JournalPatient,
  JournalPhone,
  JournalRow,
  JournalVisit,
} from 'utils/lib/types/api/provider-journal.types';
import { REFERRAL_TASK } from 'utils/lib/types/api/referrals/referrals.types';
import { SUPPORT_CHAT_UNREAD_TAG } from 'utils/lib/types/api/support-chat.types';
import { CREATED_BY_SYSTEM } from 'utils/lib/types/common';
import { IN_HOUSE_LAB_TASK } from 'utils/lib/types/data/in-house/in-house.constants';
import { LAB_ORDER_TASK } from 'utils/lib/types/data/labs/labs.constants';
import { LabType } from 'utils/lib/types/data/labs/labs.types';
import { flattenQuestionnaireAnswers } from 'utils/lib/types/data/paperwork/paperwork.types';
import {
  ERX_TASK,
  FAX_TASK,
  getTaskInputValue,
  isTaskOverdue,
  MANUAL_TASK,
  PATIENT_REQUEST_TASK,
  RADIOLOGY_TASK,
  TaskAlertCode,
} from 'utils/lib/types/data/tasks/types';
import { compareDates } from 'utils/lib/utils/dateUtils';
import { getVisitStatusHistory } from 'utils/lib/utils/visitUtils';
import { getTrackingBoardVisitStatus } from '../../../shared/queueingUtils';

/** Visits older than this fall off the journal, except unfinished ones; owned tasks stay until done. */
export const JOURNAL_WINDOW_DAYS = 90;
export const PAST_WINDOW_DAYS = 7;
/** Past starts this many days back, and the visits fetched in full start there too. */
export const pastWeekStart = (now: DateTime): DateTime => now.minus({ days: PAST_WINDOW_DAYS }).startOf('day');

/** The Tasks board hides these codes too (`TASK_CODES_TO_EXCLUDE` in the EHR's useTasks). */
const EXCLUDED_TASK_CODES: string[] = [
  LAB_ORDER_TASK.code.preSubmission,
  LAB_ORDER_TASK.code.reviewCancelledResult,
  IN_HOUSE_LAB_TASK.code.collectSampleTask,
  IN_HOUSE_LAB_TASK.code.inputResultsTask,
];
const OPEN_TASK_STATUSES: Task['status'][] = ['ready', 'in-progress'];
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
  /** Open board tasks owned by the practitioner or linked to one of the encounters. */
  tasks: Task[];
  /** Encounters of owned tasks that are not the practitioner's visits (for the patient and appointment). */
  taskEncounters?: Encounter[];
  /** Results of tasks with no encounter (unsolicited labs), for the patient. */
  diagnosticReports?: DiagnosticReport[];
  /** Task id → sent time of the newest unread patient message in the request's Support Chat thread. */
  unreadMessageSentAt?: Map<string, string>;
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

export const isBoardTask = (task: Task): boolean => Boolean(task.meta?.tag?.some((tag) => tag.code === 'task'));

export const isOpenBoardTask = (task: Task): boolean =>
  isBoardTask(task) &&
  OPEN_TASK_STATUSES.includes(task.status) &&
  !task.code?.coding?.some((coding) => coding.code && EXCLUDED_TASK_CODES.includes(coding.code));

export const taskOwnerId = (task: Task): string | undefined =>
  getIdFromReference(task.owner?.reference, 'Practitioner');

const taskAssignedAt = (task: Task): string | undefined =>
  task.owner?.extension?.find((extension) => extension.url === TASK_ASSIGNED_DATE_TIME_EXTENSION_URL)?.valueDateTime;

const basedOnId = (
  task: Task,
  resourceType: 'ServiceRequest' | 'DiagnosticReport' | 'DeviceRequest'
): string | undefined =>
  task.basedOn?.map((reference) => getIdFromReference(reference.reference, resourceType)).find(Boolean);

/** The Tasks page's alert (useTasks getAlertCode): the "alert" input, when it is a known code. */
const taskAlert = (task: Task): TaskAlertCode | undefined => {
  const code = getTaskInputValue(task, LAB_ORDER_TASK.input.alert);
  return Object.values(TaskAlertCode).includes(code as TaskAlertCode) ? (code as TaskAlertCode) : undefined;
};

const hasTag = (task: Task, tag: { system: string; code: string }): boolean =>
  Boolean(task.meta?.tag?.some((t) => t.system === tag.system && t.code === tag.code));

/** The Location id of each visit on the journal: the encounter's, as the tracking board reads it. */
export const visitLocationIds = (visits: JournalVisit[], encounters: Encounter[]): Map<JournalVisit, string> =>
  new Map(
    visits.flatMap((visit): [JournalVisit, string][] => {
      const encounter = encounters.find((e) => e.id === visit.encounterId);
      const locationId = getIdFromReference(encounter?.location?.[0]?.location?.reference, 'Location');
      return locationId ? [[visit, locationId]] : [];
    })
  );

/** A Location trimmed to what quick texts use: name, phone, review link. */
export const quickTextLocation = (location: Location): Location => ({
  resourceType: 'Location',
  id: location.id,
  name: location.name,
  telecom: location.telecom?.filter((telecom) => telecom.system === 'phone').slice(0, 1),
  extension: location.extension?.filter((extension) => extension.url === LOCATION_REVIEW_LINK_EXTENSION_URL),
});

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
    attenderId: getAttendingPractitionerId(encounter),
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
/** The provider's own items before ones held by someone else; then flagged (abnormal) items, as the provider should open them first; then newest first. */
const byOwnThenAlertThenSinceDesc = (a: JournalItem, b: JournalItem): number =>
  Number(Boolean(a.assignedTo)) - Number(Boolean(b.assignedTo)) ||
  Number(Boolean(b.alert)) - Number(Boolean(a.alert)) ||
  bySinceDesc(a, b);
const byStartDesc = (a: Visit, b: Visit): number => compareDates(a.journal.start, b.journal.start);

/**
 * One open item per task. The label is the action ("Review CBC"), `when` says what the age counts
 * from, and the ids let the page link to the order, visit or chart.
 */
export function taskToJournalItem(
  task: Task,
  context: {
    patientId?: string;
    appointmentId?: string;
    encounterId?: string;
    isFollowUpVisit?: boolean;
    unreadMessageSentAt?: string;
    /** For a referral task's "Overdue". */
    now?: DateTime;
  }
): JournalItem {
  const category = task.groupIdentifier?.value;
  const owned = Boolean(task.owner);
  const base = {
    id: task.id!,
    taskId: task.id,
    patientId: context.patientId,
    appointmentId: context.appointmentId,
    encounterId: context.encounterId,
    isFollowUpVisit: context.isFollowUpVisit || undefined,
    alert: taskAlert(task),
  };
  const assignedOrCreated = (): { when: JournalItemWhen; since: string } => ({
    when: owned ? 'assigned' : 'created',
    since: (owned ? taskAssignedAt(task) : undefined) ?? task.authoredOn ?? '',
  });

  if (category === LAB_ORDER_TASK.category) {
    const testName = getTaskInputValue(task, LAB_ORDER_TASK.input.testName);
    const code = getCoding(task.code, LAB_ORDER_TASK.system)?.code;
    // The Tasks page's title for an unmatched unsolicited result (useTasks.ts fhirTaskToTask).
    const labName = getTaskInputValue(task, LAB_ORDER_TASK.input.labName);
    const fullTestName = (testName ?? '') + (labName ? ' / ' + labName : '');
    const patientName = getTaskInputValue(task, LAB_ORDER_TASK.input.patientName);
    const matchLabel = `Match unsolicited test results${fullTestName ? ` for ${fullTestName}` : ''}${
      patientName ? ` for ${patientName}` : ''
    }`;
    return {
      ...base,
      kind: 'external-lab',
      label: code === LAB_ORDER_TASK.code.matchUnsolicitedResult ? matchLabel : `Review ${testName ?? 'lab results'}`,
      when: 'resulted',
      since: getTaskInputValue(task, LAB_ORDER_TASK.input.receivedDate) ?? task.authoredOn ?? '',
      orderId: basedOnId(task, 'ServiceRequest'),
      diagnosticReportId: basedOnId(task, 'DiagnosticReport'),
      code,
      isReflex: getTaskInputValue(task, LAB_ORDER_TASK.input.drTag) === LabType.reflex || undefined,
    };
  }
  if (category === RADIOLOGY_TASK.category) {
    const study = getTaskInputValue(task, RADIOLOGY_TASK.input.studyTypeDisplay);
    return {
      ...base,
      kind: 'radiology',
      label: `Review ${study ?? 'radiology results'}`,
      when: 'read',
      since: task.authoredOn ?? '',
      orderId: basedOnId(task, 'ServiceRequest'),
      diagnosticReportId: basedOnId(task, 'DiagnosticReport'),
    };
  }
  if (category === PATIENT_REQUEST_TASK.category) {
    const code = getCoding(task.code, PATIENT_REQUEST_TASK.system)?.code;
    if (code === PATIENT_REQUEST_TASK.code.textMessage) {
      return {
        ...base,
        kind: 'text-message',
        // "Reply to text" while the patient's texts are unread (markTextUnread), like Support Chat requests.
        label: task.description ?? 'Text message',
        title: task.description,
        when: 'received',
        since: task.lastModified ?? task.authoredOn ?? '',
        code,
        assigneeId: taskOwnerId(task),
      };
    }
    const unread = hasTag(task, SUPPORT_CHAT_UNREAD_TAG);
    return {
      ...base,
      kind: 'patient-request',
      label: unread ? 'Reply to patient message' : task.description ?? 'Patient request',
      ...(unread
        ? {
            when: 'received' as const,
            since: context.unreadMessageSentAt ?? task.authoredOn ?? '',
            unread,
            title: task.description,
          }
        : assignedOrCreated()),
      code,
    };
  }
  if (category === FAX_TASK.category) {
    const faxCode = getCoding(task.code, FAX_TASK.system)?.code;
    return {
      ...base,
      kind: 'fax',
      // Tasks page wording (useTasks fhirTaskToTask): 'Inbound fax' for an unmatched fax, 'Review fax' for a review fax.
      label: task.description || (faxCode === FAX_TASK.code.matchInboundFax ? 'Inbound fax' : 'Review fax'),
      when: 'received',
      since: getTaskInputValue(task, FAX_TASK.input.receivedDate) ?? task.authoredOn ?? '',
      code: faxCode,
      folderId: getTaskInputValue(task, FAX_TASK.input.folderId),
      communicationId: getTaskInputValue(task, FAX_TASK.input.communicationId),
    };
  }
  if (category === ERX_TASK.category) {
    return {
      ...base,
      kind: 'erx',
      label: 'Check eRX notifications',
      when: 'first notified',
      since: task.authoredOn ?? '',
    };
  }
  // submit-paperwork files a completed practice form as a Patient Follow-up task with the form's PDF: not a call.
  const documentReferenceId = getTaskInputValue(task, MANUAL_TASK.input.documentReferenceId);
  const isCallTask = category === MANUAL_TASK.category.patientFollowUp && !documentReferenceId;
  const isReferral = category === REFERRAL_TASK.category;
  return {
    ...base,
    kind: 'task',
    label: task.description ?? 'Task',
    ...assignedOrCreated(),
    category,
    documentReferenceId,
    // A DME "Dispense" task names its DeviceRequest in basedOn (makeDmeDispenseTask), and a referral task its referral
    // in an input, as the Tasks page reads them.
    orderId:
      category === DME_TASK.category
        ? basedOnId(task, 'DeviceRequest')
        : isReferral
        ? referralIdOf(task)
        : getTaskInputValue(task, MANUAL_TASK.input.orderId),
    progressNoteSection: getTaskInputValue(task, MANUAL_TASK.input.progressNoteSection),
    isCallTask: isCallTask || undefined,
    assigneeId: isCallTask ? taskOwnerId(task) : undefined,
    // The Tasks page shows "Overdue" on referral tasks only (useTasks fhirTaskToTask).
    overdue: (isReferral && isTaskOverdue(task, context.now)) || undefined,
  };
}

const referralIdOf = (task: Task): string | undefined =>
  getIdFromReference(
    task.input?.find((input) => input.type?.coding?.some((coding) => coding.code === REFERRAL_TASK.input.referralId))
      ?.valueReference?.reference,
    'ServiceRequest'
  );

/** Support Chat's switch for texts: "Reply to text", counted as unread, only while the patient's texts are unread. */
export const markTextUnread = (item: JournalItem): void => {
  if (item.kind === 'text-message') Object.assign(item, { label: 'Reply to text', unread: true });
};

/** The patient a task is about, read from the task itself or its linked resources. */
export function resolveTaskPatientId(
  task: Task,
  encounter: Encounter | undefined,
  diagnosticReports: DiagnosticReport[]
): string | undefined {
  const fromInput =
    task.input?.find((input) => input.type?.coding?.some((coding) => coding.code === MANUAL_TASK.input.patient))
      ?.valueReference?.reference ?? getTaskInputValue(task, FAX_TASK.input.patientId);
  const fromInputId = fromInput?.startsWith('Patient/') ? getIdFromReference(fromInput, 'Patient') : fromInput;
  if (fromInputId) return fromInputId;
  if (encounter?.subject?.reference) return getIdFromReference(encounter.subject.reference, 'Patient');
  const reportId = basedOnId(task, 'DiagnosticReport');
  const report = reportId ? diagnosticReports.find((dr) => dr.id === reportId) : undefined;
  return getIdFromReference(report?.subject?.reference, 'Patient');
}

export function buildJournal(sources: JournalSources): GetProviderJournalResponse {
  const { kind, practitionerId, now } = sources;
  const appointmentsById = new Map(sources.appointments.map((appointment) => [appointment.id!, appointment]));
  const patientsById = new Map(sources.patients.map((patient) => [patient.id!, patient]));
  const encountersById = new Map(
    [...sources.encounters, ...(sources.taskEncounters ?? [])].map((encounter) => [encounter.id!, encounter])
  );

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
  // Unassigned tasks and notes to sign belong to the "Pr:", not the "In:".
  const providerVisits = kind === 'provider' ? visits.filter((visit) => visit.isAttender) : [];
  const visitEncounterIds = new Set(providerVisits.map((visit) => visit.encounter.id!));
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

  const notTied: JournalRow[] = [];
  // One row per patient; to-dos with no patient (faxes, eRx notifications, unmatched results) get a row each.
  const notTiedByPatient = new Map<PatientBucket, JournalRow>();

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

  // Tasks: owned by this person, or (provider journals) linked to one of this journal's visits. A clinician sees
  // only tasks assigned to them, so an unassigned result reaches the "Pr:" before anyone else can close it.
  const seenTaskIds = new Set<string>();
  sources.tasks.forEach((task) => {
    if (!task.id || seenTaskIds.has(task.id) || !isOpenBoardTask(task)) return;
    seenTaskIds.add(task.id);
    const encounterId = getIdFromReference(task.encounter?.reference, 'Encounter');
    const owned = taskOwnerId(task) === practitionerId;
    if (!owned && !(kind === 'provider' && encounterId && visitEncounterIds.has(encounterId))) return;
    // A task on this provider's visit that someone else holds: shown with their name, not counted as an action.
    const assignedTo = !owned && taskOwnerId(task) ? task.owner?.display || 'someone else' : undefined;
    const encounter = encounterId ? encountersById.get(encounterId) : undefined;
    const appointmentId =
      getTaskInputValue(task, MANUAL_TASK.input.appointmentId) ??
      getIdFromReference(encounter?.appointment?.[0]?.reference, 'Appointment');
    const patientId = resolveTaskPatientId(task, encounter, sources.diagnosticReports ?? []);
    const item = taskToJournalItem(task, {
      patientId,
      appointmentId,
      encounterId,
      isFollowUpVisit: Boolean(encounter?.partOf),
      unreadMessageSentAt: sources.unreadMessageSentAt?.get(task.id),
      now,
    });
    if (assignedTo) item.assignedTo = assignedTo;
    const bucket = patientId ? bucketFor(patientId) : undefined;
    const notTiedRow = bucket && notTiedByPatient.get(bucket);
    if (bucket && bucket.visits.length) {
      bucket.items.push(item);
    } else if (notTiedRow) {
      notTiedRow.items.push(item);
    } else {
      const row = { patient: bucket?.patient, visits: [], items: [item] };
      notTied.push(row);
      if (bucket) notTiedByPatient.set(bucket, row);
    }
  });
  [...buckets.values(), ...notTied].forEach((row) => row.items.sort(byOwnThenAlertThenSinceDesc));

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
  notTied.sort((a, b) => bySinceDesc(a.items[0], b.items[0]));

  return {
    kind,
    comingUp,
    today,
    todayDone,
    seenTodayCount: today.length + todayDone.length,
    recent,
    notTied,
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

import Oystehr from '@oystehr/sdk';
import { Appointment, Bundle, Coding, Flag, Patient, Resource } from 'fhir/r4b';
import { diff, IChange } from 'json-diff-ts';
import { DateTime } from 'luxon';
import {
  CRITICAL_CHANGE_SYSTEM,
  CriticalUpdateBy,
  FOLLOWUP_CONVERSION_TAG_SYSTEM,
  STATUS_UPDATE_TAG_SYSTEM,
} from 'utils/lib/fhir/helpers';
import { getFullName } from 'utils/lib/fhir/patient';
import { formatPhoneNumberDisplay } from 'utils/lib/helpers/helpers';
import { GetVisitFaxHistoryOutput } from 'utils/lib/types/api/visit-details/visit-details.types';
import { FhirAppointmentType } from 'utils/lib/types/common';
import { formatDateForDisplay } from 'utils/lib/utils/dateUtils';
import { HOP_QUEUE_URI } from '../constants';
import { appointmentTypeLabels } from '../types/types';

const CREATED_BY_SYSTEM = 'created-by'; // exists in intake as well

export enum ActivityName {
  apptCreation = 'Visit Creation',
  nameChange = 'Name Update',
  dobChange = 'Date of Birth Update',
  movedToNext = 'Moved to next in queue',
  paperworkStarted = 'Paperwork started',
  statusChange = 'Status Update',
  faxSent = 'Fax Sent',
  convertedToFollowUp = 'Converted to Follow-up',
}
export interface ActivityLogData {
  activityDateTimeISO: string | undefined;
  activityDateTime: string;
  activityName: ActivityName;
  activityNameSupplement?: string;
  activityBy: string;
  /** Stable user id of the staff member who made the change, when the tag recorded one. */
  activityByCode?: string;
  activityLink?: string;
  moreDetails?: {
    valueBefore: string;
    valueAfter: string;
  };
}

export interface NoteHistory {
  note: string;
  noteAddedByAndWhen: string;
}

export const getAppointmentAndPatientHistory = async (
  appointment: Appointment | undefined,
  oystehr: Oystehr | undefined
): Promise<{ patientHistory: Patient[]; appointmentHistory: Appointment[] } | undefined> => {
  if (!appointment || !oystehr) return;
  const appointmentId = appointment?.id;
  const patientId = appointment?.participant
    .find((appt) => appt.actor?.reference?.startsWith('Patient/'))
    ?.actor?.reference?.replace('Patient/', '');
  const bundle = await oystehr.fhir.batch({
    requests: [
      {
        method: 'GET',
        url: `/Appointment/${appointmentId}/_history`,
      },
      {
        method: 'GET',
        url: `/Patient/${patientId}/_history`,
      },
    ],
  });

  const patientHistory: Patient[] = [];
  const appointmentHistory: Appointment[] = [];
  if (bundle.entry) {
    for (const entry of bundle.entry) {
      if (entry.response?.outcome?.id === 'ok' && entry.resource && entry.resource.resourceType === 'Bundle') {
        const innerBundle = entry.resource as Bundle;
        const innerEntries = innerBundle.entry;
        if (innerEntries) {
          for (const item of innerEntries) {
            const resource = item.resource;
            if (resource) {
              if (resource?.resourceType === 'Appointment') {
                const fhirAppointment = resource as Appointment;
                appointmentHistory.push(fhirAppointment);
              }
              if (resource?.resourceType === 'Patient') {
                const fhirPatient = resource as Patient;
                patientHistory.push(fhirPatient);
              }
            }
          }
        }
      }
    }
  }

  return { patientHistory, appointmentHistory };
};

interface GetActivityLogsInput {
  appointment: Appointment;
  appointmentHistory: Appointment[];
  patientHistory: Patient[];
  paperworkStartedFlag: Flag | undefined;
  faxesSent: GetVisitFaxHistoryOutput['faxesSent'] | undefined;
  timezone: string;
}

export const formatActivityLogs = ({
  appointment,
  appointmentHistory,
  patientHistory,
  paperworkStartedFlag,
  faxesSent,
  timezone,
}: GetActivityLogsInput): ActivityLogData[] => {
  const logs: ActivityLogData[] = [];

  // check each patient history object against the previous for diffs
  for (let i = 0; i < patientHistory.length - 1; i++) {
    const curPatientHistory = patientHistory[i];
    const previousPatientHistory = patientHistory[i + 1];
    let activityBy: CriticalUpdateBy | undefined;

    // console.log(`checking ${curPatientHistory?.meta?.versionId} against ${previousPatientHistory?.meta?.versionId}`);
    const diffs = diff(previousPatientHistory, curPatientHistory, { embeddedObjKeys: { 'meta.tag': 'system' } });

    // check diffs for critical updates (ie updates that need to be surfaced in change logs)
    diffs.forEach((diff) => {
      // make sure that a critical update by tag was added with this change
      // the display may be the same but the version should always be different if it was "new" for the change
      // this ensures that we aren't assuming anything about who made the update
      if (diff.key === 'meta') {
        const criticalUpdateMadeBy = getCriticalUpdateMadeBy(diff, curPatientHistory);
        if (criticalUpdateMadeBy) activityBy = criticalUpdateMadeBy;
      }
      if (diff.key === 'name') {
        const nameChangeActivityLog: ActivityLogData = {
          activityName: ActivityName.nameChange,
          activityDateTimeISO: curPatientHistory.meta?.lastUpdated,
          activityDateTime: formatActivityDateTime(curPatientHistory.meta?.lastUpdated || '', timezone),
          ...formatActivityBy(activityBy),
          moreDetails: {
            valueBefore: getFullName(previousPatientHistory),
            valueAfter: getFullName(curPatientHistory),
          },
        };
        logs.push(nameChangeActivityLog);
      }
      if (diff.key === 'birthDate') {
        const dobChangeActivityLog: ActivityLogData = {
          activityName: ActivityName.dobChange,
          activityDateTimeISO: curPatientHistory.meta?.lastUpdated,
          activityDateTime: formatActivityDateTime(curPatientHistory.meta?.lastUpdated || '', timezone),
          ...formatActivityBy(activityBy),
          moreDetails: {
            valueBefore: formatDateForDisplay(previousPatientHistory.birthDate),
            valueAfter: formatDateForDisplay(curPatientHistory.birthDate),
          },
        };
        logs.push(dobChangeActivityLog);
      }
    });
  }

  // check each appointment history object against the previous for diffs
  for (let i = 0; i < appointmentHistory.length - 1; i++) {
    const curApptHistory = appointmentHistory[i];
    const previousApptHistory = appointmentHistory[i + 1];
    let activityBy: CriticalUpdateBy | undefined;

    const diffs = diff(previousApptHistory, curApptHistory, { embeddedObjKeys: { 'meta.tag': 'system' } });

    // check diffs for critical updates (ie updates that need to be surfaced in change logs)
    diffs.forEach((diff) => {
      // make sure that a critical update by tag was added with this change
      // the display may be the same but the version should always be different if it was "new" for the change
      // this ensures that we aren't assuming anything about who made the update
      if (diff.key === 'meta') {
        const criticalUpdateMadeBy = getCriticalUpdateMadeBy(diff, curApptHistory);
        if (criticalUpdateMadeBy) activityBy = criticalUpdateMadeBy;
        const tagChanges = diff.changes?.find((change) => change.key === 'tag')?.changes;
        if (tagChanges) {
          const movedToNext = tagChanges.find((change) => change.key === HOP_QUEUE_URI);
          if (movedToNext) {
            const movedToNextLog: ActivityLogData = {
              activityName: ActivityName.movedToNext,
              activityDateTimeISO: curApptHistory.meta?.lastUpdated,
              activityDateTime: formatActivityDateTime(curApptHistory.meta?.lastUpdated || '', timezone),
              ...formatActivityBy(activityBy),
            };
            logs.push(movedToNextLog);
          }
          const convertedToFollowUp = tagChanges.find((change) => change.key === FOLLOWUP_CONVERSION_TAG_SYSTEM);
          if (convertedToFollowUp) {
            logs.push({
              activityName: ActivityName.convertedToFollowUp,
              activityDateTimeISO: curApptHistory.meta?.lastUpdated,
              activityDateTime: formatActivityDateTime(curApptHistory.meta?.lastUpdated || '', timezone),
              ...formatActivityBy(activityBy),
            });
          }
          const statusUpdate = tagChanges.find((change) => change.key === STATUS_UPDATE_TAG_SYSTEM); // todo update to const
          if (statusUpdate) {
            const statusUpdateLog: ActivityLogData = {
              activityName: ActivityName.statusChange,
              activityNameSupplement: getStatusToDisplay(statusUpdate),
              activityDateTimeISO: curApptHistory.meta?.lastUpdated,
              activityDateTime: formatActivityDateTime(curApptHistory.meta?.lastUpdated || '', timezone),
              ...formatActivityBy(activityBy),
            };
            logs.push(statusUpdateLog);
          }
        }
      }
    });
  }

  faxesSent?.forEach((fax) => {
    logs.push({
      activityName: ActivityName.faxSent,
      activityNameSupplement: formatPhoneNumberDisplay(fax.recipientNumber),
      activityDateTimeISO: fax.created,
      activityDateTime: formatActivityDateTime(fax.created || '', timezone),
      activityBy: fax.sender.display || 'n/a',
      activityLink: fax.sender.id ? `/admin/employee/${fax.sender.id}` : undefined,
    });
  });

  if (paperworkStartedFlag) {
    const paperworkStartedActivityLog = formatPaperworkStartedLog(paperworkStartedFlag, timezone);
    logs.push(paperworkStartedActivityLog);
  }
  const appointmentVisitType = appointment.appointmentType?.text;
  logs.push({
    activityName: ActivityName.apptCreation,
    activityNameSupplement: appointmentVisitType
      ? appointmentTypeLabels[appointmentVisitType as FhirAppointmentType]
      : '',
    activityDateTimeISO: appointment?.created,
    activityDateTime: formatActivityDateTime(appointment?.created || '', timezone),
    ...formatActivityBy(appointment.meta?.tag?.find((tag) => tag.system === CREATED_BY_SYSTEM)),
  });

  return sortLogs(logs);
};

export const formatPaperworkStartedLog = (paperworkStartedFlag: Flag, timezone: string): ActivityLogData => {
  const createdTag = paperworkStartedFlag.meta?.tag?.find((tag) => tag?.system === 'created-date-time');
  const activityDateTimeISO = createdTag?.version;
  const activityDateTime = formatActivityDateTime(activityDateTimeISO || '', timezone);
  const activityBy = createdTag?.display || 'n/a';
  const paperworkStartedActivityLog: ActivityLogData = {
    activityName: ActivityName.paperworkStarted,
    activityDateTimeISO,
    activityDateTime,
    activityBy,
  };
  return paperworkStartedActivityLog;
};

const STAFF_EMAIL_PATTERN = /^Staff\s+(\S+@\S+)$/;

interface StaffDirectoryEntry {
  id?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  name?: string;
}

/**
 * Shows each staff member's current first and last name in the "Made by" column.
 *
 * Tags record the editor's user id as `code`, which survives email/name changes, so it is
 * matched against the employee's `id`. Tags written before `code` existed only carry `Staff <email>`;
 * those are matched by email as a best effort. Anything unresolved keeps its stored text.
 */
export const resolveStaffNames = (
  logs: ActivityLogData[],
  employees: StaffDirectoryEntry[] | undefined
): ActivityLogData[] => {
  if (!employees?.length) return logs;
  const namesById = new Map<string, string>();
  const namesByEmail = new Map<string, string>();
  employees.forEach((employee) => {
    const fullName = `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim() || employee.name?.trim();
    if (!fullName) return;
    if (employee.id) namesById.set(employee.id, fullName);
    const email = employee.email?.trim().toLowerCase();
    if (email) namesByEmail.set(email, fullName);
  });
  return logs.map((log) => {
    const email = log.activityBy.match(STAFF_EMAIL_PATTERN)?.[1]?.toLowerCase();
    const fullName =
      (log.activityByCode ? namesById.get(log.activityByCode) : undefined) ??
      (email ? namesByEmail.get(email) : undefined);
    return fullName ? { ...log, activityBy: fullName } : log;
  });
};

export const sortLogs = (logs: ActivityLogData[]): ActivityLogData[] => {
  return logs.sort((a, b) => {
    const dateA = DateTime.fromISO(a.activityDateTimeISO || '');
    const dateB = DateTime.fromISO(b.activityDateTimeISO || '');
    return dateB.diff(dateA, 'milliseconds').milliseconds;
  });
};

const formatActivityBy = (
  by: Pick<Coding, 'display' | 'code'> | undefined
): Pick<ActivityLogData, 'activityBy' | 'activityByCode'> => ({
  activityBy: by?.display || 'n/a',
  activityByCode: by?.code || undefined,
});

const getCriticalUpdateMadeBy = (diff: IChange, resource: Resource): CriticalUpdateBy | undefined => {
  let activityBy: Coding | undefined;
  const tagChange = diff.changes?.find((d) => d.key === 'tag');
  if (tagChange?.type === 'UPDATE') {
    const criticalUpdateBy = tagChange.changes?.find((change) => change.key === CRITICAL_CHANGE_SYSTEM);
    if (criticalUpdateBy?.type === 'UPDATE') {
      const criticalUpdateByVersion = criticalUpdateBy.changes?.find((change) => change.key === 'version')?.value;
      if (criticalUpdateByVersion)
        activityBy = resource.meta?.tag?.find((tag) => tag.system === CRITICAL_CHANGE_SYSTEM);
    }
    if (criticalUpdateBy?.type === 'ADD') {
      activityBy = criticalUpdateBy.value as Coding;
    }
  }
  if (tagChange?.type === 'ADD') {
    const criticalUpdateBy = tagChange.value?.find((value: Coding) => value.system === CRITICAL_CHANGE_SYSTEM);
    if (criticalUpdateBy) {
      activityBy = criticalUpdateBy as Coding;
    }
  }
  return activityBy?.display ? { display: activityBy.display, code: activityBy.code } : undefined;
};
const getStatusToDisplay = (diff: IChange): string => {
  let display = '';
  if (diff?.type === 'UPDATE') {
    display = diff.changes?.find((change) => change.key === 'display')?.value || '';
  }
  if (diff?.type === 'ADD') {
    display = diff?.value?.display || '';
  }
  return display;
};

export const formatActivityDateTime = (dateTime: string, timezone: string): string => {
  const date = DateTime.fromISO(dateTime).setZone(timezone);
  const dateFormatted = formatDateForDisplay(date.toISO() || '', timezone);
  const timeFormatted = date.toLocaleString(DateTime.TIME_SIMPLE);
  const timezoneShort = date.offsetNameShort;
  return `${dateFormatted} ${timeFormatted} ${timezoneShort ?? ''}`;
};

export const formatLastModified = (log: ActivityLogData | undefined): string | undefined =>
  log && `${formatActivityDateTime(log.activityDateTimeISO ?? '', DateTime.local().zoneName)} by ${log.activityBy}`;

export const formatNotesHistory = (timezone: string, appointmentHistory: Appointment[]): NoteHistory[] => {
  const notes: NoteHistory[] = [];
  for (let i = 0; i < appointmentHistory.length - 1; i++) {
    const curApptHistory = appointmentHistory[i];
    const previousApptHistory = appointmentHistory[i + 1];
    let activityBy: CriticalUpdateBy | undefined;

    const diffs = diff(previousApptHistory, curApptHistory, { embeddedObjKeys: { 'meta.tag': 'system' } });
    // check diffs for critical updates (ie updates that need to be surfaced in change logs)
    diffs.forEach((diff) => {
      // make sure that a critical update by tag was added with this change
      // the display may be the same but the version should always be different if it was "new" for the change
      // this ensures that we aren't assuming anything about who made the update
      if (diff.key === 'meta') {
        const criticalUpdateMadeBy = getCriticalUpdateMadeBy(diff, curApptHistory);
        if (criticalUpdateMadeBy) activityBy = criticalUpdateMadeBy;
      }
      if (diff.key === 'comment') {
        let noteVal = diff.value;
        if (diff.type === 'REMOVE') {
          noteVal = '';
        }
        const dtAdded = formatActivityDateTime(curApptHistory.meta?.lastUpdated || '', timezone);
        const note: NoteHistory = {
          note: noteVal,
          noteAddedByAndWhen: `${dtAdded} By ${activityBy?.display}`,
        };
        notes.push(note);
      }
    });
  }
  return notes;
};

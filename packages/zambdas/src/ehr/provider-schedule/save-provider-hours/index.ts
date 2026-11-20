import Oystehr, { BatchInputPutRequest } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { PractitionerRole, Schedule } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { SCHEDULE_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import {
  SaveProviderHoursInput,
  SaveProviderHoursInputSchema,
  SaveProviderHoursResponse,
} from 'utils/lib/types/api/schedules/provider-schedule';
import { ADMIN_TIER_ROLES } from 'utils/lib/types/api/user.types';
import { INVALID_INPUT_ERROR, SCHEDULE_NOT_FOUND_ERROR } from 'utils/lib/types/errors';
import { MinuteRange, sameRanges, validateScheduleRanges } from 'utils/lib/utils/scheduleRanges';
import { DOW, getScheduleExtension, getTimezone, ScheduleExtension } from 'utils/lib/utils/scheduleUtils';
import { checkOrCreateM2MClientToken, getUserToken, requireUserWithRole } from '../../../shared/auth';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { validateWithSchema } from '../../../shared/validation';
import {
  isCopiedDay,
  isNotWorkingChange,
  parseRanges,
  resetDate,
  resolveDay,
  setDateRanges,
  setNormalWeekday,
} from '../shared';

let m2mToken: string;

const ZAMBDA_NAME = 'save-provider-hours';

/**
 * Changes a provider's hours from the Schedule page (Edit hours) or Admin (normal week). Administrator,
 * Manager and Customer Support only. Writes only the named schedule; the provider's other schedules keep their
 * own hours (the Schedule page sends one save per schedule edited).
 */
export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { secrets, ...params } = validateWithSchema(SaveProviderHoursInputSchema, input);
  await requireUserWithRole(getUserToken(input), secrets, ADMIN_TIER_ROLES);
  validateAllRanges(params);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  const response = await performEffect(oystehr, params);
  return { statusCode: 200, body: JSON.stringify(response) };
});

/** "Thursday, Nov 19" for an error message. */
const dayLabel = (isoDate: string): string => DateTime.fromISO(isoDate).toFormat('cccc, LLL d');

/** 10-minute steps, end after start, no overlaps — for every list of ranges in the request. */
export const validateAllRanges = (input: SaveProviderHoursInput): void => {
  const lists: { label: string; ranges: unknown }[] = [];
  if (input.action === 'set-date') lists.push({ label: dayLabel(input.date), ranges: input.ranges });
  if (input.action === 'save-week') {
    input.days.forEach((d) => lists.push({ label: dayLabel(d.date), ranges: d.ranges }));
    const week = DateTime.fromISO(input.days[0].date).startOf('week').toISODate();
    if (input.days.some((d) => DateTime.fromISO(d.date).startOf('week').toISODate() !== week)) {
      throw INVALID_INPUT_ERROR('"days" must all be in the same Monday–Sunday week');
    }
    if (new Set(input.days.map((d) => d.date)).size !== input.days.length) {
      throw INVALID_INPUT_ERROR('"days" must not repeat a date');
    }
  }
  if (input.action === 'set-normal-week') {
    Object.entries(input.week).forEach(([weekday, ranges]) =>
      lists.push({ label: weekday.charAt(0).toUpperCase() + weekday.slice(1), ranges })
    );
  }
  for (const { label, ranges } of lists) {
    const error = validateScheduleRanges(ranges);
    if (error) throw INVALID_INPUT_ERROR(`${label}: ${error}`);
  }
};

interface EditableSchedule {
  schedule: Schedule & { id: string };
  extension: ScheduleExtension;
  changed: boolean;
}

export const performEffect = async (
  oystehr: Oystehr,
  input: SaveProviderHoursInput
): Promise<SaveProviderHoursResponse> => {
  const named = await loadProviderSchedule(oystehr, input.scheduleId);
  const timezone = getTimezone(named.schedule);
  const today = DateTime.now().setZone(timezone).toISODate()!;
  const savedDates: string[] = [];
  const skipped: SaveProviderHoursResponse['skipped'] = [];

  const writeDate = (date: string, ranges: MinuteRange[] | 'reset', copiedFrom?: string): void => {
    if (date < today) {
      skipped.push({ date, reason: 'past' });
      return;
    }
    const current = resolveDay(named.extension, date);
    if (current.closedDate) {
      skipped.push({ date, reason: 'closed-date' });
      return;
    }
    // Same hours as now: nothing to write (a copied day keeps its copy mark, and isn't counted as set).
    if (ranges !== 'reset' && sameRanges(ranges, current.ranges)) return;
    if (ranges === 'reset') resetDate(named.extension, date);
    else setDateRanges(named.extension, date, ranges, copiedFrom);
    named.changed = true;
    savedDates.push(date);
  };

  if (input.action === 'set-date') {
    writeDate(input.date, parseRanges(input.ranges));
  } else if (input.action === 'reset-date') {
    writeDate(input.date, 'reset');
  } else if (input.action === 'save-week') {
    input.days.forEach((d) => writeDate(d.date, parseRanges(d.ranges)));
    if (input.copyForwardWeeks) {
      const monday = DateTime.fromISO(input.days[0].date).startOf('week');
      for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
        const source = monday.plus({ days: dayIndex }).toISODate()!;
        const sourceDay = resolveDay(named.extension, source);
        if (sourceDay.closedDate) continue;
        // A day set to Not working (a holiday, a day off) is not copied, like a Closed Date.
        const sourceNotWorking = isNotWorkingChange(named.extension, source);
        for (let week = 1; week <= input.copyForwardWeeks; week++) {
          const target = monday.plus({ days: dayIndex + 7 * week }).toISODate()!;
          const targetDay = resolveDay(named.extension, target);
          if (sourceNotWorking) skipped.push({ date: target, reason: 'not-working' });
          else if (targetDay.closedDate) skipped.push({ date: target, reason: 'closed-date' });
          else if (targetDay.changed && !isCopiedDay(named.extension, target)) {
            skipped.push({ date: target, reason: 'already-changed' });
          } else writeDate(target, sourceDay.ranges, source);
        }
      }
    }
  } else {
    for (const [weekday, ranges] of Object.entries(input.week) as [DOW, typeof input.week.monday][]) {
      setNormalWeekday(named.extension, weekday, parseRanges(ranges ?? []));
      named.changed = true;
    }
  }

  if (named.changed) {
    await oystehr.fhir.transaction({ requests: [makePutRequest(named)] });
  }
  return { updatedScheduleIds: named.changed ? [named.schedule.id] : [], savedDates, skipped };
};

/** PUT with If-Match, so a concurrent edit of the same Schedule fails instead of being overwritten. */
const makePutRequest = ({ schedule, extension }: EditableSchedule): BatchInputPutRequest<Schedule> => ({
  method: 'PUT',
  url: `/Schedule/${schedule.id}`,
  resource: {
    ...schedule,
    extension: [
      ...(schedule.extension ?? []).filter((ext) => ext.url !== SCHEDULE_EXTENSION_URL),
      { url: SCHEDULE_EXTENSION_URL, valueString: JSON.stringify(extension) },
    ],
  },
  ...(schedule.meta?.versionId && { ifMatch: `W/"${schedule.meta.versionId}"` }),
});

/** The named Schedule, which must be a provider (PractitionerRole) schedule at a Location. */
const loadProviderSchedule = async (oystehr: Oystehr, scheduleId: string): Promise<EditableSchedule> => {
  const found = (
    await oystehr.fhir.search<Schedule | PractitionerRole>({
      resourceType: 'Schedule',
      params: [
        { name: '_id', value: scheduleId },
        { name: '_include', value: 'Schedule:actor:PractitionerRole' },
      ],
    })
  ).unbundle();
  const schedule = found.find((r): r is Schedule => r.resourceType === 'Schedule' && r.id === scheduleId);
  if (!schedule?.id) throw SCHEDULE_NOT_FOUND_ERROR;
  const role = found.find(
    (r): r is PractitionerRole =>
      r.resourceType === 'PractitionerRole' && `PractitionerRole/${r.id}` === schedule.actor?.[0]?.reference
  );
  if (
    !role ||
    !getIdFromReference(role.practitioner?.reference) ||
    !getIdFromReference(role.location?.[0]?.reference)
  ) {
    throw INVALID_INPUT_ERROR('Hours can only be saved here for a provider schedule at a location');
  }
  return toEditable(schedule);
};

const toEditable = (schedule: Schedule): EditableSchedule => {
  const extension = getScheduleExtension(schedule);
  if (!schedule.id || !extension) throw SCHEDULE_NOT_FOUND_ERROR;
  return { schedule: schedule as Schedule & { id: string }, extension, changed: false };
};

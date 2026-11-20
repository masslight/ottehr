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
import { normalRangesForWeekday, parseRanges, resetDate, resolveDay, setDateRanges, setNormalWeekday } from '../shared';

let m2mToken: string;

const ZAMBDA_NAME = 'save-provider-hours';

/**
 * Changes a provider's hours from the Schedule page (Edit hours) or Admin (normal week). Administrator,
 * Manager and Customer Support only. A change for a date or weekday goes to the named schedule and to the
 * provider's other schedules at the same location whose hours for that date/weekday match it; schedules with
 * different hours (e.g. a "Well" schedule with its own afternoon) are left alone.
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

/** 10-minute steps, end after start, no overlaps — for every list of ranges in the request. */
export const validateAllRanges = (input: SaveProviderHoursInput): void => {
  const lists: { label: string; ranges: unknown }[] = [];
  if (input.action === 'set-date') lists.push({ label: input.date, ranges: input.ranges });
  if (input.action === 'save-week') {
    input.days.forEach((d) => lists.push({ label: d.date, ranges: d.ranges }));
    const week = DateTime.fromISO(input.days[0].date).startOf('week').toISODate();
    if (input.days.some((d) => DateTime.fromISO(d.date).startOf('week').toISODate() !== week)) {
      throw INVALID_INPUT_ERROR('"days" must all be in the same Monday–Sunday week');
    }
    if (new Set(input.days.map((d) => d.date)).size !== input.days.length) {
      throw INVALID_INPUT_ERROR('"days" must not repeat a date');
    }
  }
  if (input.action === 'set-normal-week') {
    Object.entries(input.week).forEach(([weekday, ranges]) => lists.push({ label: weekday, ranges }));
  }
  for (const { label, ranges } of lists) {
    const error = validateScheduleRanges(ranges);
    if (error) throw INVALID_INPUT_ERROR(`Hours for ${label}: ${error}`);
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
  const { named, peers } = await loadScheduleWithPeers(oystehr, input.scheduleId);
  const timezone = getTimezone(named.schedule);
  const today = DateTime.now().setZone(timezone).toISODate()!;
  const savedDates: string[] = [];
  const skipped: SaveProviderHoursResponse['skipped'] = [];

  // The named schedule plus each peer whose hours for this date match the named schedule's.
  const targetsForDate = (date: string): EditableSchedule[] => {
    const namedRanges = resolveDay(named.extension, date).ranges;
    return [
      named,
      ...peers.filter((p) => {
        const resolved = resolveDay(p.extension, date);
        return !resolved.closedDate && sameRanges(resolved.ranges, namedRanges);
      }),
    ];
  };
  const writeDate = (date: string, ranges: MinuteRange[] | 'reset'): void => {
    if (date < today) {
      skipped.push({ date, reason: 'past' });
      return;
    }
    if (resolveDay(named.extension, date).closedDate) {
      skipped.push({ date, reason: 'closed-date' });
      return;
    }
    for (const target of targetsForDate(date)) {
      if (ranges === 'reset') resetDate(target.extension, date);
      else setDateRanges(target.extension, date, ranges);
      target.changed = true;
    }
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
        for (let week = 1; week <= input.copyForwardWeeks; week++) {
          const target = monday.plus({ days: dayIndex + 7 * week }).toISODate()!;
          const targetDay = resolveDay(named.extension, target);
          if (targetDay.closedDate) skipped.push({ date: target, reason: 'closed-date' });
          else if (targetDay.changed) skipped.push({ date: target, reason: 'already-changed' });
          else writeDate(target, sourceDay.ranges);
        }
      }
    }
  } else {
    for (const [weekday, ranges] of Object.entries(input.week) as [DOW, typeof input.week.monday][]) {
      const parsed = parseRanges(ranges ?? []);
      const namedNormal = normalRangesForWeekday(named.extension, weekday);
      for (const target of [
        named,
        ...peers.filter((p) => sameRanges(normalRangesForWeekday(p.extension, weekday), namedNormal)),
      ]) {
        setNormalWeekday(target.extension, weekday, parsed);
        target.changed = true;
      }
    }
  }

  const changed = [named, ...peers].filter((s) => s.changed);
  if (changed.length > 0) {
    await oystehr.fhir.transaction({ requests: changed.map(makePutRequest) });
  }
  return { updatedScheduleIds: changed.map((s) => s.schedule.id), savedDates, skipped };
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

/**
 * The named provider Schedule and the same practitioner's other active schedules at the same Location. Only the
 * validated scheduleId comes from the client; every other search value is read off the FHIR results.
 */
const loadScheduleWithPeers = async (
  oystehr: Oystehr,
  scheduleId: string
): Promise<{ named: EditableSchedule; peers: EditableSchedule[] }> => {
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
  const practitionerId = getIdFromReference(role?.practitioner?.reference);
  const locationId = getIdFromReference(role?.location?.[0]?.reference);
  if (!role || !practitionerId || !locationId) {
    throw INVALID_INPUT_ERROR('Hours can only be saved here for a provider schedule at a location');
  }
  const named = toEditable(schedule);

  const peerResources = (
    await oystehr.fhir.search<Schedule | PractitionerRole>({
      resourceType: 'PractitionerRole',
      params: [
        { name: 'practitioner', value: `Practitioner/${practitionerId}` },
        { name: 'location', value: `Location/${locationId}` },
        { name: 'active', value: 'true' },
        { name: '_revinclude', value: 'Schedule:actor:PractitionerRole' },
      ],
    })
  ).unbundle();
  const peerRoleRefs = new Set(
    peerResources.filter((r) => r.resourceType === 'PractitionerRole').map((r) => `PractitionerRole/${r.id}`)
  );
  const peers = peerResources
    .filter(
      (r): r is Schedule =>
        r.resourceType === 'Schedule' &&
        r.id !== scheduleId &&
        r.active !== false &&
        peerRoleRefs.has(r.actor?.[0]?.reference ?? '')
    )
    .map(toEditable);
  return { named, peers };
};

const toEditable = (schedule: Schedule): EditableSchedule => {
  const extension = getScheduleExtension(schedule);
  if (!schedule.id || !extension) throw SCHEDULE_NOT_FOUND_ERROR;
  return { schedule: schedule as Schedule & { id: string }, extension, changed: false };
};

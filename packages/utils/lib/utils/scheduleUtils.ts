import Oystehr, { BatchInputDeleteRequest, BatchInputRequest } from '@oystehr/sdk';
import {
  Appointment,
  Coding,
  Encounter,
  FhirResource,
  HealthcareService,
  Location,
  LocationHoursOfOperation,
  Practitioner,
  PractitionerRole,
  Schedule,
  Slot,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import {
  BookableScheduleData,
  DEFAULT_APPOINTMENT_LENGTH_MINUTES,
  makeBookingOriginExtensionEntry,
  makeSlotAtLocationExtensionEntry,
  makeSlotBookedViaGroupExtensionEntry,
  SCHEDULE_AT_LOCATION_EXTENSION_URL,
  SCHEDULE_EXTENSION_URL,
  SCHEDULE_NUM_DAYS,
  ScheduleAndOwner,
  ScheduleStrategy,
  SLOT_AT_LOCATION_EXTENSION_URL,
  SLOT_BOOKED_VIA_GROUP_EXTENSION_URL,
  SLOT_BOOKING_FLOW_ORIGIN_EXTENSION_URL,
  SLOT_BUSY_TENTATIVE_EXPIRATION_MINUTES,
  SLOT_POST_TELEMED_APPOINTMENT_TYPE_CODING,
  SLOT_WALKIN_APPOINTMENT_TYPE_CODING,
  SlotServiceCategory,
  TIMEZONE_EXTENSION_URL,
  WALKIN_APPOINTMENT_TYPE_CODE,
} from '../fhir/constants';
import { SERVICE_CATEGORY_SYSTEM } from '../fhir/constants';
import { isAnnotationFollowupEncounter } from '../fhir/encounter';
import { codingContainedInList, scheduleStrategyForHealthcareService } from '../fhir/helpers';
import { isLocationVirtual, locationSupportsServiceMode } from '../fhir/location';
import { getFullName } from '../fhir/patient';
import { getIdFromReference } from '../fhir/reference';
import { getPatchOperationForNewMetaTag } from '../fhir/resourcePatch';
import { resolveServiceCategory } from '../fhir/serviceCategoryResolution';
import { ServiceCategoryCode } from '../ottehr-config/booking';
import { CreateSlotParams } from '../types/api/prebook-create-appointment/prebook-create-appointment.types';
import { ScheduleOwnerFhirResource } from '../types/api/schedules';
import { Closure, ClosureType, OVERRIDE_DATE_FORMAT, ScheduleType, ServiceMode, Timezone } from '../types/common';
import { TIMEZONES } from '../types/constants';
import { VisitType } from '../types/data/telemed/appointments/create-appointment.types';
import { mapWithConcurrency } from './concurrency';
import { getDateTimeFromDateAndTime } from './date';
import { convertCapacityListToBucketedTimeSlots, createMinimumAndMaximumTime, distributeTimeSlots } from './dateUtils';
import {
  fitsInsideOneRange,
  getDayRangesInMinutes,
  providerCapacityForRanges,
  SCHEDULE_RANGE_STEP_MINUTES,
} from './scheduleRanges';

/** A provider schedule: one person at one location (Schedule.actor is a PractitionerRole). */
export const isPractitionerRoleSchedule = (schedule: Pick<Schedule, 'actor'>): boolean =>
  (schedule.actor ?? []).some((actor) => actor.reference?.startsWith('PractitionerRole/'));

/** A group's own schedule (Schedule.actor is a HealthcareService). */
export const isGroupSchedule = (schedule: Pick<Schedule, 'actor'>): boolean =>
  (schedule.actor ?? []).some((actor) => actor.reference?.startsWith('HealthcareService/'));

const SCHEDULE_BUSY_SLOTS_CONCURRENCY = 5;

export interface WaitTimeRange {
  low: number;
  high: number;
}

export type DOW = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
export type HourOfDay =
  | 0
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14
  | 15
  | 16
  | 17
  | 18
  | 19
  | 20
  | 21
  | 22
  | 23;

export interface Capacity {
  hour: HourOfDay;
  /**
   * Legacy field: total bookings per hour assuming the old 15-minute slot
   * cadence. Readers that haven't been updated for per-category durations
   * still consume this. New code prefers `providers` when present.
   */
  capacity: number;
  /**
   * Concurrent providers on shift for this hour. Supports fractional values
   * (e.g. 1.5 for one full-time + one half-time provider) to express partial
   * coverage. Used for Practitioner schedules. Slot generation derives
   * per-slot capacity from:
   *   totalBookings = floor(providers * 60 / slotLength)
   * and distributes those across time-buckets in the hour.
   */
  providers?: number;
  /**
   * Prebook slots offered this hour (demand cap semantic). Used for Location
   * schedules, where admins think in terms of "I'll offer N prebook
   * appointments this hour" rather than "N providers on shift." At
   * slot-generation time this is translated into an equivalent concurrent
   * provider count per visit length:
   *   providersEquivalent = prebookSlots * slotLength / 60
   * (so 4 slots × 15-min = 1 provider, 4 slots × 30-min = 2 providers, etc.)
   */
  prebookSlots?: number;
}

/** One stretch of working time in a day, "HH:mm" on 10-minute steps (end may be "24:00"). */
export interface ScheduleTimeRange {
  start: string;
  end: string;
}

export interface ScheduleDay {
  open: HourOfDay;
  close: HourOfDay | 24;
  openingBuffer: number;
  closingBuffer: number;
  workingDay: boolean;
  hours: Capacity[];
  /**
   * Optional working stretches for the day (see scheduleRanges.ts). When present they are the day's hours:
   * every offered slot lies fully inside one range, and on a PractitionerRole schedule capacity is 1 (one
   * person) and `hours` is ignored. `open`/`close`/buffers are still written, rounded out, for legacy readers.
   */
  ranges?: ScheduleTimeRange[];
}

export interface ScheduleOverrideDay {
  open: HourOfDay;
  close: HourOfDay | 24;
  openingBuffer: number;
  closingBuffer: number;
  hours: Capacity[];
  /** Same meaning as ScheduleDay.ranges, for this one date. */
  ranges?: ScheduleTimeRange[];
  /** Set when the Schedule page's copy forward wrote this date (the source date, yyyy-MM-dd); a later copy may replace it. */
  copiedFrom?: string;
}

export type DailySchedule = Record<DOW, ScheduleDay>;
export type ScheduleOverrides = Record<string, ScheduleOverrideDay>;

export interface ScheduleExtension {
  schedule: DailySchedule;
  scheduleOverrides: ScheduleOverrides;
  closures: Closure[] | undefined;
  slotLength?: number;
}

export interface ScheduleDTOOwner {
  type: FhirResource['resourceType'];
  id: string;
  name: string;
  slug: string;
  active: boolean;
  detailText?: string; // to take place of Location.address.line[0]
  // NOTE: not the source of truth for displayed hours. Operating hours live in the
  // Schedule extension (edited on the Schedule tab); every UI that shows "hours"
  // reads that via getHoursOfOperationForToday. This mirrors Location.hoursOfOperation,
  // which currently has no reader — do NOT add a Location.hoursOfOperation editor, as
  // it would create a second, competing source of truth.
  hoursOfOperation?: Location['hoursOfOperation'];
  timezone: Timezone;
  isVirtual?: boolean;
  /**
   * Location owners only — whether the Location should surface in in-person
   * contexts. Independent of `isVirtual`: a Location may be both. Defaults to
   * `!isVirtual` for legacy Locations with no explicit in-person marker.
   */
  isInPerson?: boolean;
  /**
   * Location owners only — true when the Location was created through the EHR
   * admin "Add location" UI (carries the manually-created marker extension).
   * The admin is allowed to edit the slug of such Locations; terraform-managed
   * Location slugs stay read-only.
   */
  isManuallyCreated?: boolean;
  /** PR owners only — IDs of HealthcareService resources this role offers. */
  healthcareServiceIds?: string[];
  /**
   * PR owners only — when true, the role is treated as offering every service
   * category in the system. Replaces the implicit-empty-array semantic that
   * used to mean "all services" but was inconsistently honored across read
   * sites. Defaults to false (admin opts in explicitly).
   */
  allCategories?: boolean;
  /** PR owners only — id of the Location this role is bound to. */
  locationId?: string;
  /**
   * PR owners only — admin-editable schedule display name.
   * Empty/undefined when not set; callers fall back to "<Practitioner> @ <Location>".
   */
  displayName?: string;
  stripeAccountId?: string;
  advapacsLocationId?: string;
  rooms?: string[];
  description?: string;
  address?: Location['address'];
  telecom?: Location['telecom'];
  reviewLink?: string;
}
export interface ScheduleDTO {
  id: string;
  owner: ScheduleDTOOwner;
  timezone: Timezone;
  schema: ScheduleExtension;
  bookingLink?: string;
  active: boolean;
}

export type SlotCapacityMap = { [slot: string]: number };

export interface SlotOwner {
  resourceType: string;
  id: string;
  name: string;
}

export interface SlotListItem {
  slot: Slot;
  owner: SlotOwner;
  timezone: Timezone;
}

export const mapSlotListItemToStartTimesArray = (items: SlotListItem[]): string[] => {
  return items.map((item) => {
    if (!item.slot.start) {
      console.error('Slot does not have start time', item);
      throw new Error('All slots must have a start time');
    }
    return item.slot.start;
  });
};

export async function getWaitingMinutesAtSchedule(
  oystehr: Oystehr,
  now: DateTime,
  schedule: Location | Practitioner | PractitionerRole | HealthcareService
): Promise<number> {
  const timezone = getTimezone(schedule);
  const nowForTimezone = now.setZone(timezone);
  const longestWaitingPatientAtLocationSearchParams = [
    { name: 'status', value: 'arrived' },
    { name: '_include', value: 'Encounter:appointment' },
    { name: 'appointment.date', value: `ge${nowForTimezone.startOf('day').toISO()}` },
    { name: '_sort', value: 'date' },
  ];
  if (schedule.resourceType === 'Location') {
    longestWaitingPatientAtLocationSearchParams.push({ name: 'location', value: `Location/${schedule.id}` });
  }
  if (schedule.resourceType === 'Practitioner') {
    longestWaitingPatientAtLocationSearchParams.push({ name: 'practitioner', value: `Practitioner/${schedule.id}` });
  }
  console.log('searching for longest waiting patient');
  console.time('get_longest_waiting_patient');
  const searchForLongestWaitingPatient = (
    await oystehr.fhir.search<Encounter>({
      resourceType: 'Encounter',
      params: longestWaitingPatientAtLocationSearchParams,
    })
  ).unbundle();
  console.timeEnd('get_longest_waiting_patient');

  const arrivedEncounters = searchForLongestWaitingPatient.filter(
    (resource) => resource.resourceType === 'Encounter' && !isAnnotationFollowupEncounter(resource)
  );

  return getWaitingMinutes(nowForTimezone, arrivedEncounters);
}

const getEncounterArrivedStart = (encounter: Encounter): DateTime | undefined => {
  const arrivedStatus = encounter.statusHistory?.find((h) => h.status === 'arrived');
  if (arrivedStatus?.period.start) return DateTime.fromISO(arrivedStatus?.period.start);
  return;
};

export function getWaitingMinutes(now: DateTime, encounters: Encounter[]): number {
  console.log('reducing encounter search to find longest wait time');
  const longestWait = encounters.reduce((longestWaitAcc: DateTime | undefined, encounter) => {
    const curEncounterStart = getEncounterArrivedStart(encounter);
    if (longestWaitAcc && curEncounterStart) {
      if (curEncounterStart.diff(longestWaitAcc).as('minutes') < 0) {
        longestWaitAcc = curEncounterStart;
      }
    } else if (curEncounterStart) {
      longestWaitAcc = curEncounterStart;
    }
    return longestWaitAcc;
  }, undefined);

  if (!longestWait) {
    console.log('could not find an appointment for the longest waiting patient based on search params');
    console.log('set waiting time to 0 minutes');
    return 0;
  }

  console.log('set waiting time based on longest waiting time');
  console.log('longestWait', longestWait);
  const waitingMinutes = Math.round(now.diff(longestWait).as('minutes') || 0);

  return waitingMinutes;
}

export function getScheduleExtension(
  scheduleResource: Location | Practitioner | PractitionerRole | HealthcareService | Schedule
): ScheduleExtension | undefined {
  const scheduleExtension = scheduleResource?.extension?.find(function (extensionTemp) {
    return extensionTemp.url === SCHEDULE_EXTENSION_URL;
  })?.valueString;

  if (!scheduleExtension) return undefined;

  const { schedule, scheduleOverrides, closures, slotLength } = JSON.parse(scheduleExtension) as ScheduleExtension;
  return { schedule, scheduleOverrides, closures, slotLength };
}

export function getTimezone(
  schedule: Pick<
    Location | Practitioner | PractitionerRole | HealthcareService | Schedule,
    'extension' | 'resourceType' | 'id'
  >
): Timezone {
  const timezone = schedule.extension?.find((extensionTemp) => extensionTemp.url === TIMEZONE_EXTENSION_URL)
    ?.valueString;
  if (!timezone) {
    return TIMEZONES[0];
  }
  return timezone;
}

// The calendar day (yyyy-MM-dd) of an appointment in its location's timezone. This is the date of service used for
// claims and eligibility checks, so both agree on which day a visit that crosses midnight UTC belongs to.
export function getLocalDateOfService(appointmentStart: string, location: Location | undefined): string {
  const timezone = location ? getTimezone(location) : TIMEZONES[0];
  return DateTime.fromISO(appointmentStart).setZone(timezone).toISODate()!;
}

// creates a map where each open hour in the day's schedule is a key and the capacity for that hour is the value
export function getSlotCapacityMapForDayAndSchedule(
  now: DateTime,
  schedule: DailySchedule,
  scheduleOverrides: ScheduleOverrides,
  closures: Closure[] | undefined,
  slotLength?: number,
  cadenceMinutes?: number,
  /** True for PractitionerRole schedules: a day with `ranges` has capacity 1 (one person), not the hours table. */
  providerCapacity?: boolean,
  /** EHR staff booking on a provider's or a group's own schedule: starts step every 10 minutes whatever the Cadence. */
  staffRows?: boolean
): SlotCapacityMap {
  let openingTime: HourOfDay | null = null;
  let closingTime: HourOfDay | 24 | null = null;
  let scheduleCapacityList: Capacity[] = [];
  let dayString = now.toFormat(OVERRIDE_DATE_FORMAT);

  //console.log('day:', dayString, 'closures:', closures);
  if (closures) {
    for (const closure of closures) {
      if (closure.type === ClosureType.OneDay && closure.start === dayString) {
        return {};
      } else if (closure.type === ClosureType.Period) {
        const startClosure = DateTime.fromFormat(closure.start, OVERRIDE_DATE_FORMAT, { zone: now.zone }).startOf(
          'day'
        );
        const endClosure = DateTime.fromFormat(closure.end, OVERRIDE_DATE_FORMAT, { zone: now.zone }).endOf('day');
        if (now >= startClosure && now <= endClosure) {
          return {};
        }
      }
    }
  }

  const scheduleOverridden = Object.keys(scheduleOverrides).find((overrideTemp) => overrideTemp === dayString);
  //console.log('day:', dayString, 'overrides:', Object.keys(scheduleOverrides));

  let scheduleTemp = scheduleOverrides;
  if (!scheduleOverridden) {
    dayString = now.weekdayLong?.toLowerCase() || '';
    scheduleTemp = schedule;

    if (!schedule[dayString as DOW].workingDay) {
      return {};
    }
  }

  openingTime = scheduleTemp[dayString].open;
  closingTime = scheduleTemp[dayString].close === 0 && openingTime !== 0 ? 24 : scheduleTemp[dayString].close;
  const openingBuffer = scheduleTemp[dayString].openingBuffer;
  const closingBuffer = scheduleTemp[dayString].closingBuffer;
  scheduleCapacityList = scheduleTemp[dayString].hours;
  const dayRanges = getDayRangesInMinutes(scheduleTemp[dayString]);
  if (dayRanges && providerCapacity) {
    scheduleCapacityList = providerCapacityForRanges(dayRanges);
  }

  let openingDateAndTime: DateTime;
  let closingDateAndTime: DateTime;

  if (openingTime !== undefined) {
    openingDateAndTime = getDateTimeFromDateAndTime(now, openingTime);
  } else {
    console.log('location missing opening time');
    throw Error('error getting available time slots, location has no opening time');
  }
  if (closingTime !== undefined) {
    closingDateAndTime = getDateTimeFromDateAndTime(now, closingTime);
  } else {
    console.log('location missing closing time');
    throw Error('error getting available time slots, location has no opening time');
  }
  let timeSlots: SlotCapacityMap = {};
  //console.log('schedule capacity list', scheduleCapacityList);

  // Provider hours start on 10-minute steps (8:30, 1:50). With the service's Cadence on Default, starts step
  // every 10 minutes so a visit can start when the hours do, but only when the length is a multiple of 10
  // (a 15-min visit on a 10-min step leaves 5-minute holes). An explicit Cadence still wins.
  // Staff booking from the Schedule page may start on any open 10-minute row, also on provider days still in
  // whole hours and on a group's own schedule (its per-hour count still applies).
  const dayCadenceMinutes =
    staffRows ||
    (providerCapacity &&
      dayRanges &&
      !(cadenceMinutes && cadenceMinutes > 0) &&
      (slotLength ?? DEFAULT_APPOINTMENT_LENGTH_MINUTES) % SCHEDULE_RANGE_STEP_MINUTES === 0)
      ? SCHEDULE_RANGE_STEP_MINUTES
      : cadenceMinutes;
  timeSlots = convertCapacityListToBucketedTimeSlots(scheduleCapacityList, now, slotLength, dayCadenceMinutes);

  const buffered = applyBuffersToSlots({
    slots: timeSlots,
    openingBufferMinutes: openingBuffer,
    closingBufferMinutes: closingBuffer,
    openingTime: openingDateAndTime,
    closingTime: closingDateAndTime,
    now,
    slotLengthMinutes: slotLength,
  });

  if (!dayRanges) return buffered;
  // Each offered slot must lie fully inside one of the day's ranges.
  const lengthForRanges = slotLength ?? DEFAULT_APPOINTMENT_LENGTH_MINUTES;
  return Object.fromEntries(
    Object.entries(buffered).filter(([startISO]) => {
      // Wall-clock minute of the day in the schedule's zone (correct on DST days too).
      const start = DateTime.fromISO(startISO, { zone: now.zone });
      return fitsInsideOneRange(start.hour * 60 + start.minute, lengthForRanges, dayRanges);
    })
  );
}

interface RemoveBusySlotsInput {
  slotCapacityMap: SlotCapacityMap;
  busySlots: Slot[];
  /** When set, busy-slot subtraction uses time-window overlap rather than exact start-time match. */
  slotLengthMinutes?: number;
  // buffer? leaving this out for now as it's not clear it's needed
}

export const removeBusySlots = (input: RemoveBusySlotsInput): string[] => {
  const { slotCapacityMap: timeSlots, busySlots, slotLengthMinutes } = input;
  return distributeTimeSlots(timeSlots, [], busySlots, slotLengthMinutes);
};

export function getPostTelemedSlots(now: DateTime, scheduleResource: Schedule, appointments: Appointment[]): string[] {
  const { schedule } = getScheduleExtension(scheduleResource) || { schedule: undefined };
  const timezone = getTimezone(scheduleResource);
  const nowForTimezone = now.setZone(timezone);

  console.log('getting telemed slots for today');
  const todaySlots = getSlotsForDayPostTelemed(nowForTimezone, schedule, appointments);
  console.log('getting telemed slots for tomorrow');
  const tomorrowSlots = getSlotsForDayPostTelemed(
    nowForTimezone.plus({ day: 1 }).startOf('day'),
    schedule,
    appointments
  );
  return [...todaySlots, ...tomorrowSlots];
}

function getSlotsForDayPostTelemed(
  day: DateTime,
  schedule: DailySchedule | undefined,
  appointments: Appointment[]
): string[] {
  if (!schedule) {
    return [];
  }
  const dayString = day.weekdayLong?.toLowerCase() as DOW;
  const openingTime = schedule[dayString].open;
  const openingDateAndTime = getDateTimeFromDateAndTime(day, openingTime);
  const closingTime = schedule[dayString].close === 0 && openingTime !== 0 ? 24 : schedule[dayString].close;
  const closingDateAndTime = getDateTimeFromDateAndTime(day, closingTime);
  const timeToStartSlots =
    day > openingDateAndTime
      ? day.set({ minute: Math.ceil(day.minute / 30) * 30 }).startOf('minute')
      : openingDateAndTime;
  const timeSlots: { [slot: string]: number } = {};
  for (let temp = timeToStartSlots; temp < closingDateAndTime; temp = temp.plus({ minutes: 30 })) {
    const tempTime = temp.toISO() || '';
    timeSlots[tempTime] = 1;
  }

  return distributeTimeSlots(timeSlots, appointments, []);
}

interface GetSlotCapacityMapInput {
  now: DateTime;
  finishDate: DateTime;
  scheduleExtension: ScheduleExtension;
  timezone: string;
  log?: boolean;
  /**
   * Slot length override (minutes). When set, wins over the ScheduleExtension's
   * stored slotLength. Used by iteration-2 code to drive slot bucket sizing
   * from the patient's chosen service category duration.
   */
  slotLengthOverride?: number;
  /**
   * Slot cadence (minutes). Step between offered slot start times. When set,
   * wins over the gcd(slotLength, 60) default — e.g. a group with 45-min
   * slots and cadenceMinutes=15 offers starts at :00, :15, :30, :45.
   */
  cadenceMinutes?: number;
  /** True for PractitionerRole schedules — see getSlotCapacityMapForDayAndSchedule. */
  providerCapacity?: boolean;
  /** See getSlotCapacityMapForDayAndSchedule. */
  staffRows?: boolean;
}
// returns all slots given current time, schedule, and timezone, irrespective of booked/busy status of any of those slots
export const getAllSlotsAsCapacityMap = (input: GetSlotCapacityMapInput): SlotCapacityMap => {
  const {
    now,
    finishDate,
    scheduleExtension,
    timezone,
    slotLengthOverride,
    cadenceMinutes,
    providerCapacity,
    staffRows,
  } = input;
  const { schedule, scheduleOverrides, closures, slotLength: extensionSlotLength } = scheduleExtension;
  const slotLength = slotLengthOverride ?? extensionSlotLength;
  const nowForTimezone = DateTime.fromFormat(now.setZone(timezone).toFormat('MM/dd/yyyy'), 'MM/dd/yyyy', {
    zone: timezone,
  }).startOf('day');
  const finishDateForTimezone = DateTime.fromFormat(finishDate.setZone(timezone).toFormat('MM/dd/yyyy'), 'MM/dd/yyyy', {
    zone: timezone,
  });

  let currentDayTemp = nowForTimezone;
  let slots = {};
  while (currentDayTemp < finishDateForTimezone) {
    const slotsTemp = getSlotCapacityMapForDayAndSchedule(
      currentDayTemp,
      schedule,
      scheduleOverrides,
      closures,
      slotLength,
      cadenceMinutes,
      providerCapacity,
      staffRows
    );
    slots = { ...slots, ...slotsTemp };
    currentDayTemp = currentDayTemp.plus({ days: 1 }).startOf('day');
  }

  if (input.log) {
    console.log('all slots', JSON.stringify(slots, null, 2));
  }

  return Object.fromEntries(
    // normalize the timezone of the keys
    Object.entries(slots).map(([key, value]) => {
      return [DateTime.fromISO(key).setZone(timezone).toISO()!, value];
    })
  ) as SlotCapacityMap;
};

export interface GetAvailableSlotsInput {
  now: DateTime;
  numDays: number;
  schedule: Schedule;
  busySlots: Slot[]; // todo 1.8: add these in upstream
  /** Slot duration in minutes. Used for bucket sizing and time-window busy subtraction. */
  slotLengthMinutes?: number;
  /** Cadence override (minutes) between offered slot start times. */
  cadenceMinutes?: number;
  /** See getSlotCapacityMapForDayAndSchedule. */
  staffRows?: boolean;
}

// returns a list of available slots for the next numDays
export function getAvailableSlots(input: GetAvailableSlotsInput): string[] {
  console.time('getAvailableSlots');
  const { now, numDays, schedule, busySlots, slotLengthMinutes, cadenceMinutes, staffRows } = input;
  const timezone = getTimezone(schedule);
  const scheduleExtension = getScheduleExtension(schedule);
  if (!scheduleExtension) {
    throw new Error('Schedule does not have schedule');
  }
  if (!timezone) {
    throw new Error('Schedule does not have a timezone');
  }
  // literally all slots based on open, close, buffers and capacity
  // no appointments or busy slots have been factored in
  console.log('finish date for available slots:', now.setZone(timezone).startOf('day').plus({ days: numDays }).toISO());
  const slotCapacityMap = getAllSlotsAsCapacityMap({
    now,
    finishDate: now.setZone(timezone).startOf('day').plus({ days: numDays }),
    scheduleExtension,
    timezone,
    slotLengthOverride: slotLengthMinutes,
    cadenceMinutes,
    providerCapacity: isPractitionerRoleSchedule(schedule),
    // The Schedule page books providers and groups' own schedules; Location schedules keep their grid.
    staffRows: staffRows && (isPractitionerRoleSchedule(schedule) || isGroupSchedule(schedule)),
  });

  // console.log('slotCapacityMap', JSON.stringify(slotCapacityMap, null, 2));

  const availableSlots = removeBusySlots({
    slotCapacityMap,
    busySlots,
    slotLengthMinutes,
  });
  console.timeEnd('getAvailableSlots');

  return availableSlots;
}

export async function deleteSpecificBusySlot(start: string, locationID: string, oystehr: Oystehr): Promise<void> {
  console.log(`searching for busy-tentative slot with time ${start}`);
  const slotResources = (
    await oystehr.fhir.search<Slot>({
      resourceType: 'Slot',
      params: [
        {
          name: 'schedule.actor',
          value: `Location/${locationID}`,
        },
        {
          name: 'status',
          value: 'busy-tentative',
        },
        { name: 'start', value: start },
        { name: '_count', value: '1000' },
      ],
    })
  ).unbundle();
  // only delete one busy-tentative slot for this time
  if (slotResources.length > 0 && slotResources[0].id) {
    console.log('deleting slot: ', JSON.stringify(slotResources[0]));
    await oystehr.fhir.delete({
      resourceType: 'Slot',
      id: slotResources[0].id,
    });
  } else {
    console.log('no slot to delete');
  }
}

export async function findOrCreateSchedule(
  oystehr: Oystehr,
  scheduleResource: Location | Practitioner | HealthcareService
): Promise<Schedule> {
  let schedule: Schedule;
  console.log(`searching for schedule resource for ${scheduleResource.resourceType}`, scheduleResource.id);
  const scheduleResources = (
    await oystehr.fhir.search<Schedule>({
      resourceType: 'Schedule',
      params: [
        {
          name: 'actor',
          value: `${scheduleResource.resourceType}/${scheduleResource.id}`,
        },
      ],
    })
  ).unbundle();
  if (scheduleResources.length === 0) {
    console.log('no schedule resource found, creating one');
    schedule = await oystehr.fhir.create({
      resourceType: 'Schedule',
      actor: [
        {
          type: scheduleResource.resourceType,
          reference: `${scheduleResource.resourceType}/${scheduleResource.id}`,
        },
      ],
    });
  } else {
    schedule = scheduleResources[0];
  }
  console.log(`schedule id ${scheduleResource.resourceType}`, schedule.id);
  return schedule;
}

export async function makeSlotTentativelyBusy(
  slotTime: string,
  scheduleResource: Location | Practitioner | HealthcareService,
  oystehr: Oystehr
): Promise<Slot | undefined> {
  // create a slot
  console.log('creating a busy-tentative slot for time ', slotTime);
  if (!scheduleResource.id) return;
  const schedule: Schedule = await findOrCreateSchedule(oystehr, scheduleResource);
  const slotEnd = DateTime.fromISO(slotTime).plus({ minutes: 15 });
  const newSlot: Slot = await oystehr.fhir.create({
    resourceType: 'Slot',
    schedule: {
      type: 'Schedule',
      reference: `Schedule/${schedule.id}`,
    },
    start: slotTime,
    end: slotEnd.toISO() || '',
    status: 'busy-tentative',
  });
  return newSlot;
}

export async function checkBusySlots(
  oystehr: Oystehr,
  now: DateTime,
  numDays: number,
  scheduleResource: Location | Practitioner | HealthcareService
): Promise<Slot[]> {
  // convert now to location timezone
  const timeZone = getTimezone(scheduleResource);
  const nowForTimeZone = now.setZone(timeZone);
  // get iso date string for start and finnish time
  const { minimum: startTime, maximum: finishTime } = createMinimumAndMaximumTime(nowForTimeZone, numDays);

  console.log(
    `searching for busy-tentative slots based on ${scheduleResource.resourceType} ${scheduleResource.id}, for dates ${startTime} and ${finishTime}`
  );
  console.time('find_busy-tentative_slots');
  const requestParameters = [
    {
      name: 'status',
      value: 'busy-tentative',
    },
    { name: 'start', value: `ge${startTime}` },
    { name: 'start', value: `le${finishTime}` },
    { name: '_count', value: '1000' },
  ];

  if (scheduleResource.resourceType === 'Location') {
    requestParameters.push({
      name: 'schedule.actor',
      value: `Location/${scheduleResource.id}`,
    });
  }
  if (scheduleResource.resourceType === 'Practitioner') {
    requestParameters.push({
      name: 'schedule.actor',
      value: `Practitioner/${scheduleResource.id}`,
    });
  }
  if (scheduleResource.resourceType === 'HealthcareService') {
    requestParameters.push({
      name: 'schedule.actor',
      value: `HealthcareService/${scheduleResource.id}`,
    });
  }

  const slotResourcesAll = (
    await oystehr.fhir.search<Slot>({
      resourceType: 'Slot',
      params: requestParameters,
    })
  ).unbundle();
  console.timeEnd('find_busy-tentative_slots');

  // check if any have not been updated in the last 10 minutes and delete em
  const slotRequests: BatchInputRequest<Slot>[] = [];
  const slotResources: Slot[] = [];
  slotResourcesAll.forEach((slot) => {
    const lastUpdated = DateTime.fromISO(slot.meta?.lastUpdated || '');
    const minutesSinceLastUpdate = nowForTimeZone.diff(lastUpdated, 'minutes').minutes;
    if (minutesSinceLastUpdate > 10) {
      if (!slot.id) return;
      const deleteSlotRequest: BatchInputDeleteRequest = {
        method: 'DELETE',
        url: `/Slot/${slot.id}`,
      };
      slotRequests.push(deleteSlotRequest);
    } else {
      slotResources.push(slot);
    }
  });

  if (slotRequests.length > 0) {
    try {
      console.log(`deleting ${slotRequests.length} expired busy-tentative slots`);
      console.time('delete_slots_batch');
      await oystehr.fhir.batch({ requests: slotRequests });
      console.timeEnd('delete_slots_batch');
    } catch (error) {
      console.log('error deleting expired busy-tentative slots', error, JSON.stringify(error));
    }
  } else {
    console.log('no slots to delete');
  }

  console.log(`${slotResources.length} slots are tentatively busy`);
  return slotResources;
}

export async function getAppointments(
  oystehr: Oystehr,
  now: DateTime,
  numDays: number,
  scheduleResource: Location | Practitioner | HealthcareService
): Promise<Appointment[]> {
  // convert now to location timezone
  const timeZone = getTimezone(scheduleResource);
  const nowForTimeZone = now.setZone(timeZone);

  // get iso date string for start and finish
  const { minimum: startTime, maximum: finishTime } = createMinimumAndMaximumTime(nowForTimeZone, numDays);

  // search for appointment resources using the specific location and get all appointments starting today and end of finishTime
  console.log(
    `searching for appointments based on ${scheduleResource.id} ${scheduleResource.id}, for dates ${startTime} and ${finishTime}`
  );
  console.time('get_appointments_at_location');
  const appointmentParameters = [
    {
      name: 'status:not',
      value: 'cancelled',
    },
    {
      name: 'status:not',
      value: 'noshow',
    },
    { name: 'date', value: `ge${startTime}` },
    { name: 'date', value: `le${finishTime}` },
    { name: '_count', value: '1000' },
  ];

  if (scheduleResource.resourceType === 'Location') {
    appointmentParameters.push({ name: 'location', value: `Location/${scheduleResource.id}` });
  }
  if (scheduleResource.resourceType === 'Practitioner') {
    appointmentParameters.push({ name: 'practitioner', value: `Practitioner/${scheduleResource.id}` });
  }
  if (scheduleResource.resourceType === 'HealthcareService') {
    appointmentParameters.push({ name: 'actor', value: `HealthcareService/${scheduleResource.id}` });
  }
  console.log(5, appointmentParameters);

  const appointmentResources = (
    await oystehr.fhir.search<Appointment>({
      resourceType: 'Appointment',
      params: appointmentParameters,
    })
  ).unbundle();
  console.timeEnd('get_appointments_at_location');
  return appointmentResources;
}

export function filterAppointmentsByType(appointments: Appointment[], types: VisitType[]): Appointment[] {
  console.log(`filtering ${appointments.length} appointments to get ${types}`);
  const filteredAppointments = appointments.filter((appointment) => {
    const appointmentType = appointment?.appointmentType?.text as VisitType;
    if (types.includes(appointmentType)) {
      return appointment;
    }
    return;
  });
  console.log(`returning ${filteredAppointments.length} appointments`);
  return filteredAppointments;
}

export async function addWaitingMinutesToAppointment(
  appointment: Appointment,
  waitingMinutes: number,
  oystehr: Oystehr
): Promise<Appointment | undefined> {
  if (!appointment.id) {
    console.log('addWaitingMinutesToAppointment function could not get appointment id');
    return;
  }
  const tagOpForMinutes = getPatchOperationForNewMetaTag(appointment, {
    system: 'waiting-minutes-estimate',
    code: waitingMinutes.toString(),
  });
  const res: Appointment = await oystehr.fhir.patch({
    resourceType: 'Appointment',
    id: appointment.id,
    operations: [tagOpForMinutes],
  });
  return res;
}

interface GetSlotsInput {
  scheduleList: BookableScheduleData['scheduleList'];
  now: DateTime;
  numDays?: number;
  selectedDate?: string;
  originalBookingUrl?: string;
  slotExpirationBiasInSeconds?: number; // this is for testing busy-tentative slot expiration
  serviceCategories?: Coding[];
  /** Slot length in minutes. When omitted, defaults to DEFAULT_APPOINTMENT_LENGTH_MINUTES (15). */
  slotLengthMinutes?: number;
  /** Cadence (step) between offered slot start times, in minutes. */
  cadenceMinutes?: number;
  /**
   * Location the vended slots will be offered at. Stamped onto each Slot
   * via the slot-at-location extension so downstream code can read it
   * without re-resolving from Schedule.actor. Caller is expected to have
   * already narrowed the scheduleList to entries that operate at this
   * Location.
   */
  atLocationId?: string;
  /**
   * Group HealthcareService id the slots are being booked through. When
   * set, stamped onto each non-HS-actored vended Slot via the
   * slot-booked-via-group extension so downstream consumers can identify
   * the originating group without re-parsing URLs or walking the actor
   * graph. Caller is expected to set this only when the request is a
   * group booking (scheduleType === 'group').
   */
  bookedViaGroupId?: string;
}

export const getAvailableSlotsForSchedules = async (
  input: GetSlotsInput,
  oystehr: Oystehr
): Promise<{
  availableSlots: SlotListItem[];
  telemedAvailable: SlotListItem[];
}> => {
  const {
    now,
    scheduleList,
    numDays,
    selectedDate,
    originalBookingUrl,
    serviceCategories,
    slotLengthMinutes,
    cadenceMinutes,
    atLocationId,
    bookedViaGroupId,
  } = input;
  // Schedule.serviceType is not consulted for filtering — service-category
  // scoping now lives on the group (HealthcareService.type). Direct Location
  // and Provider URLs pass no filter; groups that declare categories apply
  // them upstream by including only the appropriate member schedules.
  const telemedAvailable: SlotListItem[] = [];
  const availableSlots: SlotListItem[] = [];

  const fetchBusySlotsForSchedule = async (scheduleId: string, fromISO: string, toISO: string): Promise<Slot[]> => {
    // For PR-actored Schedules, "this provider is busy" must include bookings
    // made against any of their other PRs (other locations, other service
    // mixes). One human, one calendar — see getPractitionerSchedulePeerIds.
    const peerScheduleIds = await getPractitionerSchedulePeerIds(scheduleId, oystehr);
    const allowedIdSet = new Set(peerScheduleIds);

    const getBusySlotsInput: GetSlotsInWindowInput = {
      scheduleIds: peerScheduleIds,
      fromISO,
      toISO,
      status: ['busy', 'busy-tentative', 'busy-unavailable'],
      filter: (slot: Slot) => {
        const thisMoment = DateTime.now();
        if (slot.status === 'busy-tentative') {
          const lastUpdated = DateTime.fromISO(slot.meta?.lastUpdated || '');
          if (!lastUpdated.isValid) return true;
          const minutesSinceLastUpdate = thisMoment.diff(lastUpdated, 'minutes').minutes;
          return minutesSinceLastUpdate <= SLOT_BUSY_TENTATIVE_EXPIRATION_MINUTES;
        }
        return true;
      },
    };

    const allBusySlots = await getSlotsInWindow(getBusySlotsInput, oystehr);
    return allBusySlots.filter((slot) => {
      const id = slot.schedule?.reference?.split('/')?.[1];
      return !!id && allowedIdSet.has(id) && !getSlotIsPostTelemed(slot);
    });
  };

  interface GenerateSlotsForScheduleInput {
    scheduleTemp: ScheduleAndOwner;
    startTime: DateTime;
    numDays: number;
    busySlots: Slot[];
    serviceCategories?: Coding[];
  }

  const generateSlotsForSchedule = (
    input: GenerateSlotsForScheduleInput
  ): { available: SlotListItem[]; telemed: SlotListItem[] } => {
    const { scheduleTemp, startTime, numDays, busySlots, serviceCategories } = input;
    const schedule = scheduleTemp.schedule;
    const tz = getTimezone(schedule);

    const slotStarts = getAvailableSlots({
      now: startTime,
      numDays,
      schedule,
      busySlots,
      slotLengthMinutes,
      cadenceMinutes,
    });

    const telemedTimes = getPostTelemedSlots(startTime, schedule, []);

    const available = makeSlotListItems({
      startTimes: slotStarts,
      scheduleId: schedule.id!,
      owner: scheduleTemp.owner,
      timezone: tz,
      originalBookingUrl,
      serviceCategories,
      appointmentLengthInMinutes: slotLengthMinutes,
      atLocationId,
      bookedViaGroupId,
    });

    const telemed = makeSlotListItems({
      startTimes: telemedTimes,
      scheduleId: schedule.id!,
      owner: scheduleTemp.owner,
      timezone: tz,
      originalBookingUrl,
      serviceCategories,
      atLocationId,
      bookedViaGroupId,
    });

    return { available, telemed };
  };

  // When multiple member schedules in the scheduleList produce a slot at the
  // same start time (the group case), collapse them to one. Which member wins
  // follows a least-recently-booked heuristic: the member with the fewest
  // upcoming busy slots gets the pick, so demand distributes across members
  // over time. Tiebreak: schedule id, for deterministic/stable results.
  const loadScore: Record<string, number> = {};
  for (const sao of scheduleList) {
    const sid = sao.schedule.id;
    if (!sid) continue;
    loadScore[sid] = 0; // pre-seed — actual counts populated below if we can
  }
  // Best-effort: tally upcoming busy slots per schedule. If the query fails or
  // there are no schedules to tally, loadScore stays at 0 for all and we fall
  // back to stable id-based tiebreak.
  const tallyIds = Object.keys(loadScore);
  const tallyLoadScores = async (): Promise<void> => {
    if (tallyIds.length === 0) return;
    try {
      const tallyFrom = now.toISO() ?? '';
      const tallyTo = now.plus({ days: numDays ?? SCHEDULE_NUM_DAYS }).toISO() ?? '';
      const tallied = await getSlotsInWindow(
        {
          scheduleIds: tallyIds,
          fromISO: tallyFrom,
          toISO: tallyTo,
          status: ['busy', 'busy-tentative'],
        },
        oystehr
      );
      for (const busy of tallied) {
        const sid = busy.schedule?.reference?.split('/')?.[1];
        if (sid && loadScore[sid] !== undefined) loadScore[sid] += 1;
      }
    } catch {
      // ignore — fall back to uniform scoring
    }
  };

  const getSlotScheduleId = (s: SlotListItem): string => s.slot.schedule?.reference?.split('/')?.[1] ?? '';

  const dedupeSlots = (slots: SlotListItem[]): SlotListItem[] => {
    const byTime = new Map<string, SlotListItem[]>();
    for (const s of slots) {
      const arr = byTime.get(s.slot.start) || [];
      arr.push(s);
      byTime.set(s.slot.start, arr);
    }
    const picked: SlotListItem[] = [];
    for (const [, arr] of byTime) {
      arr.sort((a, b) => {
        const sa = loadScore[getSlotScheduleId(a)] ?? 0;
        const sb = loadScore[getSlotScheduleId(b)] ?? 0;
        if (sa !== sb) return sa - sb;
        return getSlotScheduleId(a).localeCompare(getSlotScheduleId(b));
      });
      picked.push(arr[0]);
    }
    return picked.sort((a, b) => DateTime.fromISO(a.slot.start).toMillis() - DateTime.fromISO(b.slot.start).toMillis());
  };

  if (selectedDate) {
    const [, slotsBySchedule] = await Promise.all([
      tallyLoadScores(),
      mapWithConcurrency(scheduleList, SCHEDULE_BUSY_SLOTS_CONCURRENCY, async (scheduleTemp) => {
        try {
          const schedule = scheduleTemp.schedule;
          const tz = getTimezone(schedule);

          const dayStart = DateTime.fromISO(selectedDate, { zone: tz }).startOf('day').toUTC();
          const dayEnd = dayStart.plus({ days: 1 }).toUTC();

          const busySlots = await fetchBusySlotsForSchedule(schedule.id!, dayStart.toISO()!, dayEnd.toISO()!);

          return generateSlotsForSchedule({
            scheduleTemp,
            startTime: DateTime.fromISO(selectedDate, { zone: tz }).startOf('day'),
            numDays: 1,
            busySlots,
            serviceCategories,
          });
        } catch (err) {
          console.error(
            `Error trying to get slots for schedule item: Schedule/${scheduleTemp.schedule.id}`,
            JSON.stringify(err, null, 2),
            err
          );
          return undefined;
        }
      }),
    ]);

    for (const slots of slotsBySchedule) {
      if (!slots) continue;
      availableSlots.push(...slots.available);
      telemedAvailable.push(...slots.telemed);
    }

    return {
      availableSlots: dedupeSlots(availableSlots),
      telemedAvailable: dedupeSlots(telemedAvailable),
    };
  }

  const fromISO = now.toISO() ?? '';
  const toISO =
    now
      .plus({ days: numDays ?? SCHEDULE_NUM_DAYS })
      .startOf('day')
      .toISO() ?? '';

  const scheduleIds = scheduleList.map((s) => s.schedule.id!).filter((id) => !!id);
  // Guard: FHIR rejects an empty `schedule` search param. When the group
  // filter or membership resolution produces no candidate schedules, return
  // empty slot lists rather than error.
  if (scheduleIds.length === 0) {
    return {
      availableSlots: [],
      telemedAvailable: [],
    };
  }
  // Best-effort and never rejects, so it can run alongside the peer and busy-slot reads.
  const loadScoresTallied = tallyLoadScores();
  // One human, one calendar: a PractitionerRole schedule also loses time booked on that practitioner's
  // other schedules (same rule as the date-picked path and the create-appointment guard).
  // Location and group schedules have no peers, so they skip the lookup.
  const peerIdsBySchedule = new Map<string, Set<string>>(
    await Promise.all(
      scheduleList
        .filter((s) => !!s.schedule.id)
        .map(async ({ schedule }) => {
          const id = schedule.id!;
          const peers = isPractitionerRoleSchedule(schedule) ? await getPractitionerSchedulePeerIds(id, oystehr) : [id];
          return [id, new Set(peers)] as [string, Set<string>];
        })
    )
  );
  const busyScheduleIds = Array.from(new Set([...peerIdsBySchedule.values()].flatMap((ids) => [...ids])));
  const [, allBusy] = await Promise.all([
    loadScoresTallied,
    getSlotsInWindow(
      {
        scheduleIds: busyScheduleIds,
        fromISO,
        toISO,
        status: ['busy', 'busy-tentative', 'busy-unavailable'],
        filter: (slot: Slot) => {
          const thisMoment = DateTime.now().plus({ seconds: input.slotExpirationBiasInSeconds ?? 0 });
          if (slot.status === 'busy-tentative') {
            const lastUpdated = DateTime.fromISO(slot.meta?.lastUpdated || '');
            if (!lastUpdated.isValid) return true;
            const minutesSinceLastUpdate = thisMoment.diff(lastUpdated, 'minutes').minutes;
            return minutesSinceLastUpdate <= SLOT_BUSY_TENTATIVE_EXPIRATION_MINUTES;
          }
          return true;
        },
      },
      oystehr
    ),
  ]);

  for (const scheduleTemp of scheduleList) {
    try {
      const schedule = scheduleTemp.schedule;
      const peers = peerIdsBySchedule.get(schedule.id!) ?? new Set([schedule.id!]);
      const busy = allBusy.filter((slot) => {
        const id = slot.schedule?.reference?.split('/')?.[1];
        return !!id && peers.has(id) && !getSlotIsPostTelemed(slot);
      });

      const { available, telemed } = generateSlotsForSchedule({
        scheduleTemp,
        startTime: now,
        numDays: numDays ?? SCHEDULE_NUM_DAYS,
        busySlots: busy,
        serviceCategories,
      });

      availableSlots.push(...available);
      telemedAvailable.push(...telemed);
    } catch (err) {
      console.error(`Error generating slots for Schedule/${scheduleTemp.schedule.id}`, err);
    }
  }

  const filteredAvailable = availableSlots.filter((s) => DateTime.fromISO(s.slot.start) >= now);
  const filteredTelemed = telemedAvailable.filter((s) => DateTime.fromISO(s.slot.start) >= now);

  return {
    availableSlots: dedupeSlots(filteredAvailable),
    telemedAvailable: dedupeSlots(filteredTelemed),
  };
};

export const getSchedulesForGroup = (
  scheduleResource: HealthcareService,
  groupItems: (Location | Practitioner | HealthcareService)[]
): (Location | Practitioner | HealthcareService)[] => {
  const schedules: (Location | Practitioner | HealthcareService)[] = [];
  const hs = scheduleResource;
  const strategy = scheduleStrategyForHealthcareService(hs);
  if (strategy === ScheduleStrategy['owns']) {
    schedules.push(hs);
  } else if (strategy === ScheduleStrategy['poolsProviders']) {
    const providers = groupItems.filter((item) => {
      const { resourceType } = item;
      return resourceType === 'Practitioner';
    });
    schedules.push(...providers);
  } else if (strategy === ScheduleStrategy['poolsLocations']) {
    const locations = groupItems.filter((item) => {
      return item.resourceType === 'Location';
    });
    schedules.push(...locations);
  } else if (strategy === ScheduleStrategy['poolsAll']) {
    schedules.push(...groupItems);
  }
  return schedules;
};

interface MakeSlotListItemsInput {
  startTimes: string[];
  scheduleId: string;
  owner: Practitioner | PractitionerRole | Location | HealthcareService;
  timezone: Timezone;
  appointmentLengthInMinutes?: number;
  originalBookingUrl?: string;
  serviceCategories?: Coding[];
  /**
   * Location the vended slots are being offered at. When the owner is NOT
   * itself a Location, stamped onto each Slot via the slot-at-location
   * extension so create-appointment can read it directly rather than re-
   * resolving from Schedule.actor (which is ambiguous for multi-location
   * PRs and groups). When the owner IS a Location, the stamp is skipped —
   * Schedule.actor already conveys the Location, and a redundant extension
   * can only conflict or agree with that.
   */
  atLocationId?: string;
  /**
   * Group HealthcareService the patient is booking through. When the
   * scheduleType is "group" and the resolved scheduleList contains
   * non-HS-actored Schedules (the pools-providers case), stamped onto
   * each vended Slot via the slot-booked-via-group extension so
   * downstream consumers (create-appointment, capacity guard, audit) can
   * tell that a PR-actored Slot was reached through this group rather
   * than directly. Skipped when the owner IS the group HS — Schedule.actor
   * already conveys it (no-state-duplication rule).
   */
  bookedViaGroupId?: string;
}

export const makeSlotListItems = (input: MakeSlotListItemsInput): SlotListItem[] => {
  const {
    startTimes,
    owner: ownerResource,
    scheduleId,
    timezone,
    appointmentLengthInMinutes = DEFAULT_APPOINTMENT_LENGTH_MINUTES,
    originalBookingUrl,
    serviceCategories = [],
    atLocationId,
    bookedViaGroupId,
  } = input;
  return startTimes.map((startTime) => {
    const end = DateTime.fromISO(startTime).plus({ minutes: appointmentLengthInMinutes }).toISO() || '';
    const extensionEntries: NonNullable<Slot['extension']> = [];
    if (originalBookingUrl) {
      extensionEntries.push(makeBookingOriginExtensionEntry(originalBookingUrl));
    }
    // Skip stamping when the owner IS the Location — Schedule.actor already
    // carries it; stamping would just duplicate state.
    if (atLocationId && ownerResource.resourceType !== 'Location') {
      extensionEntries.push(makeSlotAtLocationExtensionEntry(atLocationId));
    }
    // Skip stamping when the owner IS the group HS — actor already conveys it.
    if (bookedViaGroupId && ownerResource.resourceType !== 'HealthcareService') {
      extensionEntries.push(makeSlotBookedViaGroupExtensionEntry(bookedViaGroupId));
    }
    const slot: Slot = {
      resourceType: 'Slot',
      id: `${scheduleId}|${startTime}`,
      start: startTime,
      serviceCategory: getSlotServiceCategoryCodingFromScheduleOwner(ownerResource, serviceCategories),
      end,
      schedule: { reference: `Schedule/${scheduleId}` },
      status: 'free',
      ...(extensionEntries.length > 0 && { extension: extensionEntries }),
    };
    const owner = makeSlotOwnerFromResource(ownerResource);
    return {
      slot,
      owner,
      timezone,
    };
  });
};

const makeSlotOwnerFromResource = (
  owner: Practitioner | PractitionerRole | Location | HealthcareService
): SlotOwner => {
  let name = '';
  if (owner.resourceType === 'Location') {
    name = (owner as Location).name || '';
  }
  if (owner.resourceType === 'Practitioner') {
    name = getFullName(owner as Practitioner) ?? '';
  }
  if (owner.resourceType === 'HealthcareService') {
    name = (owner as HealthcareService).name || '';
  }
  if (owner.resourceType === 'PractitionerRole') {
    name = `Role ${owner.id ?? ''}`.trim();
  }
  return {
    resourceType: owner.resourceType,
    id: owner.id!,
    name,
  };
};

export const nextAvailableFrom = (
  firstDate: DateTime | undefined,
  slotDataFHIR: Slot[],
  timezone: string
): DateTime | undefined => {
  if (firstDate == undefined) {
    return undefined;
  }
  const nextDaySlot = slotDataFHIR.find((slot) => {
    const dt = DateTime.fromISO(slot.start, { zone: timezone });
    if (dt.ordinal === firstDate.ordinal) {
      return false;
    }
    return dt > firstDate;
  });

  if (nextDaySlot) {
    return DateTime.fromISO(nextDaySlot.start, { zone: timezone });
  }
  return undefined;
};

export const normalizeSlotToUTC = (slotOriginal: Slot): Slot => {
  const slot = {
    ...slotOriginal,
  };
  const startTime = DateTime.fromISO(slot.start).setZone('UTC').toISO() || '';
  slot.start = startTime;
  const endTime = DateTime.fromISO(slot.end).setZone('UTC')?.toISO() ?? slot.end;
  slot.end = endTime;
  return slot;
};

export const SCHEDULE_CHANGES_DATE_FORMAT = 'MMM d';

export const BLANK_SCHEDULE_JSON_TEMPLATE: ScheduleExtension = {
  schedule: {
    monday: {
      open: 8,
      close: 17,
      openingBuffer: 0,
      closingBuffer: 0,
      workingDay: true,
      hours: [
        {
          hour: 8,
          capacity: 0,
        },
        {
          hour: 9,
          capacity: 0,
        },
        {
          hour: 10,
          capacity: 0,
        },
        {
          hour: 11,
          capacity: 0,
        },
        {
          hour: 12,
          capacity: 0,
        },
        {
          hour: 13,
          capacity: 0,
        },
        {
          hour: 14,
          capacity: 0,
        },
        {
          hour: 15,
          capacity: 0,
        },
        {
          hour: 16,
          capacity: 0,
        },
        {
          hour: 17,
          capacity: 0,
        },
        {
          hour: 18,
          capacity: 0,
        },
        {
          hour: 19,
          capacity: 0,
        },
        {
          hour: 20,
          capacity: 0,
        },
      ],
    },
    tuesday: {
      open: 8,
      close: 17,
      openingBuffer: 0,
      closingBuffer: 0,
      workingDay: true,
      hours: [
        {
          hour: 8,
          capacity: 0,
        },
        {
          hour: 9,
          capacity: 0,
        },
        {
          hour: 10,
          capacity: 0,
        },
        {
          hour: 11,
          capacity: 0,
        },
        {
          hour: 12,
          capacity: 0,
        },
        {
          hour: 13,
          capacity: 0,
        },
        {
          hour: 14,
          capacity: 0,
        },
        {
          hour: 15,
          capacity: 0,
        },
        {
          hour: 16,
          capacity: 0,
        },
        {
          hour: 17,
          capacity: 0,
        },
        {
          hour: 18,
          capacity: 0,
        },
        {
          hour: 19,
          capacity: 0,
        },
        {
          hour: 20,
          capacity: 0,
        },
      ],
    },
    wednesday: {
      open: 8,
      close: 17,
      openingBuffer: 0,
      closingBuffer: 0,
      workingDay: true,
      hours: [
        {
          hour: 8,
          capacity: 0,
        },
        {
          hour: 9,
          capacity: 0,
        },
        {
          hour: 10,
          capacity: 0,
        },
        {
          hour: 11,
          capacity: 0,
        },
        {
          hour: 12,
          capacity: 0,
        },
        {
          hour: 13,
          capacity: 0,
        },
        {
          hour: 14,
          capacity: 0,
        },
        {
          hour: 15,
          capacity: 0,
        },
        {
          hour: 16,
          capacity: 0,
        },
        {
          hour: 17,
          capacity: 0,
        },
        {
          hour: 18,
          capacity: 0,
        },
        {
          hour: 19,
          capacity: 0,
        },
        {
          hour: 20,
          capacity: 0,
        },
      ],
    },
    thursday: {
      open: 8,
      close: 17,
      openingBuffer: 0,
      closingBuffer: 0,
      workingDay: true,
      hours: [
        {
          hour: 8,
          capacity: 0,
        },
        {
          hour: 9,
          capacity: 0,
        },
        {
          hour: 10,
          capacity: 0,
        },
        {
          hour: 11,
          capacity: 0,
        },
        {
          hour: 12,
          capacity: 0,
        },
        {
          hour: 13,
          capacity: 0,
        },
        {
          hour: 14,
          capacity: 0,
        },
        {
          hour: 15,
          capacity: 0,
        },
        {
          hour: 16,
          capacity: 0,
        },
        {
          hour: 17,
          capacity: 0,
        },
        {
          hour: 18,
          capacity: 0,
        },
        {
          hour: 19,
          capacity: 0,
        },
        {
          hour: 20,
          capacity: 0,
        },
      ],
    },
    friday: {
      open: 8,
      close: 17,
      openingBuffer: 0,
      closingBuffer: 0,
      workingDay: true,
      hours: [
        {
          hour: 8,
          capacity: 0,
        },
        {
          hour: 9,
          capacity: 0,
        },
        {
          hour: 10,
          capacity: 0,
        },
        {
          hour: 11,
          capacity: 0,
        },
        {
          hour: 12,
          capacity: 0,
        },
        {
          hour: 13,
          capacity: 0,
        },
        {
          hour: 14,
          capacity: 0,
        },
        {
          hour: 15,
          capacity: 0,
        },
        {
          hour: 16,
          capacity: 0,
        },
        {
          hour: 17,
          capacity: 0,
        },
        {
          hour: 18,
          capacity: 0,
        },
        {
          hour: 19,
          capacity: 0,
        },
        {
          hour: 20,
          capacity: 0,
        },
      ],
    },
    saturday: {
      open: 8,
      close: 17,
      openingBuffer: 0,
      closingBuffer: 0,
      workingDay: true,
      hours: [
        {
          hour: 8,
          capacity: 0,
        },
        {
          hour: 9,
          capacity: 0,
        },
        {
          hour: 10,
          capacity: 0,
        },
        {
          hour: 11,
          capacity: 0,
        },
        {
          hour: 12,
          capacity: 0,
        },
        {
          hour: 13,
          capacity: 0,
        },
        {
          hour: 14,
          capacity: 0,
        },
        {
          hour: 15,
          capacity: 0,
        },
        {
          hour: 16,
          capacity: 0,
        },
        {
          hour: 17,
          capacity: 0,
        },
        {
          hour: 18,
          capacity: 0,
        },
        {
          hour: 19,
          capacity: 0,
        },
        {
          hour: 20,
          capacity: 0,
        },
      ],
    },
    sunday: {
      open: 8,
      close: 17,
      openingBuffer: 0,
      closingBuffer: 0,
      workingDay: true,
      hours: [
        {
          hour: 8,
          capacity: 0,
        },
        {
          hour: 9,
          capacity: 0,
        },
        {
          hour: 10,
          capacity: 0,
        },
        {
          hour: 11,
          capacity: 0,
        },
        {
          hour: 12,
          capacity: 0,
        },
        {
          hour: 13,
          capacity: 0,
        },
        {
          hour: 14,
          capacity: 0,
        },
        {
          hour: 15,
          capacity: 0,
        },
        {
          hour: 16,
          capacity: 0,
        },
        {
          hour: 17,
          capacity: 0,
        },
        {
          hour: 18,
          capacity: 0,
        },
        {
          hour: 19,
          capacity: 0,
        },
        {
          hour: 20,
          capacity: 0,
        },
      ],
    },
  },
  scheduleOverrides: {},
  closures: [],
};

/**
 * Template for a new provider (PractitionerRole) schedule: not working any day, so it offers no times until
 * an admin sets the provider's normal week. No `ranges` key, so the whole-hour Admin editor still applies.
 */
const NOT_WORKING_PROVIDER_DAY: ScheduleDay = {
  open: 0,
  close: 0,
  openingBuffer: 0,
  closingBuffer: 0,
  workingDay: false,
  hours: [],
};
export const BLANK_PROVIDER_SCHEDULE_JSON_TEMPLATE: ScheduleExtension = {
  schedule: {
    monday: NOT_WORKING_PROVIDER_DAY,
    tuesday: NOT_WORKING_PROVIDER_DAY,
    wednesday: NOT_WORKING_PROVIDER_DAY,
    thursday: NOT_WORKING_PROVIDER_DAY,
    friday: NOT_WORKING_PROVIDER_DAY,
    saturday: NOT_WORKING_PROVIDER_DAY,
    sunday: NOT_WORKING_PROVIDER_DAY,
  },
  scheduleOverrides: {},
  closures: [],
};

export const FULL_DAY_SCHEDULE = `{
  "schedule": {
    "monday": {
      "open": 0,
      "close": 23,
      "openingBuffer": 0,
      "closingBuffer": 0,
      "workingDay": true,
      "hours": [
        { "hour": 0, "capacity": 200 },
        { "hour": 1, "capacity": 200 },
        { "hour": 2, "capacity": 200 },
        { "hour": 3, "capacity": 200 },
        { "hour": 4, "capacity": 200 },
        { "hour": 5, "capacity": 200 },
        { "hour": 6, "capacity": 200 },
        { "hour": 7, "capacity": 200 },
        { "hour": 8, "capacity": 200 },
        { "hour": 9, "capacity": 200 },
        { "hour": 10, "capacity": 200 },
        { "hour": 11, "capacity": 200 },
        { "hour": 12, "capacity": 200 },
        { "hour": 13, "capacity": 200 },
        { "hour": 14, "capacity": 200 },
        { "hour": 15, "capacity": 200 },
        { "hour": 16, "capacity": 200 },
        { "hour": 17, "capacity": 200 },
        { "hour": 18, "capacity": 200 },
        { "hour": 19, "capacity": 200 },
        { "hour": 20, "capacity": 200 },
        { "hour": 21, "capacity": 200 },
        { "hour": 22, "capacity": 200 },
        { "hour": 23, "capacity": 200 }
      ]
    },
    "tuesday": {
      "open": 0,
      "close": 23,
      "openingBuffer": 0,
      "closingBuffer": 0,
      "workingDay": true,
      "hours": [
        { "hour": 0, "capacity": 200 },
        { "hour": 1, "capacity": 200 },
        { "hour": 2, "capacity": 200 },
        { "hour": 3, "capacity": 200 },
        { "hour": 4, "capacity": 200 },
        { "hour": 5, "capacity": 200 },
        { "hour": 6, "capacity": 200 },
        { "hour": 7, "capacity": 200 },
        { "hour": 8, "capacity": 200 },
        { "hour": 9, "capacity": 200 },
        { "hour": 10, "capacity": 200 },
        { "hour": 11, "capacity": 200 },
        { "hour": 12, "capacity": 200 },
        { "hour": 13, "capacity": 200 },
        { "hour": 14, "capacity": 200 },
        { "hour": 15, "capacity": 200 },
        { "hour": 16, "capacity": 200 },
        { "hour": 17, "capacity": 200 },
        { "hour": 18, "capacity": 200 },
        { "hour": 19, "capacity": 200 },
        { "hour": 20, "capacity": 200 },
        { "hour": 21, "capacity": 200 },
        { "hour": 22, "capacity": 200 },
        { "hour": 23, "capacity": 200 }
      ]
    },
    "wednesday": {
      "open": 0,
      "close": 23,
      "openingBuffer": 0,
      "closingBuffer": 0,
      "workingDay": true,
      "hours": [
        { "hour": 0, "capacity": 200 },
        { "hour": 1, "capacity": 200 },
        { "hour": 2, "capacity": 200 },
        { "hour": 3, "capacity": 200 },
        { "hour": 4, "capacity": 200 },
        { "hour": 5, "capacity": 200 },
        { "hour": 6, "capacity": 200 },
        { "hour": 7, "capacity": 200 },
        { "hour": 8, "capacity": 200 },
        { "hour": 9, "capacity": 200 },
        { "hour": 10, "capacity": 200 },
        { "hour": 11, "capacity": 200 },
        { "hour": 12, "capacity": 200 },
        { "hour": 13, "capacity": 200 },
        { "hour": 14, "capacity": 200 },
        { "hour": 15, "capacity": 200 },
        { "hour": 16, "capacity": 200 },
        { "hour": 17, "capacity": 200 },
        { "hour": 18, "capacity": 200 },
        { "hour": 19, "capacity": 200 },
        { "hour": 20, "capacity": 200 },
        { "hour": 21, "capacity": 200 },
        { "hour": 22, "capacity": 200 },
        { "hour": 23, "capacity": 200 }
      ]
    },
    "thursday": {
      "open": 0,
      "close": 23,
      "openingBuffer": 0,
      "closingBuffer": 0,
      "workingDay": true,
      "hours": [
        { "hour": 0, "capacity": 200 },
        { "hour": 1, "capacity": 200 },
        { "hour": 2, "capacity": 200 },
        { "hour": 3, "capacity": 200 },
        { "hour": 4, "capacity": 200 },
        { "hour": 5, "capacity": 200 },
        { "hour": 6, "capacity": 200 },
        { "hour": 7, "capacity": 200 },
        { "hour": 8, "capacity": 200 },
        { "hour": 9, "capacity": 200 },
        { "hour": 10, "capacity": 200 },
        { "hour": 11, "capacity": 200 },
        { "hour": 12, "capacity": 200 },
        { "hour": 13, "capacity": 200 },
        { "hour": 14, "capacity": 200 },
        { "hour": 15, "capacity": 200 },
        { "hour": 16, "capacity": 200 },
        { "hour": 17, "capacity": 200 },
        { "hour": 18, "capacity": 200 },
        { "hour": 19, "capacity": 200 },
        { "hour": 20, "capacity": 200 },
        { "hour": 21, "capacity": 200 },
        { "hour": 22, "capacity": 200 },
        { "hour": 23, "capacity": 200 }
      ]
    },
    "friday": {
      "open": 0,
      "close": 23,
      "openingBuffer": 0,
      "closingBuffer": 0,
      "workingDay": true,
      "hours": [
        { "hour": 0, "capacity": 200 },
        { "hour": 1, "capacity": 200 },
        { "hour": 2, "capacity": 200 },
        { "hour": 3, "capacity": 200 },
        { "hour": 4, "capacity": 200 },
        { "hour": 5, "capacity": 200 },
        { "hour": 6, "capacity": 200 },
        { "hour": 7, "capacity": 200 },
        { "hour": 8, "capacity": 200 },
        { "hour": 9, "capacity": 200 },
        { "hour": 10, "capacity": 200 },
        { "hour": 11, "capacity": 200 },
        { "hour": 12, "capacity": 200 },
        { "hour": 13, "capacity": 200 },
        { "hour": 14, "capacity": 200 },
        { "hour": 15, "capacity": 200 },
        { "hour": 16, "capacity": 200 },
        { "hour": 17, "capacity": 200 },
        { "hour": 18, "capacity": 200 },
        { "hour": 19, "capacity": 200 },
        { "hour": 20, "capacity": 200 },
        { "hour": 21, "capacity": 200 },
        { "hour": 22, "capacity": 200 },
        { "hour": 23, "capacity": 200 }
      ]
    },
    "saturday": {
      "open": 0,
      "close": 23,
      "openingBuffer": 0,
      "closingBuffer": 0,
      "workingDay": true,
      "hours": [
        { "hour": 0, "capacity": 200 },
        { "hour": 1, "capacity": 200 },
        { "hour": 2, "capacity": 200 },
        { "hour": 3, "capacity": 200 },
        { "hour": 4, "capacity": 200 },
        { "hour": 5, "capacity": 200 },
        { "hour": 6, "capacity": 200 },
        { "hour": 7, "capacity": 200 },
        { "hour": 8, "capacity": 200 },
        { "hour": 9, "capacity": 200 },
        { "hour": 10, "capacity": 200 },
        { "hour": 11, "capacity": 200 },
        { "hour": 12, "capacity": 200 },
        { "hour": 13, "capacity": 200 },
        { "hour": 14, "capacity": 200 },
        { "hour": 15, "capacity": 200 },
        { "hour": 16, "capacity": 200 },
        { "hour": 17, "capacity": 200 },
        { "hour": 18, "capacity": 200 },
        { "hour": 19, "capacity": 200 },
        { "hour": 20, "capacity": 200 },
        { "hour": 21, "capacity": 200 },
        { "hour": 22, "capacity": 200 },
        { "hour": 23, "capacity": 200 }
      ]
    },
    "sunday": {
      "open": 0,
      "close": 23,
      "openingBuffer": 0,
      "closingBuffer": 0,
      "workingDay": true,
      "hours": [
        { "hour": 0, "capacity": 200 },
        { "hour": 1, "capacity": 200 },
        { "hour": 2, "capacity": 200 },
        { "hour": 3, "capacity": 200 },
        { "hour": 4, "capacity": 200 },
        { "hour": 5, "capacity": 200 },
        { "hour": 6, "capacity": 200 },
        { "hour": 7, "capacity": 200 },
        { "hour": 8, "capacity": 200 },
        { "hour": 9, "capacity": 200 },
        { "hour": 10, "capacity": 200 },
        { "hour": 11, "capacity": 200 },
        { "hour": 12, "capacity": 200 },
        { "hour": 13, "capacity": 200 },
        { "hour": 14, "capacity": 200 },
        { "hour": 15, "capacity": 200 },
        { "hour": 16, "capacity": 200 },
        { "hour": 17, "capacity": 200 },
        { "hour": 18, "capacity": 200 },
        { "hour": 19, "capacity": 200 },
        { "hour": 20, "capacity": 200 },
        { "hour": 21, "capacity": 200 },
        { "hour": 22, "capacity": 200 },
        { "hour": 23, "capacity": 200 }
      ]
    }
  },
  "scheduleOverrides": {}
}`;

export const fhirTypeForScheduleType = (scheduleType: ScheduleType): ScheduleOwnerFhirResource['resourceType'] => {
  if (scheduleType === 'location') {
    return 'Location';
  }
  if (scheduleType === 'provider') {
    // 'provider' means PractitionerRole — slug + booking URL pin a particular
    // (provider, location, categories) tuple.
    return 'PractitionerRole';
  }
  return 'HealthcareService';
};

export interface GetSlotsInWindowInput {
  scheduleIds: string[];
  fromISO: string;
  toISO: string;
  status: Slot['status'][];
  filter?: (slot: Slot) => boolean;
}

/** A visit in one of these states no longer holds its Slot's time (a cancelled visit's Slot is usually deleted too). */
const SLOT_RELEASING_APPOINTMENT_STATUSES: Appointment['status'][] = ['cancelled', 'noshow', 'entered-in-error'];

export const getSlotsInWindow = async (input: GetSlotsInWindowInput, oystehr: Oystehr): Promise<Slot[]> => {
  const { scheduleIds, fromISO, toISO, status, filter } = input;
  const statusString = status.join(',');
  const statusParams = [
    {
      name: 'status',
      value: statusString,
    },
  ];
  const appointmentTypeParams = [
    {
      name: 'appointment-type:not',
      value: WALKIN_APPOINTMENT_TYPE_CODE,
    },
  ];
  const resources = (
    await oystehr.fhir.search<Slot | Appointment>({
      resourceType: 'Slot',
      params: [
        {
          name: 'schedule',
          value: scheduleIds.map((scheduleId) => `Schedule/${scheduleId}`).join(','),
        },
        {
          name: 'start',
          value: `ge${fromISO}`,
        },
        {
          name: 'start',
          value: `le${toISO}`,
        },
        ...appointmentTypeParams,
        ...statusParams,
        // The visits on the slots, so a no-show (or a cancelled visit whose Slot survived) frees its time.
        { name: '_revinclude', value: 'Appointment:slot' },
      ],
    })
  ).unbundle();
  const held = new Set<string>();
  const released = new Set<string>();
  for (const r of resources) {
    if (r.resourceType !== 'Appointment') continue;
    const slotRefs = (r.slot ?? []).flatMap((s) => (s.reference ? [s.reference] : []));
    slotRefs.forEach((ref) => (SLOT_RELEASING_APPOINTMENT_STATUSES.includes(r.status) ? released : held).add(ref));
  }
  // A Slot with no visit yet (a reservation in progress) stays busy.
  const slots = resources.filter(
    (r): r is Slot => r.resourceType === 'Slot' && !(released.has(`Slot/${r.id}`) && !held.has(`Slot/${r.id}`))
  );
  if (filter) {
    return slots.filter(filter);
  }
  return slots;
};

interface CheckSlotAvailableInput {
  slot: Slot;
  schedule: Schedule;
  /**
   * When set, any busy Slot with this id is excluded from the availability
   * calculation. Used at create-appointment time to prevent the patient's own
   * just-reserved Slot (persisted by create-slot with status=busy before
   * create-appointment runs) from counting against itself.
   */
  excludeSlotId?: string;
  /**
   * Pre-resolved cadence for the slot's service category. When omitted, the
   * helper resolves it by paginating the FHIR catalog — fine for one-off
   * calls, wasteful when the same slot is checked against N candidate
   * schedules (e.g., anonymous-mode group fallback). Resolve once at the
   * caller and pass through; the slot's serviceCategory is invariant across
   * candidate schedules so the cadence is too.
   */
  cadenceMinutes?: number;
  /** Caller is EHR staff (checked server-side): see slotAvailableAgainstBusy. */
  staffRows?: boolean;
}
/**
 * Pure predicate, extracted from checkSlotAvailable so the rule can be
 * exercised by unit tests without FHIR I/O. Given a Slot, its owning
 * Schedule, and a set of busy slots in the relevant time window, decides
 * whether the Slot's start time is still bookable.
 *
 * Re-computes the Schedule's available start times for the Slot's day,
 * subtracting the busy slots, and returns true iff the requested start
 * appears in that list. Slot length is derived from the Slot itself
 * (slot.end − slot.start) so the bucket math aligns with the original
 * vending grid — sharper than the previous heuristic which assumed
 * Schedule-default slot length.
 */
export const slotAvailableAgainstBusy = (input: {
  slot: Slot;
  schedule: Schedule;
  busySlots: Slot[];
  /**
   * Cadence between offered slot starts in minutes. When omitted,
   * getAvailableSlots derives a default (`gcd(slotLength, 60)`) — which
   * silently rejects slots vended at non-default-cadence offsets, e.g. a
   * 10:15 slot on a 30-min duration with a 15-min cadence. Resolve from the
   * slot's serviceCategory at the call site and pass through.
   */
  cadenceMinutes?: number;
  /**
   * Caller is EHR staff (checked server-side). On a provider's or a group's own schedule, a start on any open
   * 10-minute row also passes, whatever the Cadence. Patients keep the offered-slot grid.
   */
  staffRows?: boolean;
}): boolean => {
  const { slot, schedule, busySlots, cadenceMinutes, staffRows } = input;
  if (!slot.start || !slot.end) return false;
  // `{ setZone: true }` preserves the slot's stored offset on the resulting
  // DateTime. Without it, Luxon re-anchors to the runtime's local zone —
  // wall-clock derivations (e.g., the day boundary below) then silently
  // depend on system TZ, which diverges between local (PDT/EDT) and CI (UTC).
  const slotStart = DateTime.fromISO(slot.start, { setZone: true });
  const slotEnd = DateTime.fromISO(slot.end, { setZone: true });
  if (!slotStart.isValid || !slotEnd.isValid) return false;
  const slotLengthMinutes = Math.max(1, Math.round(slotEnd.diff(slotStart, 'minutes').minutes));
  // Day boundary must be cut in the schedule's IANA zone (the source of truth
  // for what counts as "today" on this schedule). Using the slot's offset
  // would mostly work but disagree at DST boundaries; using the system zone
  // (the prior default behavior) was the actual bug we hit.
  const scheduleTz = getTimezone(schedule);
  const dayStart = scheduleTz ? slotStart.setZone(scheduleTz).startOf('day') : slotStart.startOf('day');
  const slotStartMs = +slotStart;
  const offersStart = (rows: boolean): boolean =>
    getAvailableSlots({
      now: dayStart,
      numDays: 1,
      schedule,
      busySlots,
      slotLengthMinutes,
      cadenceMinutes,
      staffRows: rows,
    }).some((iso) => {
      // Instant comparison rather than `.equals()` — `.equals()` requires
      // zone-object identity in addition to the same instant, which would fail
      // when candidate (parsed without setZone) ends up in the system zone
      // and slotStart (parsed with setZone) is a FixedOffsetZone.
      const candidate = DateTime.fromISO(iso, { setZone: true });
      return candidate.isValid && +candidate === slotStartMs;
    });
  return offersStart(false) || (staffRows === true && offersStart(true));
};

export const checkSlotAvailable = async (input: CheckSlotAvailableInput, oystehr: Oystehr): Promise<boolean> => {
  const scheduleId = input.schedule.id;
  if (!scheduleId) return false;
  // Peer-aware busy lookup. For PR-actored Schedules, fold in busy slots
  // on every Schedule actor'd by the same Practitioner — one human, one
  // calendar (matches the rule getAvailableSlotsForSchedules uses at
  // vending time). For Location/HS-actored Schedules,
  // getPractitionerSchedulePeerIds returns just the input id; behaviour
  // is unchanged for those cases.
  const fetchBusySlots = async (): Promise<Slot[]> => {
    const peerScheduleIds = await getPractitionerSchedulePeerIds(scheduleId, oystehr);
    return getSlotsInWindow(
      {
        scheduleIds: peerScheduleIds,
        fromISO: input.slot.start,
        toISO: input.slot.end,
        status: ['busy', 'busy-tentative', 'busy-unavailable'],
      },
      oystehr
    );
  };
  // Resolve the slot's serviceCategory to recover the configured cadence.
  // Without it, slotAvailableAgainstBusy regenerates the day's grid at the
  // default cadence (`gcd(slotLength, 60)`) and silently rejects every
  // valid slot vended at a non-divisor offset — e.g., a 30-min slot at
  // :15 from a 15-min-cadence service category. The lookup mirrors what
  // get-schedule does at vending time so the two surfaces agree on what
  // counts as "on the grid". BOOKING_CONFIG entries don't carry cadence,
  // so this is a no-op for compiled-in production categories.
  //
  // Callers that already know the cadence (e.g., the create-appointment
  // validator, which checks the same slot against N candidate schedules
  // during anonymous-mode group fallback) should pass it via input to skip
  // the per-call catalog fetch.
  const resolveCadenceMinutes = async (): Promise<number | undefined> => {
    if (input.cadenceMinutes !== undefined) return input.cadenceMinutes;
    const slotCategoryCode = (input.slot.serviceCategory ?? [])
      .flatMap((cc) => cc.coding ?? [])
      .find((c) => c.system === SERVICE_CATEGORY_SYSTEM)?.code;
    if (!slotCategoryCode) return undefined;
    const resolved = await resolveServiceCategory(slotCategoryCode, oystehr);
    return resolved?.cadenceMinutes;
  };
  const [allBusySlots, cadenceMinutes] = await Promise.all([fetchBusySlots(), resolveCadenceMinutes()]);
  const busySlots = input.excludeSlotId ? allBusySlots.filter((s) => s.id !== input.excludeSlotId) : allBusySlots;
  return slotAvailableAgainstBusy({
    slot: input.slot,
    schedule: input.schedule,
    busySlots,
    cadenceMinutes,
    staffRows: input.staffRows,
  });
};

/**
 * Whether a schedule owner can fulfill a booking in the given service mode —
 * the predicate the get-schedule surfacing filter uses to prune member
 * schedules a group offers in a mode their Location can't serve.
 *
 * - Location owner: checked directly via the location.ts capability seam.
 * - PractitionerRole owner: kept if ANY paired Location can fulfill the mode
 *   (the qualifying-Location gate downstream then admits only the mode-capable
 *   Location(s), and create-appointment backstops the specific-Location case).
 *   Paired Locations are supplied via `pairedLocationById` because the PR only
 *   carries references; the caller resolves them once.
 * - Practitioner / HealthcareService owner: no Location of its own → passes
 *   through (rare in the current model; downstream narrowing handles it).
 *
 * Extracted from the handler so the mode-pruning decision is unit-testable
 * without a live FHIR backend. All mode reasoning still funnels through the
 * locationSupportsServiceMode seam.
 */
export const scheduleOwnerSupportsServiceMode = (
  owner: ScheduleOwnerFhirResource,
  mode: ServiceMode,
  pairedLocationById: Map<string, Location>
): boolean => {
  if (owner.resourceType === 'Location') {
    return locationSupportsServiceMode(owner as Location, mode);
  }
  if (owner.resourceType === 'PractitionerRole') {
    return ((owner as PractitionerRole).location ?? []).some((ref) => {
      const id = getIdFromReference(ref.reference);
      const loc = id ? pairedLocationById.get(id) : undefined;
      return !!loc && locationSupportsServiceMode(loc, mode);
    });
  }
  return true;
};

export const getSlotServiceCategoryCodingFromScheduleOwner = (
  owner: ScheduleOwnerFhirResource,
  additionalServiceCategories: Coding[] = []
): Slot['serviceCategory'] | undefined => {
  // customization point - override this to return a specific service category given a known schedule owner. if a category is returned here,
  // the service modality may be inferred from the schedule owner. the service modality will then be used to specify the service mode for the appointment
  // when the slot is submitted to the create-appointment endpoint. alternatively, the service modality can be written to the slot directly by passing a value for
  // the serviceModality param to the create-slot endpoint. if a Slot has an express service modality set, that will take priority over any value returned here.

  // we just assume single-coding CCs here and wrap them in CodeableConcepts for upstream simplicity
  const additionalCategories = additionalServiceCategories.map((coding) => {
    return {
      coding: [coding],
    };
  });

  // console.log('getting service category from schedule owner', owner);
  if (owner.resourceType === 'Location' && isLocationVirtual(owner as Location)) {
    return [SlotServiceCategory.virtualServiceMode, ...additionalCategories];
  }

  // default to in-person service mode
  return [SlotServiceCategory.inPersonServiceMode, ...additionalCategories];
};

/**
 * A Location may support several service modes (e.g. both virtual and in-person). `preferredServiceMode` lets the
 * caller pick the one that fits its context (e.g. walk-in → in-person); it applies only if the Location supports it.
 * If the context can't determine the mode unambiguously, consider passing it explicitly in the booking URL.
 */
export const getServiceModeFromScheduleOwner = (
  owner: ScheduleOwnerFhirResource,
  schedule?: Schedule,
  preferredServiceMode?: ServiceMode
): ServiceMode | undefined => {
  // customization point - override this to return a specific service mode given a known schedule owner, or, optionally a schedule.
  // for use cases that offer virtual or in-person services but not both, the owner resource may be sufficient to determine the service mode.
  // for more complex cases, a given provider may offer both virtual and in-person services, and may wish to configure separate schedules for each service mode.
  // if a schedule with a specific service mode is provided, it will be used to determine the service mode for any slots returned against that schedule.
  // in any event, the value returned here may be overridden by passing a value for the serviceMode param to the create-slot endpoint.

  const scheduleServiceCategory = schedule?.serviceCategory;
  if (scheduleServiceCategory) {
    const isVirtual = scheduleServiceCategory.some((category) => {
      const codingList = category.coding ?? [];
      return codingList.some((coding) => {
        return codingContainedInList(coding, SlotServiceCategory.virtualServiceMode.coding!);
      });
    });
    if (isVirtual) {
      return ServiceMode.virtual;
    }
    const isInPerson = scheduleServiceCategory.some((category) => {
      const codingList = category.coding ?? [];
      return codingList.some((coding) => {
        return codingContainedInList(coding, SlotServiceCategory.inPersonServiceMode.coding!);
      });
    });
    if (isInPerson) {
      return ServiceMode['in-person'];
    }
  }

  if (preferredServiceMode) {
    const isOwnerLocation = owner.resourceType === 'Location';

    const isPreferredModeSupportedByLocation =
      isOwnerLocation && locationSupportsServiceMode(owner, preferredServiceMode);

    if (isPreferredModeSupportedByLocation) {
      return preferredServiceMode;
    }
  }

  // default to in-person service mode
  const [codeableConcept] = getSlotServiceCategoryCodingFromScheduleOwner(owner) || [];
  if (codeableConcept) {
    const coding = codeableConcept.coding?.[0] ?? {};
    if (codingContainedInList(coding, SlotServiceCategory.inPersonServiceMode.coding!)) {
      return ServiceMode['in-person'];
    }
    if (codingContainedInList(coding, SlotServiceCategory.virtualServiceMode.coding!)) {
      return ServiceMode.virtual;
    }
  }
  return undefined;
};

export const getServiceModeFromSlot = (slot: Slot): ServiceMode | undefined => {
  let serviceMode: ServiceMode | undefined;
  (slot.serviceCategory ?? []).forEach((category) => {
    const categoryCoding = category.coding?.[0] ?? {};
    if (codingContainedInList(categoryCoding, SlotServiceCategory.inPersonServiceMode.coding!)) {
      serviceMode = ServiceMode['in-person'];
    }
    if (codingContainedInList(categoryCoding, SlotServiceCategory.virtualServiceMode.coding!)) {
      serviceMode = ServiceMode.virtual;
    }
  });
  return serviceMode;
};

export const getServiceCategoryFromSlot = (slot: Slot): ServiceCategoryCode | undefined => {
  // Return the code of the first coding under SERVICE_CATEGORY_SYSTEM.
  // Historically this was filtered against BOOKING_CONFIG.serviceCategories,
  // but that hid runtime/FHIR-backed categories (registered via the
  // service-category admin UI) from every downstream consumer — including
  // the booking-questionnaire RFV picker, which then fell back to the
  // compiled-in default and showed the wrong reason-for-visit list. Any
  // coding under SERVICE_CATEGORY_SYSTEM is a legitimate service-category
  // reference; downstream resolution (e.g. duration, mode, RFV) happens
  // against the merged FHIR + BOOKING_CONFIG catalog.
  for (const concept of slot.serviceCategory ?? []) {
    for (const coding of concept.coding ?? []) {
      if (coding.system === SERVICE_CATEGORY_SYSTEM && coding.code) {
        return coding.code;
      }
    }
  }
  return undefined;
};

export const getSlotIsWalkin = (slot: Slot): boolean => {
  const appointmentType = slot.appointmentType?.coding?.[0];
  if (appointmentType) {
    return codingContainedInList(appointmentType, SLOT_WALKIN_APPOINTMENT_TYPE_CODING.coding!);
  }
  return false;
};

export const getSlotIsPostTelemed = (slot: Slot): boolean => {
  const appointmentType = slot.appointmentType?.coding?.[0];
  if (appointmentType) {
    return codingContainedInList(appointmentType, SLOT_POST_TELEMED_APPOINTMENT_TYPE_CODING.coding!);
  }
  return false;
};

export const getLocationHoursFromScheduleExtension = (extension: ScheduleExtension): LocationHoursOfOperation[] => {
  const hourEntries: LocationHoursOfOperation[] = [];
  const { schedule } = extension;

  Object.entries(schedule).forEach((keyVal) => {
    const [day, scheduleDay] = keyVal;
    const dayAbbrev = day.slice(0, 3).toLowerCase() as 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
    console.log('day abbrev', dayAbbrev);
    const { open, close, workingDay } = scheduleDay;
    if (workingDay) {
      hourEntries.push({
        daysOfWeek: [dayAbbrev],
        openingTime: `${open}`,
        closingTime: `${close}`,
      });
    } else {
      hourEntries.push({
        daysOfWeek: [dayAbbrev],
      });
    }
  });

  return hourEntries;
};

interface OverrideOperatingHoursInput {
  from: DateTime;
  scheduleOverrides: ScheduleOverrides;
  dailySchedule: DailySchedule;
  timezone: Timezone;
}
export const applyOverridesToDailySchedule = (
  input: OverrideOperatingHoursInput
): { dailySchedule: DailySchedule; overriddenDay: ScheduleDay | undefined } => {
  const { from, scheduleOverrides, dailySchedule, timezone } = input;
  const currentDate = from.setZone(timezone);
  const overrideDate = Object.keys(scheduleOverrides).find((date) => {
    return currentDate.toFormat(OVERRIDE_DATE_FORMAT) === date;
  });
  if (overrideDate) {
    const dayOfWeek = currentDate.toLocaleString({ weekday: 'long' }, { locale: 'en-US' }).toLowerCase() as DOW;
    const override = scheduleOverrides[overrideDate];
    const dailyScheduleDay = dailySchedule[dayOfWeek];
    const overriddenDay = applyOverrideToDay(override, dailyScheduleDay);
    const newDailySchedule = {
      ...dailySchedule,
      [dayOfWeek]: overriddenDay,
    };
    return { dailySchedule: newDailySchedule, overriddenDay };
  }
  return { dailySchedule: { ...dailySchedule }, overriddenDay: undefined };
};

const applyOverrideToDay = (override: ScheduleOverrideDay, day: ScheduleDay): ScheduleDay => {
  const { open, close, openingBuffer, closingBuffer, hours, ranges } = override;
  return {
    open,
    close,
    openingBuffer,
    closingBuffer,
    workingDay: day.workingDay, // todo?: should this be overridable??
    hours,
    ...(ranges && { ranges }),
  };
};

/**
 * Resolve every Schedule that represents the same practitioner as the given
 * Schedule. For PractitionerRole-actored Schedules this is "all Schedules of
 * all of this practitioner's PRs"; for any other actor type it's just the
 * caller's schedule (no aggregation needed).
 *
 * Used by the slot generator to subtract a practitioner's full busy set from
 * any individual PR's working window, so the same human cannot be booked at
 * two locations at the same time. Same lookup feeds the matching primitive's
 * "is provider X free during interval [a, b)?" question.
 */
export const getPractitionerSchedulePeerIds = async (scheduleId: string, oystehr: Oystehr): Promise<string[]> => {
  // 1. Pull the Schedule and its actor in one query so we can branch on actor type.
  const scheduleBundle = await oystehr.fhir.search<Schedule | PractitionerRole>({
    resourceType: 'Schedule',
    params: [
      { name: '_id', value: scheduleId },
      { name: '_include', value: 'Schedule:actor:PractitionerRole' },
    ],
  });
  const scheduleResources = scheduleBundle.unbundle();
  const schedule = scheduleResources.find((r): r is Schedule => r.resourceType === 'Schedule');
  if (!schedule) return [scheduleId];

  const actorRef = schedule.actor?.[0]?.reference ?? '';
  if (!actorRef.startsWith('PractitionerRole/')) {
    // Location- or HealthcareService-actored Schedules don't represent a
    // single human's calendar; nothing to aggregate.
    return [scheduleId];
  }

  const actorPr = scheduleResources.find(
    (r): r is PractitionerRole => r.resourceType === 'PractitionerRole' && `PractitionerRole/${r.id}` === actorRef
  );
  const practitionerRef = actorPr?.practitioner?.reference;
  if (!practitionerRef) return [scheduleId];

  // 2. Find every PR for that Practitioner, _revincluded with their Schedules.
  // One round-trip; siblings + their schedules come back together.
  const peersBundle = await oystehr.fhir.search<PractitionerRole | Schedule>({
    resourceType: 'PractitionerRole',
    params: [
      { name: 'practitioner', value: practitionerRef },
      { name: '_revinclude', value: 'Schedule:actor:PractitionerRole' },
    ],
  });
  const peerSchedules = peersBundle
    .unbundle()
    .filter((r): r is Schedule => r.resourceType === 'Schedule')
    .map((s) => s.id)
    .filter((id): id is string => !!id);

  // De-dupe and ensure the original scheduleId is included.
  return Array.from(new Set([scheduleId, ...peerSchedules]));
};

export const scheduleTypeFromFHIRType = (fhirType: FhirResource['resourceType']): ScheduleType => {
  if (fhirType === 'Location') {
    return ScheduleType.location;
  }
  if (fhirType === 'PractitionerRole') {
    // PR-actored Schedules surface as the per-provider booking type — see
    // fhirTypeForScheduleType for the reverse mapping.
    return ScheduleType.provider;
  }
  return ScheduleType.group;
};

export interface BookingModeLink {
  mode: ServiceMode;
  /** Stable key for React lists / copy-button state, e.g. `prebook-virtual`. */
  key: string;
  /** Human label; disambiguated by mode only when both modes are offered. */
  label: string;
  /** Path + query relative to the intake app base URL. */
  relativeUrl: string;
}

export const WALKIN_SERVICE_MODE_QUERY_PARAM = 'serviceMode';

const getEnabledServiceModes = (params: { isVirtual?: boolean; isInPerson?: boolean }): ServiceMode[] => {
  const modes: ServiceMode[] = [];
  if (params.isInPerson) {
    modes.push(ServiceMode['in-person']);
  }
  if (params.isVirtual) {
    modes.push(ServiceMode.virtual);
  }
  if (modes.length === 0) {
    modes.push(ServiceMode['in-person']);
  }
  return modes;
};

const getServiceModeLabel = (mode: ServiceMode): string => (mode === ServiceMode.virtual ? 'Virtual' : 'In person');

/**
 * Prebook booking links for a schedule owner — one per enabled service mode.
 * A Location may be tagged both virtual and in-person (see isLocationVirtual /
 * isLocationInPerson), so each enabled mode gets its own `/prebook/{mode}` link;
 * the intake prebook route derives the mode from that path segment.
 */
export const buildPrebookModeLinks = (params: {
  fhirType?: FhirResource['resourceType'];
  slug?: string;
  isVirtual?: boolean;
  isInPerson?: boolean;
}): BookingModeLink[] => {
  const { fhirType, slug, isVirtual, isInPerson } = params;
  if (!slug || !fhirType) {
    return [];
  }
  const scheduleType = scheduleTypeFromFHIRType(fhirType);
  const modes = getEnabledServiceModes({ isVirtual, isInPerson });
  const disambiguate = modes.length > 1;
  return modes.map((mode) => ({
    mode,
    key: `prebook-${mode}`,
    label: disambiguate ? `Prebook (${getServiceModeLabel(mode)})` : 'Prebook',
    relativeUrl: `/prebook/${mode}?bookingOn=${slug}&scheduleType=${scheduleType}`,
  }));
};

/**
 * Walk-in links for a schedule — one per enabled service mode, each pinning its mode via
 * WALKIN_SERVICE_MODE_QUERY_PARAM so a dual-mode Location never hands out an ambiguous link.
 */
export const buildWalkinModeLinks = (params: {
  scheduleId?: string;
  isVirtual?: boolean;
  isInPerson?: boolean;
}): BookingModeLink[] => {
  const { scheduleId, isVirtual, isInPerson } = params;

  if (!scheduleId) {
    return [];
  }

  const modes = getEnabledServiceModes({ isVirtual, isInPerson });
  const disambiguate = modes.length > 1;

  return modes.map((mode) => ({
    mode,
    key: `walkin-${scheduleId}-${mode}`,
    label: disambiguate ? `Walk-in (${getServiceModeLabel(mode)})` : 'Walk-in',
    relativeUrl: `/walkin/schedule/${scheduleId}?${WALKIN_SERVICE_MODE_QUERY_PARAM}=${mode}`,
  }));
};

export const getAppointmentDurationFromSlot = (slot: Slot, unit: 'minutes' | 'hours' = 'minutes'): number => {
  const start = DateTime.fromISO(slot.start);
  const end = DateTime.fromISO(slot.end);
  const duration = end.diff(start, unit).toObject();
  return duration[unit] || 0;
};

interface ApplyBuffersInput {
  slots: SlotCapacityMap;
  openingBufferMinutes: number;
  closingBufferMinutes: number;
  openingTime: DateTime;
  closingTime: DateTime;
  now: DateTime;
  /**
   * When set, the closing-buffer filter requires the slot's *end* to be at or
   * before close − buffer, not just the slot's start. Prevents long-duration
   * categories (e.g. 45-min) from producing slots whose end time spills past
   * the effective close.
   */
  slotLengthMinutes?: number;
}
export const applyBuffersToSlots = (input: ApplyBuffersInput): SlotCapacityMap => {
  const { slots, openingBufferMinutes, closingBufferMinutes, openingTime, closingTime, now, slotLengthMinutes } = input;
  const effectiveClose = closingTime.minus({ minutes: closingBufferMinutes });
  const closingBufferApplied = slotLengthMinutes
    ? Object.fromEntries(
        Object.entries(slots).filter(([startISO]) => {
          const slotStart = DateTime.fromISO(startISO);
          const slotEnd = slotStart.plus({ minutes: slotLengthMinutes });
          return slotEnd <= effectiveClose;
        })
      )
    : removeSlotsAfter(slots, effectiveClose);
  const beforeTime =
    openingTime.plus({ minutes: openingBufferMinutes }) > now
      ? openingTime.plus({ minutes: openingBufferMinutes })
      : now;
  const openingBufferApplied = removeSlotsBefore(closingBufferApplied, beforeTime);
  return openingBufferApplied;
};

const removeSlotsBefore = (slots: SlotCapacityMap, time: DateTime): SlotCapacityMap => {
  const filtered = Object.entries(slots).filter(([slotTimeISO, _]) => {
    const slotTime = DateTime.fromISO(slotTimeISO);
    return slotTime >= time;
  });
  return Object.fromEntries(filtered);
};

const removeSlotsAfter = (slots: SlotCapacityMap, time: DateTime): SlotCapacityMap => {
  const filtered = Object.entries(slots).filter(([slotTimeISO, _]) => {
    const slotTime = DateTime.fromISO(slotTimeISO);
    return slotTime < time;
  });
  return Object.fromEntries(filtered);
};

export const getOriginalBookingUrlFromSlot = (slot: Slot): string | undefined => {
  return slot.extension?.find((ext) => ext.url === SLOT_BOOKING_FLOW_ORIGIN_EXTENSION_URL)?.valueString;
};

const locationIdFromExtension = (resource: Slot | Schedule, url: string): string | undefined => {
  const ref = resource.extension?.find((ext) => ext.url === url)?.valueReference?.reference;
  if (!ref) return undefined;
  const [resourceType, id] = ref.split('/');
  return resourceType === 'Location' && id ? id : undefined;
};

/**
 * Reads the Location id stamped onto a Slot via the slot-at-location
 * extension. Returns undefined for legacy slots created before the
 * extension was rolled out — callers in those cases fall back to walking
 * Slot.schedule → Schedule.actor.
 */
export const getSlotAtLocationId = (slot: Slot): string | undefined =>
  locationIdFromExtension(slot, SLOT_AT_LOCATION_EXTENSION_URL);

/**
 * The office a group's own Schedule is at (the schedule-at-location extension). Undefined for a
 * schedule made before the extension, which is at each office its group lists.
 */
export const getScheduleAtLocationId = (schedule: Schedule): string | undefined =>
  locationIdFromExtension(schedule, SCHEDULE_AT_LOCATION_EXTENSION_URL);

/**
 * Reads the group HealthcareService id stamped onto a Slot via the
 * slot-booked-via-group extension. Returns undefined when the Slot wasn't
 * booked through a group (or when it's a legacy Slot from before the
 * extension was rolled out).
 */
export const getSlotBookedViaGroupId = (slot: Slot): string | undefined => {
  const ref = slot.extension?.find((ext) => ext.url === SLOT_BOOKED_VIA_GROUP_EXTENSION_URL)?.valueReference?.reference;
  if (!ref) return undefined;
  const [resourceType, id] = ref.split('/');
  return resourceType === 'HealthcareService' && id ? id : undefined;
};

interface CreateSlotOptions {
  status: Slot['status'];
  originalBookingUrl?: string;
  postTelemedLabOnly?: boolean;
  // Explicit service modality chosen by the booking flow (e.g. the /prebook/:mode
  // URL segment). Takes priority over the modality inferred from the vended slot,
  // which can be wrong for group bookings whose slots are owned by a
  // PractitionerRole or the group HealthcareService rather than a virtual Location.
  serviceModality?: ServiceMode;
}
export const createSlotParamsFromSlotAndOptions = (slot: Slot, options: CreateSlotOptions): CreateSlotParams => {
  const { status, originalBookingUrl, postTelemedLabOnly, serviceModality } = options;
  const walkin = getSlotIsWalkin(slot);
  // Pass through whatever serviceCategory the vended Slot was stamped with —
  // get-schedule writes it when the booking URL is category-scoped, and
  // leaves it absent otherwise. We do NOT default to any specific category
  // here. The prior `?? 'urgent-care'` fallback silently stamped urgent-care
  // on every default-flow booking (wrong for any non-urgent-care project,
  // and now also incompatible with the PR-owned-schedule + BOOKING_CONFIG
  // guard in create-slot). When undefined reaches create-slot, its own
  // per-project default (single-category projects stamp their one category;
  // otherwise just the service-mode coding) takes over.
  const serviceCategoryCode = getServiceCategoryFromSlot(slot);
  return {
    scheduleId: slot.schedule.reference?.replace('Schedule/', '') ?? '',
    startISO: slot.start,
    serviceModality: serviceModality ?? getServiceModeFromSlot(slot) ?? ServiceMode['in-person'],
    lengthInMinutes: getAppointmentDurationFromSlot(slot),
    status,
    walkin,
    originalBookingUrl,
    postTelemedLabOnly,
    ...(serviceCategoryCode && { serviceCategoryCode }),
    atLocationId: getSlotAtLocationId(slot),
    bookedViaGroupId: getSlotBookedViaGroupId(slot),
  };
};
